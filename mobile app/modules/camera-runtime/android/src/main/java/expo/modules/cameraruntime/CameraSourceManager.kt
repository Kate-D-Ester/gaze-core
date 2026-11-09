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
import java.util.Locale

class CameraSourceManager(private val context: Context, private val usbManager: UsbManager) {
  private val cameraManager = context.getSystemService(Context.CAMERA_SERVICE) as CameraManager

  data class PreviewConfiguration(
    val size: Size,
    val previewSize: Size,
    val frameRateRange: Range<Int>,
    val framesPerSecond: Int,
  )

  fun discoverSources(): List<Map<String, Any>> {
    val logicalIds = cameraManager.cameraIdList.toList()
    val physicalOwners = if (android.os.Build.VERSION.SDK_INT >= android.os.Build.VERSION_CODES.P) {
      logicalIds.flatMap { id ->
        runCatching { cameraManager.getCameraCharacteristics(id).physicalCameraIds }.getOrDefault(emptySet())
      }.toSet()
    } else emptySet()

    val builtIns = logicalIds.filterNot(physicalOwners::contains).flatMap { id ->
      runCatching {
        val characteristics = cameraManager.getCameraCharacteristics(id)
        val physicalIds = if (android.os.Build.VERSION.SDK_INT >= android.os.Build.VERSION_CODES.P) {
          characteristics.physicalCameraIds.toList()
        } else emptyList()
        if (physicalIds.isEmpty()) {
          listOfNotNull(sourceInfo("camera:$id", id, null, characteristics))
        } else {
          physicalIds.mapNotNull { physicalId ->
            val physicalCharacteristics = runCatching { cameraManager.getCameraCharacteristics(physicalId) }.getOrNull()
              ?: characteristics
            val facing = facing(physicalCharacteristics) ?: facing(characteristics)
            val focalLength = physicalCharacteristics.get(CameraCharacteristics.LENS_INFO_AVAILABLE_FOCAL_LENGTHS)
              ?.firstOrNull()
            val lensLabel = focalLength?.let { String.format(Locale.ROOT, "%.1f mm", it) } ?: "Lens ${physicalIds.indexOf(physicalId) + 1}"
            sourceInfo("camera:$id@$physicalId", id, physicalId, physicalCharacteristics, facing, lensLabel)
          }
        }
      }.getOrDefault(emptyList())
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

  private fun sourceInfo(
    sourceId: String,
    logicalId: String,
    physicalId: String?,
    characteristics: CameraCharacteristics,
    facingOverride: String? = null,
    lensLabel: String? = null,
  ): Map<String, Any>? {
    val facing = facingOverride ?: facing(characteristics) ?: return null
    val baseLabel = if (facing == "front") "Front camera" else "Back camera"
    return mapOf(
      "id" to sourceId,
      "kind" to "builtin",
      "label" to if (lensLabel == null) baseLabel else "$baseLabel · $lensLabel",
      "facing" to facing,
      "modes" to supportedMjpegModes(logicalId, physicalId),
    )
  }

  private fun facing(characteristics: CameraCharacteristics): String? = when (characteristics.get(CameraCharacteristics.LENS_FACING)) {
    CameraCharacteristics.LENS_FACING_FRONT -> "front"
    CameraCharacteristics.LENS_FACING_BACK -> "back"
    else -> null
  }

  fun cameraId(sourceId: String): String? = sourceId.takeIf { it.startsWith("camera:") }
    ?.removePrefix("camera:")?.substringBefore('@')

  fun physicalCameraId(sourceId: String): String? = sourceId.takeIf { it.startsWith("camera:") }
    ?.removePrefix("camera:")?.substringAfter('@', "").takeIf { !it.isNullOrBlank() }

  fun supportedMjpegModes(cameraId: String, physicalCameraId: String? = null): List<Map<String, Any>> {
    val outputFormats = streamCharacteristics(cameraId, physicalCameraId)
      .get(CameraCharacteristics.SCALER_STREAM_CONFIGURATION_MAP)
      ?.outputFormats
      ?: intArrayOf()
    return supportedCameraStreamFormats(outputFormats)
      .flatMap { captureFormat ->
        previewCandidates(cameraId, captureFormat.imageFormat, physicalCameraId).map {
          mapOf(
            "width" to it.size.width,
            "height" to it.size.height,
            "fps" to it.framesPerSecond,
            "format" to captureFormat.modeFormat,
          )
        }
      }
      .distinctBy { listOf(it["width"], it["height"], it["fps"], it["format"]) }
  }

  fun streamCharacteristics(cameraId: String, physicalCameraId: String?): CameraCharacteristics =
    physicalCameraId?.let { cameraManager.getCameraCharacteristics(it) } ?: cameraManager.getCameraCharacteristics(cameraId)

  fun concurrentCameraIds(): Set<Set<String>> = if (android.os.Build.VERSION.SDK_INT >= android.os.Build.VERSION_CODES.R) {
    cameraManager.concurrentCameraIds
  } else emptySet()

  fun supportsConcurrentCameraIds(cameraIds: Set<String>): Boolean {
    if (cameraIds.size <= 1) return true
    if (android.os.Build.VERSION.SDK_INT < android.os.Build.VERSION_CODES.R) return false
    return cameraManager.concurrentCameraIds.any { supported -> cameraIds.all(supported::contains) }
  }

  fun frameRateRange(cameraId: String, fps: Int): Range<Int> {
    val ranges = cameraManager.getCameraCharacteristics(cameraId)
      .get(CameraCharacteristics.CONTROL_AE_AVAILABLE_TARGET_FPS_RANGES).orEmpty()
    return ranges.filter { it.lower <= fps && it.upper >= fps }
      .minWithOrNull(compareBy<Range<Int>> { it.upper - fps }.thenByDescending { it.lower })
      ?: ranges.minByOrNull { kotlin.math.abs(it.upper - fps) }
      ?: Range(fps, fps)
  }

  fun previewConfiguration(
    cameraId: String,
    role: String,
    selectedMode: Map<String, Any?>? = null,
    forMjpeg: Boolean = false,
    physicalCameraId: String? = null,
  ): PreviewConfiguration {
    val format = if (forMjpeg) ImageFormat.YUV_420_888 else SurfaceTexture::class.java
    val candidates = previewCandidates(cameraId, format, physicalCameraId)
    val requestedWidth = (selectedMode?.get("width") as? Number)?.toInt()
    val requestedHeight = (selectedMode?.get("height") as? Number)?.toInt()
    val requestedFps = (selectedMode?.get("fps") as? Number)?.toInt()
    val matching = candidates.filter {
      requestedWidth == it.size.width && requestedHeight == it.size.height && requestedFps == it.framesPerSecond
    }
    matching.maxByOrNull { it.frameRateRange.lower }?.let { return it }
    require(selectedMode == null) { "The selected camera mode is unavailable. Choose another resolution and frame rate." }
    if (candidates.isEmpty()) return PreviewConfiguration(Size(640, 480), Size(640, 480), Range(30, 30), 30)
    return chooseConfiguration(candidates, role)
  }

  private fun previewCandidates(cameraId: String, outputFormat: Any, physicalCameraId: String? = null): List<PreviewConfiguration> {
    val characteristics = streamCharacteristics(cameraId, physicalCameraId)
    val configurationMap = characteristics.get(CameraCharacteristics.SCALER_STREAM_CONFIGURATION_MAP)
    val sizes = when (outputFormat) {
      ImageFormat.JPEG -> configurationMap?.getOutputSizes(ImageFormat.JPEG).orEmpty()
      ImageFormat.YUV_420_888 -> configurationMap?.getOutputSizes(ImageFormat.YUV_420_888).orEmpty()
      else -> configurationMap?.getOutputSizes(SurfaceTexture::class.java).orEmpty()
    }
    if (sizes.isEmpty()) return emptyList()
    val ranges = characteristics.get(CameraCharacteristics.CONTROL_AE_AVAILABLE_TARGET_FPS_RANGES).orEmpty()
    val previewSizes = configurationMap?.getOutputSizes(SurfaceTexture::class.java).orEmpty()
    return sizes.flatMap { size ->
      val frameDurationNs = when (outputFormat) {
        ImageFormat.JPEG -> configurationMap?.getOutputMinFrameDuration(ImageFormat.JPEG, size) ?: 0L
        ImageFormat.YUV_420_888 -> configurationMap?.getOutputMinFrameDuration(ImageFormat.YUV_420_888, size) ?: 0L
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
