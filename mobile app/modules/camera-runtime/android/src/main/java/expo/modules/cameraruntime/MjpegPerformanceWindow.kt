package expo.modules.cameraruntime

internal data class MjpegPerformanceSnapshot(
  val captureFps: Double,
  val publishedFps: Double,
  val droppedFrames: Long,
  val averageProcessingMs: Double,
  val averageCopyMs: Double,
  val averageEncodeMs: Double,
  val averagePublishMs: Double,
  val jpegBytesPerSecond: Double,
)

internal class MjpegPerformanceWindow(private val windowDurationNs: Long = 5_000_000_000L) {
  private var windowStartNs: Long? = null
  private var capturedFrames = 0L
  private var publishedFrames = 0L
  private var droppedFrames = 0L
  private var processingNs = 0L
  private var copyNs = 0L
  private var encodeNs = 0L
  private var publishNs = 0L
  private var jpegBytes = 0L

  @Synchronized
  fun recordCaptured(nowNs: Long) {
    startIfNeeded(nowNs)
    capturedFrames++
  }

  @Synchronized
  fun recordDropped(nowNs: Long) {
    startIfNeeded(nowNs)
    droppedFrames++
  }

  @Synchronized
  fun recordPublished(
    byteCount: Int,
    processingNs: Long,
    nowNs: Long,
    copyNs: Long = 0L,
    encodeNs: Long = 0L,
    publishNs: Long = 0L,
  ) {
    startIfNeeded(nowNs)
    publishedFrames++
    jpegBytes += byteCount
    this.processingNs += processingNs
    this.copyNs += copyNs
    this.encodeNs += encodeNs
    this.publishNs += publishNs
  }

  @Synchronized
  fun snapshotIfReady(nowNs: Long): MjpegPerformanceSnapshot? {
    val start = windowStartNs ?: return null
    val elapsedNs = nowNs - start
    if (elapsedNs < windowDurationNs || elapsedNs <= 0L) return null
    val elapsedSeconds = elapsedNs / 1_000_000_000.0
    val publishedCount = publishedFrames.toDouble()
    val snapshot = MjpegPerformanceSnapshot(
      captureFps = capturedFrames / elapsedSeconds,
      publishedFps = publishedFrames / elapsedSeconds,
      droppedFrames = droppedFrames,
      averageProcessingMs = if (publishedFrames == 0L) 0.0 else processingNs / publishedCount / 1_000_000.0,
      averageCopyMs = if (publishedFrames == 0L) 0.0 else copyNs / publishedCount / 1_000_000.0,
      averageEncodeMs = if (publishedFrames == 0L) 0.0 else encodeNs / publishedCount / 1_000_000.0,
      averagePublishMs = if (publishedFrames == 0L) 0.0 else publishNs / publishedCount / 1_000_000.0,
      jpegBytesPerSecond = jpegBytes / elapsedSeconds,
    )
    windowStartNs = nowNs
    capturedFrames = 0L
    publishedFrames = 0L
    droppedFrames = 0L
    processingNs = 0L
    copyNs = 0L
    encodeNs = 0L
    publishNs = 0L
    jpegBytes = 0L
    return snapshot
  }

  private fun startIfNeeded(nowNs: Long) {
    if (windowStartNs == null) windowStartNs = nowNs
  }
}
