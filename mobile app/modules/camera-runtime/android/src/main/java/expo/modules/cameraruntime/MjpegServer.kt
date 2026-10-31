package expo.modules.cameraruntime

import java.io.BufferedInputStream
import java.io.BufferedOutputStream
import java.net.Inet4Address
import java.net.InetAddress
import java.net.NetworkInterface
import java.net.ServerSocket
import java.net.Socket
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.Executors
import java.util.concurrent.atomic.AtomicLong
import java.util.concurrent.atomic.AtomicReference

internal class MjpegServer(private val onClientCount: (Int) -> Unit) {
  private val latestFrame = AtomicReference<ByteArray?>(null)
  private val frameNumber = AtomicLong(0)
  private val lock = Object()
  private val clients = ConcurrentHashMap.newKeySet<Socket>()
  private val clientExecutor = Executors.newCachedThreadPool { runnable ->
    Thread(runnable, "GazeCoreMjpegClient").apply { isDaemon = true }
  }
  @Volatile private var socket: ServerSocket? = null
  @Volatile private var stopped = false

  fun start(): Map<String, Any> {
    check(socket == null) { "The MJPEG server is already running." }
    val host = localAddress() ?: throw IllegalStateException("Connect this device to Wi-Fi before starting a stream.")
    val server = ServerSocket(STREAM_PORT, 8, InetAddress.getByName("0.0.0.0"))
    socket = server
    Thread({ acceptClients(server) }, "GazeCoreMjpegServer").apply { isDaemon = true }.start()
    return mapOf("url" to "http://$host:${server.localPort}/stream", "port" to server.localPort)
  }

  fun publishFrame(jpeg: ByteArray) {
    if (stopped || jpeg.isEmpty()) return
    latestFrame.set(jpeg)
    frameNumber.incrementAndGet()
    synchronized(lock) { lock.notifyAll() }
  }

  fun stop() {
    stopped = true
    runCatching { socket?.close() }
    socket = null
    clients.toList().forEach { runCatching { it.close() } }
    clients.clear()
    synchronized(lock) { lock.notifyAll() }
    clientExecutor.shutdownNow()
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
      val input = BufferedInputStream(client.getInputStream())
      val request = readHeaders(input)
      if (request == null) return
      val path = request.substringBefore("\r\n").split(' ').getOrNull(1).orEmpty()
      val output = BufferedOutputStream(client.getOutputStream())
      if (path != "/" && path.substringBefore('?') != "/stream") {
        val body = "MJPEG stream: /stream\n".toByteArray()
        output.write("HTTP/1.1 404 Not Found\r\nContent-Type: text/plain\r\nContent-Length: ${body.size}\r\nConnection: close\r\n\r\n".toByteArray())
        output.write(body)
        output.flush()
        return
      }

      output.write((
        "HTTP/1.1 200 OK\r\n" +
          "Content-Type: multipart/x-mixed-replace; boundary=frame\r\n" +
          "Cache-Control: no-store, no-cache, must-revalidate, max-age=0\r\n" +
          "Pragma: no-cache\r\n" +
          "Connection: close\r\n\r\n"
        ).toByteArray())
      output.flush()
      client.soTimeout = 0
      var sentFrame = 0L
      while (!stopped && !client.isClosed) {
        synchronized(lock) {
          while (!stopped && frameNumber.get() <= sentFrame) lock.wait(1_000)
        }
        if (stopped) break
        val frame = latestFrame.get() ?: continue
        val currentFrame = frameNumber.get()
        output.write("--frame\r\nContent-Type: image/jpeg\r\nContent-Length: ${frame.size}\r\n\r\n".toByteArray())
        output.write(frame)
        output.write("\r\n".toByteArray())
        output.flush()
        sentFrame = currentFrame
      }
    } catch (_: Exception) {
      // A client closing or slowing its socket must not interrupt camera capture.
    } finally {
      clients.remove(client)
      runCatching { client.close() }
      onClientCount(clients.size)
    }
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
    const val MAX_CLIENTS = 4
  }
}
