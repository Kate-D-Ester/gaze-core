package expo.modules.cameraruntime

import android.content.Context
import android.graphics.BitmapFactory
import android.net.Uri
import android.util.Base64
import java.io.File
import java.util.UUID
import java.util.concurrent.CountDownLatch
import java.util.concurrent.Executors
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicBoolean

/** Records the frames already delivered to the MJPEG server without opening another camera. */
internal class MjpegRecordingManager(
  context: Context,
  private val onError: (String, String) -> Unit,
  private val onActiveChanged: (List<String>) -> Unit,
) {
  private val directory = File(context.filesDir, "mjpeg-recordings")
  private val lock = Any()
  private val active = mutableMapOf<String, Recording>()
  private val finishing = mutableMapOf<String, Recording>()

  private class CleanupDeferredException : IllegalStateException("Timed out finishing the camera recording; cleanup continues in the background.")

  fun start(sourceId: String, fps: Int) {
    synchronized(lock) {
      check(sourceId !in active && sourceId !in finishing) { "This camera is already recording or finishing a recording." }
      check(directory.isDirectory || directory.mkdirs()) { "Could not create the recording directory." }
      val id = Base64.encodeToString(sourceId.toByteArray(Charsets.UTF_8), Base64.URL_SAFE or Base64.NO_WRAP or Base64.NO_PADDING)
      val file = File(directory, "$id.${System.currentTimeMillis()}.${UUID.randomUUID()}.mp4")
      active[sourceId] = Recording(sourceId, file, fps.coerceAtLeast(1))
      runCatching { onActiveChanged(active.keys.toList()) }
    }
  }

  fun publish(sourceId: String, jpeg: ByteArray) {
    val recording = synchronized(lock) { active[sourceId] }
    recording?.offer(jpeg)
  }

  fun stop(sourceId: String): Map<String, Any> = finishRecording(sourceId, null)
    ?: throw IllegalStateException("This camera is not recording.")

  private fun finishRecording(sourceId: String, expected: Recording?): Map<String, Any>? {
    val recording = synchronized(lock) {
      val value = active[sourceId] ?: return null
      if (expected != null && value !== expected) return null
      active.remove(sourceId)
      finishing[sourceId] = value
      runCatching { onActiveChanged(active.keys.toList()) }
      value
    }
    var deferred = false
    try {
      val file = recording.finish { completeFinishing(sourceId, recording) }
      return artifact(sourceId, file)
    } catch (error: CleanupDeferredException) {
      deferred = true
      throw error
    } finally {
      if (!deferred) completeFinishing(sourceId, recording)
    }
  }

  private fun completeFinishing(sourceId: String, recording: Recording) {
    synchronized(lock) {
      if (finishing[sourceId] === recording) {
        finishing.remove(sourceId)
        recording.signalFinished()
      }
      runCatching { onActiveChanged(active.keys.toList()) }
    }
  }

  fun stopAll(sourceIds: Collection<String>? = null) {
    val ids = synchronized(lock) { active.keys.filter { sourceIds == null || it in sourceIds } }
    ids.forEach { id ->
      runCatching { stop(id) }.onFailure { error ->
        runCatching { onError(id, error.message ?: "Could not finish the camera recording.") }
      }
    }
    // A user may already be stopping a recording on another module thread.
    val pending = synchronized(lock) {
      finishing.filterKeys { sourceIds == null || it in sourceIds }.values.toList()
    }
    val deadline = System.nanoTime() + TimeUnit.SECONDS.toNanos(20)
    pending.forEach { recording ->
      val remaining = deadline - System.nanoTime()
      if (remaining > 0) recording.awaitFinished(remaining)
    }
  }

  fun list(): Map<String, Any> {
    val activeIds = synchronized(lock) { active.keys.toList() }
    val videos = directory.listFiles().orEmpty()
      .filter { it.isFile && it.extension == "mp4" && it.length() > 0 }
      .sortedByDescending { it.lastModified() }
      .mapNotNull { file ->
        val encoded = file.name.substringBefore('.')
        val id = runCatching { String(Base64.decode(encoded, Base64.URL_SAFE or Base64.NO_WRAP), Charsets.UTF_8) }.getOrNull()
        id?.let { artifact(it, file) }
      }
    return mapOf("activeSourceIds" to activeIds, "videos" to videos)
  }

  private fun artifact(sourceId: String, file: File): Map<String, Any> = mapOf(
    "sourceId" to sourceId,
    "uri" to Uri.fromFile(file).toString(),
    "mimeType" to "video/mp4",
    "sizeBytes" to file.length(),
  )

  private inner class Recording(private val sourceId: String, private val finalFile: File, private val fps: Int) {
    private val temporaryFile = File(finalFile.parentFile, "${finalFile.name}.partial")
    private val executor = Executors.newSingleThreadExecutor { task -> Thread(task, "GazeCoreMjpegRecording").apply { isDaemon = true } }
    private val pending = AtomicBoolean(false)
    private val accepting = AtomicBoolean(true)
    private val finishedSignal = CountDownLatch(1)
    @Volatile private var failure: Throwable? = null
    private var recorder: SurfaceFrameRecorder? = null
    private var frames = 0

    fun signalFinished() = finishedSignal.countDown()
    fun awaitFinished(timeoutNs: Long): Boolean = finishedSignal.await(timeoutNs, TimeUnit.NANOSECONDS)

    fun offer(jpeg: ByteArray) {
      if (!accepting.get() || !pending.compareAndSet(false, true)) return
      val copy = try { jpeg.copyOf() } catch (error: Throwable) {
        pending.set(false)
        fail(error)
        return
      }
      try {
        executor.execute {
          try {
            if (failure != null) return@execute
            val bitmap = BitmapFactory.decodeByteArray(copy, 0, copy.size)
              ?: throw IllegalStateException("Could not decode a camera frame for recording.")
            try {
              val writer = recorder ?: SurfaceFrameRecorder(
                temporaryFile, bitmap.width, bitmap.height, fps,
                (bitmap.width.toLong() * bitmap.height * fps * 0.12).toLong().coerceIn(650_000, 16_000_000).toInt(),
              ).also { recorder = it }
              writer.append(bitmap)
              frames++
            } finally { bitmap.recycle() }
          } catch (error: Throwable) {
            fail(error)
          } finally { pending.set(false) }
        }
      } catch (_: java.util.concurrent.RejectedExecutionException) { pending.set(false) }
    }

    private fun fail(error: Throwable) {
      val firstFailure = synchronized(this) {
        if (failure != null) false else { failure = error; true }
      }
      if (!firstFailure) return
      accepting.set(false)
      runCatching { onError(sourceId, error.message ?: "Could not encode the camera recording.") }
      // Finalization must run elsewhere: the current thread is the recording executor.
      Thread({ runCatching { this@MjpegRecordingManager.finishRecording(sourceId, this) } }, "GazeCoreMjpegRecordingError").start()
    }

    fun finish(onDeferredCleanup: () -> Unit): File {
      accepting.set(false)
      executor.shutdown()
      if (!executor.awaitTermination(15, TimeUnit.SECONDS)) {
        Thread({
          try {
            executor.awaitTermination(Long.MAX_VALUE, TimeUnit.SECONDS)
            val output = runCatching { recorder?.finish() }.getOrNull()
            if (frames > 0 && output != null && output.isFile && output.length() > 0) {
              output.renameTo(finalFile)
            } else if (temporaryFile.length() == 0L) {
              temporaryFile.delete()
            }
          } finally { onDeferredCleanup() }
        }, "GazeCoreMjpegRecordingCleanup").start()
        throw CleanupDeferredException()
      }
      val output = try {
        recorder?.finish()
      } catch (error: Throwable) {
        if (temporaryFile.length() == 0L) temporaryFile.delete()
        throw IllegalStateException("Could not finalize the camera recording. An incomplete file may remain in app storage.", error)
      }
      if (frames == 0 || output == null || !output.isFile || output.length() <= 0) {
        temporaryFile.delete()
        throw IllegalStateException(failure?.message ?: "No video frames were recorded.", failure)
      }
      if (!output.renameTo(finalFile)) {
        throw IllegalStateException("Could not save the camera recording. An incomplete file remains in app storage.")
      }
      return finalFile
    }
  }
}
