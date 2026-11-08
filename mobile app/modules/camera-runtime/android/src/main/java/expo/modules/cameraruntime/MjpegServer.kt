package expo.modules.cameraruntime

import android.net.Uri
import java.io.BufferedInputStream
import java.io.BufferedOutputStream
import java.net.Inet4Address
import java.net.InetAddress
import java.net.NetworkInterface
import java.net.ServerSocket
import java.net.Socket
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.Executors

internal class MjpegServer(private val onClientCount: (Int) -> Unit) {
  private class FrameChannel {
    private val lock = Object()
    private var frame: ByteArray? = null
    private var frameNumber = 0L

    fun publish(jpeg: ByteArray) {
      synchronized(lock) {
        frame = jpeg
        frameNumber++
        lock.notifyAll()
      }
    }

    fun next(after: Long, isStopped: () -> Boolean): Pair<Long, ByteArray>? = synchronized(lock) {
      while (!isStopped() && frameNumber <= after) lock.wait(1_000)
      if (isStopped() || frameNumber <= after) null else frameNumber to (frame ?: return@synchronized null)
    }

    fun wake() = synchronized(lock) { lock.notifyAll() }
  }

  private val channels = ConcurrentHashMap<String, FrameChannel>()
  private val clients = ConcurrentHashMap.newKeySet<Socket>()
  private val clientSources = ConcurrentHashMap<Socket, String>()
  private val clientExecutor = Executors.newFixedThreadPool(MAX_CLIENTS) { runnable ->
    Thread(runnable, "GazeCoreMjpegClient").apply { isDaemon = true }
  }
  @Volatile private var socket: ServerSocket? = null
  @Volatile private var host: String? = null
  @Volatile private var stopped = false

  fun start(sourceIds: List<String> = listOf("scene")): Map<String, Any> {
    check(socket == null) { "The MJPEG server is already running." }
    require(sourceIds.isNotEmpty()) { "Choose at least one camera to stream." }
    val address = localAddress() ?: throw IllegalStateException("Connect this device to Wi-Fi before starting a stream.")
    channels.clear()
    sourceIds.distinct().forEach { channels[it] = FrameChannel() }
    val server = ServerSocket(STREAM_PORT, 16, InetAddress.getByName("0.0.0.0"))
    stopped = false
    host = address
    socket = server
    Thread({ acceptClients(server) }, "GazeCoreMjpegServer").apply { isDaemon = true }.start()
    val firstSource = sourceIds.first()
    return mapOf("url" to urlFor(firstSource), "port" to server.localPort, "host" to address)
  }

  fun urlFor(sourceId: String): String {
    val address = host ?: throw IllegalStateException("The MJPEG server is not running.")
    val port = socket?.localPort ?: throw IllegalStateException("The MJPEG server is not running.")
    return "http://$address:$port/camera/${Uri.encode(sourceId)}/stream"
  }

  fun publish(sourceId: String, jpeg: ByteArray) {
    if (stopped || jpeg.isEmpty()) return
    channels[sourceId]?.publish(jpeg)
  }

  fun removeSource(sourceId: String) {
    channels.remove(sourceId)
    clientSources.entries.filter { it.value == sourceId }.forEach { (client, _) ->
      runCatching { client.close() }
    }
  }

  /** Compatibility path for the original single-camera API. */
  fun publishFrame(jpeg: ByteArray) = publish("scene", jpeg)

  fun stop() {
    stopped = true
    runCatching { socket?.close() }
    socket = null
    clients.toList().forEach { runCatching { it.close() } }
    clients.clear()
    clientSources.clear()
    channels.values.forEach { it.wake() }
    channels.clear()
    clientExecutor.shutdownNow()
    host = null
    onClientCount(0)
  }

  private fun acceptClients(server: ServerSocket) {
    while (!stopped) {
      val client = try {
        server.accept().apply { tcpNoDelay = true; keepAlive = true }
      } catch (_: Exception) {
        break
      }
      if (clients.size >= MAX_CLIENTS) {
        runCatching {
          client.getOutputStream().write("HTTP/1.1 503 Busy\r\nConnection: close\r\nContent-Length: 0\r\n\r\n".toByteArray())
        }
        runCatching { client.close() }
        continue
      }
      clients.add(client)
      onClientCount(clients.size)
      clientExecutor.execute { serve(client) }
    }
  }

  private fun serve(client: Socket) {
    try {
      client.soTimeout = 5_000
      val request = readHeaders(BufferedInputStream(client.getInputStream())) ?: return
      val requestLine = request.substringBefore("\r\n").split(' ')
      val method = requestLine.getOrNull(0).orEmpty()
      val path = requestLine.getOrNull(1).orEmpty().substringBefore('?')
      val origin = requestHeader(request, "Origin")
      val allowedOrigin = origin?.takeIf { it in ALLOWED_WEB_ORIGINS }
      val sourceId = sourceIdForPath(path)
      val channel = sourceId?.let(channels::get)
      val output = BufferedOutputStream(client.getOutputStream())
      val corsHeaders = allowedOrigin?.let {
        "Access-Control-Allow-Origin: $it\r\n" +
          "Access-Control-Allow-Private-Network: true\r\n" +
          "Vary: Origin\r\n"
      }.orEmpty()

      if (origin != null && allowedOrigin == null) {
        output.write(
          ("HTTP/1.1 403 Forbidden\r\n" +
            "Content-Length: 0\r\nConnection: close\r\n\r\n").toByteArray(),
        )
        output.flush()
        return
      }

      if (method == "OPTIONS") {
        output.write(
          ("HTTP/1.1 204 No Content\r\n" + corsHeaders +
            "Access-Control-Allow-Methods: GET, OPTIONS\r\n" +
            "Access-Control-Allow-Headers: Content-Type\r\n" +
            "Access-Control-Max-Age: 600\r\n" +
            "Content-Length: 0\r\nConnection: close\r\n\r\n").toByteArray(),
        )
        output.flush()
        return
      }

      if (method != "GET") {
        output.write(
          ("HTTP/1.1 405 Method Not Allowed\r\n" + corsHeaders +
            "Allow: GET, OPTIONS\r\nContent-Length: 0\r\nConnection: close\r\n\r\n").toByteArray(),
        )
        output.flush()
        return
      }

      if (channel == null) {
        val body = "Unknown MJPEG camera route.\n".toByteArray()
        output.write(
          ("HTTP/1.1 404 Not Found\r\n" + corsHeaders +
            "Content-Type: text/plain\r\nContent-Length: ${body.size}\r\nConnection: close\r\n\r\n").toByteArray(),
        )
        output.write(body)
        output.flush()
        return
      }

      clientSources[client] = sourceId

      output.write(
        ("HTTP/1.1 200 OK\r\n" + corsHeaders +
          "Content-Type: multipart/x-mixed-replace; boundary=frame\r\n" +
          "Cache-Control: no-store, no-cache, must-revalidate, max-age=0\r\n" +
          "Pragma: no-cache\r\n" +
          "Connection: close\r\n\r\n").toByteArray(),
      )
      output.flush()
      client.soTimeout = 0
      var sentFrame = 0L
      while (!stopped && !client.isClosed) {
        val (sequence, jpeg) = channel.next(sentFrame) { stopped || client.isClosed } ?: continue
        output.write("--frame\r\nContent-Type: image/jpeg\r\nContent-Length: ${jpeg.size}\r\n\r\n".toByteArray())
        output.write(jpeg)
        output.write("\r\n".toByteArray())
        output.flush()
        sentFrame = sequence
      }
    } catch (_: Exception) {
      // A slow/disconnected client must not interrupt another stream.
    } finally {
      clientSources.remove(client)
      clients.remove(client)
      runCatching { client.close() }
      onClientCount(clients.size)
    }
  }

  private fun requestHeader(request: String, name: String): String? =
    request.lineSequence()
      .drop(1)
      .firstOrNull { it.startsWith("$name:", ignoreCase = true) }
      ?.substringAfter(':')
      ?.trim()
      ?.takeIf { it.isNotEmpty() }

  private fun sourceIdForPath(path: String): String? {
    if (path == "/" || path == "/stream") return "scene"
    val prefix = "/camera/"
    val suffix = "/stream"
    if (!path.startsWith(prefix) || !path.endsWith(suffix)) return null
    val encodedId = path.removePrefix(prefix).removeSuffix(suffix)
    if (encodedId.isBlank() || encodedId.contains('/')) return null
    return Uri.decode(encodedId)
  }

  private fun readHeaders(input: BufferedInputStream): String? {
    val bytes = ArrayList<Byte>(512)
    var state = 0
    while (bytes.size < 8 * 1024) {
      val value = input.read()
      if (value < 0) return null
      bytes.add(value.toByte())
      state = when {
        state == 0 && value == '\r'.code -> 1
        state == 1 && value == '\n'.code -> 2
        state == 2 && value == '\r'.code -> 3
        state == 3 && value == '\n'.code -> return bytes.toByteArray().toString(Charsets.US_ASCII)
        value == '\r'.code -> 1
        else -> 0
      }
    }
    return null
  }

  private fun localAddress(): String? {
    val interfaces = NetworkInterface.getNetworkInterfaces()?.toList().orEmpty()
      .filter { runCatching { it.isUp && !it.isLoopback }.getOrDefault(false) }
      .sortedBy { when (it.name) { "wlan0", "wlan1", "ap0" -> 0; else -> 1 } }
    return interfaces.asSequence()
      .flatMap { it.inetAddresses.toList().asSequence() }
      .filterIsInstance<Inet4Address>()
      .firstOrNull { it.isSiteLocalAddress && !it.isLoopbackAddress }
      ?.hostAddress
  }

  private companion object {
    const val STREAM_PORT = 8080
    const val MAX_CLIENTS = 12
    val ALLOWED_WEB_ORIGINS = setOf(
      "http://localhost:4001",
      "https://localhost:4001",
      "http://127.0.0.1:4001",
      "https://127.0.0.1:4001",
    )
  }
}
