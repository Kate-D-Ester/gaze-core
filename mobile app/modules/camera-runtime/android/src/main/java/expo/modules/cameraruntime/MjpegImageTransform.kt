package expo.modules.cameraruntime

import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.graphics.Matrix
import java.io.ByteArrayOutputStream

internal data class MjpegImageTransform(val rotation: Int, val flipX: Boolean, val flipY: Boolean) {
  init { require(rotation in listOf(0, 90, 180, 270)) { "Rotation must be a multiple of 90 degrees." } }
  val isIdentity: Boolean get() = rotation == 0 && !flipX && !flipY
  fun asMap(): Map<String, Any> = mapOf("rotation" to rotation, "flipX" to flipX, "flipY" to flipY)

  fun apply(jpeg: ByteArray): ByteArray {
    if (isIdentity) return jpeg
    val original = BitmapFactory.decodeByteArray(jpeg, 0, jpeg.size)
      ?: throw IllegalStateException("Could not decode the camera frame.")
    try {
      val matrix = Matrix().apply {
        postScale(if (flipX) -1f else 1f, if (flipY) -1f else 1f)
        postRotate(rotation.toFloat())
      }
      val result = Bitmap.createBitmap(original, 0, 0, original.width, original.height, matrix, true)
      try {
        val output = ByteArrayOutputStream()
        check(result.compress(Bitmap.CompressFormat.JPEG, 88, output)) { "Could not encode the camera frame." }
        return output.toByteArray()
      } finally { if (result !== original) result.recycle() }
    } finally { original.recycle() }
  }
}
