package expo.modules.cameraruntime

import android.annotation.SuppressLint
import android.content.Context
import android.graphics.SurfaceTexture
import android.graphics.ImageFormat
import android.hardware.camera2.CameraCaptureSession
import android.hardware.camera2.CameraDevice
import android.hardware.camera2.CameraManager
import android.hardware.camera2.CaptureRequest
import android.hardware.camera2.params.OutputConfiguration
import android.hardware.camera2.params.SessionConfiguration
import android.util.Log
import android.media.ImageReader
import android.os.Build
import android.os.Handler
import android.os.HandlerThread
import android.os.SystemClock
import android.util.Range
import android.view.Surface
import java.util.concurrent.CountDownLatch
import java.util.concurrent.Executor
import java.util.concurrent.TimeUnit

class Camera2Feed(
  context: Context,
  private val cameraId: String,
  private val surfaceTexture: SurfaceTexture,
  private val onFirstFrame: () -> Unit,
  private val onError: (String) -> Unit,
  private val onJpegFrame: ((ByteArray) -> Unit)? = null,
  private val physicalCameraId: String? = null,
  private val onNativeFrame: ((ByteArray) -> Unit)? = null,
) {
  private val manager = context.getSystemService(Context.CAMERA_SERVICE) as CameraManager
  private val thread = HandlerThread("GazeCoreCamera-$cameraId").apply { start() }
  private val handler = Handler(thread.looper)
  private val opened = CountDownLatch(1)
  private val cameraClosed = CountDownLatch(1)
  private var camera: CameraDevice? = null
  private var session: CameraCaptureSession? = null
  private var surface: Surface? = null
  private var jpegReader: ImageReader? = null
  private var frameRateRange: Range<Int>? = null
  @Volatile private var sawFrame = false
  @Volatile var lastFrameAtNs: Long = 0L
    private set
  @Volatile private var closed = false
  @Volatile private var openRequested = false
  @Volatile private var closeResourcesReleased = false

  @SuppressLint("MissingPermission")
  fun start(
    width: Int,
    height: Int,
    frameRateRange: Range<Int>,
    previewWidth: Int = width,
    previewHeight: Int = height,
  ) {
    this.frameRateRange = frameRateRange
    surfaceTexture.setDefaultBufferSize(previewWidth, previewHeight)
    surface = Surface(surfaceTexture)
    val jpegOutput = if (onJpegFrame != null || onNativeFrame != null) {
      ImageReader.newInstance(width, height, ImageFormat.JPEG, 2).apply {
        setOnImageAvailableListener({ reader ->
          val image = reader.acquireLatestImage() ?: return@setOnImageAvailableListener
          try {
            val buffer = image.planes.firstOrNull()?.buffer ?: return@setOnImageAvailableListener
            val bytes = ByteArray(buffer.remaining())
            buffer.get(bytes)
            noteFrame()
            onJpegFrame?.invoke(bytes)
            onNativeFrame?.invoke(bytes)
          } finally {
            image.close()
          }
        }, handler)
      }.also { reader -> jpegReader = reader }
    } else null
    openRequested = true
    try {
      manager.openCamera(cameraId, object : CameraDevice.StateCallback() {
        override fun onOpened(device: CameraDevice) {
          if (closed) {
            device.close()
            opened.countDown()
            return
          }
          camera = device
          val target = surface ?: return
          val surfaces = listOfNotNull(target, jpegOutput?.surface)
          val callback = object : CameraCaptureSession.StateCallback() {
            override fun onConfigured(value: CameraCaptureSession) {
              if (closed) {
                value.close()
                return
              }
              session = value
              try {
                val request = device.createCaptureRequest(CameraDevice.TEMPLATE_PREVIEW).apply {
                  addTarget(target)
                  jpegOutput?.surface?.let(::addTarget)
                  set(CaptureRequest.CONTROL_MODE, CaptureRequest.CONTROL_MODE_AUTO)
                  set(CaptureRequest.CONTROL_AF_MODE, CaptureRequest.CONTROL_AF_MODE_CONTINUOUS_VIDEO)
                  set(CaptureRequest.CONTROL_AE_TARGET_FPS_RANGE, frameRateRange)
                }
                value.setRepeatingRequest(request.build(), null, handler)
                opened.countDown()
              } catch (error: Exception) {
                onError(error.message ?: "Could not start camera preview.")
                opened.countDown()
              }
            }

            override fun onConfigureFailed(value: CameraCaptureSession) {
              onError("Android could not configure the camera preview.")
              value.close()
              opened.countDown()
            }
          }
          if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
            val executor: Executor = Executor { runnable -> handler.post(runnable) }
            val outputs = surfaces.map { outputSurface ->
              OutputConfiguration(outputSurface).apply {
                physicalCameraId?.let { setPhysicalCameraId(it) }
              }
            }
            device.createCaptureSession(
              SessionConfiguration(SessionConfiguration.SESSION_REGULAR, outputs, executor, callback),
            )
          } else {
            device.createCaptureSession(surfaces, callback, handler)
          }
        }

        override fun onDisconnected(device: CameraDevice) {
          device.close()
          onError("The camera disconnected.")
          opened.countDown()
        }

        override fun onError(device: CameraDevice, error: Int) {
          Log.e("GazeCoreCamera", "Camera $cameraId failed to open with Camera2 error $error")
          device.close()
          onError(cameraErrorMessage(error))
          opened.countDown()
        }

        override fun onClosed(device: CameraDevice) {
          cameraClosed.countDown()
          if (closed) handler.post { releaseClosedResources() }
        }
      }, handler)
    } catch (error: Exception) {
      opened.countDown()
      cameraClosed.countDown()
      throw error
    }
  }

  private fun cameraErrorMessage(error: Int): String = when (error) {
    CameraDevice.StateCallback.ERROR_MAX_CAMERAS_IN_USE ->
      "Android reports that too many cameras are open. Close other camera apps and retry. If none are open and this persists, restart the phone to reset its camera service."
    CameraDevice.StateCallback.ERROR_CAMERA_IN_USE ->
      "This camera is already in use by another app. Close that app and retry."
    CameraDevice.StateCallback.ERROR_CAMERA_DISABLED ->
      "Camera access is disabled by Android or device policy."
    CameraDevice.StateCallback.ERROR_CAMERA_SERVICE ->
      "Android's camera service failed. Restart the app, then restart the phone if the error persists."
    CameraDevice.StateCallback.ERROR_CAMERA_DEVICE ->
      "The camera hardware reported an error. Disconnect and reconnect it, then retry."
    else -> "Android camera error $error."
  }

  fun awaitOpened(timeoutSeconds: Long = 6): Boolean = opened.await(timeoutSeconds, TimeUnit.SECONDS)

  fun detachPreview(): Boolean = reconfigurePreview(null)

  fun attachPreview(texture: SurfaceTexture, width: Int, height: Int): Boolean {
    texture.setDefaultBufferSize(width, height)
    return reconfigurePreview(Surface(texture))
  }

  @Synchronized
  private fun reconfigurePreview(nextSurface: Surface?): Boolean {
    if (closed || camera == null || jpegReader == null) {
      nextSurface?.release()
      return false
    }
    if (surface === nextSurface) return true
    if (Thread.currentThread() === handler.looper.thread) {
      nextSurface?.release()
      return false
    }

    val configured = CountDownLatch(1)
    val succeeded = java.util.concurrent.atomic.AtomicBoolean(false)
    val device = camera ?: return false
    val readerSurface = jpegReader?.surface ?: return false
    val outputs = listOfNotNull(nextSurface, readerSurface)
    val callback = object : CameraCaptureSession.StateCallback() {
      override fun onConfigured(value: CameraCaptureSession) {
        if (closed) {
          value.close()
          nextSurface?.release()
          configured.countDown()
          return
        }
        try {
          val request = device.createCaptureRequest(CameraDevice.TEMPLATE_PREVIEW).apply {
            outputs.forEach(::addTarget)
            set(CaptureRequest.CONTROL_MODE, CaptureRequest.CONTROL_MODE_AUTO)
            set(CaptureRequest.CONTROL_AF_MODE, CaptureRequest.CONTROL_AF_MODE_CONTINUOUS_VIDEO)
            frameRateRange?.let { set(CaptureRequest.CONTROL_AE_TARGET_FPS_RANGE, it) }
          }
          value.setRepeatingRequest(request.build(), null, handler)
          session = value
          val previousSurface = surface
          surface = nextSurface
          if (previousSurface !== nextSurface) previousSurface?.release()
          succeeded.set(true)
        } catch (error: Exception) {
          value.close()
          nextSurface?.release()
          onError(error.message ?: "Could not restore the camera preview.")
        } finally {
          configured.countDown()
        }
      }

      override fun onConfigureFailed(value: CameraCaptureSession) {
        value.close()
        nextSurface?.release()
        configured.countDown()
      }
    }

    try {
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
        val sessionOutputs = outputs.map { output ->
          OutputConfiguration(output).apply { physicalCameraId?.let(::setPhysicalCameraId) }
        }
        val executor: Executor = Executor { runnable -> handler.post(runnable) }
        device.createCaptureSession(
          SessionConfiguration(SessionConfiguration.SESSION_REGULAR, sessionOutputs, executor, callback),
        )
      } else {
        device.createCaptureSession(outputs, callback, handler)
      }
    } catch (error: Exception) {
      nextSurface?.release()
      onError(error.message ?: "Could not reconfigure the camera preview.")
      return false
    }
    if (!configured.await(7, TimeUnit.SECONDS)) return false
    return succeeded.get()
  }

  fun noteFrame() {
    lastFrameAtNs = SystemClock.elapsedRealtimeNanos()
    if (!sawFrame && !closed) {
      sawFrame = true
      onFirstFrame()
    }
  }

  @Synchronized
  fun close(): Boolean {
    if (closeResourcesReleased) return true
    closed = true
    runCatching { session?.stopRepeating() }
    runCatching { session?.close() }
    runCatching { camera?.close() }
    if (!openRequested) cameraClosed.countDown()
    if (cameraClosed.count > 0L) {
      if (Thread.currentThread() === handler.looper.thread) return false
      val confirmed = runCatching { cameraClosed.await(5, TimeUnit.SECONDS) }.getOrDefault(false)
      if (!confirmed) {
        Log.w("GazeCoreCamera", "Timed out waiting for camera $cameraId to finish closing")
        return false
      }
    }
    releaseClosedResources()
    return closeResourcesReleased
  }

  @Synchronized
  private fun releaseClosedResources() {
    if (closeResourcesReleased || cameraClosed.count > 0L) return
    runCatching { surface?.release() }
    runCatching { jpegReader?.close() }
    session = null
    camera = null
    surface = null
    jpegReader = null
    thread.quitSafely()
    closeResourcesReleased = true
  }
}
