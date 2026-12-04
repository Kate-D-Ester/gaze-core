import AVFoundation
import ExpoModulesCore
import UIKit

public final class CameraPreviewView: ExpoView {
  public override class var layerClass: AnyClass {
    AVSampleBufferDisplayLayer.self
  }

  private var cameraRole: String?
  private var mirrored = false
  private let networkImageView = UIImageView()
  private var networkPlayerLayer: AVPlayerLayer?

  private var videoLayer: AVSampleBufferDisplayLayer {
    // `layerClass` guarantees this cast.
    layer as! AVSampleBufferDisplayLayer
  }

  public required init(appContext: AppContext? = nil) {
    super.init(appContext: appContext)
    videoLayer.videoGravity = .resizeAspectFill
    backgroundColor = .black
    networkImageView.contentMode = .scaleAspectFill
    networkImageView.clipsToBounds = true
    networkImageView.isHidden = true
    addSubview(networkImageView)
  }

  public override func layoutSubviews() {
    super.layoutSubviews()
    networkImageView.frame = bounds
    networkPlayerLayer?.frame = bounds
  }

  public func setRole(_ role: String?) {
    guard role != cameraRole else { return }
    if let cameraRole {
      AppleCameraRuntime.shared?.detachPreview(role: cameraRole, view: self)
    }
    cameraRole = role
    if let role {
      AppleCameraRuntime.shared?.attachPreview(role: role, view: self)
    }
  }

  public func setMirrored(_ value: Bool) {
    mirrored = value
    transform = mirrored ? CGAffineTransform(scaleX: -1, y: 1) : .identity
  }

  public override func didMoveToWindow() {
    super.didMoveToWindow()
    guard let cameraRole else { return }
    if window != nil {
      AppleCameraRuntime.shared?.attachPreview(role: cameraRole, view: self)
    } else {
      AppleCameraRuntime.shared?.detachPreview(role: cameraRole, view: self)
    }
  }

  func display(_ sampleBuffer: CMSampleBuffer) {
    DispatchQueue.main.async { [weak self] in
      guard let self, self.videoLayer.isReadyForMoreMediaData else { return }
      self.networkImageView.isHidden = true
      self.networkPlayerLayer?.isHidden = true
      self.videoLayer.enqueue(sampleBuffer)
    }
  }

  func displayJPEG(_ data: Data) {
    DispatchQueue.main.async { [weak self] in
      guard let self else { return }
      self.networkPlayerLayer?.isHidden = true
      self.networkImageView.image = UIImage(data: data)
      self.networkImageView.isHidden = self.networkImageView.image == nil
    }
  }

  func display(player: AVPlayer) {
    DispatchQueue.main.async { [weak self] in
      guard let self else { return }
      let playerLayer = AVPlayerLayer(player: player)
      playerLayer.videoGravity = .resizeAspectFill
      playerLayer.frame = self.bounds
      self.videoLayer.addSublayer(playerLayer)
      self.networkPlayerLayer?.removeFromSuperlayer()
      self.networkPlayerLayer = playerLayer
      self.networkImageView.isHidden = true
    }
  }

  func clear() {
    DispatchQueue.main.async { [weak self] in
      guard let self else { return }
      self.videoLayer.flushAndRemoveImage()
      self.networkImageView.image = nil
      self.networkImageView.isHidden = true
      self.networkPlayerLayer?.player = nil
      self.networkPlayerLayer?.removeFromSuperlayer()
      self.networkPlayerLayer = nil
    }
  }
}
