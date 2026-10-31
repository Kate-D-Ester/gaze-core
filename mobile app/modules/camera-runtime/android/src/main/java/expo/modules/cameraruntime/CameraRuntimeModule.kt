package expo.modules.cameraruntime

import android.hardware.usb.UsbManager
import android.content.ClipData
import android.content.ClipboardManager
import expo.modules.kotlin.Promise
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition

class CameraRuntimeModule : Module() {
  private var coordinator: CameraRuntimeCoordinator? = null

  override fun definition() = ModuleDefinition {
    Name("CameraRuntime")
    Events("onRuntimeEvent")

    OnCreate {
      val context = appContext.reactContext?.applicationContext
        ?: throw IllegalStateException("Android application context is unavailable.")
      val usbManager = context.getSystemService(UsbManager::class.java)
      coordinator = CameraRuntimeCoordinator(context, usbManager) { event ->
        sendEvent("onRuntimeEvent", event)
      }
      coordinator?.startObservingUsbChanges()
    }

    AsyncFunction("discoverSources") {
      coordinator?.discoverSources() ?: emptyList<Map<String, Any>>()
    }

    AsyncFunction("getCameraModes") { sourceId: String ->
      coordinator?.getCameraModes(sourceId) ?: emptyList<Map<String, Any>>()
    }

    AsyncFunction("requestPermission") { sourceId: String, promise: Promise ->
      coordinator?.requestPermission(sourceId, promise) ?: promise.resolve(false)
    }

    AsyncFunction("canOpenPair") { eye: Map<String, Any?>, scene: Map<String, Any?> ->
      coordinator?.canOpenPair(eye, scene)
        ?: mapOf("supported" to false, "reason" to "Camera runtime is not ready.")
    }

    AsyncFunction("openSource") { role: String, source: Map<String, Any?>, promise: Promise ->
      coordinator?.openSource(role, source, promise)
        ?: promise.reject("CAMERA_RUNTIME_NOT_READY", "Camera runtime is not ready.", null)
    }

    AsyncFunction("openPair") { input: Map<String, Any?>, promise: Promise ->
      coordinator?.openPair(input, promise)
        ?: promise.reject("CAMERA_RUNTIME_NOT_READY", "Camera runtime is not ready.", null)
    }

    AsyncFunction("close") {
      coordinator?.close()
    }

    AsyncFunction("startMjpegServer") {
      coordinator?.startMjpegServer()
        ?: throw IllegalStateException("Camera runtime is not ready.")
    }

    AsyncFunction("stopMjpegServer") {
      coordinator?.stopMjpegServer()
    }

    AsyncFunction("copyToClipboard") { value: String ->
      val context = appContext.reactContext?.applicationContext
        ?: throw IllegalStateException("Android application context is unavailable.")
      val clipboard = context.getSystemService(ClipboardManager::class.java)
      clipboard.setPrimaryClip(ClipData.newPlainText("MJPEG stream URL", value))
    }

    AsyncFunction("captureSceneSnapshot") { sessionId: String ->
      coordinator?.captureSceneSnapshot(sessionId)
        ?: throw IllegalStateException("Camera runtime is not ready.")
    }

    AsyncFunction("startRecording") { sessionId: String ->
      coordinator?.startRecording(sessionId)
        ?: throw IllegalStateException("Camera runtime is not ready.")
    }

    AsyncFunction("stopRecording") { reason: String? ->
      coordinator?.stopRecording(reason ?: "user") ?: emptyList<Map<String, Any>>()
    }

    View(CameraPreviewView::class) {
      Prop("role") { view: CameraPreviewView, role: String? ->
        view.setRole(role)
      }
      Prop("mirror") { view: CameraPreviewView, mirror: Boolean? ->
        view.setMirror(mirror == true)
      }
    }

    OnActivityEntersBackground {
      coordinator?.close()
    }

    OnDestroy {
      coordinator?.stopObservingUsbChanges()
      coordinator?.close()
      coordinator = null
    }
  }
}
