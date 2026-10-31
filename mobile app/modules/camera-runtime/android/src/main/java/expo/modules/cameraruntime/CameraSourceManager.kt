package expo.modules.cameraruntime

import android.content.Context
import android.hardware.camera2.CameraCharacteristics
import android.hardware.camera2.CameraManager
import android.hardware.usb.UsbManager
import android.graphics.SurfaceTexture
import android.util.Range
import android.util.Size
import com.mikimn.droiduvc.uvcDevices
import com.mikimn.droiduvc.isUvc

class CameraSourceManager(private val context: Context, private val usbManager: UsbManager) {
  private val cameraManager = context.getSystemService(Context.CAMERA_SERVICE) as CameraManager

  data class PreviewConfiguration(
    val size: Size,
    val frameRateRange: Range<Int>,
    val framesPerSecond: Int,
  ) {
  }

  fun discoverSources(): List<Map<String, Any>> {
    val builtIns = cameraManager.cameraIdList.mapNotNull { id ->
      runCatching {
        val characteristics = cameraManager.getCameraCharacteristics(id)
        val facing = when (characteristics.get(CameraCharacteristics.LENS_FACING)) {
          CameraCharacteristics.LENS_FACING_FRONT -> "front"
          CameraCharacteristics.LENS_FACING_BACK -> "back"
          else -> return@mapNotNull null
        }
        val modes = characteristics
          .get(CameraCharacteristics.SCALER_STREAM_CONFIGURATION_MAP)
          ?.getOutputSizes(SurfaceTexture::class.java)
          ?.map { size -> mapOf("width" to size.width, "height" to size.height, "fps" to 30) }
          .orEmpty()
        mapOf(
          "id" to "camera:$id",
          "kind" to "builtin",
          "label" to if (facing == "front") "Front camera" else "Back camera",
          "facing" to facing,
          "modes" to modes,
        )
      }.getOrNull()
    }

    val usbCameras = usbManager.uvcDevices().map { device ->
      val vendor = device.manufacturerName?.trim().orEmpty()
      val product = device.productName?.trim().orEmpty()
      val label = listOf(vendor, product).filter(String::isNotBlank).joinToString(" ")
        .ifBlank { "USB UVC camera ${device.deviceId}" }
      mapOf(
        "id" to "uvc:${device.deviceId}",
        "kind" to "uvc",
        "label" to label,
        "facing" to "external",
      )
    }
    return builtIns + usbCameras
  }

  fun cameraId(sourceId: String): String? =
    sourceId.takeIf { it.startsWith("camera:") }?.removePrefix("camera:")

  fun previewConfiguration(cameraId: String, role: String): PreviewConfiguration {
    val characteristics = cameraManager.getCameraCharacteristics(cameraId)
    val configurationMap = characteristics.get(CameraCharacteristics.SCALER_STREAM_CONFIGURATION_MAP)
    val sizes = configurationMap?.getOutputSizes(SurfaceTexture::class.java).orEmpty()
    if (sizes.isEmpty()) return PreviewConfiguration(Size(640, 480), Range(30, 30), 30)
    val ranges = characteristics.get(CameraCharacteristics.CONTROL_AE_AVAILABLE_TARGET_FPS_RANGES).orEmpty()
    val candidates = sizes.map { size ->
      val frameDurationNs = configurationMap?.getOutputMinFrameDuration(SurfaceTexture::class.java, size) ?: 0L
      val outputFrameRateLimit = if (frameDurationNs > 0L) (1_000_000_000L / frameDurationNs).toInt() else Int.MAX_VALUE
      val frameRateRange = ranges
        .filter { it.upper <= outputFrameRateLimit }
        .maxWithOrNull(compareBy<Range<Int>> { it.upper }.thenBy { it.lower })
        ?: ranges.maxWithOrNull(compareBy<Range<Int>> { it.upper }.thenBy { it.lower })
        ?: Range(30, 30)
      PreviewConfiguration(size, frameRateRange, minOf(frameRateRange.upper, outputFrameRateLimit))
    }
    return if (role == "scene") {
      candidates.maxWith(
        compareBy<PreviewConfiguration> { it.framesPerSecond }
          .thenBy { it.size.width.toLong() * it.size.height },
      )
    } else {
      candidates.minWith(
        compareBy<PreviewConfiguration> { kotlin.math.abs(it.size.width - 640) + kotlin.math.abs(it.size.height - 480) }
          .thenByDescending { it.framesPerSecond },
      )
    }
  }

  fun usbDeviceId(sourceId: String): Int? =
    sourceId.takeIf { it.startsWith("uvc:") }?.removePrefix("uvc:")?.toIntOrNull()

  fun concurrentBuiltIns(firstId: String, secondId: String): Boolean {
    if (android.os.Build.VERSION.SDK_INT < android.os.Build.VERSION_CODES.R) return false
    return cameraManager.concurrentCameraIds.any { ids ->
      firstId in ids && secondId in ids
    }
  }

  fun supportsUsbHost(): Boolean =
    context.packageManager.hasSystemFeature("android.hardware.usb.host")
}
