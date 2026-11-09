package expo.modules.cameraruntime

import android.content.Context
import android.graphics.Rect
import android.graphics.ImageFormat
import android.graphics.YuvImage
import android.hardware.camera2.CameraCharacteristics
import android.hardware.display.DisplayManager
import android.hardware.usb.UsbConstants
import android.hardware.usb.UsbManager
import android.graphics.ImageFormat.YUY2
import android.media.Image
import android.os.SystemClock
import android.os.Build
import android.view.Display
import android.view.Surface
import android.hardware.usb.UsbDeviceConnection
import com.mikimn.droiduvc.StreamFormat
import com.mikimn.droiduvc.StreamMode
import com.mikimn.droiduvc.UvcCamera
import com.mikimn.droiduvc.UvcFrameCallback
import java.io.ByteArrayOutputStream
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.CountDownLatch
import java.util.concurrent.Executors
import java.util.concurrent.atomic.AtomicBoolean

/** Owns the MJPEG creator's cameras independently of the eye/scene calibration runtime. */
internal class CameraStreamManager(
  private val context: Context,
  private val usbManager: UsbManager,
  private val catalog: CameraSourceManager,
  private val onClientCount: (Int) -> Unit,
  private val onSourceError: (String, String) -> Unit,
  private val onRecordingError: (String, String) -> Unit,
) {
  private data class Selection(
    val id: String,
    val label: String,
    val source: Map<String, Any?>,
    val requested: Map<String, Any?>,
    val width: Int,
    val height: Int,
    val fps: Int,
    val interval100ns: Long?,
    val kind: String,
    val modeFormat: String,
    val imageFormat: Int,
    val logicalCameraId: String? = null,
    val physicalCameraId: String? = null,
    val rotationDegrees: Int = 0,
  )

  private data class Result(
    var status: String = "connecting",
    var actual: Map<String, Any?>? = null,
    var error: String? = null,
  )

  private val lock = Any()
  private val jpegExecutor = Executors.newFixedThreadPool(MAX_CAMERAS) { runnable ->
    Thread(runnable, "GazeCoreMjpegEncode").apply { isDaemon = true }
  }
  private val encodePending = ConcurrentHashMap<String, AtomicBoolean>()
  private val latestFrames = ConcurrentHashMap<String, ByteArray>()
  private val transforms = ConcurrentHashMap<String, MjpegImageTransform>()
  private val transformPending = ConcurrentHashMap<String, AtomicBoolean>()
  private val cameraPerformance = ConcurrentHashMap<String, MjpegPerformanceWindow>()
  private val cameraFeeds = mutableListOf<Camera2StreamFeed>()
  private val usbFeeds = ConcurrentHashMap<String, UvcStreamFeed>()
  @Volatile private var server: MjpegServer? = null
  private val recordings = MjpegRecordingManager(context, onRecordingError) { ids ->
    CameraCaptureHost.publishMjpegRecordings(ids)
  }

  fun startRecording(sourceId: String) = synchronized(lock) {
    val streams = (CameraCaptureHost.snapshot()["streams"] as? List<*>)
      ?.mapNotNull { it as? Map<*, *> }.orEmpty()
    val stream = streams.firstOrNull { it["sourceId"] == sourceId && it["status"] == "live" }
      ?: throw IllegalStateException("Start this camera stream before recording it.")
    val mode = (stream["actualMode"] as? Map<*, *>) ?: (stream["requestedMode"] as? Map<*, *>)
    val fps = (mode?.get("fps") as? Number)?.toDouble()?.let { kotlin.math.round(it).toInt().coerceAtLeast(1) } ?: 30
    recordings.start(sourceId, fps)
  }

  fun setTransform(sourceId: String, rotation: Int, flipX: Boolean, flipY: Boolean) = synchronized(lock) {
    val streams = (CameraCaptureHost.snapshot()["streams"] as? List<*>)
      ?.mapNotNull { it as? Map<String, Any?> }.orEmpty()
    check(streams.any { it["sourceId"] == sourceId && it["status"] == "live" }) { "Start this camera stream before changing its orientation." }
    val transform = MjpegImageTransform(rotation, flipX, flipY)
    transforms[sourceId] = transform
    CameraCaptureHost.publishMjpegState(streams.map { stream ->
      if (stream["sourceId"] == sourceId) stream + ("transform" to transform.asMap()) else stream
    })
  }

  fun stopRecording(sourceId: String): Map<String, Any> = recordings.stop(sourceId)
  fun listRecordings(): Map<String, Any> = recordings.list()

  fun start(selections: List<Map<String, Any?>>): List<Map<String, Any?>> = synchronized(lock) {
    check(server == null && cameraFeeds.isEmpty() && usbFeeds.isEmpty()) { "MJPEG streaming is already active." }
    require(selections.isNotEmpty()) { "Select at least one camera to stream." }
    require(selections.size <= MAX_CAMERAS) { "Select no more than five cameras." }

    CameraCaptureHost.claimMjpeg()
    try {
      val parsed = selections.map(::parseSelection)
      val duplicateIds = parsed.groupingBy { it.id }.eachCount().filterValues { it > 1 }.keys
      require(duplicateIds.isEmpty()) {
        "A camera is selected more than once: ${duplicateIds.joinToString()}"
      }
      require(!hasDuplicateSensors(parsed)) { "The same physical camera cannot be selected more than once." }

      val results = parsed.associate { it.id to Result() }.toMutableMap()
      val usable = parsed.filter { selection ->
        when (selection.kind) {
          "builtin" -> validateBuiltinMode(selection, results[selection.id]!!)
          "uvc" -> validateUsb(selection, results[selection.id]!!)
          else -> {
            results[selection.id]!!.apply { status = "unsupported"; error = "This source cannot be streamed by the Android camera runtime." }
            false
          }
        }
      }

      val builtIns = usable.filter { it.kind == "builtin" }
      logConcurrentOpenAttempt(builtIns)
      openCameraGroups(builtIns, results)

      val usbSelections = usable.filter { it.kind == "uvc" }
      usbSelections.forEach { selection ->
        startUsbFeed(selection, results[selection.id]!!, optimizeBandwidth = usbSelections.size > 1)
      }

      val liveIds = parsed.filter { results[it.id]?.status == "live" }.map { it.id }
      if (liveIds.isEmpty()) {
        closeFeeds()
        throw IllegalStateException(parsed.mapNotNull { results[it.id]?.error }.firstOrNull()
          ?: "No selected camera produced a fresh frame.")
      }

      val activeServer = MjpegServer(onClientCount)
      activeServer.start(liveIds)
      server = activeServer
      liveIds.forEach { id -> latestFrames.remove(id)?.let { activeServer.publish(id, it) } }
      val statuses = parsed.map { selection -> resultMap(selection, results[selection.id]!!, activeServer) }
      CameraCaptureHost.publishMjpegState(statuses)
      statuses
    } catch (error: Throwable) {
      if (stopFeedsAndServer()) CameraCaptureHost.releaseMjpeg()
      throw error
    }
  }

  fun stop(): Boolean = synchronized(lock) {
    val fullyClosed = stopFeedsAndServer()
    if (fullyClosed) CameraCaptureHost.releaseMjpeg()
    fullyClosed
  }

  /** Removes only the detached UVC source and keeps unrelated stream routes alive. */
  fun handleUsbDetach(deviceId: Int): Boolean? = synchronized(lock) {
    val sourceId = "uvc:$deviceId"
    val feed = usbFeeds.remove(sourceId) ?: return null
    runCatching { feed.close() }
    markSourcesDisconnected(setOf(sourceId), "The USB camera disconnected.")
  }

  private fun parseSelection(input: Map<String, Any?>): Selection {
    val source = input["source"] as? Map<String, Any?> ?: throw IllegalArgumentException("Choose an available camera.")
    val requested = input["mode"] as? Map<String, Any?> ?: throw IllegalArgumentException("Choose a supported camera mode.")
    val id = source["id"] as? String ?: throw IllegalArgumentException("Choose an available camera.")
    val width = (requested["width"] as? Number)?.toInt() ?: 0
    val height = (requested["height"] as? Number)?.toInt() ?: 0
    val fpsValue = (requested["fps"] as? Number)?.toDouble() ?: 0.0
    require(width > 0 && height > 0 && fpsValue.isFinite() && fpsValue > 0) { "Choose a supported resolution and frame rate." }
    val fps = kotlin.math.round(fpsValue).toInt().coerceAtLeast(1)
    val rawInterval = requested["interval100ns"]
    val interval100ns = (rawInterval as? Number)?.toLong()
    require(rawInterval == null || (interval100ns != null && interval100ns in 1..0xffffffffL)) { "Choose a valid USB frame interval." }
    val kind = source["kind"] as? String ?: ""
    val requestedFormat = requested["format"] as? String ?: CameraStreamFormat.YUV.modeFormat
    val modeFormat = if (requestedFormat == "camera") CameraStreamFormat.YUV.modeFormat else requestedFormat
    val imageFormat = if (kind == "builtin" && modeFormat == CameraStreamFormat.JPEG.modeFormat) {
      ImageFormat.JPEG
    } else {
      ImageFormat.YUV_420_888
    }
    val logicalId = if (kind == "builtin") catalog.cameraId(id) else null
    if (kind == "builtin" && logicalId == null) throw IllegalArgumentException("The selected built-in camera is no longer available.")
    val physicalId = if (kind == "builtin") catalog.physicalCameraId(id) else null
    val rotationDegrees = if (kind == "builtin") {
      cameraRotationDegrees(logicalId!!, physicalId, source["facing"] as? String)
    } else 0
    return Selection(
      id = id,
      label = source["label"] as? String ?: id,
      source = source,
      requested = requested,
      width = width,
      height = height,
      fps = fps,
      interval100ns = interval100ns,
      kind = kind,
      modeFormat = modeFormat,
      imageFormat = imageFormat,
      logicalCameraId = logicalId,
      physicalCameraId = physicalId,
      rotationDegrees = rotationDegrees,
    )
  }

  private fun cameraRotationDegrees(logicalId: String, physicalId: String?, facing: String?): Int {
    val sensorOrientation = runCatching {
      catalog.streamCharacteristics(logicalId, physicalId).get(CameraCharacteristics.SENSOR_ORIENTATION)
    }.getOrNull() ?: 0
    val displayDegrees = currentDisplayRotationDegrees()
    val facingSign = if (facing == "front") 1 else -1
    return ((sensorOrientation - displayDegrees * facingSign) % 360 + 360) % 360
  }

  private fun currentDisplayRotationDegrees(): Int {
    val rotation = context.getSystemService(DisplayManager::class.java)
      ?.getDisplay(Display.DEFAULT_DISPLAY)?.rotation ?: Surface.ROTATION_0
    return when (rotation) {
      Surface.ROTATION_90 -> 90
      Surface.ROTATION_180 -> 180
      Surface.ROTATION_270 -> 270
      else -> 0
    }
  }

  private fun hasDuplicateSensors(selections: List<Selection>): Boolean {
    val keys = mutableSetOf<String>()
    return selections.any { selection ->
      val key = when (selection.kind) {
        "builtin" -> "${selection.logicalCameraId}:${selection.physicalCameraId ?: "default"}"
        "uvc" -> selection.id
        else -> selection.id
      }
      !keys.add(key)
    }
  }

  private fun logConcurrentOpenAttempt(selections: List<Selection>) {
    val logicalIds = selections.mapNotNull { it.logicalCameraId }.toSet()
    if (logicalIds.size <= 1) return

    val supportedGroups = catalog.concurrentCameraIds()
    val isAdvertised = supportedGroups.any { supported -> logicalIds.all(supported::contains) }
    if (!isAdvertised) {
      android.util.Log.w(
        "GazeCoreCamera2",
        "CameraManager does not advertise selected built-in IDs $logicalIds as concurrent " +
          "(reported groups: $supportedGroups); trying the requested cameras and relying on Camera2 open/session callbacks.",
      )
    }
  }

  private fun validateBuiltinMode(selection: Selection, result: Result): Boolean {
    if (context.checkSelfPermission(android.Manifest.permission.CAMERA) != android.content.pm.PackageManager.PERMISSION_GRANTED) {
      result.status = "permission-required"
      result.error = "Allow camera access before starting the stream."
      return false
    }
    val modes = catalog.supportedMjpegModes(selection.logicalCameraId!!, selection.physicalCameraId)
    if (modes.none {
        (it["width"] as? Int) == selection.width &&
          (it["height"] as? Int) == selection.height &&
          (it["fps"] as? Int) == selection.fps &&
          (it["format"] as? String) == selection.modeFormat
      }) {
      result.status = "unsupported"
      result.error = "The selected resolution and frame rate are not reported by this camera."
      return false
    }
    return true
  }

  private fun validateUsb(selection: Selection, result: Result): Boolean {
    val deviceId = catalog.usbDeviceId(selection.id)
    val device = deviceId?.let { wanted -> usbManager.deviceList.values.firstOrNull { it.deviceId == wanted } }
    if (device == null || (0 until device.interfaceCount).none { device.getInterface(it).interfaceClass == UsbConstants.USB_CLASS_VIDEO }) {
      result.status = "disconnected"
      result.error = "The selected USB UVC camera is no longer attached."
      return false
    }
    if (!usbManager.hasPermission(device)) {
      result.status = "permission-required"
      result.error = "Allow USB camera access before starting the stream."
      return false
    }
    return true
  }

  private fun openCameraGroups(selections: List<Selection>, results: MutableMap<String, Result>) {
    val groups = selections.groupBy { it.logicalCameraId!! }.mapValues { (_, members) ->
      val selectedFps = members.groupingBy { it.fps }.eachCount().maxByOrNull { it.value }?.key
      members.filter { member ->
        if (member.fps == selectedFps) true else {
          results[member.id]!!.apply {
            status = "unsupported"
            error = "Physical lenses on one Camera2 device must share a frame rate."
          }
          false
        }
      }
    }.filterValues { it.isNotEmpty() }
    val opened = mutableListOf<Camera2StreamFeed>()
    // Open all selected logical cameras before configuring any capture session.
    groups.forEach { (cameraId, members) ->
      val requests = members.map { selection ->
        Camera2StreamRequest(
          sourceId = selection.id,
          physicalCameraId = selection.physicalCameraId,
          width = selection.width,
          height = selection.height,
          fps = selection.fps,
          fpsRange = catalog.frameRateRange(cameraId, selection.fps),
          imageFormat = selection.imageFormat,
          rotationDegrees = selection.rotationDegrees,
        )
      }
      val rotationsBySource = requests.associate { it.sourceId to it.rotationDegrees }
      var feed: Camera2StreamFeed? = null
      try {
        val created = Camera2StreamFeed(
          context = context,
          cameraId = cameraId,
          requests = requests,
          onFrame = { sourceId, image ->
            encodeCamera2Frame(sourceId, image, rotationsBySource[sourceId] ?: 0)
          },
          onError = { sourceId, message -> jpegExecutor.execute { handleCamera2Failure(sourceId, message) } },
        )
        feed = created
        cameraFeeds.add(created)
        if (created.open()) {
          opened.add(created)
        } else {
          if (created.close()) cameraFeeds.remove(created)
          val reason = created.openFailure
            ?: "Android could not open camera $cameraId. Close other camera apps and retry."
          android.util.Log.e(
            "GazeCoreCamera2",
            "Camera group ${members.joinToString { it.id }} failed to open on camera $cameraId: $reason",
          )
          members.forEach { member ->
            results[member.id]!!.apply { status = "unsupported"; error = reason }
          }
        }
      } catch (error: Exception) {
        feed?.let { failedFeed ->
          if (runCatching { failedFeed.close() }.getOrDefault(false)) cameraFeeds.remove(failedFeed)
        }
        members.forEach { member ->
          results[member.id]!!.apply { status = "unsupported"; this.error = error.message ?: "Could not open this camera." }
        }
      }
    }

    opened.forEach { feed ->
      val groupIds = feed.sourceIds
      try {
        if (!feed.configure()) {
          groupIds.forEach { sourceId -> results[sourceId]!!.apply { status = "unsupported"; error = "Android could not configure this camera stream." } }
          if (feed.close()) cameraFeeds.remove(feed)
        }
      } catch (error: Exception) {
        groupIds.forEach { sourceId -> results[sourceId]!!.apply { status = "unsupported"; this.error = error.message ?: "Could not configure this camera stream." } }
        if (feed.close()) cameraFeeds.remove(feed)
      }
    }

    opened.filter(cameraFeeds::contains).forEach { feed ->
      val received = feed.awaitFirstFrames()
      val ids = feed.sourceIds
      ids.forEach { sourceId ->
        val result = results[sourceId]!!
        if (sourceId in received) {
          result.status = "live"
          val request = selections.first { it.id == sourceId }
          result.actual = modeMap(request.width, request.height, request.fps, request.modeFormat)
        } else {
          result.status = "stalled"
          result.error = "The camera opened but fresh frames did not arrive."
        }
      }
      if (ids.none { results[it]?.status == "live" }) {
        if (feed.close()) cameraFeeds.remove(feed)
      }
    }
  }

  private fun handleCamera2Failure(sourceId: String, message: String) {
    synchronized(lock) {
      val feed = cameraFeeds.firstOrNull { sourceId in it.sourceIds } ?: return
      val affected = feed.sourceIds.toSet()
      if (runCatching { feed.close() }.getOrDefault(false)) cameraFeeds.remove(feed)
      markSourcesDisconnected(affected, message)
    }
  }

  private fun markSourcesDisconnected(sourceIds: Set<String>, message: String): Boolean {
    recordings.stopAll(sourceIds)
    sourceIds.forEach { id ->
      latestFrames.remove(id)
      encodePending.remove(id)
      server?.removeSource(id)
    }
    val streams = (CameraCaptureHost.snapshot()["streams"] as? List<*>)
      ?.mapNotNull { it as? Map<String, Any?> }
      .orEmpty()
    val updated = streams.map { stream ->
      if (stream["sourceId"] !in sourceIds) stream else stream + mapOf(
        "status" to "disconnected",
        "url" to null,
        "error" to message,
      )
    }
    val hasLiveStreams = updated.any { it["status"] == "live" }
    if (hasLiveStreams) {
      CameraCaptureHost.publishMjpegState(updated)
    } else {
      if (stopFeedsAndServer()) {
        CameraCaptureHost.releaseMjpeg()
        CameraCaptureService.stop(context)
      } else {
        publishClosingState()
      }
    }
    sourceIds.forEach { onSourceError(it, message) }
    return hasLiveStreams
  }

  private fun startUsbFeed(selection: Selection, result: Result, optimizeBandwidth: Boolean) {
    val deviceId = catalog.usbDeviceId(selection.id) ?: run {
      result.status = "disconnected"
      result.error = "The USB camera is no longer available."
      return
    }
    val device = usbManager.deviceList.values.firstOrNull { it.deviceId == deviceId } ?: run {
      result.status = "disconnected"
      result.error = "The USB camera disconnected before streaming started."
      return
    }
    val connection: UsbDeviceConnection = usbManager.openDevice(device) ?: run {
      result.status = "disconnected"
      result.error = "Android could not open this USB camera. Check the hub's power and connection."
      return
    }
    var openedCamera: UvcCamera? = null
    try {
      val camera = UvcCamera.open(connection.fileDescriptor).also { openedCamera = it }
      val modes = camera.supportedModes()
      val supported = modes.asSequence().filter {
        it.width == selection.width && it.height == selection.height &&
          it.format.name.equals(selection.modeFormat, ignoreCase = true)
      }.mapNotNull { mode ->
        selection.interval100ns?.let { mode.forInterval(it) } ?: if (selection.interval100ns == null && mode.fps == selection.fps) mode else null
      }.firstOrNull()
      if (supported == null) {
        camera.close()
        connection.close()
        result.status = "unsupported"
        result.error = "The selected resolution and frame rate are not reported by this USB camera."
        return
      }
      val feed = UvcStreamFeed(connection, camera, supported)
      val callback = UvcFrameCallback { data, width, height, format ->
        feed.noteFrame()
        if (format == StreamFormat.MJPEG.code) {
          publishFrame(selection.id, data)
        } else if (format == StreamFormat.YUYV.code) {
          encodeYuyv(selection.id, data, width, height)
        }
      }
      val actual = camera.start(null, supported, callback, optimizeBandwidth)
      if (!actual.matchesCapture(supported)) {
        feed.close()
        throw IllegalStateException("The USB camera negotiated ${actual.width}×${actual.height} at ${actual.fps} FPS (${actual.format}) instead of the selected ${supported.width}×${supported.height} at ${supported.fps} FPS (${supported.format}).")
      }
      feed.updateMode(actual)
      usbFeeds[selection.id] = feed
      val first = feed.awaitFirstFrame()
      if (!first) {
        usbFeeds.remove(selection.id)
        feed.close()
        result.status = "stalled"
        result.error = "The USB camera opened but fresh frames did not arrive."
      } else {
        result.status = "live"
        result.actual = buildMap<String, Any> {
          put("width", actual.width); put("height", actual.height); put("fps", actual.exactFps)
          put("interval100ns", actual.interval100ns); put("format", selection.modeFormat)
          actual.intervalRange100ns?.let { range ->
            put("intervalRange100ns", mapOf("min" to range.min, "max" to range.max,
              "step" to range.step, "default" to range.defaultInterval))
          }
        }
      }
    } catch (error: Throwable) {
      runCatching { openedCamera?.close() }
      runCatching { connection.close() }
      if (error !is Exception) throw error
      result.status = "unsupported"
      result.error = error.message ?: "Could not start the USB camera."
    }
  }

  private fun encodeYuyv(sourceId: String, data: ByteArray, width: Int, height: Int) {
    encodeYuv(sourceId, data, width, height, YUY2)
  }

  private fun encodeCamera2Frame(sourceId: String, image: Image, rotationDegrees: Int): Boolean {
    val startedAtNs = SystemClock.elapsedRealtimeNanos()
    val performance = cameraPerformance.getOrPut(sourceId) { MjpegPerformanceWindow() }
    performance.recordCaptured(startedAtNs)
    logCameraPerformance(sourceId, performance)

    val pending = encodePending.getOrPut(sourceId) { AtomicBoolean(false) }
    if (!pending.compareAndSet(false, true)) {
      performance.recordDropped(startedAtNs)
      logCameraPerformance(sourceId, performance)
      return false
    }

    if (image.format == ImageFormat.JPEG) {
      return try {
        val copyStartedNs = SystemClock.elapsedRealtimeNanos()
        val jpeg = copyJpegPayload(image.planes.firstOrNull()?.buffer
          ?: throw IllegalArgumentException("Camera returned an empty JPEG image."))
        val copiedAtNs = SystemClock.elapsedRealtimeNanos()
        if (jpeg.isEmpty()) {
          performance.recordDropped(SystemClock.elapsedRealtimeNanos())
          logCameraPerformance(sourceId, performance)
          false
        } else {
          publishFrame(sourceId, jpeg)
          val publishedAtNs = SystemClock.elapsedRealtimeNanos()
          performance.recordPublished(
            byteCount = jpeg.size,
            processingNs = publishedAtNs - startedAtNs,
            nowNs = publishedAtNs,
            copyNs = copiedAtNs - copyStartedNs,
            publishNs = publishedAtNs - copiedAtNs,
          )
          logCameraPerformance(sourceId, performance)
          true
        }
      } catch (error: Exception) {
        performance.recordDropped(SystemClock.elapsedRealtimeNanos())
        logCameraPerformance(sourceId, performance)
        android.util.Log.e("GazeCoreCamera2", "Could not forward JPEG frame for $sourceId.", error)
        false
      } finally {
        pending.set(false)
      }
    }

    if (image.format != ImageFormat.YUV_420_888) {
      performance.recordDropped(SystemClock.elapsedRealtimeNanos())
      logCameraPerformance(sourceId, performance)
      pending.set(false)
      return false
    }

    val copyStartedNs = SystemClock.elapsedRealtimeNanos()
    val frame = try {
      copyYuv420ToNv21(image, rotationDegrees)
    } catch (error: Exception) {
      pending.set(false)
      performance.recordDropped(SystemClock.elapsedRealtimeNanos())
      logCameraPerformance(sourceId, performance)
      android.util.Log.e("GazeCoreCamera2", "Could not copy YUV frame for $sourceId.", error)
      return false
    }
    return enqueueYuvEncode(
      sourceId,
      frame.data,
      frame.width,
      frame.height,
      ImageFormat.NV21,
      pending,
      startedAtNs,
      SystemClock.elapsedRealtimeNanos() - copyStartedNs,
    )
  }

  private fun encodeYuv(sourceId: String, data: ByteArray, width: Int, height: Int, format: Int): Boolean {
    val pending = encodePending.getOrPut(sourceId) { AtomicBoolean(false) }
    if (!pending.compareAndSet(false, true)) return false
    return enqueueYuvEncode(sourceId, data, width, height, format, pending)
  }

  private fun enqueueYuvEncode(
    sourceId: String,
    data: ByteArray,
    width: Int,
    height: Int,
    format: Int,
    pending: AtomicBoolean,
    startedAtNs: Long? = null,
    copyNs: Long = 0L,
  ): Boolean {
    return try {
      jpegExecutor.execute {
        try {
          val encodingStartedNs = SystemClock.elapsedRealtimeNanos()
          val output = ByteArrayOutputStream()
          val encoded = YuvImage(data, format, width, height, null)
            .compressToJpeg(Rect(0, 0, width, height), 88, output)
          if (encoded) {
            val jpeg = output.toByteArray()
            val encodedAtNs = SystemClock.elapsedRealtimeNanos()
            publishFrame(sourceId, jpeg)
            if (startedAtNs != null) {
              val publishedAtNs = SystemClock.elapsedRealtimeNanos()
              val performance = cameraPerformance.getOrPut(sourceId) { MjpegPerformanceWindow() }
              performance.recordPublished(
                byteCount = jpeg.size,
                processingNs = publishedAtNs - startedAtNs,
                nowNs = publishedAtNs,
                copyNs = copyNs,
                encodeNs = encodedAtNs - encodingStartedNs,
                publishNs = publishedAtNs - encodedAtNs,
              )
              logCameraPerformance(sourceId, performance)
            }
          } else if (startedAtNs != null) {
            val nowNs = SystemClock.elapsedRealtimeNanos()
            val performance = cameraPerformance.getOrPut(sourceId) { MjpegPerformanceWindow() }
            performance.recordDropped(nowNs)
            logCameraPerformance(sourceId, performance)
          }
        } catch (error: Exception) {
          if (startedAtNs != null) {
            val nowNs = SystemClock.elapsedRealtimeNanos()
            val performance = cameraPerformance.getOrPut(sourceId) { MjpegPerformanceWindow() }
            performance.recordDropped(nowNs)
            logCameraPerformance(sourceId, performance)
          }
          android.util.Log.w("GazeCoreCamera2", "Could not encode YUV frame for $sourceId.", error)
        } finally {
          pending.set(false)
        }
      }
      true
    } catch (_: Exception) {
      pending.set(false)
      if (startedAtNs != null) {
        val nowNs = SystemClock.elapsedRealtimeNanos()
        val performance = cameraPerformance.getOrPut(sourceId) { MjpegPerformanceWindow() }
        performance.recordDropped(nowNs)
        logCameraPerformance(sourceId, performance)
      }
      false
    }
  }

  private fun logCameraPerformance(sourceId: String, performance: MjpegPerformanceWindow) {
    val snapshot = performance.snapshotIfReady(SystemClock.elapsedRealtimeNanos()) ?: return
    android.util.Log.i(
      "GazeCoreMjpegPerf",
      "source=$sourceId captureFps=${"%.1f".format(snapshot.captureFps)} " +
        "publishedFps=${"%.1f".format(snapshot.publishedFps)} dropped=${snapshot.droppedFrames} " +
        "avgProcessMs=${"%.1f".format(snapshot.averageProcessingMs)} " +
        "avgCopyMs=${"%.1f".format(snapshot.averageCopyMs)} " +
        "avgEncodeMs=${"%.1f".format(snapshot.averageEncodeMs)} " +
        "avgPublishMs=${"%.1f".format(snapshot.averagePublishMs)} " +
        "jpegKiBps=${"%.1f".format(snapshot.jpegBytesPerSecond / 1024.0)}",
    )
  }

  private fun copyYuv420ToNv21(image: Image, rotationDegrees: Int): Nv21Frame {
    val planes = image.planes
    require(planes.size == 3) { "Camera did not provide three YUV planes." }
    return copyYuv420ToNv21(
      sourceWidth = image.width,
      sourceHeight = image.height,
      rotationDegrees = rotationDegrees,
      yPlane = Yuv420Plane(planes[0].buffer, planes[0].rowStride, planes[0].pixelStride),
      uPlane = Yuv420Plane(planes[1].buffer, planes[1].rowStride, planes[1].pixelStride),
      vPlane = Yuv420Plane(planes[2].buffer, planes[2].rowStride, planes[2].pixelStride),
    )
  }

  private fun publishFrame(sourceId: String, jpeg: ByteArray) {
    val activeServer = server
    val transform = transforms[sourceId]
    if (activeServer == null || transform == null || transform.isIdentity) {
      recordings.publish(sourceId, jpeg)
      if (activeServer == null) latestFrames[sourceId] = jpeg else activeServer.publish(sourceId, jpeg)
      return
    }
    val pending = transformPending.getOrPut(sourceId) { AtomicBoolean(false) }
    if (!pending.compareAndSet(false, true)) return
    try {
      jpegExecutor.execute {
        try {
          val output = transform.apply(jpeg)
          if (server === activeServer && transforms[sourceId] == transform) {
            recordings.publish(sourceId, output)
            activeServer.publish(sourceId, output)
          }
        } catch (error: Exception) {
          android.util.Log.w("GazeCoreMjpeg", "Could not transform camera frame for $sourceId", error)
        } finally { pending.set(false) }
      }
    } catch (_: java.util.concurrent.RejectedExecutionException) { pending.set(false) }
  }

  private fun resultMap(selection: Selection, result: Result, activeServer: MjpegServer): Map<String, Any?> = buildMap {
    put("sourceId", selection.id)
    put("label", selection.label)
    put("requestedMode", selection.requested)
    selection.source["modes"]?.let { put("availableModes", it) }
    put("actualMode", result.actual)
    put("status", result.status)
    put("url", if (result.status == "live") activeServer.urlFor(selection.id) else null)
    put("error", result.error)
  }

  private fun modeMap(width: Int, height: Int, fps: Int, format: String? = null): Map<String, Any> = buildMap {
    put("width", width)
    put("height", height)
    put("fps", fps)
    if (format != null) put("format", format)
  }

  private fun stopFeedsAndServer(): Boolean {
    recordings.stopAll()
    server?.stop()
    server = null
    cameraFeeds.toList().forEach { feed ->
      if (runCatching { feed.close() }.getOrDefault(false)) cameraFeeds.remove(feed)
    }
    usbFeeds.values.toList().forEach { runCatching { it.close() } }
    usbFeeds.clear()
    latestFrames.clear()
    encodePending.clear()
    transforms.clear()
    transformPending.clear()
    if (cameraFeeds.isNotEmpty()) {
      publishClosingState()
      return false
    }
    return true
  }

  private fun closeFeeds(): Boolean {
    cameraFeeds.toList().forEach { feed ->
      if (runCatching { feed.close() }.getOrDefault(false)) cameraFeeds.remove(feed)
    }
    usbFeeds.values.toList().forEach { runCatching { it.close() } }
    usbFeeds.clear()
    latestFrames.clear()
    return cameraFeeds.isEmpty()
  }

  private fun publishClosingState() {
    val streams = (CameraCaptureHost.snapshot()["streams"] as? List<*>)
      ?.mapNotNull { it as? Map<String, Any?> }
      .orEmpty()
    CameraCaptureHost.publishMjpegState(streams.map { stream ->
      stream + mapOf("status" to "stopping", "url" to null, "error" to "Waiting for Android to release the camera.")
    })
    CameraCaptureHost.markStopping()
  }

  private class UvcStreamFeed(
    private val connection: UsbDeviceConnection,
    private val camera: UvcCamera,
    mode: StreamMode,
  ) : CameraFeed {
    private val firstFrame = CountDownLatch(1)
    @Volatile var mode: StreamMode = mode
      private set

    fun noteFrame() = firstFrame.countDown()
    fun updateMode(actual: StreamMode) { mode = actual }
    fun awaitFirstFrame(): Boolean = firstFrame.await(8, java.util.concurrent.TimeUnit.SECONDS)

    override fun close(): Boolean {
      runCatching { camera.stop() }
      runCatching { camera.close() }
      runCatching { connection.close() }
      return true
    }
  }

  private companion object {
    const val MAX_CAMERAS = 5
  }
}
