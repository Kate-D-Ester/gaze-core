package expo.modules.cameraruntime

import android.annotation.SuppressLint
import android.content.Context
import android.graphics.ImageFormat
import android.hardware.camera2.CameraCaptureSession
import android.hardware.camera2.CameraDevice
import android.hardware.camera2.CameraManager
import android.hardware.camera2.CameraCaptureSession.CaptureCallback
import android.hardware.camera2.CaptureRequest
import android.hardware.camera2.params.OutputConfiguration
import android.hardware.camera2.params.SessionConfiguration
import android.media.Image
import android.media.ImageReader
import android.os.Build
import android.os.Handler
import android.os.HandlerThread
import android.util.Log
import android.util.Range
import android.util.Size
import android.view.Surface
import java.util.concurrent.CountDownLatch
import java.util.concurrent.Executor
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicBoolean

internal data class Camera2StreamRequest(
  val sourceId: String,
  val physicalCameraId: String?,
  val width: Int,
  val height: Int,
  val fps: Int,
  val fpsRange: Range<Int>,
  val imageFormat: Int = ImageFormat.YUV_420_888,
  val rotationDegrees: Int = 0,
)

internal class Camera2StreamFeed(
  context: Context,
  val cameraId: String,
  private val requests: List<Camera2StreamRequest>,
  private val onFrame: (sourceId: String, image: Image) -> Boolean,
  private val onError: (sourceId: String, message: String) -> Unit,
) : CameraFeed {
  val sourceIds: List<String> = requests.map { it.sourceId }
  private val manager = context.getSystemService(Context.CAMERA_SERVICE) as CameraManager
  private val thread = HandlerThread("GazeCoreStreamCamera-$cameraId").apply { start() }
  private val handler = Handler(thread.looper)
  private val callbackExecutor = Executor { runnable -> handler.post(runnable) }
  private val opened = CountDownLatch(1)
  private val configured = CountDownLatch(1)
  private val closedSignal = CountDownLatch(1)
  private val firstFrames = requests.associate { it.sourceId to CountDownLatch(1) }
  private val readers = LinkedHashMap<String, ImageReader>()
  private val closed = AtomicBoolean(false)
  @Volatile private var resourcesReleased = false
  private var camera: CameraDevice? = null
  private var session: CameraCaptureSession? = null
  private var openError: String? = null
  private var configureError: String? = null

  val isFullyClosed: Boolean get() = resourcesReleased
  val openFailure: String? get() = openError

  @SuppressLint("MissingPermission")
  fun open(): Boolean {
    require(requests.isNotEmpty()) { "Choose at least one Camera2 source." }
    require(requests.map { it.fps }.distinct().size == 1) {
      "Physical lenses in one camera group must use the same frame rate."
    }
    requests.forEach { request ->
      readers[request.sourceId] = ImageReader.newInstance(request.width, request.height, request.imageFormat, 2).apply {
        setOnImageAvailableListener({ reader ->
          val image = reader.acquireLatestImage() ?: return@setOnImageAvailableListener
          try {
            if (onFrame(request.sourceId, image)) firstFrames[request.sourceId]?.countDown()
          } catch (error: Exception) {
            Log.e(LOG_TAG, "Could not process a camera frame from ${request.sourceId}.", error)
          } finally {
            image.close()
          }
        }, handler)
      }
    }

    try {
      manager.openCamera(cameraId, object : CameraDevice.StateCallback() {
        override fun onOpened(device: CameraDevice) {
          if (closed.get()) {
            Log.w(LOG_TAG, "Camera $cameraId opened after its feed was closed; closing it immediately.")
            device.close()
          } else {
            camera = device
            Log.i(LOG_TAG, "Camera $cameraId opened for ${sourceIds.joinToString()}.")
          }
          opened.countDown()
        }

        override fun onDisconnected(device: CameraDevice) {
          device.close()
          openError = "Android disconnected camera $cameraId."
          Log.e(LOG_TAG, "Camera $cameraId disconnected while opening ${sourceIds.joinToString()}.")
          opened.countDown()
          requests.forEach { onError(it.sourceId, openError!!) }
        }

        override fun onError(device: CameraDevice, error: Int) {
          device.close()
          openError = cameraErrorMessage(error)
          Log.e(LOG_TAG, "Camera $cameraId open callback failed with Camera2 error $error: $openError")
          opened.countDown()
          requests.forEach { onError(it.sourceId, openError!!) }
        }

        override fun onClosed(device: CameraDevice) {
          Log.i(LOG_TAG, "Camera $cameraId closed.")
          closedSignal.countDown()
          opened.countDown()
          if (closed.get()) handler.post { releaseResources() }
        }
      }, handler)
    } catch (error: Exception) {
      openError = error.message ?: error.javaClass.simpleName
      Log.e(LOG_TAG, "Camera $cameraId open request threw ${error.javaClass.simpleName}: ${error.message}", error)
      opened.countDown()
      closedSignal.countDown()
      close()
      throw error
    }

    if (!opened.await(8, TimeUnit.SECONDS) || openError != null || camera == null) {
      close()
      return false
    }
    return true
  }

  fun configure(): Boolean {
    val device = camera ?: return false
    val surfaces = requests.map { request -> readers.getValue(request.sourceId).surface }
    val callback = object : CameraCaptureSession.StateCallback() {
      override fun onConfigured(value: CameraCaptureSession) {
        if (closed.get()) {
          value.close()
          configured.countDown()
          return
        }
        session = value
        try {
          val request = device.createCaptureRequest(CameraDevice.TEMPLATE_PREVIEW).apply {
            surfaces.forEach(::addTarget)
            set(CaptureRequest.CONTROL_MODE, CaptureRequest.CONTROL_MODE_AUTO)
            set(CaptureRequest.CONTROL_AF_MODE, CaptureRequest.CONTROL_AF_MODE_CONTINUOUS_VIDEO)
            set(CaptureRequest.CONTROL_AE_TARGET_FPS_RANGE, requests.first().fpsRange)
            val jpegRotations = requests.filter { it.imageFormat == ImageFormat.JPEG }
              .map { it.rotationDegrees }.distinct()
            require(jpegRotations.size <= 1) {
              "Camera2 cannot apply different JPEG orientations to outputs in one camera session."
            }
            jpegRotations.singleOrNull()?.let { rotation ->
              set(CaptureRequest.JPEG_QUALITY, 88.toByte())
              set(CaptureRequest.JPEG_ORIENTATION, rotation)
            }
          }
          value.setRepeatingRequest(request.build(), null as CaptureCallback?, handler)
        } catch (error: Exception) {
          configureError = error.message ?: "Could not start Camera2 stream capture."
          requests.forEach { onError(it.sourceId, configureError!!) }
        }
        configured.countDown()
      }

      override fun onConfigureFailed(value: CameraCaptureSession) {
        configureError = "Android could not configure the selected camera stream outputs."
        Log.e(LOG_TAG, "Camera $cameraId session configuration failed for ${sourceIds.joinToString()}.")
        value.close()
        requests.forEach { onError(it.sourceId, configureError!!) }
        configured.countDown()
      }
    }

    try {
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
        val outputs = requests.map { request ->
          OutputConfiguration(readers.getValue(request.sourceId).surface).apply {
            request.physicalCameraId?.let(::setPhysicalCameraId)
          }
        }
        val configuration = SessionConfiguration(
          SessionConfiguration.SESSION_REGULAR,
          outputs,
          callbackExecutor,
          callback,
        )
        // isSessionConfigurationSupported() is only implemented by newer camera HALs and can
        // throw on older devices. createCaptureSession() is authoritative and reports support
        // through onConfigured/onConfigureFailed across all supported Android versions.
        device.createCaptureSession(configuration)
      } else {
        device.createCaptureSession(surfaces, callback, handler)
      }
    } catch (error: Exception) {
      close()
      throw error
    }

    if (!configured.await(8, TimeUnit.SECONDS) || configureError != null) {
      close()
      return false
    }
    return true
  }

  fun awaitFirstFrames(timeoutSeconds: Long = 8): Set<String> = firstFrames.mapNotNull { (sourceId, latch) ->
    if (latch.await(timeoutSeconds, TimeUnit.SECONDS)) sourceId else null
  }.toSet()

  @Synchronized
  override fun close(): Boolean {
    if (resourcesReleased) return true
    closed.set(true)
    runCatching { session?.stopRepeating() }
    runCatching { session?.close() }
    val device = camera
    runCatching { device?.close() }
    if (closedSignal.count > 0L) {
      if (Thread.currentThread() === handler.looper.thread) return false
      opened.await(2, TimeUnit.SECONDS)
      closedSignal.await(5, TimeUnit.SECONDS)
    }
    if (closedSignal.count > 0L) return false
    releaseResources()
    return resourcesReleased
  }

  @Synchronized
  private fun releaseResources() {
    if (resourcesReleased || closedSignal.count > 0L) return
    readers.values.forEach { reader ->
      runCatching { reader.setOnImageAvailableListener(null, null) }
      runCatching { reader.close() }
    }
    session = null
    camera = null
    readers.clear()
    thread.quitSafely()
    resourcesReleased = true
  }

  private fun cameraErrorMessage(error: Int): String = when (error) {
    CameraDevice.StateCallback.ERROR_MAX_CAMERAS_IN_USE -> "Android reports that too many cameras are open."
    CameraDevice.StateCallback.ERROR_CAMERA_IN_USE -> "This camera is already in use by another app."
    CameraDevice.StateCallback.ERROR_CAMERA_DISABLED -> "Camera access is disabled by Android or device policy."
    CameraDevice.StateCallback.ERROR_CAMERA_SERVICE -> "Android's camera service failed."
    CameraDevice.StateCallback.ERROR_CAMERA_DEVICE -> "The camera hardware reported an error."
    else -> "Android camera error $error."
  }

  private companion object {
    const val LOG_TAG = "GazeCoreCamera2"
  }
}
