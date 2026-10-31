package expo.modules.cameraruntime

import android.annotation.SuppressLint
import android.content.Context
import android.graphics.SurfaceTexture
import android.graphics.ImageFormat
import android.hardware.camera2.CameraCaptureSession
import android.hardware.camera2.CameraDevice
import android.hardware.camera2.CameraManager
import android.hardware.camera2.CaptureRequest
import android.util.Log
import android.media.ImageReader
import android.os.Handler
import android.os.HandlerThread
import android.util.Range
import android.view.Surface
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit

class Camera2Feed(
  context: Context,
  private val cameraId: String,
  private val surfaceTexture: SurfaceTexture,
  private val onFirstFrame: () -> Unit,
  private val onError: (String) -> Unit,
  private val onJpegFrame: ((ByteArray) -> Unit)? = null,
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
  private var sawFrame = false
  @Volatile private var closed = false
  @Volatile private var openRequested = false

  @SuppressLint("MissingPermission")
  fun start(
    width: Int,
    height: Int,
    frameRateRange: Range<Int>,
    previewWidth: Int = width,
    previewHeight: Int = height,
  ) {
    surfaceTexture.setDefaultBufferSize(previewWidth, previewHeight)
    surface = Surface(surfaceTexture)
    val jpegOutput = onJpegFrame?.let {
      ImageReader.newInstance(width, height, ImageFormat.JPEG, 2).apply {
        setOnImageAvailableListener({ reader ->
          val image = reader.acquireLatestImage() ?: return@setOnImageAvailableListener
          try {
            val buffer = image.planes.firstOrNull()?.buffer ?: return@setOnImageAvailableListener
            val bytes = ByteArray(buffer.remaining())
            buffer.get(bytes)
            it(bytes)
          } finally {
            image.close()
          }
        }, handler)
      }.also { reader -> jpegReader = reader }
    }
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
          device.createCaptureSession(surfaces, object : CameraCaptureSession.StateCallback() {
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
          }, handler)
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
        }
      }, handler)
    } catch (error: Exception) {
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

  fun noteFrame() {
    if (!sawFrame && !closed) {
      sawFrame = true
      onFirstFrame()
    }
  }

  fun close() {
    if (closed) return
    closed = true
    runCatching { session?.stopRepeating() }
    runCatching { session?.close() }
    runCatching { camera?.close() }
    if (openRequested && Thread.currentThread() !== handler.looper.thread) {
      val closedInTime = runCatching { cameraClosed.await(2, TimeUnit.SECONDS) }.getOrDefault(false)
      if (!closedInTime) {
        Log.w("GazeCoreCamera", "Timed out waiting for camera $cameraId to finish closing")
      }
    }
    runCatching { surface?.release() }
    runCatching { jpegReader?.close() }
    session = null
    camera = null
    surface = null
    jpegReader = null
    thread.quitSafely()
  }
}
