package expo.modules.cameraruntime

import java.nio.ByteBuffer
import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Test

class Yuv420ToNv21Test {
  @Test
  fun `rotates padded YUV planes clockwise and honors chroma pixel stride`() {
    val y = ByteBuffer.wrap(byteArrayOf(1, 2, 3, 4, 99, 99, 5, 6, 7, 8, 99, 99))
    val u = ByteBuffer.wrap(byteArrayOf(10, 99, 11, 99))
    val v = ByteBuffer.wrap(byteArrayOf(20, 99, 21, 99))

    val frame = copyYuv420ToNv21(
      sourceWidth = 4,
      sourceHeight = 2,
      rotationDegrees = 90,
      yPlane = Yuv420Plane(y, rowStride = 6, pixelStride = 1),
      uPlane = Yuv420Plane(u, rowStride = 4, pixelStride = 2),
      vPlane = Yuv420Plane(v, rowStride = 4, pixelStride = 2),
    )

    assertEquals(2, frame.width)
    assertEquals(4, frame.height)
    assertArrayEquals(byteArrayOf(5, 1, 6, 2, 7, 3, 8, 4, 20, 10, 21, 11), frame.data)
  }

  @Test
  fun `rotates all supported right angle orientations`() {
    val expectedByRotation = mapOf(
      0 to byteArrayOf(1, 2, 3, 4, 20, 10),
      90 to byteArrayOf(3, 1, 4, 2, 20, 10),
      180 to byteArrayOf(4, 3, 2, 1, 20, 10),
      270 to byteArrayOf(2, 4, 1, 3, 20, 10),
    )

    expectedByRotation.forEach { (rotation, expected) ->
      val frame = copyYuv420ToNv21(
        sourceWidth = 2,
        sourceHeight = 2,
        rotationDegrees = rotation,
        yPlane = Yuv420Plane(ByteBuffer.wrap(byteArrayOf(1, 2, 3, 4)), rowStride = 2, pixelStride = 1),
        uPlane = Yuv420Plane(ByteBuffer.wrap(byteArrayOf(10)), rowStride = 1, pixelStride = 1),
        vPlane = Yuv420Plane(ByteBuffer.wrap(byteArrayOf(20)), rowStride = 1, pixelStride = 1),
      )

      assertArrayEquals("rotation=$rotation", expected, frame.data)
    }
  }
}
