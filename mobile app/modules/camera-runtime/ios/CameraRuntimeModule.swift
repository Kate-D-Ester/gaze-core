import AVFoundation
import ExpoModulesCore
import UIKit

public final class CameraRuntimeModule: Module {
  private var cameraRuntime: AppleCameraRuntime?

  public func definition() -> ModuleDefinition {
    Name("CameraRuntime")
    Events("onRuntimeEvent")

    OnCreate {
      self.cameraRuntime = AppleCameraRuntime { [weak self] event in
        self?.sendEvent("onRuntimeEvent", event)
      }
      AppleCaptureHost.shared.setStateListener { [weak self] state in
        self?.sendEvent("onRuntimeEvent", ["type": "capture-job", "state": state])
      }
    }

    AsyncFunction("discoverSources") { () -> [[String: Any]] in
      self.cameraRuntime?.discoverSources() ?? []
    }

    AsyncFunction("getCameraModes") { (sourceId: String) throws -> [[String: Any]] in
      try self.cameraRuntime?.getCameraModes(sourceId: sourceId) ?? []
    }

    AsyncFunction("getCaptureJob") { () -> [String: Any] in
      AppleCaptureHost.shared.snapshot()
    }

    AsyncFunction("startMjpegBatch") { (selections: [[String: Any]], promise: Promise) in
      guard let runtime = self.cameraRuntime else {
        promise.reject("CAMERA_RUNTIME_NOT_READY", "Camera runtime is not ready.")
        return
      }
      runtime.startMjpegBatch(selections: selections, promise: promise)
    }

    AsyncFunction("stopMjpegBatch") { (promise: Promise) in
      guard let runtime = self.cameraRuntime else { promise.resolve(nil); return }
      runtime.stopMjpegBatch { promise.resolve(nil) }
    }

    AsyncFunction("setMjpegTransform") { (sourceId: String, rotation: Int, flipX: Bool, flipY: Bool, promise: Promise) in
      guard let runtime = self.cameraRuntime else { promise.reject("CAMERA_RUNTIME_NOT_READY", "Camera runtime is not ready."); return }
      runtime.setMjpegTransform(sourceId: sourceId, rotation: rotation, flipX: flipX, flipY: flipY) { result in
        switch result {
        case .success: promise.resolve(nil)
        case .failure(let error): promise.reject("MJPEG_TRANSFORM_FAILED", error.localizedDescription)
        }
      }
    }

    AsyncFunction("startMjpegRecording") { (sourceId: String, promise: Promise) in
      guard let runtime = self.cameraRuntime else { promise.reject("CAMERA_RUNTIME_NOT_READY", "Camera runtime is not ready."); return }
      runtime.startMjpegRecording(sourceId: sourceId) { result in
        switch result {
        case .success: promise.resolve(nil)
        case .failure(let error): promise.reject("MJPEG_RECORDING_START_FAILED", error.localizedDescription)
        }
      }
    }

    AsyncFunction("stopMjpegRecording") { (sourceId: String, promise: Promise) in
      guard let runtime = self.cameraRuntime else { promise.reject("CAMERA_RUNTIME_NOT_READY", "Camera runtime is not ready."); return }
      runtime.stopMjpegRecording(sourceId: sourceId) { result in
        switch result {
        case .success(let video): promise.resolve(video)
        case .failure(let error): promise.reject("MJPEG_RECORDING_STOP_FAILED", error.localizedDescription)
        }
      }
    }

    AsyncFunction("listMjpegRecordings") { (promise: Promise) in
      guard let runtime = self.cameraRuntime else { promise.reject("CAMERA_RUNTIME_NOT_READY", "Camera runtime is not ready."); return }
      runtime.listMjpegRecordings { result in
        switch result {
        case .success(let state): promise.resolve(state)
        case .failure(let error): promise.reject("MJPEG_RECORDING_LIST_FAILED", error.localizedDescription)
        }
      }
    }

    AsyncFunction("appendRecordingBatch") { (sessionId: String, batchJson: String) throws in
      guard let runtime = self.cameraRuntime else { throw CameraRuntimeError("Camera runtime is not ready.") }
      try runtime.appendRecordingBatch(sessionId: sessionId, batchJson: batchJson)
    }

    AsyncFunction("loadRecordingSession") { (sessionId: String) throws -> String? in
      try self.cameraRuntime?.loadRecordingSession(sessionId: sessionId)
    }

    AsyncFunction("requestPermission") { (sourceId: String, promise: Promise) in
      guard !sourceId.hasPrefix("stream:") else {
        promise.resolve(true)
        return
      }
      AVCaptureDevice.requestAccess(for: .video) { granted in
        promise.resolve(granted)
      }
    }

    AsyncFunction("canOpenPair") { (eye: [String: Any], scene: [String: Any]) -> [String: Any] in
      self.cameraRuntime?.canOpenPair(eye: eye, scene: scene)
        ?? ["supported": false, "reason": "Camera runtime is not ready."]
    }

    AsyncFunction("openSource") { (role: String, source: [String: Any], promise: Promise) in
      guard let runtime = self.cameraRuntime else {
        promise.reject("CAMERA_RUNTIME_NOT_READY", "Camera runtime is not ready.")
        return
      }
      runtime.openSource(role: role, source: source, promise: promise)
    }

    AsyncFunction("openPair") { (input: [String: Any], promise: Promise) in
      guard let runtime = self.cameraRuntime else {
        promise.reject("CAMERA_RUNTIME_NOT_READY", "Camera runtime is not ready.")
        return
      }
      runtime.openPair(input: input, promise: promise)
    }

    AsyncFunction("close") { (reason: String?) in
      self.cameraRuntime?.close(reason: reason ?? "camera-disconnected")
    }

    AsyncFunction("startMjpegServer") { (promise: Promise) in
      guard let runtime = self.cameraRuntime else {
        promise.reject("CAMERA_RUNTIME_NOT_READY", "Camera runtime is not ready.")
        return
      }
      runtime.startMjpegServer(promise: promise)
    }

    AsyncFunction("stopMjpegServer") {
      self.cameraRuntime?.stopMjpegServer()
    }

    AsyncFunction("copyToClipboard") { (value: String) in
      UIPasteboard.general.string = value
    }

    AsyncFunction("captureSceneCard") { () throws -> [String: Any] in
      guard let runtime = self.cameraRuntime else { throw CameraRuntimeError("Camera runtime is not ready.") }
      return try runtime.captureSceneCard()
    }

    AsyncFunction("captureSceneSnapshot") { (sessionId: String) throws -> String in
      guard let runtime = self.cameraRuntime else {
        throw CameraRuntimeError("Camera runtime is not ready.")
      }
      return try runtime.captureSceneSnapshot(sessionId: sessionId)
    }

    AsyncFunction("startRecording") { (sessionId: String, metadataJson: String) throws -> [String: Any] in
      guard let runtime = self.cameraRuntime else {
        throw CameraRuntimeError("Camera runtime is not ready.")
      }
      return try runtime.startRecording(sessionId: sessionId, metadataJson: metadataJson)
    }

    AsyncFunction("stopRecording") { (reason: String?, promise: Promise) in
      guard let runtime = self.cameraRuntime else {
        promise.resolve([])
        return
      }
      runtime.stopRecording(reason: reason ?? "user") { artifacts in
        promise.resolve(artifacts)
      }
    }

    View(CameraPreviewView.self) {
      Prop("role") { (view: CameraPreviewView, role: String?) in
        view.setRole(role)
      }
      Prop("mirror") { (view: CameraPreviewView, mirror: Bool?) in
        view.setMirrored(mirror == true)
      }
    }

    OnAppEntersBackground {
      self.cameraRuntime?.pauseForBackground()
    }

    OnAppEntersForeground {
      self.cameraRuntime?.resumeFromBackground()
    }

    OnDestroy {
      self.cameraRuntime?.close()
      self.cameraRuntime = nil
      AppleCaptureHost.shared.setStateListener(nil)
    }
  }
}
