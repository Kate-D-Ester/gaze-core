package expo.modules.cameraruntime

/** Serializes camera ownership across eye tracking and the MJPEG creator. */
internal object CameraCaptureHost {
  private val lock = Any()
  private var state: Map<String, Any?> = mapOf("mode" to "idle")
  private var stateListener: ((Map<String, Any?>) -> Unit)? = null

  fun setStateListener(listener: ((Map<String, Any?>) -> Unit)?) {
    synchronized(lock) { stateListener = listener }
  }

  fun snapshot(): Map<String, Any?> = synchronized(lock) { state }

  fun claimEyeTracking() {
    update { current ->
      val mode = current["mode"]
      check(mode == "idle" || mode == "eye-tracking") {
        "Stop MJPEG streaming before opening eye tracking."
      }
      if (mode == "eye-tracking") current - "stopping" else eyeState(recording = false)
    }
  }

  fun beginEyeRecording(sessionId: String) {
    update { current ->
      check(current["mode"] == "eye-tracking") { "Connect both eye-tracking cameras before recording." }
      eyeState(recording = true, sessionId = sessionId)
    }
  }

  fun finishEyeRecording() {
    update { current ->
      if (current["mode"] != "eye-tracking") current else eyeState(recording = false)
    }
  }

  fun releaseEyeTracking() {
    update { current -> if (current["mode"] == "eye-tracking") mapOf("mode" to "idle") else current }
  }

  fun claimMjpeg() {
    update { current ->
      check(current["mode"] == "idle") {
        "Stop eye tracking before starting MJPEG streaming."
      }
      mapOf("mode" to "mjpeg", "streams" to emptyList<Map<String, Any?>>())
    }
  }

  fun publishMjpegState(streams: List<Map<String, Any?>>) {
    update { current ->
      check(current["mode"] == "mjpeg") { "The MJPEG stream manager does not own the cameras." }
      mapOf("mode" to "mjpeg", "streams" to streams.toList(), "recordingSources" to (current["recordingSources"] ?: emptyList<String>()))
    }
  }

  fun publishMjpegRecordings(sourceIds: List<String>) {
    update { current ->
      if (current["mode"] != "mjpeg") current else current + ("recordingSources" to sourceIds)
    }
  }

  fun releaseMjpeg() {
    update { current -> if (current["mode"] == "mjpeg") mapOf("mode" to "idle") else current }
  }

  fun markStopping() {
    update { current -> if (current["mode"] == "idle") current else current + ("stopping" to true) }
  }

  private fun eyeState(recording: Boolean, sessionId: String? = null): Map<String, Any?> = mapOf(
    "mode" to "eye-tracking",
    "recording" to recording,
    "sessionId" to sessionId,
  )

  private fun update(change: (Map<String, Any?>) -> Map<String, Any?>) {
    val next: Map<String, Any?>
    val listener: ((Map<String, Any?>) -> Unit)?
    synchronized(lock) {
      next = change(state)
      state = next
      listener = stateListener
    }
    listener?.invoke(next)
  }
}
