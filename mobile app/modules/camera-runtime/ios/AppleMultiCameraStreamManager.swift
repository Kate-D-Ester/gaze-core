import AVFoundation
import CoreImage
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
  let width: Int
  let height: Int
  let fps: Int
}

private final class AppleStreamFrameDelegate: NSObject, AVCaptureVideoDataOutputSampleBufferDelegate {
  private let context = CIContext(options: [.cacheIntermediates: false])
  private let onFrame: (Data) -> Void

  init(onFrame: @escaping (Data) -> Void) {
    self.onFrame = onFrame
  }

  func captureOutput(_ output: AVCaptureOutput, didOutput sampleBuffer: CMSampleBuffer, from connection: AVCaptureConnection) {
    guard let pixelBuffer = CMSampleBufferGetImageBuffer(sampleBuffer),
      let jpeg = try? context.jpegRepresentation(
        of: CIImage(cvPixelBuffer: pixelBuffer),
        colorSpace: CGColorSpaceCreateDeviceRGB(),
        options: [:]
      ) else { return }
    onFrame(jpeg)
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
  private var pausedAt: TimeInterval?
  private var stopped = true

  init(emit: @escaping ([String: Any]) -> Void) {
    self.emit = emit
  }

  func start(selections input: [[String: Any]], completion: @escaping (Result<[[String: Any]], Error>) -> Void) {
    queue.async { [weak self] in
      guard let self else { return }
      guard self.stopped else {
        completion(.failure(CameraRuntimeError("MJPEG streaming is already active.")))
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
    queue.async { [weak self] in
      guard let self else { completion?(); return }
      self.stopped = true
      self.session?.stopRunning()
      self.session = nil
      self.activeSources.removeAll()
      let server = self.server
      self.server = nil
      server?.stop {
        AppleCaptureHost.shared.releaseMjpeg()
        completion?()
      }
      if server == nil {
        AppleCaptureHost.shared.releaseMjpeg()
        completion?()
      }
    }
  }

  func pauseForBackground() {
    queue.async { [weak self] in
      guard let self, !self.stopped, self.pausedAt == nil else { return }
      self.pausedAt = ProcessInfo.processInfo.systemUptime
      self.session?.stopRunning()
      self.server?.pause()
      self.emit(["type": "capture-gap", "phase": "paused", "mode": "mjpeg", "timestamp": Date().timeIntervalSince1970])
    }
  }

  func resumeFromBackground() {
    queue.async { [weak self] in
      guard let self, !self.stopped, let pausedAt = self.pausedAt else { return }
      self.session?.startRunning()
      self.server?.resume()
      self.pausedAt = nil
      self.emit([
        "type": "capture-gap",
        "phase": "resumed",
        "mode": "mjpeg",
        "durationMs": Int((ProcessInfo.processInfo.systemUptime - pausedAt) * 1_000),
        "timestamp": Date().timeIntervalSince1970,
      ])
    }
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
    let fps = mode["fps"] as? Int ?? 0
    guard sourceId.hasPrefix("av:"), width > 0, height > 0, fps > 0 else {
      throw CameraRuntimeError("Choose an available iOS camera and a supported mode.")
    }
    return AppleStreamSelection(
      sourceId: sourceId,
      label: label,
      requestedMode: mode,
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
          format.videoSupportedFrameRateRanges.contains { Double(selection.fps) >= $0.minFrameRate && Double(selection.fps) <= $0.maxFrameRate }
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
        let delegate = AppleStreamFrameDelegate { [weak self] jpeg in
          guard let self else { return }
          firstFrame.signalOnce()
          self.queue.async {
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
          for sourceId in liveIds {
            guard let active = self.activeSources[sourceId], let url = server.url(for: sourceId) else { continue }
            statuses[sourceId] = self.status(active.selection, "live", actual: active.selection.requestedMode, url: url)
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
      if let connection = active.connection { multi.removeConnection(connection) }
    }
    session.removeOutput(active.output)
    session.removeInput(active.input)
    session.commitConfiguration()
  }

  private func setCaptureFormat(_ format: AVCaptureDevice.Format, on device: AVCaptureDevice, fps: Int) throws {
    try device.lockForConfiguration()
    defer { device.unlockForConfiguration() }
    device.activeFormat = format
    let duration = CMTimeMakeWithSeconds(1.0 / Double(fps), preferredTimescale: 1_000_000)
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
      "actualMode": actual as Any? ?? NSNull(),
      "status": status,
      "url": url as Any? ?? NSNull(),
    ]
    if let error { value["error"] = error }
    return value
  }
}
