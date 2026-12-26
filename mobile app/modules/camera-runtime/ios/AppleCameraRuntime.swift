import AVFoundation
import CoreImage
import ExpoModulesCore
import UIKit

final class AppleCameraRuntime: NSObject {
  static weak var shared: AppleCameraRuntime?

  private let emit: ([String: Any]) -> Void
  private let sessionQueue = DispatchQueue(label: "com.gazecore.scene-camera.session")
  private let frameQueue = DispatchQueue(label: "com.gazecore.scene-camera.frames", qos: .userInitiated)
  private let recordingLock = NSLock()
  private let sourceStateLock = NSLock()
  private let recordingSessionStore = RecordingSessionStore()
  private let snapshotLock = NSLock()
  private let eyeFrameLock = NSLock()
  private let mjpegLock = NSLock()
  private let imageContext = CIContext(options: [.cacheIntermediates: false])
  private var devices: [String: AVCaptureDevice] = [:]
  private var previewViews: [String: CameraPreviewView] = [:]
  private var session: AVCaptureSession?
  private var sourceIds: [String: String] = [:]
  private var liveRoles = Set<String>()
  private var outputs: [String: AVCaptureVideoDataOutput] = [:]
  private var frameDelegates: [String: CameraFrameDelegate] = [:]
  private var nextEyeFrameId: Int64 = 0
  private var lastEyeFrameAtNs: [String: Int64] = [:]
  private var lastSceneObservationAt: TimeInterval = 0
  private var streamSessions: [String: URLSession] = [:]
  private var streamDelegates: [String: MjpegStreamDelegate] = [:]
  private var players: [String: AVPlayer] = [:]
  private var playerOutputs: [String: AVPlayerItemVideoOutput] = [:]
  private var streamURLs: [String: URL] = [:]
  private var streamAttempts: [String: Int] = [:]
  private var streamGeneration: [String: Int] = [:]
  private var lastStreamFrameAt: [String: TimeInterval] = [:]
  private var videoRecorders: [String: AppleVideoRecorder] = [:]
  private var sourceDimensions: [String: (width: Int, height: Int)] = [:]
  private var sourceFrameRates: [String: Int] = [:]
  private var recordingStartedAtNs: Int64 = 0
  private var recordingSessionId: String?
  private var recordingFinalizing = false
  private var recordingAutomaticStop = false
  private var recordingStopWaiters: [([[String: Any]]) -> Void] = []
  private var latestSceneNs: Int64 = 0
  private var latestScenePixelBuffer: CVPixelBuffer?
  private var mjpegServer: MjpegServer?
  private var mjpegCaptureEnabled = false
  private lazy var streamManager = AppleMultiCameraStreamManager { [weak self] event in self?.emit(event) }
  private var backgroundPauseStartedAt: TimeInterval?

  init(emit: @escaping ([String: Any]) -> Void) {
    self.emit = emit
    super.init()
    AppleCameraRuntime.shared = self
  }

  private func withSourceState<T>(_ body: () -> T) -> T {
    sourceStateLock.lock(); defer { sourceStateLock.unlock() }
    return body()
  }

  private func markRoleLive(_ role: String) -> String? {
    withSourceState {
      guard !liveRoles.contains(role), let sourceId = sourceIds[role] else { return nil }
      liveRoles.insert(role)
      return sourceId
    }
  }

  private func preview(for role: String) -> CameraPreviewView? {
    withSourceState { previewViews[role] }
  }

  func discoverSources() -> [[String: Any]] {
    var types: [AVCaptureDevice.DeviceType] = [.builtInWideAngleCamera]
    if #available(iOS 17.0, *), UIDevice.current.userInterfaceIdiom == .pad {
      types.append(.external)
    }
    let discovery = AVCaptureDevice.DiscoverySession(
      deviceTypes: types,
      mediaType: .video,
      position: .unspecified
    )
    let discovered = Dictionary(uniqueKeysWithValues: discovery.devices.map { ($0.uniqueID, $0) })
    withSourceState { devices = discovered }
    return discovery.devices.map { device in
      let isExternal: Bool
      if #available(iOS 17.0, *) {
        isExternal = device.deviceType == .external
      } else {
        isExternal = false
      }
      let facing: String
      if isExternal {
        facing = "external"
      } else {
        facing = device.position == .front ? "front" : "back"
      }
      return [
        "id": "av:\(device.uniqueID)",
        "kind": isExternal ? "uvc" : "builtin",
        "label": device.localizedName,
        "facing": facing,
      ]
    }
  }

  func getCameraModes(sourceId: String) throws -> [[String: Any]] {
    guard let device = device(for: sourceId) else {
      throw CameraRuntimeError("The selected camera is no longer available.")
    }
    var modes: [[String: Any]] = []
    var seen = Set<String>()
    for format in device.formats {
      let size = dimensions(of: format)
      for range in format.videoSupportedFrameRateRanges {
        guard range.minFrameRate.isFinite, range.maxFrameRate.isFinite,
          range.maxFrameRate > 0, range.maxFrameRate >= range.minFrameRate else { continue }
        var rates = Set<Double>()
        if range.minFrameRate > 0 { rates.insert(range.minFrameRate) }
        rates.insert(range.maxFrameRate)
        let lower = max(1, Int(ceil(range.minFrameRate)))
        let upper = Int(floor(range.maxFrameRate))
        if lower <= upper {
          for rate in lower...upper { rates.insert(Double(rate)) }
        }
        for fps in rates {
          let key = "\(size.width)x\(size.height)@\(fps):\(range.minFrameRate)-\(range.maxFrameRate)"
          if seen.insert(key).inserted {
            modes.append([
              "width": size.width, "height": size.height, "fps": fps, "format": "camera",
              "fpsRange": ["min": range.minFrameRate, "max": range.maxFrameRate],
            ])
          }
        }
      }
    }
    return modes.sorted { left, right in
      let leftFps = (left["fps"] as? NSNumber)?.doubleValue ?? 0
      let rightFps = (right["fps"] as? NSNumber)?.doubleValue ?? 0
      if leftFps != rightFps { return leftFps > rightFps }
      let leftArea = (left["width"] as? Int ?? 0) * (left["height"] as? Int ?? 0)
      let rightArea = (right["width"] as? Int ?? 0) * (right["height"] as? Int ?? 0)
      return leftArea > rightArea
    }
  }

  func startMjpegServer(promise: Promise) {
    guard withSourceState({ sourceIds["scene"] != nil }) else {
      promise.reject("MJPEG_CAMERA_NOT_OPEN", "Connect a camera before starting the stream.")
      return
    }
    mjpegLock.lock()
    guard mjpegServer == nil else {
      mjpegLock.unlock()
      promise.reject("MJPEG_ALREADY_RUNNING", "The MJPEG stream is already running.")
      return
    }
    do {
      try AppleCaptureHost.shared.claimMjpeg()
    } catch {
      mjpegLock.unlock()
      promise.reject("CAMERA_CAPTURE_BUSY", error.localizedDescription)
      return
    }
    let server = MjpegServer { [weak self] count in
      self?.emit(["type": "mjpeg-clients", "count": count])
    }
    mjpegServer = server
    mjpegLock.unlock()
    server.start { [weak self] result in
      switch result {
      case .success(let info):
        promise.resolve(info)
      case .failure(let error):
        if let self {
          self.mjpegLock.lock()
          if self.mjpegServer === server { self.mjpegServer = nil }
          self.mjpegLock.unlock()
        }
        AppleCaptureHost.shared.releaseMjpeg()
        promise.reject("MJPEG_SERVER_START_FAILED", error.localizedDescription)
      }
    }
  }

  func stopMjpegServer() {
    mjpegLock.lock()
    let server = mjpegServer
    mjpegServer = nil
    mjpegLock.unlock()
    server?.stop { AppleCaptureHost.shared.releaseMjpeg() }
  }

  func startMjpegBatch(selections: [[String: Any]], promise: Promise) {
    streamManager.start(selections: selections) { result in
      switch result {
      case .success(let statuses): promise.resolve(statuses)
      case .failure(let error): promise.reject("MJPEG_BATCH_START_FAILED", error.localizedDescription)
      }
    }
  }

  func stopMjpegBatch(completion: @escaping () -> Void) {
    streamManager.stop(completion: completion)
  }

  func setMjpegTransform(sourceId: String, rotation: Int, flipX: Bool, flipY: Bool, completion: @escaping (Result<Void, Error>) -> Void) {
    streamManager.setTransform(sourceId: sourceId, rotation: rotation, flipX: flipX, flipY: flipY, completion: completion)
  }

  func startMjpegRecording(sourceId: String, completion: @escaping (Result<Void, Error>) -> Void) {
    streamManager.startRecording(sourceId: sourceId, completion: completion)
  }

  func stopMjpegRecording(sourceId: String, completion: @escaping (Result<[String: Any], Error>) -> Void) {
    streamManager.stopRecording(sourceId: sourceId, completion: completion)
  }

  func listMjpegRecordings(completion: @escaping (Result<[String: Any], Error>) -> Void) {
    streamManager.listRecordings(completion: completion)
  }

  func pauseForBackground() {
    if AppleCaptureHost.shared.snapshot()["mode"] as? String == "mjpeg" {
      streamManager.pauseForBackground()
      return
    }
    sessionQueue.async { [weak self] in
      guard let self, self.session?.isRunning == true else { return }
      self.backgroundPauseStartedAt = ProcessInfo.processInfo.systemUptime
      self.session?.stopRunning()
      self.emit(["type": "capture-gap", "phase": "paused", "mode": "eye-tracking", "timestamp": Date().timeIntervalSince1970])
    }
  }

  func resumeFromBackground() {
    if AppleCaptureHost.shared.snapshot()["mode"] as? String == "mjpeg" {
      streamManager.resumeFromBackground()
      return
    }
    sessionQueue.async { [weak self] in
      guard let self, let startedAt = self.backgroundPauseStartedAt, let session = self.session else { return }
      session.startRunning()
      self.backgroundPauseStartedAt = nil
      self.emit([
        "type": "capture-gap",
        "phase": "resumed",
        "mode": "eye-tracking",
        "durationMs": Int((ProcessInfo.processInfo.systemUptime - startedAt) * 1_000),
        "timestamp": Date().timeIntervalSince1970,
      ])
    }
  }

  func captureSceneCard() throws -> [String: Any] {
    snapshotLock.lock()
    let buffer = latestScenePixelBuffer
    let time = Double(latestSceneNs) / 1e6
    snapshotLock.unlock()
    guard let buffer, abs(ProcessInfo.processInfo.systemUptime * 1000 - time) < 250,
      let jpeg = imageContext.jpegRepresentation(of: CIImage(cvPixelBuffer: buffer), colorSpace: CGColorSpaceCreateDeviceRGB(), options: [:])
      else { throw CameraRuntimeError("Wait for a fresh scene frame.") }
    return ["time": time, "jpeg": jpeg.base64EncodedString()]
  }

  func captureSceneSnapshot(sessionId: String) throws -> String {
    snapshotLock.lock()
    let buffer = latestScenePixelBuffer
    snapshotLock.unlock()
    guard let buffer,
      let image = imageContext.createCGImage(CIImage(cvPixelBuffer: buffer), from: CGRect(x: 0, y: 0, width: CVPixelBufferGetWidth(buffer), height: CVPixelBufferGetHeight(buffer))),
      let data = UIImage(cgImage: image).jpegData(compressionQuality: 0.92) else {
      throw CameraRuntimeError("Wait for a live scene frame before capturing a heatmap background.")
    }
    let safeId = String(sessionId.replacingOccurrences(of: "[^A-Za-z0-9._-]", with: "_", options: .regularExpression).prefix(80))
    let directory = FileManager.default.urls(for: .documentDirectory, in: .userDomainMask)[0].appendingPathComponent("recordings", isDirectory: true)
    try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)
    let url = directory.appendingPathComponent("\(safeId)-scene.jpg")
    try data.write(to: url, options: .atomic)
    return url.absoluteString
  }

  func canOpenPair(eye: [String: Any], scene: [String: Any]) -> [String: Any] {
    guard
      let eyeId = eye["id"] as? String,
      let sceneId = scene["id"] as? String,
      !eyeId.isEmpty,
      !sceneId.isEmpty
    else {
      return unsupported("Choose one camera for each role.")
    }
    guard eyeId != sceneId else {
      return unsupported("Use a different physical camera for each role.")
    }
    let sources = [(eye, eyeId), (scene, sceneId)]
    var cameraDevices: [AVCaptureDevice] = []
    for (source, sourceId) in sources {
      if source["kind"] as? String == "stream" {
        guard validStreamURL(source["url"] as? String) != nil else {
          return unsupported("Enter a complete HTTP(S) MJPEG / video stream URL without embedded credentials.")
        }
      } else if let camera = device(for: sourceId) {
        cameraDevices.append(camera)
      } else {
        return unsupported("One of the selected cameras is no longer attached.")
      }
    }
    guard cameraDevices.count == 2 else { return ["supported": true] }
    guard AVCaptureMultiCamSession.isMultiCamSupported else {
      return unsupported("This iPad or iPhone does not support two simultaneous camera streams.")
    }
    let discovery = AVCaptureDevice.DiscoverySession(
      deviceTypes: Array(Set(cameraDevices.map(\.deviceType))),
      mediaType: .video,
      position: .unspecified
    )
    let supportedSets = discovery.supportedMultiCamDeviceSets
    let firstDeviceId = cameraDevices[0].uniqueID
    let secondDeviceId = cameraDevices[1].uniqueID
    let isSupported = supportedSets.contains { deviceSet in
      deviceSet.contains { $0.uniqueID == firstDeviceId }
        && deviceSet.contains { $0.uniqueID == secondDeviceId }
    }
    return isSupported
      ? ["supported": true]
      : unsupported("This device cannot open the selected camera pair at the same time.")
  }

  func openSource(role: String, source: [String: Any], promise: Promise) {
    guard ["eye", "scene"].contains(role) else {
      promise.reject("CAMERA_ROLE_INVALID", "Choose the eye or scene camera role.")
      return
    }
    guard let sourceId = source["id"] as? String, !sourceId.isEmpty else {
      promise.reject("CAMERA_SOURCE_INVALID", "Choose an available camera source.")
      return
    }
    let kind = source["kind"] as? String
    guard ["builtin", "uvc", "stream"].contains(kind ?? "") else {
      promise.reject("CAMERA_SOURCE_INVALID", "Choose an available camera source.")
      return
    }
    guard preview(for: role) != nil else {
      promise.reject("CAMERA_PREVIEW_NOT_READY", "Keep the camera preview visible, then connect again.")
      return
    }
    if kind == "stream", validStreamURL(source["url"] as? String) == nil {
      promise.reject("CAMERA_SOURCE_INVALID", "Enter a complete HTTP(S) MJPEG / video stream URL without embedded credentials.")
      return
    }

    close()
    sessionQueue.async { [weak self] in
      guard let self else {
        promise.reject("CAMERA_RUNTIME_CLOSED", "The camera runtime was closed.")
        return
      }
      do {
        try AppleCaptureHost.shared.claimEyeTracking()
        self.withSourceState { self.sourceIds = [role: sourceId]; self.liveRoles.removeAll() }
        self.emitState(role: role, sourceId: sourceId, status: "connecting")
        if kind == "stream" {
          guard let url = self.validStreamURL(source["url"] as? String) else {
            throw CameraRuntimeError("Enter a complete HTTP(S) MJPEG / video stream URL without embedded credentials.")
          }
          self.startStream(role: role, url: url)
        } else {
          guard let device = self.device(for: sourceId) else {
            throw CameraRuntimeError("The selected camera is no longer attached.")
          }
          try self.startSingleCamera(
            role: role,
            device: device,
            selectedMode: source["selectedMode"] as? [String: Any],
            streaming: source["streaming"] as? Bool == true
          )
        }
        promise.resolve(nil)
      } catch {
        self.close()
        promise.reject("CAMERA_SOURCE_OPEN_FAILED", error.localizedDescription)
      }
    }
  }

  func openPair(input: [String: Any], promise: Promise) {
    guard
      let eye = input["eye"] as? [String: Any],
      let scene = input["scene"] as? [String: Any]
    else {
      promise.reject("CAMERA_PAIR_INVALID", "Choose an eye and scene camera.")
      return
    }
    let secondEye = input["eye2"] as? [String: Any]
    var pairs = [(eye, scene)]
    if let secondEye { pairs.append((eye, secondEye)); pairs.append((secondEye, scene)) }
    for (first, second) in pairs {
      let allowed = canOpenPair(eye: first, scene: second)
      guard allowed["supported"] as? Bool == true else {
        promise.reject("CAMERA_PAIR_UNSUPPORTED", allowed["reason"] as? String ?? "This camera combination is unavailable.")
        return
      }
    }
    guard let eyeId = eye["id"] as? String, let sceneId = scene["id"] as? String else {
      promise.reject("CAMERA_PAIR_INVALID", "Choose an eye and scene camera.")
      return
    }
    guard
      preview(for: "eye") != nil,
      preview(for: "scene") != nil,
      secondEye == nil || preview(for: "eye2") != nil
    else {
      promise.reject("CAMERA_PREVIEW_NOT_READY", "Keep both camera previews visible, then connect again.")
      return
    }

    var plannedSources = ["eye": eyeId, "scene": sceneId]
    if let secondEye, let secondId = secondEye["id"] as? String { plannedSources["eye2"] = secondId }
    withSourceState { sourceIds = plannedSources; liveRoles.removeAll() }
    for (role, sourceId) in plannedSources { emitState(role: role, sourceId: sourceId, status: "connecting") }
    sessionQueue.async { [weak self] in
      guard let self else {
        promise.reject("CAMERA_RUNTIME_CLOSED", "The camera runtime was closed.")
        return
      }
      do {
        self.closeSessionSynchronously()
        try AppleCaptureHost.shared.claimEyeTracking()
        var cameraSources: [(role: String, device: AVCaptureDevice, mode: [String: Any]?)] = []
        var selectedSources = [("eye", eye), ("scene", scene)]
        if let secondEye { selectedSources.insert(("eye2", secondEye), at: 1) }
        for (role, source) in selectedSources {
          if source["kind"] as? String == "stream" {
            guard let url = self.validStreamURL(source["url"] as? String) else {
              throw CameraRuntimeError("Enter a complete HTTP(S) MJPEG / video stream URL without embedded credentials.")
            }
            self.startStream(role: role, url: url)
          } else {
            guard let sourceId = source["id"] as? String, let device = self.device(for: sourceId) else {
              throw CameraRuntimeError("One of the selected cameras is no longer attached.")
            }
            cameraSources.append((role, device, source["selectedMode"] as? [String: Any]))
          }
        }
        if secondEye != nil && cameraSources.count > 1 {
          try self.startMultiCamSources(cameraSources)
        } else if cameraSources.count == 2 {
          let eyeCamera = cameraSources[0]
          let sceneCamera = cameraSources[1]
          try self.startMultiCam(eye: eyeCamera.device, scene: sceneCamera.device, eyeMode: eyeCamera.mode, sceneMode: sceneCamera.mode)
        } else if let camera = cameraSources.first {
          try self.startSingleCamera(role: camera.role, device: camera.device, selectedMode: camera.mode)
        }
        promise.resolve(nil)
      } catch {
        self.close()
        promise.reject("CAMERA_PAIR_OPEN_FAILED", error.localizedDescription)
      }
    }
  }

  func attachPreview(role: String, view: CameraPreviewView) {
    withSourceState { previewViews[role] = view }
  }

  func detachPreview(role: String, view: CameraPreviewView) {
    let detached = withSourceState { () -> Bool in
      guard previewViews[role] === view else { return false }
      previewViews.removeValue(forKey: role)
      return true
    }
    if detached { view.clear() }
  }

  func close(reason: String = "camera-disconnected") {
    streamManager.stop()
    stopMjpegServer()
    recordingLock.lock()
    let sessionId = recordingSessionId
    recordingLock.unlock()
    stopRecording(reason: reason) { [weak self] artifacts in
      guard let self else { return }
      self.sessionQueue.async {
        self.session?.stopRunning()
        self.session = nil
        self.mjpegLock.lock()
        self.mjpegCaptureEnabled = false
        self.mjpegLock.unlock()
        self.outputs.removeAll()
        self.frameDelegates.removeAll()
        self.streamSessions.values.forEach { $0.invalidateAndCancel() }
        self.streamSessions.removeAll()
        self.streamDelegates.removeAll()
        self.players.values.forEach { $0.pause() }
        self.players.removeAll()
        self.playerOutputs.removeAll()
        self.streamURLs.removeAll()
        self.streamAttempts.removeAll()
        self.streamGeneration = self.streamGeneration.mapValues { $0 + 1 }
        let previews = self.withSourceState { Array(self.previewViews.values) }
        previews.forEach { $0.clear() }
        let previous = self.withSourceState { () -> [String: String] in
          let previous = self.sourceIds
          self.sourceIds.removeAll(); self.liveRoles.removeAll()
          return previous
        }
        self.backgroundPauseStartedAt = nil
        previous.forEach { role, id in
          self.emitState(role: role, sourceId: id, status: "disconnected")
        }
        AppleCaptureHost.shared.releaseEyeTracking()
        if let sessionId {
          self.emit([
            "type": "recording-stopped",
            "sessionId": sessionId,
            "reason": reason,
            "videos": artifacts,
          ])
        }
      }
    }
  }

  private func startMultiCamSources(_ sources: [(role: String, device: AVCaptureDevice, mode: [String: Any]?)]) throws {
    guard AVCaptureMultiCamSession.isMultiCamSupported else {
      throw CameraRuntimeError("This device cannot capture the selected cameras together.")
    }
    let discovery = AVCaptureDevice.DiscoverySession(deviceTypes: Array(Set(sources.map { $0.device.deviceType })), mediaType: .video, position: .unspecified)
    guard discovery.supportedMultiCamDeviceSets.contains(where: { set in
      sources.allSatisfy { source in set.contains { $0.uniqueID == source.device.uniqueID } }
    }) else { throw CameraRuntimeError("This device does not support the selected camera combination.") }
    closeSessionSynchronously()
    let nextSession = AVCaptureMultiCamSession()
    var sourceOutputs: [String: AVCaptureVideoDataOutput] = [:]
    nextSession.beginConfiguration()
    for source in sources {
      let format = try captureFormat(for: source.device, role: source.role, multiCam: true, selectedMode: source.mode)
      let fps = (source.mode?["fps"] as? NSNumber)?.doubleValue
      try setCaptureFormat(format, on: source.device, requestedFrameRate: fps)
      let input = try AVCaptureDeviceInput(device: source.device)
      guard nextSession.canAddInput(input) else { throw CameraRuntimeError("A selected camera could not be added to the capture session.") }
      nextSession.addInputWithNoConnections(input)
      let output = AVCaptureVideoDataOutput()
      output.alwaysDiscardsLateVideoFrames = true
      output.videoSettings = [kCVPixelBufferPixelFormatTypeKey as String: kCVPixelFormatType_420YpCbCr8BiPlanarFullRange]
      guard nextSession.canAddOutput(output) else { throw CameraRuntimeError("A selected camera output could not be added.") }
      nextSession.addOutputWithNoConnections(output)
      guard let port = input.ports.first(where: { $0.mediaType == .video }) else { throw CameraRuntimeError("A selected camera did not expose a video stream.") }
      let connection = AVCaptureConnection(inputPorts: [port], output: output)
      guard nextSession.canAddConnection(connection) else { throw CameraRuntimeError("The selected camera combination cannot share a capture session.") }
      nextSession.addConnection(connection)
      let role = source.role
      let delegate = CameraFrameDelegate { [weak self] sampleBuffer in self?.receive(sampleBuffer, role: role) }
      output.setSampleBufferDelegate(delegate, queue: frameQueue)
      sourceOutputs[role] = output
      frameDelegates[role] = delegate
      setPlannedSourceDimensions(role, format: format, framesPerSecond: fps)
    }
    nextSession.commitConfiguration()
    guard nextSession.hardwareCost <= 1 else { throw CameraRuntimeError("The selected camera resolutions cannot run together. Choose lower resolutions.") }
    session = nextSession
    outputs = sourceOutputs
    nextSession.startRunning()
  }

  private func startMultiCam(eye: AVCaptureDevice, scene: AVCaptureDevice, eyeMode: [String: Any]?, sceneMode: [String: Any]?) throws {
    closeSessionSynchronously()
    let nextSession = AVCaptureMultiCamSession()
    let eyeFormat = try captureFormat(for: eye, role: "eye", multiCam: true, selectedMode: eyeMode)
    let sceneFormats = try sceneMode.map {
      [try captureFormat(for: scene, role: "scene", multiCam: true, selectedMode: $0)]
    } ?? captureFormats(for: scene, multiCam: true)
    guard let initialSceneFormat = sceneFormats.first else {
      throw CameraRuntimeError("The selected scene camera has no format that supports multi-camera capture.")
    }
    let eyeFps = (eyeMode?["fps"] as? NSNumber)?.doubleValue
    let sceneFps = (sceneMode?["fps"] as? NSNumber)?.doubleValue
    try setCaptureFormat(eyeFormat, on: eye, requestedFrameRate: eyeFps)
    try setCaptureFormat(initialSceneFormat, on: scene, requestedFrameRate: sceneFps)
    nextSession.beginConfiguration()

    let sourceDevices = [("eye", eye), ("scene", scene)]
    var sourceOutputs: [String: AVCaptureVideoDataOutput] = [:]
    for (role, device) in sourceDevices {
      let input = try AVCaptureDeviceInput(device: device)
      guard nextSession.canAddInput(input) else {
        throw CameraRuntimeError("The selected camera could not be added to the capture session.")
      }
      nextSession.addInputWithNoConnections(input)

      let output = AVCaptureVideoDataOutput()
      output.alwaysDiscardsLateVideoFrames = true
      output.videoSettings = [
        kCVPixelBufferPixelFormatTypeKey as String: kCVPixelFormatType_420YpCbCr8BiPlanarFullRange,
      ]
      guard nextSession.canAddOutput(output) else {
        throw CameraRuntimeError("The selected camera output could not be added.")
      }
      nextSession.addOutputWithNoConnections(output)
      guard let port = input.ports.first(where: { $0.mediaType == .video }) else {
        throw CameraRuntimeError("The selected camera did not expose a video stream.")
      }
      let connection = AVCaptureConnection(inputPorts: [port], output: output)
      guard nextSession.canAddConnection(connection) else {
        throw CameraRuntimeError("The selected camera pair cannot share a capture session.")
      }
      nextSession.addConnection(connection)
      let frameDelegate = CameraFrameDelegate { [weak self] sampleBuffer in
        self?.receive(sampleBuffer, role: role)
      }
      output.setSampleBufferDelegate(frameDelegate, queue: frameQueue)
      sourceOutputs[role] = output
      frameDelegates[role] = frameDelegate
    }

    nextSession.commitConfiguration()
    if nextSession.hardwareCost > 1 {
      for format in sceneFormats.dropFirst() {
        try setCaptureFormat(format, on: scene)
        nextSession.beginConfiguration()
        nextSession.commitConfiguration()
        if nextSession.hardwareCost <= 1 { break }
      }
      guard nextSession.hardwareCost <= 1 else {
        throw CameraRuntimeError("The selected camera resolutions cannot run together. Choose a lower resolution or Automatic.")
      }
    }
    setPlannedSourceDimensions("eye", format: eyeFormat, framesPerSecond: eyeFps)
    setPlannedSourceDimensions("scene", format: scene.activeFormat, framesPerSecond: sceneFps)
    session = nextSession
    outputs = sourceOutputs
    nextSession.startRunning()
  }

  private func startSingleCamera(
    role: String,
    device: AVCaptureDevice,
    selectedMode: [String: Any]? = nil,
    streaming: Bool = false
  ) throws {
    closeSessionSynchronously()
    mjpegLock.lock()
    mjpegCaptureEnabled = streaming
    mjpegLock.unlock()
    let nextSession = AVCaptureSession()
    nextSession.beginConfiguration()
    nextSession.sessionPreset = .inputPriority
    let selectedFormat = try captureFormat(for: device, role: role, multiCam: false, selectedMode: selectedMode)
    try setCaptureFormat(selectedFormat, on: device, requestedFrameRate: (selectedMode?["fps"] as? NSNumber)?.doubleValue)
    let input = try AVCaptureDeviceInput(device: device)
    guard nextSession.canAddInput(input) else {
      throw CameraRuntimeError("The selected camera could not be added to the capture session.")
    }
    nextSession.addInput(input)
    let output = AVCaptureVideoDataOutput()
    output.alwaysDiscardsLateVideoFrames = true
    output.videoSettings = [
      kCVPixelBufferPixelFormatTypeKey as String: kCVPixelFormatType_420YpCbCr8BiPlanarFullRange,
    ]
    guard nextSession.canAddOutput(output) else {
      throw CameraRuntimeError("The selected camera output could not be added.")
    }
    nextSession.addOutput(output)
    let frameDelegate = CameraFrameDelegate { [weak self] sampleBuffer in
      self?.receive(sampleBuffer, role: role)
    }
    output.setSampleBufferDelegate(frameDelegate, queue: frameQueue)
    nextSession.commitConfiguration()
    session = nextSession
    outputs = [role: output]
    frameDelegates = [role: frameDelegate]
    setPlannedSourceDimensions(role, format: selectedFormat, framesPerSecond: (selectedMode?["fps"] as? NSNumber)?.doubleValue)
    nextSession.startRunning()
  }

  private func captureFormats(for device: AVCaptureDevice, multiCam: Bool) throws -> [AVCaptureDevice.Format] {
    let formats = device.formats.filter { !multiCam || $0.isMultiCamSupported }
    guard !formats.isEmpty else {
      throw CameraRuntimeError("The selected camera does not expose a usable capture format.")
    }
    return formats.sorted { left, right in
      let leftFrameRate = maximumFrameRate(of: left)
      let rightFrameRate = maximumFrameRate(of: right)
      if leftFrameRate != rightFrameRate { return leftFrameRate > rightFrameRate }
      let leftSize = dimensions(of: left)
      let rightSize = dimensions(of: right)
      let leftArea = leftSize.width * leftSize.height
      let rightArea = rightSize.width * rightSize.height
      if leftArea != rightArea { return leftArea > rightArea }
      return false
    }
  }

  private func captureFormat(
    for device: AVCaptureDevice,
    role: String,
    multiCam: Bool,
    selectedMode: [String: Any]? = nil
  ) throws -> AVCaptureDevice.Format {
    let formats = try captureFormats(for: device, multiCam: multiCam)
    if let selectedMode,
      let width = selectedMode["width"] as? Int,
      let height = selectedMode["height"] as? Int,
      let fps = (selectedMode["fps"] as? NSNumber)?.doubleValue,
      let match = formats.first(where: { format in
        let size = dimensions(of: format)
        return size.width == width && size.height == height && format.videoSupportedFrameRateRanges.contains {
          fps >= $0.minFrameRate && fps <= $0.maxFrameRate
        }
      }) {
      return match
    }
    if selectedMode != nil {
      throw CameraRuntimeError("The selected \(role) camera resolution is unavailable in this configuration. Choose another resolution or Automatic.")
    }
    if role == "scene" { return formats[0] }
    return formats.min { left, right in
      let leftSize = dimensions(of: left)
      let rightSize = dimensions(of: right)
      let leftDistance = abs(leftSize.width - 640) + abs(leftSize.height - 480)
      let rightDistance = abs(rightSize.width - 640) + abs(rightSize.height - 480)
      if leftDistance != rightDistance { return leftDistance < rightDistance }
      return maximumFrameRate(of: left) > maximumFrameRate(of: right)
    } ?? formats[0]
  }

  private func setCaptureFormat(_ format: AVCaptureDevice.Format, on device: AVCaptureDevice, requestedFrameRate: Double? = nil) throws {
    try device.lockForConfiguration()
    defer { device.unlockForConfiguration() }
    device.activeFormat = format
    let ranges = format.videoSupportedFrameRateRanges
    let requested = requestedFrameRate
    let range = ranges.first { range in
      guard let requested else { return false }
      return requested >= range.minFrameRate && requested <= range.maxFrameRate
    } ?? ranges.max { $0.maxFrameRate < $1.maxFrameRate }
    let frameRate = requested.flatMap { rate in
      guard let range, rate >= range.minFrameRate && rate <= range.maxFrameRate else { return nil }
      return min(max(rate, range.minFrameRate), range.maxFrameRate)
    } ?? range?.maxFrameRate ?? 30
    let duration = CMTimeMakeWithSeconds(1.0 / max(0.000001, frameRate), preferredTimescale: 1_000_000)
    device.activeVideoMinFrameDuration = duration
    device.activeVideoMaxFrameDuration = duration
  }

  private func maximumFrameRate(of format: AVCaptureDevice.Format) -> Double {
    format.videoSupportedFrameRateRanges.map(\.maxFrameRate).max() ?? 30
  }

  private func dimensions(of format: AVCaptureDevice.Format) -> (width: Int, height: Int) {
    let dimensions = CMVideoFormatDescriptionGetDimensions(format.formatDescription)
    return (Int(dimensions.width), Int(dimensions.height))
  }

  private func setPlannedSourceDimensions(_ role: String, format: AVCaptureDevice.Format, framesPerSecond: Double? = nil) {
    let size = dimensions(of: format)
    recordingLock.lock()
    sourceDimensions[role] = size
    sourceFrameRates[role] = max(1, Int((framesPerSecond ?? maximumFrameRate(of: format)).rounded()))
    recordingLock.unlock()
  }

  private func startStream(role: String, url: URL) {
    streamURLs[role] = url
    streamAttempts[role] = 0
    recordingLock.lock()
    sourceFrameRates[role] = 60
    recordingLock.unlock()
    let generation = (streamGeneration[role] ?? 0) + 1
    streamGeneration[role] = generation
    beginStream(role: role, url: url, generation: generation)
  }

  private func beginStream(role: String, url: URL, generation: Int) {
    lastStreamFrameAt[role] = ProcessInfo.processInfo.systemUptime
    checkStreamFreshness(role: role, generation: generation)
    let delegate = MjpegStreamDelegate(
      onFrame: { [weak self] data in
        guard let self else { return }
        self.preview(for: role)?.displayJPEG(data)
        if let pixelBuffer = self.pixelBuffer(fromJPEG: data) {
          self.receive(pixelBuffer, role: role, timestampNs: Int64(ProcessInfo.processInfo.systemUptime * 1_000_000_000))
        }
        self.sessionQueue.async { self.markLive(role: role, generation: generation) }
      },
      onVideo: { [weak self] in
        guard let self else { return }
        self.sessionQueue.async { self.startVideo(role: role, url: url, generation: generation) }
      },
      onFailure: { [weak self] message in
        guard let self else { return }
        self.sessionQueue.async { self.retryStream(role: role, message: message, generation: generation) }
      }
    )
    streamDelegates[role] = delegate
    let configuration = URLSessionConfiguration.ephemeral
    configuration.timeoutIntervalForRequest = 15
    configuration.timeoutIntervalForResource = 30
    let streamSession = URLSession(configuration: configuration, delegate: delegate, delegateQueue: nil)
    streamSessions[role] = streamSession
    streamSession.dataTask(with: url).resume()
  }

  private func startVideo(role: String, url: URL, generation: Int) {
    guard streamGeneration[role] == generation else { return }
    let item = AVPlayerItem(url: url)
    let output = AVPlayerItemVideoOutput(pixelBufferAttributes: [
      kCVPixelBufferPixelFormatTypeKey as String: kCVPixelFormatType_32BGRA,
    ])
    item.add(output)
    let player = AVPlayer(playerItem: item)
    players[role] = player
    playerOutputs[role] = output
    preview(for: role)?.display(player: player)
    player.play()
    checkVideoFrame(role: role, generation: generation)
  }

  private func checkVideoFrame(role: String, generation: Int) {
    guard streamGeneration[role] == generation, let player = players[role], let output = playerOutputs[role] else { return }
    let itemTime = output.itemTime(forHostTime: ProcessInfo.processInfo.systemUptime)
    if output.hasNewPixelBuffer(forItemTime: itemTime) {
      if let pixelBuffer = output.copyPixelBuffer(forItemTime: itemTime, itemTimeForDisplay: nil) {
        receive(pixelBuffer, role: role, timestampNs: Int64(ProcessInfo.processInfo.systemUptime * 1_000_000_000))
      }
      markLive(role: role, generation: generation)
    }
    DispatchQueue.main.asyncAfter(deadline: .now() + (1.0 / 60.0)) { [weak self] in
      self?.sessionQueue.async { self?.checkVideoFrame(role: role, generation: generation) }
    }
    if player.currentItem?.status == .failed {
      retryStream(role: role, message: "Apple could not decode this video stream. Use an HTTP(S) MJPEG or supported video URL.", generation: generation)
    }
  }

  private func markLive(role: String, generation: Int) {
    guard streamGeneration[role] == generation else { return }
    lastStreamFrameAt[role] = ProcessInfo.processInfo.systemUptime
    guard let sourceId = markRoleLive(role) else { return }
    streamAttempts[role] = 0
    emitState(role: role, sourceId: sourceId, status: "live")
  }

  private func retryStream(role: String, message: String, generation: Int) {
    guard streamGeneration[role] == generation, let url = streamURLs[role] else { return }
    let sourceId = withSourceState { () -> String? in liveRoles.remove(role); return sourceIds[role] }
    let attempt = (streamAttempts[role] ?? 0) + 1
    streamAttempts[role] = attempt
    if let sourceId { emitState(role: role, sourceId: sourceId, status: attempt > 5 ? "stalled" : "reconnecting") }
    emit([
      "type": "error",
      "role": role,
      "sourceId": sourceId ?? "",
      "code": "STREAM_RETRY",
      "message": message,
      "recoverable": true,
    ])
    streamSessions.removeValue(forKey: role)?.invalidateAndCancel()
    players.removeValue(forKey: role)?.pause()
    playerOutputs.removeValue(forKey: role)
    guard attempt <= 5 else { return }
    let delay = min(8.0, 0.5 * pow(2.0, Double(attempt - 1)))
    sessionQueue.asyncAfter(deadline: .now() + delay) { [weak self] in
      guard let self, self.streamGeneration[role] == generation else { return }
      self.beginStream(role: role, url: url, generation: generation)
    }
  }

  private func checkStreamFreshness(role: String, generation: Int) {
    sessionQueue.asyncAfter(deadline: .now() + 2.5) { [weak self] in
      guard let self, self.streamGeneration[role] == generation else { return }
      let lastFrame = self.lastStreamFrameAt[role] ?? 0
      if ProcessInfo.processInfo.systemUptime - lastFrame > 2.5 {
        self.retryStream(role: role, message: "The stream stopped sending fresh frames. Check the camera and network.", generation: generation)
      } else {
        self.checkStreamFreshness(role: role, generation: generation)
      }
    }
  }

  private func validStreamURL(_ value: String?) -> URL? {
    guard let value, let components = URLComponents(string: value.trimmingCharacters(in: .whitespacesAndNewlines)),
      ["http", "https"].contains(components.scheme?.lowercased() ?? ""),
      components.host?.isEmpty == false,
      components.user == nil, components.password == nil else { return nil }
    return components.url
  }

  private func receive(_ sampleBuffer: CMSampleBuffer, role: String) {
    preview(for: role)?.display(sampleBuffer)
    guard let pixelBuffer = CMSampleBufferGetImageBuffer(sampleBuffer) else { return }
    receive(pixelBuffer, role: role, timestampNs: Int64(ProcessInfo.processInfo.systemUptime * 1_000_000_000))
  }

  private func receive(_ pixelBuffer: CVPixelBuffer, role: String, timestampNs: Int64) {
    mjpegLock.lock()
    let streamingEnabled = mjpegCaptureEnabled
    let server = mjpegServer
    mjpegLock.unlock()
    recordingLock.lock()
    sourceDimensions[role] = (CVPixelBufferGetWidth(pixelBuffer), CVPixelBufferGetHeight(pixelBuffer))
    recordingLock.unlock()
    if role == "scene" {
      snapshotLock.lock()
      latestScenePixelBuffer = pixelBuffer
      latestSceneNs = timestampNs
      snapshotLock.unlock()
      if let server,
        let jpeg = try? imageContext.jpegRepresentation(
          of: CIImage(cvPixelBuffer: pixelBuffer),
          colorSpace: CGColorSpaceCreateDeviceRGB(),
          options: [:]
        ) {
        server.publish(jpeg)
      }
    }
    appendVideoFrame(pixelBuffer, role: role, timestampNs: timestampNs)
    if role == "eye" || role == "eye2" {
      emitEyeFrame(pixelBuffer, role: role, timestampNs: timestampNs)
    } else if !streamingEnabled {
      emitSceneObservation(pixelBuffer, timestampNs: timestampNs)
    }
    guard let sourceId = markRoleLive(role) else { return }
    recordingLock.lock()
    let size = sourceDimensions[role] ?? (width: 0, height: 0)
    let fps = sourceFrameRates[role] ?? 0
    recordingLock.unlock()
    emitState(role: role, sourceId: sourceId, status: "live", width: size.width, height: size.height, fps: fps)
  }

  private func emitEyeFrame(_ pixelBuffer: CVPixelBuffer, role: String, timestampNs: Int64) {
    eyeFrameLock.lock()
    guard timestampNs - (lastEyeFrameAtNs[role] ?? 0) >= 41_666_667 else { eyeFrameLock.unlock(); return }
    lastEyeFrameAtNs[role] = timestampNs
    nextEyeFrameId += 1
    let frameId = nextEyeFrameId
    eyeFrameLock.unlock()
    let input = CIImage(cvPixelBuffer: pixelBuffer)
    let width = CVPixelBufferGetWidth(pixelBuffer)
    let height = CVPixelBufferGetHeight(pixelBuffer)
    let targetWidth = 640
    let targetHeight = 480
    let resized = input.transformed(by: CGAffineTransform(
      scaleX: CGFloat(targetWidth) / CGFloat(width),
      y: CGFloat(targetHeight) / CGFloat(height)
    ))
    let bounds = CGRect(x: 0, y: 0, width: CGFloat(targetWidth), height: CGFloat(targetHeight))
    guard let image = imageContext.createCGImage(resized, from: bounds),
      let jpeg = UIImage(cgImage: image).jpegData(compressionQuality: 0.92) else {
      return
    }
    emit([
      "type": "eye-frame",
      "role": role,
      "frameId": frameId,
      "timestampNs": timestampNs,
      "width": targetWidth,
      "height": targetHeight,
      "jpegBase64": jpeg.base64EncodedString(),
    ])
  }

  private func emitSceneObservation(_ pixelBuffer: CVPixelBuffer, timestampNs: Int64) {
    let now = ProcessInfo.processInfo.systemUptime
    guard now - lastSceneObservationAt >= 0.05 else { return }
    lastSceneObservationAt = now
    emit([
      "type": "scene-observation",
      "observation": [
        "frameId": timestampNs,
        "timestampNs": timestampNs,
        "width": CVPixelBufferGetWidth(pixelBuffer),
        "height": CVPixelBufferGetHeight(pixelBuffer),
        "hands": [] as [Any],
        "marker": NSNull(),
      ],
    ])
  }

  func startRecording(sessionId: String, metadataJson: String) throws -> [String: Any] {
    let activeRoles = withSourceState { Set(sourceIds.keys) }
    guard activeRoles.contains("eye") && activeRoles.contains("scene") else { throw CameraRuntimeError("Connect both camera sources before recording.") }
    recordingLock.lock()
    defer { recordingLock.unlock() }
    guard videoRecorders.isEmpty && !recordingFinalizing else { throw CameraRuntimeError("A camera recording is already active or finishing.") }
    recordingAutomaticStop = false
    let safeId = String(sessionId.replacingOccurrences(of: "[^A-Za-z0-9._-]", with: "_", options: .regularExpression).prefix(80))
    let directory = FileManager.default.urls(for: .documentDirectory, in: .userDomainMask)[0].appendingPathComponent("recordings", isDirectory: true)
    try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)
    try AppleCaptureHost.shared.beginEyeRecording(sessionId: safeId)
    var created: [String: AppleVideoRecorder] = [:]
    var startedAtWallMs: Double = 0
    do {
      try recordingSessionStore.begin(sessionId: safeId, metadataJson: metadataJson)
      for role in activeRoles.sorted() {
        let captureSize = sourceDimensions[role] ?? (width: 640, height: 480)
        let size = role == "scene" ? captureSize : (width: 640, height: 480)
        let framesPerSecond = sourceFrameRates[role] ?? 30
        let bitRate = recordingBitRate(width: size.width, height: size.height, framesPerSecond: framesPerSecond)
        created[role] = try AppleVideoRecorder(
          url: directory.appendingPathComponent("\(safeId)-\(role).mp4"),
          width: size.width,
          height: size.height,
          framesPerSecond: framesPerSecond,
          bitRate: bitRate,
          onFailure: { [weak self] error in self?.stopRecordingAutomatically(sessionId: safeId, reason: "encoder-error", message: error.localizedDescription) }
        )
      }
      recordingStartedAtNs = Int64(ProcessInfo.processInfo.systemUptime * 1_000_000_000)
      startedAtWallMs = Date().timeIntervalSince1970 * 1_000
      try recordingSessionStore.updateMetadata(
        sessionId: safeId,
        metadataJson: try encodeMetadataJson(["recordingStartedAtNs": recordingStartedAtNs, "recordingStartedAtWallMs": startedAtWallMs])
      )
    } catch {
      created.values.forEach { recorder in recorder.finish { _ in } }
      AppleCaptureHost.shared.finishEyeRecording()
      try? recordingSessionStore.finish(
        sessionId: safeId,
        finalMetadataJson: try encodeMetadataJson(["stoppedAt": Date().timeIntervalSince1970 * 1_000, "truncated": true])
      )
      throw error
    }
    videoRecorders = created
    recordingSessionId = safeId
    return ["sessionId": safeId, "startedAtNs": recordingStartedAtNs, "startedAtWallMs": startedAtWallMs, "mimeType": "video/mp4"]
  }

  func appendRecordingBatch(sessionId: String, batchJson: String) throws {
    try recordingSessionStore.append(sessionId: sessionId, batchJson: batchJson)
  }

  func loadRecordingSession(sessionId: String) throws -> String? {
    try recordingSessionStore.load(sessionId: sessionId)
  }

  func stopRecording(reason: String, completion: @escaping ([[String: Any]]) -> Void) {
    recordingLock.lock()
    if recordingFinalizing {
      recordingStopWaiters.append(completion)
      recordingLock.unlock()
      return
    }
    let recorders = videoRecorders
    guard !recorders.isEmpty else { recordingLock.unlock(); completion([]); return }
    recordingFinalizing = true
    recordingAutomaticStop = true
    recordingStopWaiters = [completion]
    videoRecorders.removeAll()
    let sessionId = recordingSessionId
    recordingSessionId = nil
    recordingLock.unlock()
    AppleCaptureHost.shared.finishEyeRecording()
    let group = DispatchGroup()
    let resultLock = NSLock()
    var artifacts: [[String: Any]] = []
    var failures: [String] = []
    for (role, recorder) in recorders {
      group.enter()
      recorder.finish { result in
        if case .success(let url) = result,
          let attributes = try? FileManager.default.attributesOfItem(atPath: url.path),
          let size = attributes[.size] as? NSNumber, size.int64Value > 0 {
          var artifact: [String: Any] = ["role": role, "uri": url.absoluteString, "mimeType": "video/mp4", "sizeBytes": size.int64Value, "reason": reason]
          if let timestamp = recorder.firstFrameTimestampNs { artifact["firstFrameTimestampNs"] = timestamp; artifact["timebase"] = "ios-system-uptime-ns" }
          resultLock.lock(); artifacts.append(artifact); resultLock.unlock()
        } else {
          let message: String
          if case .failure(let error) = result { message = error.localizedDescription } else { message = "No video was written." }
          resultLock.lock(); failures.append("\(role): \(message)"); resultLock.unlock()
        }
        group.leave()
      }
    }
    group.notify(queue: sessionQueue) {
      if let sessionId {
        if let metadata = try? self.encodeMetadataJson([
          "stoppedAt": Date().timeIntervalSince1970 * 1_000,
          "videos": artifacts,
          "truncated": reason != "user" || !failures.isEmpty,
        ]) {
          try? self.recordingSessionStore.finish(sessionId: sessionId, finalMetadataJson: metadata)
        }
      }
      if !failures.isEmpty {
        self.emit(["type": "error", "code": "VIDEO_FINALIZE_FAILED", "message": failures.joined(separator: "; "), "recoverable": true])
      }
      self.recordingLock.lock()
      self.recordingFinalizing = false
      let waiters = self.recordingStopWaiters
      self.recordingStopWaiters.removeAll()
      self.recordingLock.unlock()
      waiters.forEach { $0(artifacts) }
    }
  }

  private func stopRecordingAutomatically(sessionId: String, reason: String, message: String? = nil) {
    recordingLock.lock()
    guard recordingSessionId == sessionId && !recordingAutomaticStop && !recordingFinalizing else { recordingLock.unlock(); return }
    recordingAutomaticStop = true
    recordingLock.unlock()
    stopRecording(reason: reason) { [weak self] artifacts in
      var event: [String: Any] = ["type": "recording-stopped", "sessionId": sessionId, "reason": reason, "videos": artifacts]
      if let message { event["message"] = message }
      self?.emit(event)
    }
  }

  private func encodeMetadataJson(_ value: [String: Any]) throws -> String {
    let data = try JSONSerialization.data(withJSONObject: value, options: [.sortedKeys])
    guard let text = String(data: data, encoding: .utf8) else { throw CameraRuntimeError("Could not encode recording metadata.") }
    return text
  }

  private func appendVideoFrame(_ buffer: CVPixelBuffer, role: String, timestampNs: Int64) {
    recordingLock.lock()
    let recorder = videoRecorders[role]
    let startedAt = recordingStartedAtNs
    let sessionId = recordingSessionId
    recordingLock.unlock()
    guard let recorder else { return }
    let fileSize = (try? FileManager.default.attributesOfItem(atPath: recorder.url.path)[.size] as? NSNumber)?.int64Value ?? 0
    if timestampNs - startedAt >= 600_000_000_000 || fileSize >= 64 * 1024 * 1024 {
      if let sessionId { stopRecordingAutomatically(sessionId: sessionId, reason: "limit") }
      return
    }
    recorder.append(buffer, timestampNs: timestampNs)
  }

  private func recordingBitRate(width: Int, height: Int, framesPerSecond: Int) -> Int {
    min(20_000_000, max(650_000, width * height * framesPerSecond / 8))
  }

  private func pixelBuffer(fromJPEG data: Data) -> CVPixelBuffer? {
    guard let image = CIImage(data: data) else { return nil }
    let width = max(1, Int(image.extent.width))
    let height = max(1, Int(image.extent.height))
    var buffer: CVPixelBuffer?
    let attributes: [String: Any] = [
      kCVPixelBufferPixelFormatTypeKey as String: kCVPixelFormatType_32BGRA,
      kCVPixelBufferWidthKey as String: width,
      kCVPixelBufferHeightKey as String: height,
      kCVPixelBufferCGImageCompatibilityKey as String: true,
      kCVPixelBufferCGBitmapContextCompatibilityKey as String: true,
    ]
    guard CVPixelBufferCreate(kCFAllocatorDefault, width, height, kCVPixelFormatType_32BGRA, attributes as CFDictionary, &buffer) == kCVReturnSuccess,
      let buffer else { return nil }
    imageContext.render(image, to: buffer, bounds: CGRect(x: 0, y: 0, width: width, height: height), colorSpace: CGColorSpaceCreateDeviceRGB())
    return buffer
  }

  private func closeSessionSynchronously() {
    session?.stopRunning()
    session = nil
    mjpegLock.lock()
    mjpegCaptureEnabled = false
    mjpegLock.unlock()
    outputs.removeAll()
    frameDelegates.removeAll()
    recordingLock.lock()
    sourceDimensions.removeAll()
    sourceFrameRates.removeAll()
    recordingLock.unlock()
  }

  private func device(for sourceId: String) -> AVCaptureDevice? {
    guard sourceId.hasPrefix("av:") else { return nil }
    let uniqueId = String(sourceId.dropFirst(3))
    return withSourceState { devices[uniqueId] }
  }

  private func emitState(role: String, sourceId: String, status: String, width: Int? = nil, height: Int? = nil, fps: Int? = nil) {
    var event: [String: Any] = [
      "type": "source-state",
      "role": role,
      "sourceId": sourceId,
      "status": status,
    ]
    if let width { event["width"] = width }
    if let height { event["height"] = height }
    if let fps { event["fps"] = fps }
    emit(event)
  }

  private func unsupported(_ reason: String) -> [String: Any] {
    ["supported": false, "reason": reason]
  }
}

private final class MjpegStreamDelegate: NSObject, URLSessionDataDelegate {
  private let onFrame: (Data) -> Void
  private let onVideo: () -> Void
  private let onFailure: (String) -> Void
  private var buffer = Data()
  private var isMjpeg = false
  private var isVideo = false
  private var finished = false

  init(onFrame: @escaping (Data) -> Void, onVideo: @escaping () -> Void, onFailure: @escaping (String) -> Void) {
    self.onFrame = onFrame
    self.onVideo = onVideo
    self.onFailure = onFailure
  }

  func urlSession(
    _ session: URLSession,
    dataTask: URLSessionDataTask,
    didReceive response: URLResponse,
    completionHandler: @escaping (URLSession.ResponseDisposition) -> Void
  ) {
    guard let response = response as? HTTPURLResponse else {
      completionHandler(.cancel)
      fail("The stream returned an invalid HTTP response.")
      return
    }
    guard (200..<300).contains(response.statusCode) else {
      completionHandler(.cancel)
      fail("The stream returned HTTP \(response.statusCode). Check the URL and local network.")
      return
    }
    let contentType = response.value(forHTTPHeaderField: "Content-Type")?.lowercased() ?? ""
    if contentType.contains("multipart/x-mixed-replace") {
      isMjpeg = true
      completionHandler(.allow)
    } else {
      isVideo = true
      completionHandler(.cancel)
      onVideo()
    }
  }

  func urlSession(_ session: URLSession, dataTask: URLSessionDataTask, didReceive data: Data) {
    guard isMjpeg, !finished else { return }
    buffer.append(data)
    guard buffer.count <= 4 * 1024 * 1024 else {
      dataTask.cancel()
      fail("The MJPEG stream returned an oversized frame or malformed response.")
      return
    }
    let startMarker = Data([0xFF, 0xD8])
    let endMarker = Data([0xFF, 0xD9])
    while let start = buffer.range(of: startMarker) {
      if start.lowerBound > buffer.startIndex {
        buffer.removeSubrange(buffer.startIndex..<start.lowerBound)
      }
      guard let end = buffer.range(of: endMarker) else { break }
      let frame = buffer.subdata(in: buffer.startIndex..<end.upperBound)
      buffer.removeSubrange(buffer.startIndex..<end.upperBound)
      onFrame(frame)
    }
    if buffer.range(of: startMarker) == nil, buffer.count > 2 {
      buffer.removeSubrange(buffer.startIndex..<(buffer.endIndex - 1))
    }
  }

  func urlSession(_ session: URLSession, task: URLSessionTask, didCompleteWithError error: Error?) {
    guard !finished, !isVideo else { return }
    if let error, (error as NSError).code == NSURLErrorCancelled { return }
    fail(error?.localizedDescription ?? "The MJPEG stream ended.")
  }

  private func fail(_ message: String) {
    guard !finished else { return }
    finished = true
    onFailure(message)
  }
}

private final class CameraFrameDelegate: NSObject, AVCaptureVideoDataOutputSampleBufferDelegate {
  private let onFrame: (CMSampleBuffer) -> Void

  init(onFrame: @escaping (CMSampleBuffer) -> Void) {
    self.onFrame = onFrame
  }

  func captureOutput(
    _ output: AVCaptureOutput,
    didOutput sampleBuffer: CMSampleBuffer,
    from connection: AVCaptureConnection
  ) {
    onFrame(sampleBuffer)
  }
}

struct CameraRuntimeError: LocalizedError {
  let message: String

  init(_ message: String) {
    self.message = message
  }

  var errorDescription: String? { message }
}
