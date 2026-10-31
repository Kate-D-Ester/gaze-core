import Foundation

struct PupilMeasurement {
  let x: Double
  let y: Double
  let major: Double
  let minor: Double
  let angle: Double
  let confidence: Double
}

enum PupilDetector {
  static func detect(
    pixels: UnsafePointer<UInt8>,
    width: Int,
    height: Int,
    bytesPerRow: Int,
    insetPercent: Double = 8
  ) -> PupilMeasurement? {
    guard width >= 16, height >= 16 else { return nil }
    let stepX = max(1, width / 200)
    let stepY = max(1, height / 150)
    let gridWidth = width / stepX
    let gridHeight = height / stepY
    guard gridWidth >= 16, gridHeight >= 16 else { return nil }

    var gray = [UInt8](repeating: 0, count: gridWidth * gridHeight)
    var histogram = [Int](repeating: 0, count: 256)
    for y in 0..<gridHeight {
      for x in 0..<gridWidth {
        let value = Int(pixels[(y * stepY) * bytesPerRow + x * stepX])
        gray[y * gridWidth + x] = UInt8(value)
        histogram[value] += 1
      }
    }

    let threshold = min(112, max(24, otsu(histogram, total: gray.count)))
    let inset = min(0.4, max(0.04, insetPercent / 100))
    let left = Int(Double(gridWidth) * inset)
    let right = gridWidth - left
    let top = Int(Double(gridHeight) * inset)
    let bottom = gridHeight - top
    var visited = [Bool](repeating: false, count: gray.count)
    var best: PupilMeasurement?
    var bestScore = 0.0

    for y in top..<bottom {
      for x in left..<right {
        let start = y * gridWidth + x
        if visited[start] || Int(gray[start]) > threshold { continue }
        var queue = [Int]()
        queue.reserveCapacity(256)
        queue.append(start)
        visited[start] = true
        var cursor = 0
        var sumX = 0.0
        var sumY = 0.0
        var minX = x
        var maxX = x
        var minY = y
        var maxY = y

        while cursor < queue.count {
          let current = queue[cursor]
          cursor += 1
          let px = current % gridWidth
          let py = current / gridWidth
          sumX += Double(px)
          sumY += Double(py)
          minX = min(minX, px)
          maxX = max(maxX, px)
          minY = min(minY, py)
          maxY = max(maxY, py)
          for dy in -1...1 {
            for dx in -1...1 where dx != 0 || dy != 0 {
              let nx = px + dx
              let ny = py + dy
              guard nx >= left, nx < right, ny >= top, ny < bottom else { continue }
              let next = ny * gridWidth + nx
              if !visited[next], Int(gray[next]) <= threshold {
                visited[next] = true
                queue.append(next)
              }
            }
          }
        }

        let count = queue.count
        let boxWidth = maxX - minX + 1
        let boxHeight = maxY - minY + 1
        let boxArea = boxWidth * boxHeight
        let areaRatio = Double(count) / Double(gridWidth * gridHeight)
        let aspect = Double(boxWidth) / Double(boxHeight)
        let fill = Double(count) / Double(boxArea)
        guard count >= 12, areaRatio <= 0.16, (0.42...2.4).contains(aspect), fill >= 0.18 else { continue }

        let centerX = sumX / Double(count)
        let centerY = sumY / Double(count)
        var xx = 0.0
        var yy = 0.0
        var xy = 0.0
        for index in queue {
          let dx = Double(index % gridWidth) - centerX
          let dy = Double(index / gridWidth) - centerY
          xx += dx * dx
          yy += dy * dy
          xy += dx * dy
        }
        xx /= Double(count)
        yy /= Double(count)
        xy /= Double(count)
        let root = sqrt((xx - yy) * (xx - yy) + 4 * xy * xy)
        let majorRadius = sqrt(max(0, (xx + yy + root) / 2))
        let minorRadius = sqrt(max(0, (xx + yy - root) / 2))
        guard minorRadius > 0, majorRadius / minorRadius <= 2.5 else { continue }

        let normalizedX = centerX * Double(stepX) / Double(width)
        let normalizedY = centerY * Double(stepY) / Double(height)
        let centerBias = 1 - 0.35 * min(1, hypot((normalizedX - 0.5) * 2, (normalizedY - 0.5) * 2))
        let score = Double(count) * fill * centerBias
        guard score > bestScore else { continue }
        bestScore = score
        let ellipseRatio = majorRadius / minorRadius
        let roundness = min(1, max(0, 1 - abs(1 - ellipseRatio) / 1.5))
        let confidence = min(1, max(0, 0.42 * roundness + 0.35 * fill + 0.23 * (1 - areaRatio / 0.16)))
        let angle = (0.5 * atan2(2 * xy, xx - yy) * 180 / .pi + 180).truncatingRemainder(dividingBy: 180)
        best = PupilMeasurement(
          x: centerX * Double(stepX),
          y: centerY * Double(stepY),
          major: majorRadius * Double(stepX + stepY) * 2,
          minor: minorRadius * Double(stepX + stepY) * 2,
          angle: angle,
          confidence: confidence
        )
      }
    }
    return best
  }

  private static func otsu(_ histogram: [Int], total: Int) -> Int {
    let weightedTotal = histogram.enumerated().reduce(0.0) { $0 + Double($1.offset * $1.element) }
    var backgroundWeight = 0.0
    var backgroundSum = 0.0
    var bestVariance = -1.0
    var threshold = 0
    for value in 0..<histogram.count {
      backgroundWeight += Double(histogram[value])
      if backgroundWeight == 0 { continue }
      let foregroundWeight = Double(total) - backgroundWeight
      if foregroundWeight == 0 { break }
      backgroundSum += Double(value * histogram[value])
      let backgroundMean = backgroundSum / backgroundWeight
      let foregroundMean = (weightedTotal - backgroundSum) / foregroundWeight
      let difference = backgroundMean - foregroundMean
      let variance = backgroundWeight * foregroundWeight * difference * difference
      if variance > bestVariance {
        bestVariance = variance
        threshold = value
      }
    }
    return threshold
  }
}
