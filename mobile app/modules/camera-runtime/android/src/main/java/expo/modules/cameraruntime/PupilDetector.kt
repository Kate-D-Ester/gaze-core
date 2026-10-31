package expo.modules.cameraruntime

import kotlin.math.PI
import kotlin.math.atan2
import kotlin.math.sqrt

data class PupilMeasurement(
  val x: Double,
  val y: Double,
  val major: Double,
  val minor: Double,
  val angle: Double,
  val confidence: Double,
)

object PupilDetector {
  fun detect(pixels: IntArray, width: Int, height: Int, insetPercent: Double = 8.0): PupilMeasurement? {
    if (width < 16 || height < 16 || pixels.size < width * height) return null
    val gray = ByteArray(width * height)
    val histogram = IntArray(256)
    for (index in gray.indices) {
      val pixel = pixels[index]
      val value = (((pixel shr 16 and 0xFF) * 77) + ((pixel shr 8 and 0xFF) * 150) + ((pixel and 0xFF) * 29)) shr 8
      gray[index] = value.toByte()
      histogram[value]++
    }

    val threshold = otsu(histogram, gray.size).coerceIn(24, 112)
    val inset = insetPercent.coerceIn(4.0, 40.0) / 100.0
    val left = (width * inset).toInt()
    val right = width - left
    val top = (height * inset).toInt()
    val bottom = height - top
    val visited = BooleanArray(gray.size)
    val queue = IntArray(gray.size)
    var best: PupilMeasurement? = null
    var bestScore = 0.0

    for (y in top until bottom) {
      for (x in left until right) {
        val start = y * width + x
        if (visited[start] || (gray[start].toInt() and 0xFF) > threshold) continue
        var head = 0
        var tail = 0
        queue[tail++] = start
        visited[start] = true
        var sumX = 0.0
        var sumY = 0.0
        var count = 0
        var minX = x
        var maxX = x
        var minY = y
        var maxY = y
        while (head < tail) {
          val current = queue[head++]
          val px = current % width
          val py = current / width
          count++
          sumX += px
          sumY += py
          minX = minOf(minX, px)
          maxX = maxOf(maxX, px)
          minY = minOf(minY, py)
          maxY = maxOf(maxY, py)
          for (dy in -1..1) for (dx in -1..1) {
            if (dx == 0 && dy == 0) continue
            val nx = px + dx
            val ny = py + dy
            if (nx !in left until right || ny !in top until bottom) continue
            val next = ny * width + nx
            if (!visited[next] && (gray[next].toInt() and 0xFF) <= threshold) {
              visited[next] = true
              queue[tail++] = next
            }
          }
        }

        val boxWidth = maxX - minX + 1
        val boxHeight = maxY - minY + 1
        val boxArea = boxWidth * boxHeight
        val areaRatio = count.toDouble() / (width * height)
        val aspect = boxWidth.toDouble() / boxHeight
        val fill = count.toDouble() / boxArea
        if (count < 12 || areaRatio > 0.16 || aspect !in 0.42..2.4 || fill < 0.18) continue

        val centerX = sumX / count
        val centerY = sumY / count
        var xx = 0.0
        var yy = 0.0
        var xy = 0.0
        for (item in 0 until tail) {
          val px = queue[item] % width
          val py = queue[item] / width
          val dx = px - centerX
          val dy = py - centerY
          xx += dx * dx
          yy += dy * dy
          xy += dx * dy
        }
        xx /= count
        yy /= count
        xy /= count
        val root = sqrt((xx - yy) * (xx - yy) + 4 * xy * xy)
        val majorRadius = sqrt(maxOf(0.0, (xx + yy + root) / 2))
        val minorRadius = sqrt(maxOf(0.0, (xx + yy - root) / 2))
        if (minorRadius <= 0.0) continue
        val ellipseRatio = majorRadius / minorRadius
        if (ellipseRatio > 2.5) continue

        val centerBias = 1.0 - 0.35 * kotlin.math.hypot(
          (centerX / width - 0.5) * 2,
          (centerY / height - 0.5) * 2,
        ).coerceIn(0.0, 1.0)
        val score = count * fill * centerBias
        if (score > bestScore) {
          bestScore = score
          val roundness = (1.0 - kotlin.math.abs(1.0 - ellipseRatio) / 1.5).coerceIn(0.0, 1.0)
          val confidence = (0.42 * roundness + 0.35 * fill + 0.23 * (1.0 - areaRatio / 0.16)).coerceIn(0.0, 1.0)
          best = PupilMeasurement(
            x = centerX,
            y = centerY,
            major = majorRadius * 4.0,
            minor = minorRadius * 4.0,
            angle = (0.5 * atan2(2 * xy, xx - yy) * 180.0 / PI + 180.0) % 180.0,
            confidence = confidence,
          )
        }
      }
    }
    return best
  }

  private fun otsu(histogram: IntArray, total: Int): Int {
    var weightedTotal = 0.0
    for (i in histogram.indices) weightedTotal += i * histogram[i]
    var backgroundWeight = 0.0
    var backgroundSum = 0.0
    var bestVariance = -1.0
    var bestThreshold = 0
    for (threshold in histogram.indices) {
      backgroundWeight += histogram[threshold]
      if (backgroundWeight == 0.0) continue
      val foregroundWeight = total - backgroundWeight
      if (foregroundWeight == 0.0) break
      backgroundSum += threshold * histogram[threshold]
      val backgroundMean = backgroundSum / backgroundWeight
      val foregroundMean = (weightedTotal - backgroundSum) / foregroundWeight
      val variance = backgroundWeight * foregroundWeight * (backgroundMean - foregroundMean) * (backgroundMean - foregroundMean)
      if (variance > bestVariance) {
        bestVariance = variance
        bestThreshold = threshold
      }
    }
    return bestThreshold
  }
}
