package expo.modules.cameraruntime

import android.content.Context
import android.graphics.BitmapFactory
import android.graphics.Canvas
import android.graphics.RectF
import android.media.MediaPlayer
import android.net.Uri
import android.os.Handler
import android.os.Looper
import android.view.Surface
import java.io.ByteArrayOutputStream
import java.io.InputStream
import java.net.HttpURLConnection
import java.net.URL
import java.util.concurrent.atomic.AtomicBoolean

class NetworkStreamFeed(
  private val context: Context,
  private val streamUrl: String,
  surface: Surface,
  private val onFrame: () -> Unit,
  private val onDimensions: (Int, Int) -> Unit,
  private val onRetry: (String) -> Unit,
  private val onFailure: (String) -> Unit,
  private val onJpegFrame: (ByteArray, Int, Int) -> Unit,
) : CameraFeed {
  private val stopped = AtomicBoolean(false)
  private val mainHandler = Handler(Looper.getMainLooper())
  @Volatile private var surface: Surface? = surface
  @Volatile private var mjpegSourceActive = false
  @Volatile private var connection: HttpURLConnection? = null
  @Volatile private var player: MediaPlayer? = null
  @Volatile private var lastDimensions: Pair<Int, Int>? = null
  private var readerThread: Thread? = null

  fun start() {
    val parsed = runCatching { URL(streamUrl) }.getOrElse {
      onFailure("Enter a complete HTTP or HTTPS stream URL.")
      return
    }
    if (parsed.protocol !in setOf("http", "https") || parsed.userInfo != null) {
      onFailure("Use an HTTP(S) MJPEG / video URL without embedded login credentials.")
      return
    }

    readerThread = Thread({
      var attempt = 0
      while (!stopped.get()) {
        var response: HttpURLConnection? = null
        try {
          response = (parsed.openConnection() as HttpURLConnection).apply {
            requestMethod = "GET"
            connectTimeout = 15_000
            readTimeout = 3_000
            setRequestProperty("Accept", "multipart/x-mixed-replace, video/*, */*")
            setRequestProperty("Cache-Control", "no-cache")
            instanceFollowRedirects = true
            connect()
          }
          connection = response
          if (stopped.get()) return@Thread
          val status = response.responseCode
          if (status !in 200..299) {
            throw IllegalStateException("The stream returned HTTP $status. Check the URL and local network.")
          }
          val contentType = response.contentType.orEmpty().lowercase()
          if (contentType.contains("multipart/x-mixed-replace")) {
            mjpegSourceActive = true
            readMjpegFrames(response.inputStream)
            throw IllegalStateException("The MJPEG stream ended.")
          }
          response.inputStream.close()
          response.disconnect()
          connection = null
          startPlatformVideo(parsed)
          return@Thread
        } catch (error: Exception) {
          if (stopped.get()) return@Thread
          attempt++
          val message = error.message ?: "Could not open this MJPEG / video stream URL."
          if (attempt > 5) {
            onFailure(message)
            return@Thread
          }
          onRetry(message)
          try {
            Thread.sleep(minOf(8_000L, 500L * (1L shl (attempt - 1))))
          } catch (_: InterruptedException) {
            return@Thread
          }
        } finally {
          response?.disconnect()
          if (connection === response) connection = null
        }
      }
    }, "GazeCoreNetworkStream")
    readerThread?.start()
  }

  private fun readMjpegFrames(input: InputStream) {
    while (!stopped.get()) {
      val frame = readJpeg(input) ?: break
      val bitmap = BitmapFactory.decodeByteArray(frame, 0, frame.size)
        ?: continue
      try {
        reportDimensions(bitmap.width, bitmap.height)
        drawPreviewFrame(bitmap)
        onJpegFrame(frame, bitmap.width, bitmap.height)
      } finally {
        bitmap.recycle()
      }
    }
    if (!stopped.get()) {
      throw IllegalStateException("The MJPEG stream ended. Check the camera and try again.")
    }
  }

  private fun readJpeg(input: InputStream): ByteArray? {
    var previous = -1
    while (!stopped.get()) {
      val value = input.read()
      if (value < 0) return null
      if (previous == 0xFF && value == 0xD8) {
        val output = ByteArrayOutputStream(32 * 1024)
        output.write(0xFF)
        output.write(0xD8)
        var prior = -1
        while (!stopped.get()) {
          val next = input.read()
          if (next < 0) return null
          output.write(next)
          if (prior == 0xFF && next == 0xD9) return output.toByteArray()
          prior = next
        }
        return null
      }
      previous = value
    }
    return null
  }

  private fun startPlatformVideo(url: URL) {
    mainHandler.post {
      if (stopped.get()) return@post
      val nextPlayer = MediaPlayer()
      player = nextPlayer
      try {
        nextPlayer.setDataSource(context, Uri.parse(url.toString()))
        nextPlayer.setSurface(surface)
        nextPlayer.isLooping = true
        nextPlayer.setOnPreparedListener { mediaPlayer ->
          if (!stopped.get()) {
            reportDimensions(mediaPlayer.videoWidth, mediaPlayer.videoHeight)
            mediaPlayer.start()
          }
        }
        nextPlayer.setOnVideoSizeChangedListener { _, width, height -> reportDimensions(width, height) }
        nextPlayer.setOnInfoListener { _, what, _ ->
          if (what == MediaPlayer.MEDIA_INFO_VIDEO_RENDERING_START && !stopped.get()) onFrame()
          false
        }
        nextPlayer.setOnErrorListener { _, what, extra ->
          if (!stopped.get()) onFailure("Android could not decode this video stream ($what/$extra). Use an HTTP(S) MJPEG or supported video URL.")
          true
        }
        nextPlayer.prepareAsync()
      } catch (error: Exception) {
        nextPlayer.release()
        player = null
        if (!stopped.get()) onFailure(error.message ?: "Android could not play this video URL.")
      }
    }
  }

  @Synchronized
  fun detachPreview(): Boolean {
    if (!mjpegSourceActive || stopped.get()) return false
    val previous = surface
    surface = null
    runCatching { previous?.release() }
    return true
  }

  @Synchronized
  fun attachPreview(nextSurface: Surface): Boolean {
    if (stopped.get() || !mjpegSourceActive) return false
    val previous = surface
    surface = nextSurface
    runCatching { previous?.release() }
    return true
  }

  private fun reportDimensions(width: Int, height: Int) {
    if (width <= 0 || height <= 0) return
    val dimensions = width to height
    if (lastDimensions != dimensions) {
      lastDimensions = dimensions
      onDimensions(width, height)
    }
  }

  @Synchronized
  private fun drawPreviewFrame(bitmap: android.graphics.Bitmap) {
    val outputSurface = surface ?: return
    try {
      val canvas = outputSurface.lockCanvas(null)
      try {
        canvas.drawColor(android.graphics.Color.BLACK)
        canvas.drawBitmap(
          bitmap,
          null,
          RectF(0f, 0f, canvas.width.toFloat(), canvas.height.toFloat()),
          null,
        )
      } finally {
        outputSurface.unlockCanvasAndPost(canvas)
      }
    } catch (_: Exception) {
      if (surface === outputSurface) {
        surface = null
        runCatching { outputSurface.release() }
      }
    }
  }

  override fun close(): Boolean {
    if (!stopped.compareAndSet(false, true)) return true
    connection?.disconnect()
    connection = null
    readerThread?.interrupt()
    readerThread = null
    mainHandler.post {
      player?.runCatching {
        setSurface(null)
        stop()
        release()
      }
      player = null
    }
    runCatching { surface?.release() }
    surface = null
    return true
  }
}
