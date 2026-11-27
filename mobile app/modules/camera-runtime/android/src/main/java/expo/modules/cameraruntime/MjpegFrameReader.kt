package expo.modules.cameraruntime

import java.io.ByteArrayOutputStream
import java.io.InputStream

/** Extracts JPEGs from an MJPEG byte stream without a virtual read/write per byte. */
internal class MjpegFrameReader(
  private val input: InputStream,
  bufferSize: Int = 16 * 1024,
  private val maxFrameBytes: Int = 32 * 1024 * 1024,
  private val shouldStop: () -> Boolean = { false },
) {
  private val buffer = ByteArray(bufferSize.also { require(it > 0) })
  private var position = 0
  private var limit = 0
  private var previousWasMarker = false

  fun readFrame(): ByteArray? {
    var output: ByteArrayOutputStream? = null
    while (!shouldStop()) {
      if (position == limit) {
        limit = input.read(buffer)
        position = 0
        if (limit < 0) return null
        if (limit == 0) continue
      }
      var start = position
      while (position < limit) {
        val value = buffer[position++].toInt() and 0xff
        if (output == null) {
          if (previousWasMarker && value == 0xd8) {
            output = ByteArrayOutputStream(32 * 1024)
            output.write(0xff)
            output.write(0xd8)
            start = position
          }
        } else if (previousWasMarker && value == 0xd9) {
          append(output, start, position)
          previousWasMarker = false
          return output.toByteArray()
        }
        previousWasMarker = value == 0xff
      }
      output?.let { append(it, start, position) }
    }
    return null
  }

  private fun append(output: ByteArrayOutputStream, start: Int, end: Int) {
    if (output.size().toLong() + end - start > maxFrameBytes) {
      throw IllegalStateException("MJPEG frame exceeds the supported size.")
    }
    output.write(buffer, start, end - start)
  }
}
