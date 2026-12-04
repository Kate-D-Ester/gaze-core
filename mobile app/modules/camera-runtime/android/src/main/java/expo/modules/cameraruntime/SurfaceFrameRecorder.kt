package expo.modules.cameraruntime

import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.Rect
import android.media.MediaCodec
import android.media.MediaCodecInfo
import android.media.MediaFormat
import android.media.MediaMuxer
import android.view.Surface
import java.io.File
import java.nio.ByteBuffer

/** Encodes sampled native preview frames without requiring a second camera output surface. */
internal class SurfaceFrameRecorder(
  private val file: File,
  private val width: Int,
  private val height: Int,
  private val framesPerSecond: Int,
  bitRate: Int = 650_000,
) : AutoCloseable {
  private val codec: MediaCodec
  private val inputSurface: Surface
  private val muxer: MediaMuxer
  private var trackIndex = -1
  private var muxerStarted = false
  private var finished = false
  private var finishFailure: Throwable? = null

  init {
    file.parentFile?.mkdirs()
    file.delete()
    val format = MediaFormat.createVideoFormat(MediaFormat.MIMETYPE_VIDEO_AVC, width, height).apply {
      setInteger(MediaFormat.KEY_COLOR_FORMAT, MediaCodecInfo.CodecCapabilities.COLOR_FormatSurface)
      setInteger(MediaFormat.KEY_BIT_RATE, bitRate)
      setInteger(MediaFormat.KEY_FRAME_RATE, framesPerSecond)
      setInteger(MediaFormat.KEY_I_FRAME_INTERVAL, 2)
    }
    val createdCodec = MediaCodec.createEncoderByType(MediaFormat.MIMETYPE_VIDEO_AVC)
    var createdSurface: Surface? = null
    var createdMuxer: MediaMuxer? = null
    try {
      createdCodec.configure(format, null, null, MediaCodec.CONFIGURE_FLAG_ENCODE)
      createdSurface = createdCodec.createInputSurface()
      createdMuxer = MediaMuxer(file.absolutePath, MediaMuxer.OutputFormat.MUXER_OUTPUT_MPEG_4)
      createdCodec.start()
      codec = createdCodec
      inputSurface = createdSurface
      muxer = createdMuxer
    } catch (error: Throwable) {
      runCatching { createdMuxer?.release() }
      runCatching { createdSurface?.release() }
      runCatching { createdCodec.stop() }
      runCatching { createdCodec.release() }
      file.delete()
      throw error
    }
  }

  @Synchronized
  fun append(bitmap: Bitmap) {
    check(!finished) { "The video encoder has stopped." }
    val canvas = inputSurface.lockCanvas(null)
    try {
      canvas.drawColor(Color.BLACK)
      val scale = minOf(width.toFloat() / bitmap.width, height.toFloat() / bitmap.height)
      val drawnWidth = (bitmap.width * scale).toInt().coerceAtLeast(1)
      val drawnHeight = (bitmap.height * scale).toInt().coerceAtLeast(1)
      val left = (width - drawnWidth) / 2
      val top = (height - drawnHeight) / 2
      canvas.drawBitmap(bitmap, null, Rect(left, top, left + drawnWidth, top + drawnHeight), null)
    } finally {
      inputSurface.unlockCanvasAndPost(canvas)
    }
    drain(endOfStream = false)
  }

  @Synchronized
  fun outputSizeBytes(): Long = file.length()

  @Synchronized
  fun finish(): File {
    if (finished) {
      finishFailure?.let { throw IllegalStateException("The video encoder did not finalize successfully.", it) }
      return file
    }
    finished = true
    try {
      codec.signalEndOfInputStream()
      val deadline = System.currentTimeMillis() + 3_000L
      var endOfStream = false
      while (System.currentTimeMillis() < deadline) {
        if (drain(endOfStream = true)) { endOfStream = true; break }
      }
      check(endOfStream) { "The video encoder did not finish before the timeout." }
      check(muxerStarted) { "The video encoder produced no video track." }
      muxer.stop()
      muxerStarted = false
    } catch (error: Throwable) {
      finishFailure = error
      throw error
    } finally {
      releaseMuxer()
      runCatching { inputSurface.release() }
      runCatching { codec.stop() }
      runCatching { codec.release() }
    }
    return file
  }

  override fun close() {
    runCatching { finish() }
  }

  /** Returns true once the encoder's end-of-stream buffer has been written. */
  private fun drain(endOfStream: Boolean): Boolean {
    val info = MediaCodec.BufferInfo()
    var sawEnd = false
    while (true) {
      when (val outputIndex = codec.dequeueOutputBuffer(info, if (endOfStream) 10_000 else 0)) {
        MediaCodec.INFO_TRY_AGAIN_LATER -> return sawEnd
        MediaCodec.INFO_OUTPUT_FORMAT_CHANGED -> {
          check(!muxerStarted) { "The video encoder changed format more than once." }
          trackIndex = muxer.addTrack(codec.outputFormat)
          muxer.start()
          muxerStarted = true
        }
        MediaCodec.INFO_OUTPUT_BUFFERS_CHANGED -> Unit
        else -> if (outputIndex >= 0) {
          val buffer: ByteBuffer? = codec.getOutputBuffer(outputIndex)
          if (buffer != null && info.size > 0 && muxerStarted && info.flags and MediaCodec.BUFFER_FLAG_CODEC_CONFIG == 0) {
            buffer.position(info.offset)
            buffer.limit(info.offset + info.size)
            muxer.writeSampleData(trackIndex, buffer, info)
          }
          sawEnd = info.flags and MediaCodec.BUFFER_FLAG_END_OF_STREAM != 0
          codec.releaseOutputBuffer(outputIndex, false)
          if (sawEnd) return true
        }
      }
    }
  }

  private fun releaseMuxer() {
    if (muxerStarted) runCatching { muxer.stop() }
    runCatching { muxer.release() }
    muxerStarted = false
  }
}
