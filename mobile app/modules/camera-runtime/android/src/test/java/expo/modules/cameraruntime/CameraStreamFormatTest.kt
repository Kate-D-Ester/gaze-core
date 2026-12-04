package expo.modules.cameraruntime

import android.graphics.ImageFormat
import java.nio.ByteBuffer
import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Test

class CameraStreamFormatTest {
  @Test
  fun `lists direct JPEG before YUV when camera reports both`() {
    assertEquals(
      listOf(CameraStreamFormat.JPEG, CameraStreamFormat.YUV),
      supportedCameraStreamFormats(intArrayOf(ImageFormat.YUV_420_888, ImageFormat.JPEG)),
    )
  }

  @Test
  fun `keeps YUV fallback when camera does not report JPEG`() {
    assertEquals(
      listOf(CameraStreamFormat.YUV),
      supportedCameraStreamFormats(intArrayOf(ImageFormat.YUV_420_888)),
    )
  }

  @Test
  fun `copies only JPEG buffer payload without changing the source position`() {
    val buffer = ByteBuffer.wrap(byteArrayOf(0, 1, 2, 3)).apply {
      position(1)
      limit(3)
    }

    assertArrayEquals(byteArrayOf(1, 2), copyJpegPayload(buffer))
    assertEquals(1, buffer.position())
  }

  @Test
  fun `performance window reports capture and publish throughput`() {
    val window = MjpegPerformanceWindow(windowDurationNs = 5_000_000_000L)
    repeat(10) { window.recordCaptured(nowNs = 0L) }
    repeat(5) {
      window.recordPublished(
        byteCount = 1_000,
        processingNs = 10_000_000L,
        nowNs = 0L,
        copyNs = 2_000_000L,
        encodeNs = 6_000_000L,
        publishNs = 2_000_000L,
      )
    }
    window.recordDropped(nowNs = 0L)

    val snapshot = window.snapshotIfReady(nowNs = 5_000_000_000L)

    assertEquals(2.0, snapshot?.captureFps ?: 0.0, 0.001)
    assertEquals(1.0, snapshot?.publishedFps ?: 0.0, 0.001)
    assertEquals(1L, snapshot?.droppedFrames)
    assertEquals(10.0, snapshot?.averageProcessingMs ?: 0.0, 0.001)
    assertEquals(2.0, snapshot?.averageCopyMs ?: 0.0, 0.001)
    assertEquals(6.0, snapshot?.averageEncodeMs ?: 0.0, 0.001)
    assertEquals(2.0, snapshot?.averagePublishMs ?: 0.0, 0.001)
    assertEquals(1_000.0, snapshot?.jpegBytesPerSecond ?: 0.0, 0.001)
  }
}
