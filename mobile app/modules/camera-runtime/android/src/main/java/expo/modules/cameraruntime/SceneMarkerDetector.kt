package expo.modules.cameraruntime

import android.graphics.Bitmap
import kotlin.math.PI
import kotlin.math.cos
import kotlin.math.roundToInt
import kotlin.math.sin

object SceneMarkerDetector {
  fun detect(bitmap: Bitmap): Map<String, Any?>? {
    val width = bitmap.width
    val height = bitmap.height
    if (width < 64 || height < 64) return null
    val pixels = IntArray(width * height)
    bitmap.getPixels(pixels, 0, width, 0, 0, width, height)
    val red = BooleanArray(pixels.size)
    for (index in pixels.indices) {
      val pixel = pixels[index]
      val r = pixel shr 16 and 0xFF
      val g = pixel shr 8 and 0xFF
      val b = pixel and 0xFF
      red[index] = r > 110 && r > g * 1.4 && r > b * 1.2 && g < 135 && b < 165
    }

    val visited = BooleanArray(pixels.size)
    val queue = IntArray(pixels.size)
    val maxRadius = minOf(width, height) / 3
    var best: Map<String, Any?>? = null
    var bestScore = 0.0
    for (start in red.indices) {
      if (!red[start] || visited[start]) continue
      var head = 0
      var tail = 0
      queue[tail++] = start
      visited[start] = true
      var sumX = 0.0
      var sumY = 0.0
      while (head < tail) {
        val current = queue[head++]
        val x = current % width
        val y = current / width
        sumX += x
        sumY += y
        for (dy in -1..1) for (dx in -1..1) {
          val nx = x + dx
          val ny = y + dy
          if (nx !in 1 until width - 1 || ny !in 1 until height - 1) continue
          val next = ny * width + nx
          if (red[next] && !visited[next]) {
            visited[next] = true
            queue[tail++] = next
          }
        }
      }
      if (tail > 400) continue
      val centerX = sumX / tail
      val centerY = sumY / tail
      val candidate = verifyRings(pixels, width, height, centerX, centerY, maxRadius) ?: continue
      if (candidate.score > bestScore) {
        bestScore = candidate.score
        val radius = candidate.radius
        best = mapOf(
          "center" to mapOf("x" to centerX / width, "y" to centerY / height),
          "corners" to listOf(
            mapOf("x" to ((centerX - radius) / width).coerceIn(0.0, 1.0), "y" to ((centerY - radius) / height).coerceIn(0.0, 1.0)),
            mapOf("x" to ((centerX + radius) / width).coerceIn(0.0, 1.0), "y" to ((centerY - radius) / height).coerceIn(0.0, 1.0)),
            mapOf("x" to ((centerX + radius) / width).coerceIn(0.0, 1.0), "y" to ((centerY + radius) / height).coerceIn(0.0, 1.0)),
            mapOf("x" to ((centerX - radius) / width).coerceIn(0.0, 1.0), "y" to ((centerY + radius) / height).coerceIn(0.0, 1.0)),
          ),
          "confidence" to candidate.confidence,
        )
      }
    }
    return best
  }

  private data class Candidate(val radius: Double, val score: Double, val confidence: Double)

  private fun verifyRings(
    pixels: IntArray,
    width: Int,
    height: Int,
    centerX: Double,
    centerY: Double,
    maxRadius: Int,
  ): Candidate? {
    var best: Candidate? = null
    for (radius in 18..maxRadius step 2) {
      var valid = 0
      var contrast = 0.0
      for (sample in 0 until 24) {
        val angle = sample * PI / 12
        fun read(scale: Double): Int? {
          val x = (centerX + radius * scale * cos(angle)).roundToInt()
          val y = (centerY + radius * scale * sin(angle)).roundToInt()
          if (x !in 0 until width || y !in 0 until height) return null
          val pixel = pixels[y * width + x]
          return (((pixel shr 16 and 0xFF) * 77) + ((pixel shr 8 and 0xFF) * 150) + ((pixel and 0xFF) * 29)) shr 8
        }
        val ring = read(0.84)
        val middle = read(0.74)
        val outside = read(1.1)
        val center = read(0.4)
        if (ring == null || middle == null || outside == null || center == null) {
          valid = 0
          break
        }
        val difference = minOf(middle - ring, outside - ring, middle - center)
        if (difference >= 18) valid++
        contrast += difference
      }
      if (valid >= 21) {
        val confidence = (valid / 24.0 * (contrast / 24 / 80.0).coerceIn(0.0, 1.0)).coerceIn(0.0, 1.0)
        val score = radius * confidence
        if (score > (best?.score ?: 0.0)) best = Candidate(radius.toDouble(), score, confidence)
      }
    }
    return best
  }

}
