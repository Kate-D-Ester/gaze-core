package expo.modules.cameraruntime

import android.graphics.Bitmap
import android.graphics.Canvas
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

  init {
    file.parentFile?.mkdirs()
    file.delete()
    val format = MediaFormat.createVideoFormat(MediaFormat.MIMETYPE_VIDEO_AVC, width, height).apply {
      setInteger(MediaFormat.KEY_COLOR_FORMAT, MediaCodecInfo.CodecCapabilities.COLOR_FormatSurface)
      setInteger(MediaFormat.KEY_BIT_RATE, bitRate)
      setInteger(MediaFormat.KEY_FRAME_RATE, framesPerSecond)
      setInteger(MediaFormat.KEY_I_FRAME_INTERVAL, 2)
    }
    codec = MediaCodec.createEncoderByType(MediaFormat.MIMETYPE_VIDEO_AVC)
    codec.configure(format, null, null, MediaCodec.CONFIGURE_FLAG_ENCODE)
    inputSurface = codec.createInputSurface()
    muxer = MediaMuxer(file.absolutePath, MediaMuxer.OutputFormat.MUXER_OUTPUT_MPEG_4)
    codec.start()
  }

  @Synchronized
  fun append(bitmap: Bitmap) {
    check(!finished) { "The video encoder has stopped." }
    val canvas = inputSurface.lockCanvas(null)
    try {
      canvas.drawBitmap(bitmap, null, Rect(0, 0, width, height), null)
    } finally {
      inputSurface.unlockCanvasAndPost(canvas)
    }
    drain(endOfStream = false)
  }

  @Synchronized
  fun outputSizeBytes(): Long = file.length()

  @Synchronized
  fun finish(): File {
    if (finished) return file
    finished = true
    runCatching { codec.signalEndOfInputStream() }
    val deadline = System.currentTimeMillis() + 3_000L
    while (System.currentTimeMillis() < deadline) {
      if (drain(endOfStream = true)) break
    }
    releaseMuxer()
    runCatching { inputSurface.release() }
    runCatching { codec.stop() }
    runCatching { codec.release() }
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
