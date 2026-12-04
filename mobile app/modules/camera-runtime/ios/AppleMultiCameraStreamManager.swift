import AVFoundation
import CoreImage
import ImageIO
import Foundation
import UIKit

private final class AppleFirstFrameGate {
  let semaphore = DispatchSemaphore(value: 0)
  private let lock = NSLock()
  private var signaled = false

  func signalOnce() {
    lock.lock()
    guard !signaled else { lock.unlock(); return }
    signaled = true
    lock.unlock()
    semaphore.signal()
  }
}

private struct AppleStreamSelection {
  let sourceId: String
  let label: String
  let requestedMode: [String: Any]
  let availableModes: [[String: Any]]
  let width: Int
  let height: Int
  let fps: Double
}

private struct AppleStreamTransform {
  let rotation: Int
  let flipX: Bool
  let flipY: Bool
  var values: [String: Any] { ["rotation": rotation, "flipX": flipX, "flipY": flipY] }
}

private final class AppleStreamFrameDelegate: NSObject, AVCaptureVideoDataOutputSampleBufferDelegate {
  private let context = CIContext(options: [.cacheIntermediates: false])
  private let lock = NSLock()
  private var transform = AppleStreamTransform(rotation: 0, flipX: false, flipY: false)
  private let onFrame: (Data, CIImage) -> Void

  init(onFrame: @escaping (Data, CIImage) -> Void) { self.onFrame = onFrame }

  func setTransform(_ value: AppleStreamTransform) {
    lock.lock(); transform = value; lock.unlock()
  }

  func captureOutput(_ output: AVCaptureOutput, didOutput sampleBuffer: CMSampleBuffer, from connection: AVCaptureConnection) {
    guard let pixelBuffer = CMSampleBufferGetImageBuffer(sampleBuffer) else { return }
    lock.lock(); let value = transform; lock.unlock()
    var image = CIImage(cvPixelBuffer: pixelBuffer)
    if value.flipX { image = image.oriented(.upMirrored) }
    if value.flipY { image = image.oriented(.downMirrored) }
    switch value.rotation {
    case 90: image = image.oriented(.right)
    case 180: image = image.oriented(.down)
    case 270: image = image.oriented(.left)
    default: break
    }
    guard let jpeg = try? context.jpegRepresentation(of: image, colorSpace: CGColorSpaceCreateDeviceRGB(), options: [:]) else { return }
    onFrame(jpeg, image)
  }
}

/// Owns iOS creator streams and keeps a single capture session for the selected camera set.
final class AppleMultiCameraStreamManager {
  private struct ActiveSource {
    let selection: AppleStreamSelection
    let device: AVCaptureDevice
    let input: AVCaptureDeviceInput
    let output: AVCaptureVideoDataOutput
    let connection: AVCaptureConnection?
    let delegate: AppleStreamFrameDelegate
    let firstFrame: AppleFirstFrameGate
  }

  private let queue = DispatchQueue(label: "com.gazecore.mjpeg-capture", qos: .userInitiated)
  private let emit: ([String: Any]) -> Void
  private var session: AVCaptureSession?
  private var server: MjpegServer?
  private var activeSources: [String: ActiveSource] = [:]
  private let recorderLock = NSLock()
  private var recorders: [String: AppleVideoRecorder] = [:]
  private var finishingRecordings = Set<String>()
  private let recordingFinalizations = DispatchGroup()
  private var pausedAt: TimeInterval?
  private var stopped = true
  private var stopping = false
  private var stopCompletions: [() -> Void] = []
  private var finishingURLs = Set<String>()
  private var awaitingResumeSources = Set<String>()
  private var deviceObserver: NSObjectProtocol?
  private var sessionObservers: [NSObjectProtocol] = []

  init(emit: @escaping ([String: Any]) -> Void) {
    self.emit = emit
    deviceObserver = NotificationCenter.default.addObserver(
      forName: AVCaptureDevice.wasDisconnectedNotification, object: nil, queue: nil
    ) { [weak self] notification in
      guard let device = notification.object as? AVCaptureDevice else { return }
      self?.queue.async { [weak self] in self?.handleDisconnectedDevice(device) }
    }
  }

  deinit {
    if let deviceObserver { NotificationCenter.default.removeObserver(deviceObserver) }
    sessionObservers.forEach { NotificationCenter.default.removeObserver($0) }
  }

  func start(selections input: [[String: Any]], completion: @escaping (Result<[[String: Any]], Error>) -> Void) {
    queue.async { [weak self] in
      guard let self else { return }
      guard self.stopped && !self.stopping else {
        completion(.failure(CameraRuntimeError("MJPEG streaming is already active or stopping.")))
        return
      }
      guard !input.isEmpty else {
        completion(.failure(CameraRuntimeError("Select at least one camera to stream.")))
        return
      }
      guard input.count <= 5 else {
        completion(.failure(CameraRuntimeError("Select no more than five cameras.")))
        return
      }
      do {
        try AppleCaptureHost.shared.claimMjpeg()
        let selections = try input.map(self.parseSelection)
        guard Set(selections.map(\.sourceId)).count == selections.count else {
          throw CameraRuntimeError("A camera is selected more than once.")
        }
        try self.open(selections, completion: completion)
      } catch {
        AppleCaptureHost.shared.releaseMjpeg()
        completion(.failure(error))
      }
    }
  }

  func stop(completion: (() -> Void)? = nil) {
    queue.async { [self] in
      if let completion { stopCompletions.append(completion) }
      guard !stopping else { return }
      recorderLock.lock()
      let sourceIds = Array(recorders.keys)
      recorderLock.unlock()
      if stopped && server == nil && sourceIds.isEmpty && finishingRecordings.isEmpty {
        let callbacks = stopCompletions
        stopCompletions.removeAll()
        callbacks.forEach { $0() }
        return
      }
      stopping = true
      stopped = true
      pausedAt = nil
      awaitingResumeSources.removeAll()
      removeSessionObservers()
      session?.stopRunning()
      session = nil
      activeSources.removeAll()
      let previousServer = server
      server = nil
      let group = DispatchGroup()
      for sourceId in sourceIds {
        finishRecording(sourceId: sourceId) { _ in }
      }
      group.enter()
      recordingFinalizations.notify(queue: queue) { group.leave() }
      if let previousServer {
        group.enter()
        previousServer.stop { group.leave() }
      }
      group.notify(queue: queue) { [self] in
        AppleCaptureHost.shared.releaseMjpeg()
        stopping = false
        let callbacks = stopCompletions
        stopCompletions.removeAll()
        callbacks.forEach { $0() }
      }
    }
  }

  func setTransform(sourceId: String, rotation: Int, flipX: Bool, flipY: Bool, completion: @escaping (Result<Void, Error>) -> Void) {
    queue.async { [self] in
      guard [0, 90, 180, 270].contains(rotation), !stopped, let active = activeSources[sourceId] else {
        completion(.failure(CameraRuntimeError("Start this camera stream before changing its orientation.")))
        return
      }
      let value = AppleStreamTransform(rotation: rotation, flipX: flipX, flipY: flipY)
      active.delegate.setTransform(value)
      let streams = (AppleCaptureHost.shared.snapshot()["streams"] as? [[String: Any]] ?? []).map { stream -> [String: Any] in
        guard stream["sourceId"] as? String == sourceId else { return stream }
        var next = stream; next["transform"] = value.values; return next
      }
      do { try AppleCaptureHost.shared.publishMjpegState(streams); completion(.success(())) }
      catch { completion(.failure(error)) }
    }
  }

  func startRecording(sourceId: String, completion: @escaping (Result<Void, Error>) -> Void) {
    queue.async { [self] in
      do {
        guard !stopped, server != nil, let active = activeSources[sourceId] else {
          throw CameraRuntimeError("Start this camera stream before recording it.")
        }
        recorderLock.lock()
        let alreadyRecording = recorders[sourceId] != nil
        recorderLock.unlock()
        guard !alreadyRecording && !finishingRecordings.contains(sourceId) else {
          throw CameraRuntimeError("This camera is already recording or finishing a recording.")
        }
        let directory = try recordingDirectory(create: true)
        let url = directory.appendingPathComponent(UUID().uuidString).appendingPathExtension("mp4")
        let selection = active.selection
        let rate = max(1, Int(selection.fps.rounded()))
        let bitRate = Int(min(20_000_000, max(650_000, Double(selection.width) * Double(selection.height) * selection.fps * 0.1)))
        let recorder: AppleVideoRecorder
        do {
          recorder = try AppleVideoRecorder(
            url: url, width: selection.width, height: selection.height, framesPerSecond: rate, bitRate: bitRate,
            onFailure: { [weak self] _ in
              self?.queue.async { [weak self] in
                self?.finishRecording(sourceId: sourceId) { _ in }
              }
            }
          )
        } catch {
          try? FileManager.default.removeItem(at: url)
          throw error
        }
        recorderLock.lock()
        recorders[sourceId] = recorder
        recorderLock.unlock()
        completion(.success(()))
      } catch {
        completion(.failure(error))
      }
    }
  }

  func stopRecording(sourceId: String, completion: @escaping (Result<[String: Any], Error>) -> Void) {
    queue.async { [self] in finishRecording(sourceId: sourceId, completion: completion) }
  }

  func listRecordings(completion: @escaping (Result<[String: Any], Error>) -> Void) {
    queue.async { [self] in
      do {
        let directory = try recordingDirectory(create: false)
        recorderLock.lock()
        let active = Array(recorders.keys)
        let activeURLs = Set(recorders.values.map { $0.url.standardizedFileURL.path })
        recorderLock.unlock()
        let unfinished = activeURLs.union(finishingURLs)
        var videos: [[String: Any]] = []
        if FileManager.default.fileExists(atPath: directory.path) {
          let files = try FileManager.default.contentsOfDirectory(at: directory, includingPropertiesForKeys: [.contentModificationDateKey])
          let recordings = files.filter { $0.pathExtension.lowercased() == "mp4" && !unfinished.contains($0.standardizedFileURL.path) }
            .sorted { ((try? $0.resourceValues(forKeys: [.contentModificationDateKey]).contentModificationDate) ?? .distantPast) >
              ((try? $1.resourceValues(forKeys: [.contentModificationDateKey]).contentModificationDate) ?? .distantPast) }
          for video in recordings {
            let metadata = video.deletingPathExtension().appendingPathExtension("json")
            let stored = (try? Data(contentsOf: metadata)).flatMap { try? JSONSerialization.jsonObject(with: $0) as? [String: Any] }
            let sourceId = stored?["sourceId"] as? String ?? "Recovered recording"
            guard var artifact = try? recordingArtifact(sourceId: sourceId, url: video),
              (artifact["sizeBytes"] as? Int ?? 0) > 0 else { continue }
            if stored == nil { artifact["recovered"] = true }
            videos.append(artifact)
          }
        }
        completion(.success(["activeSourceIds": active, "videos": videos]))
      } catch {
        completion(.failure(error))
      }
    }
  }

  private func appendRecording(sourceId: String, image: CIImage) {
    recorderLock.lock()
    let recorder = recorders[sourceId]
    recorderLock.unlock()
    guard let recorder else { return }
    let timestamp = Int64(ProcessInfo.processInfo.systemUptime * 1_000_000_000)
    recorder.append(image, timestampNs: timestamp)
  }

  // Called on queue; writer completion is delivered asynchronously back to queue.
  private func finishRecording(sourceId: String, completion: @escaping (Result<[String: Any], Error>) -> Void) {
    recorderLock.lock()
    let recorder = recorders.removeValue(forKey: sourceId)
    recorderLock.unlock()
    guard let recorder else {
      completion(.failure(CameraRuntimeError("This camera is not recording.")))
      return
    }
    finishingRecordings.insert(sourceId)
    finishingURLs.insert(recorder.url.standardizedFileURL.path)
    recordingFinalizations.enter()
    recorder.finish { [self, recorder] result in
      queue.async { [self] in
        finishingRecordings.remove(sourceId)
        defer {
          finishingURLs.remove(recorder.url.standardizedFileURL.path)
          recordingFinalizations.leave()
          if !stopped && !stopping { republishCurrentStreams() }
        }
        do {
          let url = try result.get()
          let artifact = try recordingArtifact(sourceId: sourceId, url: url)
          guard (artifact["sizeBytes"] as? Int ?? 0) > 0 else {
            throw CameraRuntimeError("The recording did not contain video frames.")
          }
          do {
            let metadata = try JSONSerialization.data(withJSONObject: ["sourceId": sourceId])
            try metadata.write(to: url.deletingPathExtension().appendingPathExtension("json"), options: .atomic)
          } catch {
            emit(["type": "mjpeg-recording-error", "sourceId": sourceId,
              "message": "The video was saved, but its camera label could not be saved. It will appear as a recovered recording."])
          }
          completion(.success(artifact))
        } catch {
          emit(["type": "mjpeg-recording-error", "sourceId": sourceId, "message": error.localizedDescription])
          completion(.failure(error))
        }
      }
    }
  }

  private func recordingDirectory(create: Bool) throws -> URL {
    guard let documents = FileManager.default.urls(for: .documentDirectory, in: .userDomainMask).first else {
      throw CameraRuntimeError("The recording directory is unavailable.")
    }
    let directory = documents.appendingPathComponent("mjpeg-recordings", isDirectory: true)
    if create { try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true) }
    return directory
  }

  private func recordingArtifact(sourceId: String, url: URL) throws -> [String: Any] {
    let attributes = try FileManager.default.attributesOfItem(atPath: url.path)
    let size = (attributes[.size] as? NSNumber)?.intValue ?? 0
    return ["sourceId": sourceId, "uri": url.absoluteString, "mimeType": "video/mp4", "sizeBytes": size]
  }

  func pauseForBackground() {
    queue.async { [weak self] in self?.pauseOnQueue() }
  }

  private func pauseOnQueue() {
    guard !stopped, !stopping, pausedAt == nil else { return }
    pausedAt = ProcessInfo.processInfo.systemUptime
    awaitingResumeSources = Set(activeSources.keys)
    updateStreamStatuses(sourceIds: awaitingResumeSources, status: "stalled", message: "Camera capture is paused in the background.", clearURL: false)
    session?.stopRunning()
    server?.pause()
    emit(["type": "capture-gap", "phase": "paused", "mode": "mjpeg", "timestamp": Date().timeIntervalSince1970])
  }

  func resumeFromBackground() {
    queue.async { [weak self] in
      guard let self, !self.stopped, !self.stopping, let pausedAt = self.pausedAt else { return }
      self.session?.startRunning()
      self.server?.resume()
      self.pausedAt = nil
      self.emit([
        "type": "capture-gap", "phase": "resumed", "mode": "mjpeg",
        "durationMs": Int((ProcessInfo.processInfo.systemUptime - pausedAt) * 1_000),
        "timestamp": Date().timeIntervalSince1970,
      ])
    }
  }

  private func observeSession(_ observed: AVCaptureSession) {
    removeSessionObservers()
    let center = NotificationCenter.default
    sessionObservers.append(center.addObserver(forName: AVCaptureSession.wasInterruptedNotification, object: observed, queue: nil) { [weak self, weak observed] notification in
      let reason = (notification.userInfo?[AVCaptureSessionInterruptionReasonKey] as? NSNumber)?.intValue
      self?.queue.async { [weak self, weak observed] in
        guard let self, let observed, self.session === observed, !self.stopped, !self.stopping else { return }
        if self.pausedAt != nil { return }
        if reason == AVCaptureSession.InterruptionReason.videoDeviceNotAvailableInBackground.rawValue {
          self.pauseOnQueue()
        } else {
          self.handleSessionFailure("Camera capture was interrupted by iOS.")
        }
      }
    })
    sessionObservers.append(center.addObserver(forName: AVCaptureSession.runtimeErrorNotification, object: observed, queue: nil) { [weak self, weak observed] notification in
      let message = (notification.userInfo?[AVCaptureSessionErrorKey] as? Error)?.localizedDescription ?? "The camera session stopped unexpectedly."
      self?.queue.async { [weak self, weak observed] in
        guard let self, let observed, self.session === observed, !self.stopped, !self.stopping, self.pausedAt == nil else { return }
        self.handleSessionFailure(message)
      }
    })
  }

  private func removeSessionObservers() {
    sessionObservers.forEach { NotificationCenter.default.removeObserver($0) }
    sessionObservers.removeAll()
  }

  private func handleDisconnectedDevice(_ device: AVCaptureDevice) {
    guard !stopped, !stopping else { return }
    let ids = Set(activeSources.filter { $0.value.device.uniqueID == device.uniqueID }.map(\.key))
    guard !ids.isEmpty else { return }
    let message = "The camera disconnected. Its recording was stopped."
    awaitingResumeSources.subtract(ids)
    updateStreamStatuses(sourceIds: ids, status: "disconnected", message: message, clearURL: true)
    for id in ids {
      server?.removeSource(id)
      recorderLock.lock()
      let isRecording = recorders[id] != nil
      recorderLock.unlock()
      if isRecording { finishRecording(sourceId: id) { _ in } }
      remove(sourceId: id)
      emit(["type": "error", "sourceId": id, "code": "CAMERA_STREAM_SOURCE_FAILED", "message": message, "recoverable": true])
    }
    if activeSources.isEmpty { stop() }
  }

  private func handleSessionFailure(_ message: String) {
    let ids = Set(activeSources.keys)
    guard !ids.isEmpty else { return }
    awaitingResumeSources.removeAll()
    server?.pause()
    updateStreamStatuses(sourceIds: ids, status: "stalled", message: message, clearURL: true)
    for id in ids {
      emit(["type": "error", "sourceId": id, "code": "CAMERA_STREAM_SOURCE_FAILED", "message": message, "recoverable": true])
    }
    stop()
  }

  private func updateStreamStatuses(sourceIds: Set<String>, status: String, message: String?, clearURL: Bool) {
    guard let streams = AppleCaptureHost.shared.snapshot()["streams"] as? [[String: Any]], !streams.isEmpty else { return }
    let updated = streams.map { stream -> [String: Any] in
      guard let sourceId = stream["sourceId"] as? String, sourceIds.contains(sourceId) else { return stream }
      var next = stream
      next["status"] = status
      next["error"] = message as Any? ?? NSNull()
      if clearURL { next["url"] = NSNull() }
      return next
    }
    try? AppleCaptureHost.shared.publishMjpegState(updated)
  }

  private func republishCurrentStreams() {
    guard let streams = AppleCaptureHost.shared.snapshot()["streams"] as? [[String: Any]] else { return }
    try? AppleCaptureHost.shared.publishMjpegState(streams)
  }

  private func parseSelection(_ value: [String: Any]) throws -> AppleStreamSelection {
    guard let source = value["source"] as? [String: Any],
      let mode = value["mode"] as? [String: Any],
      let sourceId = source["id"] as? String,
      let label = source["label"] as? String else {
      throw CameraRuntimeError("Choose an available camera and a supported mode.")
    }
    let width = mode["width"] as? Int ?? 0
    let height = mode["height"] as? Int ?? 0
    let fps = (mode["fps"] as? NSNumber)?.doubleValue ?? 0
    guard sourceId.hasPrefix("av:"), width > 0, height > 0, fps.isFinite, fps > 0 else {
      throw CameraRuntimeError("Choose an available iOS camera and a supported mode.")
    }
    return AppleStreamSelection(
      sourceId: sourceId,
      label: label,
      requestedMode: mode,
      availableModes: source["modes"] as? [[String: Any]] ?? [],
      width: width,
      height: height,
      fps: fps
    )
  }

  private func open(
    _ selections: [AppleStreamSelection],
    completion: @escaping (Result<[[String: Any]], Error>) -> Void
  ) throws {
    let devices = discoverDevices()
    var statuses: [String: [String: Any]] = [:]
    var candidates: [(AppleStreamSelection, AVCaptureDevice, AVCaptureDevice.Format)] = []
    for selection in selections {
      guard let device = devices[String(selection.sourceId.dropFirst(3))] else {
        statuses[selection.sourceId] = status(selection, "disconnected", error: "The selected camera is no longer available.")
        continue
      }
      guard let format = device.formats.first(where: { format in
        let size = dimensions(format)
        return size.width == selection.width && size.height == selection.height &&
          format.videoSupportedFrameRateRanges.contains { selection.fps >= $0.minFrameRate && selection.fps <= $0.maxFrameRate }
      }) else {
        statuses[selection.sourceId] = status(selection, "unsupported", error: "The selected resolution and frame rate are not reported by this camera.")
        continue
      }
      candidates.append((selection, device, format))
    }

    let eligible = eligibleCandidates(candidates, statuses: &statuses)
    guard !eligible.isEmpty else {
      throw CameraRuntimeError(statuses.values.compactMap { $0["error"] as? String }.first ?? "No selected camera can stream on this device.")
    }

    let captureSession: AVCaptureSession
    if eligible.count > 1 {
      captureSession = AVCaptureMultiCamSession()
    } else {
      captureSession = AVCaptureSession()
    }

    stopped = false
    captureSession.beginConfiguration()
    var configured: [String: ActiveSource] = [:]
    for (selection, device, format) in eligible {
      do {
        guard captureSession is AVCaptureMultiCamSession || configured.isEmpty else {
          throw CameraRuntimeError("Only one camera can be opened by this iOS device.")
        }
        try setCaptureFormat(format, on: device, fps: selection.fps)
        let input = try AVCaptureDeviceInput(device: device)
        let output = AVCaptureVideoDataOutput()
        output.alwaysDiscardsLateVideoFrames = true
        output.videoSettings = [kCVPixelBufferPixelFormatTypeKey as String: kCVPixelFormatType_420YpCbCr8BiPlanarFullRange]
        let firstFrame = AppleFirstFrameGate()
        let delegate = AppleStreamFrameDelegate { [weak self] jpeg, image in
          guard let self else { return }
          firstFrame.signalOnce()
          self.appendRecording(sourceId: selection.sourceId, image: image)
          self.queue.async {
            guard !self.stopped, !self.stopping, self.activeSources[selection.sourceId] != nil else { return }
            if self.pausedAt == nil && self.awaitingResumeSources.remove(selection.sourceId) != nil {
              self.updateStreamStatuses(sourceIds: [selection.sourceId], status: "live", message: nil, clearURL: false)
            }
            self.server?.publish(jpeg, sourceId: selection.sourceId)
          }
        }

        let connection: AVCaptureConnection?
        if let multi = captureSession as? AVCaptureMultiCamSession {
          guard multi.canAddInput(input) else { throw CameraRuntimeError("iOS cannot add this camera to the active camera set.") }
          multi.addInputWithNoConnections(input)
          guard multi.canAddOutput(output) else {
            multi.removeInput(input)
            throw CameraRuntimeError("iOS cannot add a stream output for this camera.")
          }
          multi.addOutputWithNoConnections(output)
          let videoPort = input.ports(for: .video, sourceDeviceType: device.deviceType, sourceDevicePosition: device.position).first
          guard let videoPort else {
            multi.removeOutput(output)
            multi.removeInput(input)
            throw CameraRuntimeError("iOS did not expose a video connection for this camera.")
          }
          let value = AVCaptureConnection(inputPorts: [videoPort], output: output)
          guard multi.canAddConnection(value) else {
            multi.removeOutput(output)
            multi.removeInput(input)
            throw CameraRuntimeError("iOS cannot connect this camera output in the active camera set.")
          }
          multi.addConnection(value)
          connection = value
        } else {
          guard captureSession.canAddInput(input), captureSession.canAddOutput(output) else {
            throw CameraRuntimeError("iOS cannot open this camera at the selected mode.")
          }
          captureSession.addInput(input)
          captureSession.addOutput(output)
          connection = output.connection(with: .video)
        }
        output.setSampleBufferDelegate(delegate, queue: DispatchQueue(label: "com.gazecore.mjpeg-frame.\(selection.sourceId)", qos: .userInitiated))
        configured[selection.sourceId] = ActiveSource(
          selection: selection,
          device: device,
          input: input,
          output: output,
          connection: connection,
          delegate: delegate,
          firstFrame: firstFrame
        )
        if let multi = captureSession as? AVCaptureMultiCamSession, multi.hardwareCost > 1 {
          if let connection { multi.removeConnection(connection) }
          multi.removeOutput(output)
          multi.removeInput(input)
          configured.removeValue(forKey: selection.sourceId)
          statuses[selection.sourceId] = status(selection, "unsupported", error: "This camera set exceeds the iOS device's simultaneous capture capacity.")
        }
      } catch {
        statuses[selection.sourceId] = status(selection, "unsupported", error: error.localizedDescription)
      }
    }
    captureSession.commitConfiguration()
    guard !configured.isEmpty else {
      stopped = true
      throw CameraRuntimeError(statuses.values.compactMap { $0["error"] as? String }.first ?? "No selected camera could be opened.")
    }
    self.session = captureSession
    self.activeSources = configured
    observeSession(captureSession)
    captureSession.startRunning()

    let deadline = Date().addingTimeInterval(8)
    for (sourceId, active) in configured {
      let remaining = max(0, deadline.timeIntervalSinceNow)
      if active.firstFrame.semaphore.wait(timeout: .now() + remaining) == .success {
        statuses[sourceId] = status(active.selection, "live", actual: active.selection.requestedMode)
      } else {
        statuses[sourceId] = status(active.selection, "stalled", error: "The camera opened but fresh frames did not arrive.")
        remove(sourceId: sourceId)
      }
    }

    let liveIds = configured.keys.filter { statuses[$0]?["status"] as? String == "live" }
    guard !liveIds.isEmpty else {
      removeSessionObservers()
      captureSession.stopRunning()
      self.session = nil
      self.activeSources.removeAll()
      stopped = true
      throw CameraRuntimeError("No selected camera produced a fresh frame.")
    }
    let server = MjpegServer { [weak self] count in self?.emit(["type": "mjpeg-clients", "count": count]) }
    self.server = server
    server.start(sourceIds: Array(liveIds)) { [weak self, weak server] result in
      guard let self, let server else { return }
      self.queue.async {
        switch result {
        case .success:
          guard !self.stopped, !self.stopping, self.server === server else {
            completion(.failure(CameraRuntimeError("Camera streaming stopped before startup completed.")))
            return
          }
          for sourceId in liveIds {
            guard let active = self.activeSources[sourceId], let url = server.url(for: sourceId) else {
              if var value = statuses[sourceId] {
                value["status"] = "disconnected"
                value["url"] = NSNull()
                value["error"] = "The camera disconnected during startup."
                statuses[sourceId] = value
              }
              continue
            }
            statuses[sourceId] = self.status(active.selection, "live", actual: active.selection.requestedMode, url: url)
          }
          guard statuses.values.contains(where: { $0["status"] as? String == "live" }) else {
            self.stop()
            completion(.failure(CameraRuntimeError("No selected camera remains available.")))
            return
          }
          let result = selections.map { statuses[$0.sourceId] ?? self.status($0, "unsupported", error: "This camera could not be opened.") }
          do {
            try AppleCaptureHost.shared.publishMjpegState(result)
            completion(.success(result))
          } catch {
            self.stop()
            completion(.failure(error))
          }
        case .failure(let error):
          self.stop()
          completion(.failure(error))
        }
      }
    }
  }

  private func eligibleCandidates(
    _ candidates: [(AppleStreamSelection, AVCaptureDevice, AVCaptureDevice.Format)],
    statuses: inout [String: [String: Any]]
  ) -> [(AppleStreamSelection, AVCaptureDevice, AVCaptureDevice.Format)] {
    guard candidates.count > 1, AVCaptureMultiCamSession.isMultiCamSupported else {
      if candidates.count > 1 {
        for candidate in candidates.dropFirst() {
          statuses[candidate.0.sourceId] = status(candidate.0, "unsupported", error: "This iOS device does not support simultaneous camera capture.")
        }
      }
      return Array(candidates.prefix(1))
    }
    var deviceTypes: [AVCaptureDevice.DeviceType] = [.builtInWideAngleCamera]
    if #available(iOS 17.0, *), UIDevice.current.userInterfaceIdiom == .pad { deviceTypes.append(.external) }
    let discovery = AVCaptureDevice.DiscoverySession(deviceTypes: deviceTypes, mediaType: .video, position: .unspecified)
    let selectedIds = Set(candidates.map { $0.1.uniqueID })
    let supportedSet = discovery.supportedMultiCamDeviceSets
      .map { Set($0.map(\.uniqueID)).intersection(selectedIds) }
      .filter { !$0.isEmpty }
      .max { $0.count < $1.count }
    let eligibleIds = supportedSet ?? Set(candidates.prefix(1).map { $0.1.uniqueID })
    for candidate in candidates where !eligibleIds.contains(candidate.1.uniqueID) {
      statuses[candidate.0.sourceId] = status(candidate.0, "unsupported", error: "iOS does not advertise this camera combination as concurrent.")
    }
    return candidates.filter { eligibleIds.contains($0.1.uniqueID) }
  }

  private func discoverDevices() -> [String: AVCaptureDevice] {
    var types: [AVCaptureDevice.DeviceType] = [.builtInWideAngleCamera]
    if #available(iOS 17.0, *), UIDevice.current.userInterfaceIdiom == .pad { types.append(.external) }
    let discovery = AVCaptureDevice.DiscoverySession(deviceTypes: types, mediaType: .video, position: .unspecified)
    return Dictionary(uniqueKeysWithValues: discovery.devices.map { ($0.uniqueID, $0) })
  }

  private func remove(sourceId: String) {
    guard let active = activeSources.removeValue(forKey: sourceId), let session else { return }
    active.output.setSampleBufferDelegate(nil, queue: nil)
    session.beginConfiguration()
    if let multi = session as? AVCaptureMultiCamSession {
      if let connection = active.connection, session.connections.contains(where: { $0 === connection }) {
        multi.removeConnection(connection)
      }
    }
    if session.outputs.contains(where: { $0 === active.output }) { session.removeOutput(active.output) }
    if session.inputs.contains(where: { $0 === active.input }) { session.removeInput(active.input) }
    session.commitConfiguration()
  }

  private func setCaptureFormat(_ format: AVCaptureDevice.Format, on device: AVCaptureDevice, fps: Double) throws {
    try device.lockForConfiguration()
    defer { device.unlockForConfiguration() }
    device.activeFormat = format
    let duration = CMTimeMakeWithSeconds(1.0 / fps, preferredTimescale: 1_000_000)
    device.activeVideoMinFrameDuration = duration
    device.activeVideoMaxFrameDuration = duration
  }

  private func dimensions(_ format: AVCaptureDevice.Format) -> (width: Int, height: Int) {
    let size = CMVideoFormatDescriptionGetDimensions(format.formatDescription)
    return (Int(size.width), Int(size.height))
  }

  private func status(
    _ selection: AppleStreamSelection,
    _ status: String,
    actual: [String: Any]? = nil,
    url: String? = nil,
    error: String? = nil
  ) -> [String: Any] {
    var value: [String: Any] = [
      "sourceId": selection.sourceId,
      "label": selection.label,
      "requestedMode": selection.requestedMode,
      "availableModes": selection.availableModes,
      "actualMode": actual as Any? ?? NSNull(),
      "status": status,
      "url": url as Any? ?? NSNull(),
    ]
    if let error { value["error"] = error }
    return value
  }
}
