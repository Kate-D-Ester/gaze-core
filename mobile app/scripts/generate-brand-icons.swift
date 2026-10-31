import CoreGraphics
import Foundation
import ImageIO
import UniformTypeIdentifiers

private let canvasSize = 1024
private let colorSpace = CGColorSpaceCreateDeviceRGB()

private func color(_ red: CGFloat, _ green: CGFloat, _ blue: CGFloat, _ alpha: CGFloat = 1) -> CGColor {
  CGColor(colorSpace: colorSpace, components: [red, green, blue, alpha])!
}

private func makeIcon(background: Bool, output: URL) throws {
  guard let context = CGContext(
    data: nil,
    width: canvasSize,
    height: canvasSize,
    bitsPerComponent: 8,
    bytesPerRow: canvasSize * 4,
    space: colorSpace,
    bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue
  ) else {
    throw NSError(domain: "GazeCoreIcon", code: 1, userInfo: [NSLocalizedDescriptionKey: "Could not create icon bitmap."])
  }

  let bounds = CGRect(x: 0, y: 0, width: canvasSize, height: canvasSize)
  context.clear(bounds)

  if background {
    let backgroundColors = [color(0.035, 0.055, 0.049), color(0.055, 0.086, 0.073)] as CFArray
    let gradient = CGGradient(colorsSpace: colorSpace, colors: backgroundColors, locations: [0, 1])!
    context.drawLinearGradient(gradient, start: CGPoint(x: 0, y: 0), end: CGPoint(x: canvasSize, y: canvasSize), options: [])

    let glowColors = [color(0.48, 0.76, 0.66, 0.16), color(0.48, 0.76, 0.66, 0)] as CFArray
    let glow = CGGradient(colorsSpace: colorSpace, colors: glowColors, locations: [0, 1])!
    context.drawRadialGradient(
      glow,
      startCenter: CGPoint(x: 512, y: 512),
      startRadius: 8,
      endCenter: CGPoint(x: 512, y: 512),
      endRadius: 410,
      options: []
    )
  }

  let mint = color(0.62, 0.82, 0.74)
  let iris = color(0.72, 0.89, 0.82)
  let pupil = color(0.045, 0.08, 0.068)
  let eye = CGMutablePath()
  eye.move(to: CGPoint(x: 164, y: 512))
  eye.addCurve(to: CGPoint(x: 860, y: 512), control1: CGPoint(x: 354, y: 222), control2: CGPoint(x: 670, y: 222))
  eye.addCurve(to: CGPoint(x: 164, y: 512), control1: CGPoint(x: 670, y: 802), control2: CGPoint(x: 354, y: 802))
  context.addPath(eye)
  context.setStrokeColor(mint)
  context.setLineWidth(34)
  context.setLineCap(.round)
  context.setLineJoin(.round)
  context.strokePath()

  context.setFillColor(pupil)
  context.fillEllipse(in: CGRect(x: 365, y: 365, width: 294, height: 294))
  context.setStrokeColor(mint)
  context.setLineWidth(28)
  context.strokeEllipse(in: CGRect(x: 380, y: 380, width: 264, height: 264))
  context.setFillColor(iris)
  context.fillEllipse(in: CGRect(x: 452, y: 452, width: 120, height: 120))
  context.setFillColor(color(0.94, 0.99, 0.96))
  context.fillEllipse(in: CGRect(x: 524, y: 472, width: 22, height: 22))

  guard let image = context.makeImage(),
    let destination = CGImageDestinationCreateWithURL(output as CFURL, UTType.png.identifier as CFString, 1, nil) else {
    throw NSError(domain: "GazeCoreIcon", code: 2, userInfo: [NSLocalizedDescriptionKey: "Could not create PNG icon."])
  }
  CGImageDestinationAddImage(destination, image, nil)
  guard CGImageDestinationFinalize(destination) else {
    throw NSError(domain: "GazeCoreIcon", code: 3, userInfo: [NSLocalizedDescriptionKey: "Could not save PNG icon."])
  }
}

let assetsDirectory = URL(fileURLWithPath: CommandLine.arguments[1], isDirectory: true)
try makeIcon(background: true, output: assetsDirectory.appendingPathComponent("gazecore-app-icon.png"))
try makeIcon(background: false, output: assetsDirectory.appendingPathComponent("gazecore-adaptive-icon.png"))
