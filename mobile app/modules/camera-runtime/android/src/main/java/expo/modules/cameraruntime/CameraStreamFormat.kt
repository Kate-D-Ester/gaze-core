package expo.modules.cameraruntime

import android.graphics.ImageFormat
import java.nio.ByteBuffer

internal enum class CameraStreamFormat(val imageFormat: Int, val modeFormat: String) {
  JPEG(ImageFormat.JPEG, "camera-jpeg"),
  YUV(ImageFormat.YUV_420_888, "camera-yuv"),
}

internal fun supportedCameraStreamFormats(outputFormats: IntArray): List<CameraStreamFormat> =
  CameraStreamFormat.entries.filter { it.imageFormat in outputFormats }

internal fun copyJpegPayload(buffer: ByteBuffer): ByteArray {
  val source = buffer.duplicate()
  return ByteArray(source.remaining()).also { source.get(it) }
}
