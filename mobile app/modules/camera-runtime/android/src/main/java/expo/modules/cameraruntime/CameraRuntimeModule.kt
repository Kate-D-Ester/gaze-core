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
      val runtime = CameraRuntimeRegistry.current ?: CameraRuntimeCoordinator(context, usbManager) { event ->
        sendEvent("onRuntimeEvent", event)
      }
      coordinator = runtime
      runtime.setEventSink { event -> sendEvent("onRuntimeEvent", event) }
      CameraCaptureHost.setStateListener { state ->
        sendEvent("onRuntimeEvent", mapOf("type" to "capture-job", "state" to state))
        CameraCaptureService.refresh(context, state)
      }
      runtime.startObservingUsbChanges()
    }

    AsyncFunction("discoverSources") {
      coordinator?.discoverSources() ?: emptyList<Map<String, Any>>()
    }

    AsyncFunction("acknowledgeEyeFrame") { role: String, frameId: Long ->
      coordinator?.acknowledgeEyeFrame(role, frameId)
    }

    AsyncFunction("getCameraModes") { sourceId: String ->
      coordinator?.getCameraModes(sourceId) ?: emptyList<Map<String, Any>>()
    }

    AsyncFunction("getCaptureJob") {
      CameraCaptureHost.snapshot()
    }

    AsyncFunction("startMjpegBatch") { selections: List<Map<String, Any?>> ->
      coordinator?.startMjpegBatch(selections)
        ?: throw IllegalStateException("Camera runtime is not ready.")
    }

    AsyncFunction("stopMjpegBatch") {
      coordinator?.stopMjpegBatch()
    }

    AsyncFunction("setMjpegTransform") { sourceId: String, rotation: Int, flipX: Boolean, flipY: Boolean ->
      (coordinator ?: throw IllegalStateException("Camera runtime is not ready.")).setMjpegTransform(sourceId, rotation, flipX, flipY)
    }

    AsyncFunction("startMjpegRecording") { sourceId: String ->
      (coordinator ?: throw IllegalStateException("Camera runtime is not ready.")).startMjpegRecording(sourceId)
    }

    AsyncFunction("stopMjpegRecording") { sourceId: String ->
      (coordinator ?: throw IllegalStateException("Camera runtime is not ready.")).stopMjpegRecording(sourceId)
    }

    AsyncFunction("listMjpegRecordings") {
      (coordinator ?: throw IllegalStateException("Camera runtime is not ready.")).listMjpegRecordings()
    }

    AsyncFunction("appendRecordingBatch") { sessionId: String, batchJson: String ->
      coordinator?.appendRecordingBatch(sessionId, batchJson)
        ?: throw IllegalStateException("Camera runtime is not ready.")
    }

    AsyncFunction("loadRecordingSession") { sessionId: String ->
      coordinator?.loadRecordingSession(sessionId)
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

    AsyncFunction("close") { reason: String? ->
      val closed = coordinator?.close(reason ?: "camera-disconnected") ?: true
      if (!closed) throw IllegalStateException("Android is still closing the camera. Wait briefly, then retry Stop.")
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

    AsyncFunction("captureSceneCard") {
      coordinator?.captureSceneCard() ?: error("Camera runtime is not ready.")
    }

    AsyncFunction("captureSceneSnapshot") { sessionId: String ->
      coordinator?.captureSceneSnapshot(sessionId)
        ?: throw IllegalStateException("Camera runtime is not ready.")
    }

    AsyncFunction("startRecording") { sessionId: String, metadataJson: String ->
      coordinator?.startRecording(sessionId, metadataJson)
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
      coordinator?.onActivityBackground()
      val state = CameraCaptureHost.snapshot()
      val mode = state["mode"] as? String
      val backgroundJobActive = mode == "mjpeg" || (mode == "eye-tracking" && state["recording"] == true)
      if (!backgroundJobActive) coordinator?.close()
    }

    OnActivityEntersForeground {
      coordinator?.onActivityForeground()
      sendEvent("onRuntimeEvent", mapOf("type" to "capture-job", "state" to CameraCaptureHost.snapshot()))
    }

    OnDestroy {
      val runtime = coordinator
      val fullyClosed = runtime?.close() ?: true
      if (fullyClosed) {
        runtime?.stopObservingUsbChanges()
      } else {
        runtime?.detachFromModule()
      }
      coordinator = null
      CameraCaptureHost.setStateListener(null)
    }
  }
}
