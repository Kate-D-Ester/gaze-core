import CoreImage
import Vision

struct AppleHandObservation {
  let handedness: String
  let landmarks: [[String: Double]]
  let confidence: Double
}

enum AppleSceneDetector {
  private static let imageContext = CIContext(options: [.cacheIntermediates: false])
  private static let jointNames: [VNHumanHandPoseObservation.JointName] = [
    .wrist,
    .thumbCMC, .thumbMP, .thumbIP, .thumbTip,
    .indexMCP, .indexPIP, .indexDIP, .indexTip,
    .middleMCP, .middlePIP, .middleDIP, .middleTip,
    .ringMCP, .ringPIP, .ringDIP, .ringTip,
    .littleMCP, .littlePIP, .littleDIP, .littleTip,
  ]

  static func hands(in buffer: CVPixelBuffer) throws -> [AppleHandObservation] {
    let request = VNDetectHumanHandPoseRequest()
    request.maximumHandCount = 2
    let source = CIImage(cvPixelBuffer: buffer)
    let sourceMaxDimension = Double(max(CVPixelBufferGetWidth(buffer), CVPixelBufferGetHeight(buffer)))
    let scale = min(1.0, 640.0 / sourceMaxDimension)
    let resized = source.transformed(by: CGAffineTransform(scaleX: scale, y: scale))
    guard let image = imageContext.createCGImage(resized, from: resized.extent) else { return [] }
    try VNImageRequestHandler(cgImage: image, orientation: .up, options: [:]).perform([request])
    return (request.results ?? []).compactMap { observation in
      let points = jointNames.compactMap { name -> [String: Double]? in
        guard let point = try? observation.recognizedPoint(name), point.confidence >= 0.1 else { return nil }
        return ["x": point.location.x, "y": 1 - point.location.y, "z": 0]
      }
      guard points.count == jointNames.count else { return nil }
      let confidence = jointNames.compactMap { try? observation.recognizedPoint($0).confidence }.reduce(0, +) / Float(jointNames.count)
      return AppleHandObservation(handedness: "unknown", landmarks: points, confidence: Double(confidence))
    }
  }

  static func marker(in buffer: CVPixelBuffer) -> [String: Any]? {
    let ciImage = CIImage(cvPixelBuffer: buffer)
    let sourceWidth = CVPixelBufferGetWidth(buffer)
    let sourceHeight = CVPixelBufferGetHeight(buffer)
    guard sourceWidth >= 64, sourceHeight >= 64 else { return nil }
    let width = min(480, sourceWidth)
    let height = max(1, Int(Double(sourceHeight) * Double(width) / Double(sourceWidth)))
    let bounds = CGRect(x: 0, y: 0, width: width, height: height)
    guard let image = imageContext.createCGImage(ciImage, from: ciImage.extent),
      let context = CGContext(
        data: nil,
        width: width,
        height: height,
        bitsPerComponent: 8,
        bytesPerRow: width * 4,
        space: CGColorSpaceCreateDeviceRGB(),
        bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue
      ), let data = context.data else { return nil }
    context.draw(image, in: bounds)
    let pixels = data.bindMemory(to: UInt8.self, capacity: width * height * 4)
    let count = width * height
    var red = [Bool](repeating: false, count: count)
    for index in 0..<count {
      let offset = index * 4
      let r = Int(pixels[offset]), g = Int(pixels[offset + 1]), b = Int(pixels[offset + 2])
      red[index] =
        r > 110 && r * 10 > g * 14 && r * 10 > b * 12 && g < 135 && b < 165
    }
    var visited = [Bool](repeating: false, count: count)
    var queue = [Int]()
    var best: (centerX: Double, centerY: Double, radius: Double, score: Double, confidence: Double)?
    let maxRadius = min(width, height) / 3
    for start in red.indices where red[start] && !visited[start] {
      queue.removeAll(keepingCapacity: true)
      queue.append(start)
      visited[start] = true
      var cursor = 0
      var sumX = 0.0, sumY = 0.0
      while cursor < queue.count {
        let current = queue[cursor]
        cursor += 1
        let x = current % width, y = current / width
        sumX += Double(x); sumY += Double(y)
        for dy in -1...1 { for dx in -1...1 {
          let nx = x + dx, ny = y + dy
          guard nx >= 1, nx < width - 1, ny >= 1, ny < height - 1 else { continue }
          let next = ny * width + nx
          if red[next] && !visited[next] { visited[next] = true; queue.append(next) }
        }}
      }
      guard !queue.isEmpty, queue.count <= 400 else { continue }
      let centerX = sumX / Double(queue.count), centerY = sumY / Double(queue.count)
      guard let candidate = verifyMarker(
        pixels: pixels,
        width: width,
        height: height,
        centerX: centerX,
        centerY: centerY,
        maxRadius: maxRadius
      ), best == nil || candidate.score > best!.score else { continue }
      best = (centerX, centerY, candidate.radius, candidate.score, candidate.confidence)
    }
    guard let best else { return nil }
    let radius = best.radius
    return [
      "center": ["x": best.centerX / Double(width), "y": 1 - best.centerY / Double(height)],
      "corners": [
        ["x": max(0, (best.centerX - radius) / Double(width)), "y": 1 - max(0, (best.centerY - radius) / Double(height))],
        ["x": min(1, (best.centerX + radius) / Double(width)), "y": 1 - max(0, (best.centerY - radius) / Double(height))],
        ["x": min(1, (best.centerX + radius) / Double(width)), "y": 1 - min(1, (best.centerY + radius) / Double(height))],
        ["x": max(0, (best.centerX - radius) / Double(width)), "y": 1 - min(1, (best.centerY + radius) / Double(height))],
      ],
      "confidence": best.confidence,
    ]
  }

  private static func verifyMarker(
    pixels: UnsafeMutablePointer<UInt8>,
    width: Int,
    height: Int,
    centerX: Double,
    centerY: Double,
    maxRadius: Int
  ) -> (radius: Double, score: Double, confidence: Double)? {
    guard maxRadius >= 20 else { return nil }
    var best: (radius: Double, score: Double, confidence: Double)?
    for radius in stride(from: 18, through: maxRadius, by: 2) {
      var valid = 0, contrast = 0.0
      for sample in 0..<24 {
        let angle = Double(sample) * .pi / 12
        func gray(_ scale: Double) -> Double? {
          let x = Int((centerX + Double(radius) * scale * cos(angle)).rounded())
          let y = Int((centerY + Double(radius) * scale * sin(angle)).rounded())
          guard x >= 0, x < width, y >= 0, y < height else { return nil }
          let offset = (y * width + x) * 4
          let r = Double(pixels[offset]), g = Double(pixels[offset + 1]), b = Double(pixels[offset + 2])
          return (r * 77 + g * 150 + b * 29) / 256
        }
        guard let ring = gray(0.84), let middle = gray(0.74), let outside = gray(1.1), let center = gray(0.4) else { valid = 0; break }
        let difference = min(middle - ring, outside - ring, middle - center)
        if difference >= 18 { valid += 1 }
        contrast += difference
      }
      guard valid >= 21 else { continue }
      let confidence = min(1, max(0, Double(valid) / 24 * min(1, max(0, contrast / 24 / 80))))
      let score = Double(radius) * confidence
      if best == nil || score > best!.score { best = (Double(radius), score, confidence) }
    }
    return best
  }
}
