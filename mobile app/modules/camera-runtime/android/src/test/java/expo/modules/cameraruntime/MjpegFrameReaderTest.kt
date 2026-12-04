package expo.modules.cameraruntime

import java.io.ByteArrayInputStream
import org.junit.Assert.*
import org.junit.Test

class MjpegFrameReaderTest {
  @Test fun extractsMultipleFramesWhenMarkersCrossReadBoundaries() {
    val bytes = byteArrayOf(0, 1, -1, -40, 10, -1, 0, 11, -1, -39, 2, -1, -40, 12, -1, -39)
    val reader = MjpegFrameReader(ByteArrayInputStream(bytes), bufferSize = 3)
    assertArrayEquals(byteArrayOf(-1, -40, 10, -1, 0, 11, -1, -39), reader.readFrame())
    assertArrayEquals(byteArrayOf(-1, -40, 12, -1, -39), reader.readFrame())
    assertNull(reader.readFrame())
  }

  @Test fun ignoresIncompleteFramesAndHonorsStop() {
    assertNull(MjpegFrameReader(ByteArrayInputStream(byteArrayOf(-1, -40, 1))).readFrame())
    val reader = MjpegFrameReader(ByteArrayInputStream(byteArrayOf(-1, -40, 1, -1, -39)), shouldStop = { true })
    assertNull(reader.readFrame())
  }

  @Test fun rejectsUnboundedMalformedFrames() {
    val reader = MjpegFrameReader(ByteArrayInputStream(byteArrayOf(-1, -40, 1, 2, 3, 4, -1, -39)), bufferSize = 2, maxFrameBytes = 5)
    try { reader.readFrame(); fail("Expected a size limit error") } catch (_: IllegalStateException) { }
  }
  @Test fun agreesWithBytewiseParserAcrossManyChunkSizes() {
    val random = java.util.Random(42)
    val data = ByteArray(20000).also { random.nextBytes(it) }.toMutableList()
    for (index in listOf(50, 1000, 10000, 18000)) {
      data[index] = -1; data[index + 1] = -40
      data[index + 100] = -1; data[index + 101] = -39
    }
    val bytes = data.toByteArray()
    fun reference(): List<List<Byte>> {
      val input = ByteArrayInputStream(bytes)
      val frames = mutableListOf<List<Byte>>()
      while (true) {
        var previous = -1
        while (true) {
          val value = input.read()
          if (value < 0) return frames
          if (previous == 255 && value == 216) break
          previous = value
        }
        val frame = mutableListOf<Byte>(-1, -40)
        var previousPayload = -1
        while (true) {
          val value = input.read()
          if (value < 0) return frames
          frame.add(value.toByte())
          if (previousPayload == 255 && value == 217) break
          previousPayload = value
        }
        frames.add(frame)
      }
    }
    val expected = reference()
    for (size in listOf(1, 2, 3, 7, 127, 1024, 32768)) {
      val reader = MjpegFrameReader(ByteArrayInputStream(bytes), bufferSize = size)
      val actual = mutableListOf<List<Byte>>()
      while (true) actual.add(reader.readFrame()?.toList() ?: break)
      assertEquals("buffer size $size", expected, actual)
    }
  }

}
