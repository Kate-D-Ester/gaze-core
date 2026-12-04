package expo.modules.cameraruntime

import android.content.Context
import android.graphics.Bitmap
import com.google.mediapipe.framework.image.BitmapImageBuilder
import com.google.mediapipe.tasks.core.BaseOptions
import com.google.mediapipe.tasks.vision.core.RunningMode
import com.google.mediapipe.tasks.vision.handlandmarker.HandLandmarker

data class HandLandmarkObservation(
  val handedness: String,
  val landmarks: List<Map<String, Double>>,
  val confidence: Double,
)

class HandLandmarkerAdapter(context: Context) : AutoCloseable {
  private val detector: HandLandmarker

  init {
    val baseOptions = BaseOptions.builder()
      .setModelAssetPath("hand_landmarker.task")
      .build()
    val options = HandLandmarker.HandLandmarkerOptions.builder()
      .setBaseOptions(baseOptions)
      .setRunningMode(RunningMode.VIDEO)
      .setNumHands(2)
      .setMinHandDetectionConfidence(0.5f)
      .setMinHandPresenceConfidence(0.5f)
      .setMinTrackingConfidence(0.5f)
      .build()
    detector = HandLandmarker.createFromOptions(context, options)
  }

  fun detect(bitmap: Bitmap, timestampMs: Long): List<HandLandmarkObservation> {
    val image = BitmapImageBuilder(bitmap).build()
    val result = detector.detectForVideo(image, timestampMs)
    val classifications = result.handedness()
    return result.landmarks().mapIndexed { index, hand ->
      val category = classifications.getOrNull(index)?.firstOrNull()
      HandLandmarkObservation(
        handedness = if (category?.categoryName()?.equals("Left", ignoreCase = true) == true) "left" else "right",
        landmarks = hand.map { landmark ->
          mapOf(
            "x" to landmark.x().toDouble(),
            "y" to landmark.y().toDouble(),
            "z" to landmark.z().toDouble(),
          )
        },
        confidence = category?.score()?.toDouble()?.coerceIn(0.0, 1.0) ?: 0.5,
      )
    }
  }

  override fun close() {
    detector.close()
  }
}
