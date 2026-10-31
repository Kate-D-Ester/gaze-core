package expo.modules.cameraruntime

import android.annotation.SuppressLint
import android.content.Context
import android.graphics.SurfaceTexture
import android.hardware.camera2.CameraCaptureSession
import android.hardware.camera2.CameraDevice
import android.hardware.camera2.CameraManager
import android.hardware.camera2.CaptureRequest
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
) {
  private val manager = context.getSystemService(Context.CAMERA_SERVICE) as CameraManager
  private val thread = HandlerThread("GazeCoreCamera-$cameraId").apply { start() }
  private val handler = Handler(thread.looper)
  private val opened = CountDownLatch(1)
  private var camera: CameraDevice? = null
  private var session: CameraCaptureSession? = null
  private var surface: Surface? = null
  private var sawFrame = false
  @Volatile private var closed = false

  @SuppressLint("MissingPermission")
  fun start(width: Int, height: Int, frameRateRange: Range<Int>) {
    surfaceTexture.setDefaultBufferSize(width, height)
    surface = Surface(surfaceTexture)
    manager.openCamera(cameraId, object : CameraDevice.StateCallback() {
      override fun onOpened(device: CameraDevice) {
        if (closed) {
          device.close()
          opened.countDown()
          return
        }
        camera = device
        val target = surface ?: return
        device.createCaptureSession(listOf(target), object : CameraCaptureSession.StateCallback() {
          override fun onConfigured(value: CameraCaptureSession) {
            if (closed) {
              value.close()
              return
            }
            session = value
            try {
              val request = device.createCaptureRequest(CameraDevice.TEMPLATE_PREVIEW).apply {
                addTarget(target)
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
        device.close()
        onError("Android camera error $error.")
        opened.countDown()
      }
    }, handler)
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
    runCatching { surface?.release() }
    session = null
    camera = null
    surface = null
    thread.quitSafely()
  }
}
