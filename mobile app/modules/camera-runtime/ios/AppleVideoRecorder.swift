import AVFoundation
import CoreImage

final class AppleVideoRecorder {
  let url: URL
  private let writer: AVAssetWriter
  private let input: AVAssetWriterInput
  private let adaptor: AVAssetWriterInputPixelBufferAdaptor
  private let context = CIContext(options: [.cacheIntermediates: false])
  private let width: Int
  private let height: Int
  private var firstTimestampNs: Int64?
  private let timestampLock = NSLock()
  var firstFrameTimestampNs: Int64? {
    timestampLock.lock(); defer { timestampLock.unlock() }
    return firstTimestampNs
  }
  private var lastPresentationTime = CMTime.invalid
  private var finished = false
  private let queue = DispatchQueue(label: "com.gazecore.scene-camera.video-writer")
  private let appendSlot = DispatchSemaphore(value: 1)
  private let onFailure: ((Error) -> Void)?
  private var reportedFailure = false

  init(url: URL, width: Int = 640, height: Int = 480, framesPerSecond: Int = 30, bitRate: Int = 650_000, onFailure: ((Error) -> Void)? = nil) throws {
    self.onFailure = onFailure
    self.url = url
    self.width = width
    self.height = height
    try? FileManager.default.removeItem(at: url)
    writer = try AVAssetWriter(outputURL: url, fileType: .mp4)
    input = AVAssetWriterInput(mediaType: .video, outputSettings: [
      AVVideoCodecKey: AVVideoCodecType.h264,
      AVVideoWidthKey: width,
      AVVideoHeightKey: height,
      AVVideoCompressionPropertiesKey: [
        AVVideoAverageBitRateKey: bitRate,
        AVVideoExpectedSourceFrameRateKey: framesPerSecond,
        AVVideoMaxKeyFrameIntervalDurationKey: 2,
      ],
    ])
    input.expectsMediaDataInRealTime = true
    adaptor = AVAssetWriterInputPixelBufferAdaptor(
      assetWriterInput: input,
      sourcePixelBufferAttributes: [
        kCVPixelBufferPixelFormatTypeKey as String: kCVPixelFormatType_32BGRA,
        kCVPixelBufferWidthKey as String: width,
        kCVPixelBufferHeightKey as String: height,
        kCVPixelBufferCGImageCompatibilityKey as String: true,
        kCVPixelBufferCGBitmapContextCompatibilityKey as String: true,
      ]
    )
    guard writer.canAdd(input) else { throw CameraRuntimeError("The device could not configure an MP4 video encoder.") }
    writer.add(input)
    guard writer.startWriting() else {
      throw writer.error ?? CameraRuntimeError("The device could not start an MP4 video encoder.")
    }
    writer.startSession(atSourceTime: .zero)
  }

  func append(_ source: CVPixelBuffer, timestampNs: Int64) {
    guard appendSlot.wait(timeout: .now()) == .success else { return }
    queue.async { [weak self] in
      guard let self else { return }
      defer { self.appendSlot.signal() }
      guard !self.finished else { return }
      if self.writer.status == .failed { self.reportFailure(); return }
      guard self.input.isReadyForMoreMediaData else { return }
      let relativeNs = max(0, timestampNs - (self.firstTimestampNs ?? timestampNs))
      let presentationTime = CMTime(value: relativeNs, timescale: 1_000_000_000)
      guard self.lastPresentationTime == .invalid || CMTimeCompare(presentationTime, self.lastPresentationTime) > 0,
        let output = self.makeOutputBuffer(from: source) else { return }
      if self.adaptor.append(output, withPresentationTime: presentationTime) {
        if self.firstTimestampNs == nil {
          self.timestampLock.lock(); self.firstTimestampNs = timestampNs; self.timestampLock.unlock()
        }
        self.lastPresentationTime = presentationTime
      } else if self.writer.status == .failed {
        self.reportFailure()
      }
    }
  }

  func append(_ image: CIImage, timestampNs: Int64) {
    guard let buffer = makeOutputBuffer(from: image) else { return }
    append(buffer, timestampNs: timestampNs)
  }

  func finish(completion: @escaping (Result<URL, Error>) -> Void) {
    queue.async { [self] in
      guard !self.finished else {
        completion(.success(self.url))
        return
      }
      self.finished = true
      if self.writer.status == .failed {
        completion(.failure(self.writer.error ?? CameraRuntimeError("The video recording failed.")))
        return
      }
      self.input.markAsFinished()
      self.writer.finishWriting {
        if self.writer.status == .completed {
          completion(.success(self.url))
        } else {
          completion(.failure(self.writer.error ?? CameraRuntimeError("The video recording could not be finalized.")))
        }
      }
    }
  }

  private func reportFailure() {
    guard !reportedFailure else { return }
    reportedFailure = true
    onFailure?(writer.error ?? CameraRuntimeError("The video recording failed."))
  }

  private func makeOutputBuffer(from source: CVPixelBuffer) -> CVPixelBuffer? {
    makeOutputBuffer(from: CIImage(cvPixelBuffer: source))
  }

  private func makeOutputBuffer(from image: CIImage) -> CVPixelBuffer? {
    guard let pool = adaptor.pixelBufferPool else { return nil }
    var output: CVPixelBuffer?
    guard CVPixelBufferPoolCreatePixelBuffer(kCFAllocatorDefault, pool, &output) == kCVReturnSuccess,
      let output else { return nil }
    let extent = image.extent
    guard extent.width > 0, extent.height > 0 else { return nil }
    let normalized = image.transformed(by: CGAffineTransform(translationX: -extent.minX, y: -extent.minY))
    let scale = min(CGFloat(width) / extent.width, CGFloat(height) / extent.height)
    let scaled = normalized.transformed(by: CGAffineTransform(scaleX: scale, y: scale))
    let centered = scaled.transformed(by: CGAffineTransform(
      translationX: (CGFloat(width) - extent.width * scale) / 2,
      y: (CGFloat(height) - extent.height * scale) / 2
    ))
    let bounds = CGRect(x: 0, y: 0, width: width, height: height)
    let background = CIImage(color: .black).cropped(to: bounds)
    context.render(centered.composited(over: background), to: output, bounds: bounds, colorSpace: CGColorSpaceCreateDeviceRGB())
    return output
  }
}
