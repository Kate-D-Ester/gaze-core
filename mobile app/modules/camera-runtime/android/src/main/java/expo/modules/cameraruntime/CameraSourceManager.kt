package expo.modules.cameraruntime

import android.content.Context
import android.hardware.camera2.CameraCharacteristics
import android.hardware.camera2.CameraManager
import android.hardware.usb.UsbManager
import android.graphics.ImageFormat
import android.graphics.SurfaceTexture
import android.util.Range
import android.util.Size
import com.mikimn.droiduvc.uvcDevices
import com.mikimn.droiduvc.isUvc

class CameraSourceManager(private val context: Context, private val usbManager: UsbManager) {
  private val cameraManager = context.getSystemService(Context.CAMERA_SERVICE) as CameraManager

  data class PreviewConfiguration(
    val size: Size,
    val previewSize: Size,
    val frameRateRange: Range<Int>,
    val framesPerSecond: Int,
  )

  fun discoverSources(): List<Map<String, Any>> {
    val builtIns = cameraManager.cameraIdList.mapNotNull { id ->
      runCatching {
        val characteristics = cameraManager.getCameraCharacteristics(id)
        val facing = when (characteristics.get(CameraCharacteristics.LENS_FACING)) {
          CameraCharacteristics.LENS_FACING_FRONT -> "front"
          CameraCharacteristics.LENS_FACING_BACK -> "back"
          else -> return@mapNotNull null
        }
        val modes = supportedMjpegModes(id)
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

  fun supportedMjpegModes(cameraId: String): List<Map<String, Any>> =
    previewCandidates(cameraId, ImageFormat.JPEG).map {
      mapOf("width" to it.size.width, "height" to it.size.height, "fps" to it.framesPerSecond, "format" to "camera")
    }.distinctBy { listOf(it["width"], it["height"], it["fps"]) }

  fun previewConfiguration(
    cameraId: String,
    role: String,
    selectedMode: Map<String, Any?>? = null,
    forMjpeg: Boolean = false,
  ): PreviewConfiguration {
    val format = if (forMjpeg) ImageFormat.JPEG else SurfaceTexture::class.java
    val candidates = previewCandidates(cameraId, format)
    val requestedWidth = (selectedMode?.get("width") as? Number)?.toInt()
    val requestedHeight = (selectedMode?.get("height") as? Number)?.toInt()
    val requestedFps = (selectedMode?.get("fps") as? Number)?.toInt()
    candidates.firstOrNull {
      requestedWidth == it.size.width && requestedHeight == it.size.height && requestedFps == it.framesPerSecond
    }?.let { return it }
    if (candidates.isEmpty()) return PreviewConfiguration(Size(640, 480), Size(640, 480), Range(30, 30), 30)
    return chooseConfiguration(candidates, role)
  }

  private fun previewCandidates(cameraId: String, outputFormat: Any): List<PreviewConfiguration> {
    val characteristics = cameraManager.getCameraCharacteristics(cameraId)
    val configurationMap = characteristics.get(CameraCharacteristics.SCALER_STREAM_CONFIGURATION_MAP)
    val sizes = when (outputFormat) {
      ImageFormat.JPEG -> configurationMap?.getOutputSizes(ImageFormat.JPEG).orEmpty()
      else -> configurationMap?.getOutputSizes(SurfaceTexture::class.java).orEmpty()
    }
    if (sizes.isEmpty()) return emptyList()
    val ranges = characteristics.get(CameraCharacteristics.CONTROL_AE_AVAILABLE_TARGET_FPS_RANGES).orEmpty()
    val previewSizes = configurationMap?.getOutputSizes(SurfaceTexture::class.java).orEmpty()
    return sizes.flatMap { size ->
      val frameDurationNs = when (outputFormat) {
        ImageFormat.JPEG -> configurationMap?.getOutputMinFrameDuration(ImageFormat.JPEG, size) ?: 0L
        else -> configurationMap?.getOutputMinFrameDuration(SurfaceTexture::class.java, size) ?: 0L
      }
      val outputFrameRateLimit = if (frameDurationNs > 0L) (1_000_000_000L / frameDurationNs).toInt() else Int.MAX_VALUE
      val supportedRanges = ranges.filter { it.upper <= outputFrameRateLimit }.ifEmpty { ranges.toList() }
      supportedRanges.map { range ->
        PreviewConfiguration(size, previewSizeFor(size, previewSizes, outputFormat), range, minOf(range.upper, outputFrameRateLimit))
      }.ifEmpty { listOf(PreviewConfiguration(size, previewSizeFor(size, previewSizes, outputFormat), Range(30, 30), 30)) }
    }
  }

  private fun previewSizeFor(size: Size, previewSizes: Array<out Size>, outputFormat: Any): Size {
    if (outputFormat != ImageFormat.JPEG || previewSizes.isEmpty()) return size
    val aspect = size.width.toDouble() / size.height.toDouble()
    return previewSizes.minByOrNull { candidate ->
      val candidateAspect = candidate.width.toDouble() / candidate.height.toDouble()
      val resolutionPenalty = if (candidate.width > 1920 || candidate.height > 1080) 1_000_000_000L else 0L
      val aspectPenalty = (kotlin.math.abs(candidateAspect - aspect) * 1_000_000).toLong()
      resolutionPenalty + aspectPenalty - candidate.width.toLong() * candidate.height
    } ?: size
  }

  private fun chooseConfiguration(candidates: List<PreviewConfiguration>, role: String): PreviewConfiguration =
    if (role == "scene") {
      candidates.maxWithOrNull(
        compareBy<PreviewConfiguration> { it.framesPerSecond }
          .thenBy { it.size.width.toLong() * it.size.height },
      ) ?: candidates.first()
    } else {
      candidates.minWithOrNull(
        compareBy<PreviewConfiguration> { kotlin.math.abs(it.size.width - 640) + kotlin.math.abs(it.size.height - 480) }
          .thenByDescending { it.framesPerSecond },
      ) ?: candidates.first()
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
