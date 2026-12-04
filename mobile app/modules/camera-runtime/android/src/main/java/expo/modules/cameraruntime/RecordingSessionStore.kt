package expo.modules.cameraruntime

import android.content.Context
import android.util.AtomicFile
import org.json.JSONArray
import org.json.JSONObject
import java.io.File
import java.io.FileOutputStream

/** Durable, append-only storage for bounded gaze/hand batches while a recording is active. */
internal class RecordingSessionStore(context: Context) {
  private val root = File(context.filesDir, "recordings/sessions")
  private val lock = Any()

  fun begin(sessionId: String, metadataJson: String) = synchronized(lock) {
    val directory = directory(sessionId).apply {
      if (!exists() && !mkdirs()) throw IllegalStateException("Could not create the recording session folder.")
    }
    val metadata = JSONObject(metadataJson).apply {
      remove("records")
      remove("handObservations")
      remove("eyeObservations")
      remove("captureGaps")
    }
    val manifest = JSONObject()
      .put("metadata", metadata)
      .put("finished", false)
      .put("gazeCount", 0)
      .put("handCount", 0)
      .put("eyeCount", 0)
      .put("gapCount", 0)
      .put("bytesWritten", 0L)
    writeManifest(directory, manifest)
    File(directory, OBSERVATIONS_FILE).delete()
  }

  fun append(sessionId: String, batchJson: String) = synchronized(lock) {
    val bytes = batchJson.toByteArray(Charsets.UTF_8)
    require(bytes.size <= MAX_BATCH_BYTES) { "The recording batch is too large to save safely." }
    val directory = directory(sessionId)
    val manifest = readManifest(directory)
    val batch = JSONObject(batchJson)
    val records = batch.optJSONArray("records") ?: JSONArray()
    val hands = batch.optJSONArray("handObservations") ?: JSONArray()
    val eyes = batch.optJSONArray("eyeObservations") ?: JSONArray()
    val gaps = batch.optJSONArray("captureGaps") ?: JSONArray()
    require(manifest.optInt("gazeCount") + records.length() <= MAX_GAZE_ROWS) { "The session reached its gaze-row limit." }
    require(manifest.optInt("eyeCount") + eyes.length() <= MAX_EYE_ROWS) { "The session reached its eye-observation limit." }
    require(manifest.optInt("handCount") + hands.length() <= MAX_HAND_ROWS) { "The session reached its hand-observation limit." }
    require(manifest.optInt("gapCount") + gaps.length() <= MAX_GAP_ROWS) { "The session reached its capture-gap limit." }
    require(manifest.optLong("bytesWritten") + bytes.size <= MAX_SESSION_BYTES) { "The session reached its local storage limit." }

    FileOutputStream(File(directory, OBSERVATIONS_FILE), true).use { stream ->
      stream.write(bytes)
      stream.write('\n'.code)
      stream.flush()
      stream.fd.sync()
    }
    manifest.put("gazeCount", manifest.optInt("gazeCount") + records.length())
    manifest.put("handCount", manifest.optInt("handCount") + hands.length())
    manifest.put("eyeCount", manifest.optInt("eyeCount") + eyes.length())
    manifest.put("gapCount", manifest.optInt("gapCount") + gaps.length())
    manifest.put("bytesWritten", manifest.optLong("bytesWritten") + bytes.size)
    writeManifest(directory, manifest)
  }

  fun load(sessionId: String): String? = synchronized(lock) {
    val directory = directory(sessionId)
    if (!File(directory, MANIFEST_FILE).isFile) return null
    val manifest = readManifest(directory)
    val session = JSONObject(manifest.getJSONObject("metadata").toString())
    val records = JSONArray()
    val hands = JSONArray()
    val eyes = JSONArray()
    val gaps = JSONArray()
    val log = File(directory, OBSERVATIONS_FILE)
    if (log.isFile) {
      log.bufferedReader(Charsets.UTF_8).useLines { lines ->
        lines.filter(String::isNotBlank).forEach { line ->
          val batch = JSONObject(line)
          appendArray(records, batch.optJSONArray("records"))
          appendArray(hands, batch.optJSONArray("handObservations"))
          appendArray(eyes, batch.optJSONArray("eyeObservations"))
          appendArray(gaps, batch.optJSONArray("captureGaps"))
        }
      }
    }
    session.put("records", records)
      .put("handObservations", hands)
      .put("eyeObservations", eyes)
      .put("captureGaps", gaps)
    session.toString()
  }

  fun finish(sessionId: String, finalMetadataJson: String) = synchronized(lock) {
    val directory = directory(sessionId)
    val manifest = readManifest(directory)
    val metadata = mergeMetadata(manifest.getJSONObject("metadata"), JSONObject(finalMetadataJson))
    manifest.put("metadata", metadata).put("finished", true)
    writeManifest(directory, manifest)
  }

  fun updateMetadata(sessionId: String, metadataJson: String) = synchronized(lock) {
    val directory = directory(sessionId)
    val manifest = readManifest(directory)
    check(!manifest.optBoolean("finished", false)) { "This recording session is already finalized." }
    manifest.put("metadata", mergeMetadata(manifest.getJSONObject("metadata"), JSONObject(metadataJson)))
    writeManifest(directory, manifest)
  }

  private fun mergeMetadata(metadata: JSONObject, patch: JSONObject): JSONObject {
    val keys = patch.keys()
    while (keys.hasNext()) {
      val key = keys.next()
      if (key !in setOf("records", "handObservations", "eyeObservations", "captureGaps")) metadata.put(key, patch.get(key))
    }
    return metadata
  }

  private fun appendArray(destination: JSONArray, source: JSONArray?) {
    if (source == null) return
    for (index in 0 until source.length()) destination.put(source.get(index))
  }

  private fun directory(sessionId: String): File {
    require(sessionId.matches(Regex("[A-Za-z0-9._-]{1,80}"))) { "The recording session id is invalid." }
    return File(root, sessionId)
  }

  private fun readManifest(directory: File): JSONObject {
    val atomicFile = AtomicFile(File(directory, MANIFEST_FILE))
    check(atomicFile.baseFile.isFile) { "The recording session was not initialized." }
    return JSONObject(atomicFile.openRead().bufferedReader(Charsets.UTF_8).use { it.readText() })
  }

  private fun writeManifest(directory: File, manifest: JSONObject) {
    val atomicFile = AtomicFile(File(directory, MANIFEST_FILE))
    var stream: FileOutputStream? = null
    try {
      val output = atomicFile.startWrite()
      stream = output
      output.write(manifest.toString().toByteArray(Charsets.UTF_8))
      atomicFile.finishWrite(output)
    } catch (error: Exception) {
      stream?.let(atomicFile::failWrite)
      throw error
    }
  }

  private companion object {
    const val MANIFEST_FILE = "manifest.json"
    const val OBSERVATIONS_FILE = "observations.jsonl"
    const val MAX_BATCH_BYTES = 512 * 1024
    const val MAX_SESSION_BYTES = 128L * 1024 * 1024
    const val MAX_GAZE_ROWS = 18_000
    const val MAX_HAND_ROWS = 18_000
    const val MAX_EYE_ROWS = 36_000
    const val MAX_GAP_ROWS = 10_000
  }
}
