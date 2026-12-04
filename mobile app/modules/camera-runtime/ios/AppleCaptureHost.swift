import Foundation

/// Serializes camera ownership across eye tracking and the MJPEG creator.
final class AppleCaptureHost {
  static let shared = AppleCaptureHost()

  private let lock = NSLock()
  private var state: [String: Any] = ["mode": "idle"]
  private var stateListener: (([String: Any]) -> Void)?

  func setStateListener(_ listener: (([String: Any]) -> Void)?) {
    lock.lock()
    stateListener = listener
    lock.unlock()
  }

  func snapshot() -> [String: Any] {
    lock.lock()
    defer { lock.unlock() }
    return state
  }

  func claimEyeTracking() throws {
    try update { current in
      let mode = current["mode"] as? String
      guard mode == "idle" || mode == "eye-tracking" else {
        throw CameraRuntimeError("Stop MJPEG streaming before opening eye tracking.")
      }
      return mode == "eye-tracking" ? current : self.eyeState(recording: false)
    }
  }

  func beginEyeRecording(sessionId: String) throws {
    try update { current in
      guard current["mode"] as? String == "eye-tracking" else {
        throw CameraRuntimeError("Connect both eye-tracking cameras before recording.")
      }
      return self.eyeState(recording: true, sessionId: sessionId)
    }
  }

  func finishEyeRecording() {
    try? update { current in
      guard current["mode"] as? String == "eye-tracking" else { return current }
      return self.eyeState(recording: false)
    }
  }

  func releaseEyeTracking() {
    try? update { current in
      guard current["mode"] as? String == "eye-tracking" else { return current }
      return ["mode": "idle"]
    }
  }

  func claimMjpeg() throws {
    try update { current in
      guard current["mode"] as? String == "idle" else {
        throw CameraRuntimeError("Stop eye tracking before starting MJPEG streaming.")
      }
      return ["mode": "mjpeg", "streams": [[String: Any]]()]
    }
  }

  func publishMjpegState(_ streams: [[String: Any]]) throws {
    try update { current in
      guard current["mode"] as? String == "mjpeg" else {
        throw CameraRuntimeError("The MJPEG stream manager does not own the cameras.")
      }
      return ["mode": "mjpeg", "streams": streams]
    }
  }

  func releaseMjpeg() {
    try? update { current in
      guard current["mode"] as? String == "mjpeg" else { return current }
      return ["mode": "idle"]
    }
  }

  private func eyeState(recording: Bool, sessionId: String? = nil) -> [String: Any] {
    [
      "mode": "eye-tracking",
      "recording": recording,
      "sessionId": sessionId as Any? ?? NSNull(),
    ]
  }

  private func update(_ change: ([String: Any]) throws -> [String: Any]) throws {
    lock.lock()
    let next: [String: Any]
    do {
      next = try change(state)
    } catch {
      lock.unlock()
      throw error
    }
    state = next
    let listener = stateListener
    lock.unlock()
    listener?(next)
  }
}
