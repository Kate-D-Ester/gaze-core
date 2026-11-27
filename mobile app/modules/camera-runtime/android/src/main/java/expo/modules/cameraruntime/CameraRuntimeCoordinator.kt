package expo.modules.cameraruntime

import android.app.PendingIntent
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.hardware.usb.UsbDevice
import android.hardware.usb.UsbManager
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.os.SystemClock
import android.util.Base64
import android.graphics.ImageFormat
import android.graphics.Rect
import android.graphics.YuvImage
import android.graphics.BitmapFactory
import android.view.Surface
import com.mikimn.droiduvc.StreamFormat
import com.mikimn.droiduvc.StreamMode
import com.mikimn.droiduvc.UvcCamera
import com.mikimn.droiduvc.isUvc
import expo.modules.kotlin.Promise
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicBoolean
import java.util.concurrent.atomic.AtomicLong
import java.util.concurrent.Executors
import java.io.ByteArrayOutputStream
import java.util.Locale
import org.json.JSONArray
import org.json.JSONObject

object CameraRuntimeRegistry {
  @Volatile var current: CameraRuntimeCoordinator? = null
}

internal interface CameraFeed {
  fun close(): Boolean
}

private class UvcFeed(
  private val connection: android.hardware.usb.UsbDeviceConnection,
  private val camera: UvcCamera,
  surface: Surface?,
  mode: StreamMode,
  private val onFrame: com.mikimn.droiduvc.UvcFrameCallback,
) : CameraFeed {
  private var surface: Surface? = surface
  private var mode: StreamMode = mode
  @Volatile var headlessActive: Boolean = true
    private set

  private fun startExact(nextSurface: Surface?): StreamMode {
    val actual = camera.start(nextSurface, mode, onFrame)
    if (!actual.matchesCapture(mode)) {
      camera.stop()
      throw IllegalStateException("The USB camera could not restore the selected mode.")
    }
    return actual
  }

  @Synchronized
  fun detachPreview(): Boolean {
    if (surface == null) return true
    headlessActive = false
    return runCatching {
      camera.stop()
      surface?.release()
      surface = null
      mode = startExact(null)
      headlessActive = true
    }.isSuccess
  }

  @Synchronized
  fun attachPreview(nextSurface: Surface): Boolean = runCatching {
    camera.stop()
    surface?.release()
    mode = startExact(nextSurface)
    surface = nextSurface
    headlessActive = true
  }.isSuccess.also { attached ->
    if (!attached) {
      runCatching { camera.stop() }
      val fallback = runCatching {
        mode = startExact(null)
        surface = null
        headlessActive = true
      }.isSuccess
      if (!fallback) headlessActive = false
    }
  }

  @Synchronized
  override fun close(): Boolean {
    runCatching { camera.stop() }
    runCatching { camera.close() }
    runCatching { connection.close() }
    runCatching { surface?.release() }
    surface = null
    headlessActive = false
    return true
  }
}

class CameraRuntimeCoordinator(
  private val context: Context,
  private val usbManager: UsbManager,
  sendEvent: (Map<String, Any?>) -> Unit,
) {
  @Volatile private var sendEvent: (Map<String, Any?>) -> Unit = sendEvent
  @Volatile private var moduleDetached = false
  private val catalog = CameraSourceManager(context, usbManager)
  private val recordingSessionStore = RecordingSessionStore(context)
  private val streamManager = CameraStreamManager(
    context,
    usbManager,
    catalog,
    onClientCount = { count -> sendEvent(mapOf("type" to "mjpeg-clients", "count" to count)) },
    onRecordingError = { sourceId, message ->
      sendEvent(mapOf("type" to "mjpeg-recording-error", "sourceId" to sourceId, "message" to message))
    },
    onSourceError = { sourceId, message ->
      sendEvent(
        mapOf(
          "type" to "error",
          "sourceId" to sourceId,
          "code" to "CAMERA_STREAM_SOURCE_FAILED",
          "message" to message,
          "recoverable" to true,
        ),
      )
    },
  )
  private val previews = java.util.concurrent.ConcurrentHashMap<String, CameraPreviewView>()
  private val activeFeeds = java.util.concurrent.ConcurrentHashMap<String, CameraFeed>()
  private val activeCamera2Feeds = java.util.concurrent.ConcurrentHashMap<String, Camera2Feed>()
  @Volatile private var mjpegServer: MjpegServer? = null
  private val uvcFrameExecutor = Executors.newFixedThreadPool(3) { runnable ->
    Thread(runnable, "GazeCoreUvcFrame").apply { isDaemon = true }
  }
  private val uvcFramePending = java.util.concurrent.ConcurrentHashMap<String, AtomicBoolean>()
  private val previewDimensions = java.util.concurrent.ConcurrentHashMap<String, Pair<Int, Int>>()
  private val previewBufferSizes = java.util.concurrent.ConcurrentHashMap<String, Pair<Int, Int>>()
  private val previewFrameRates = java.util.concurrent.ConcurrentHashMap<String, Int>()
  private val activeSourceIds = java.util.concurrent.ConcurrentHashMap<String, String>()
  private val headlessFrameRoles = java.util.concurrent.ConcurrentHashMap.newKeySet<String>()
  private val mjpegSourceRoles = java.util.concurrent.ConcurrentHashMap.newKeySet<String>()
  private val liveRoles = java.util.concurrent.ConcurrentHashMap.newKeySet<String>()
  private val eyeFrameIds = AtomicLong(0)
  private val eyeFramePending = java.util.concurrent.ConcurrentHashMap<String, AtomicBoolean>()
  private val eyeFrameDemand = java.util.concurrent.ConcurrentHashMap<String, EyeFrameDemand>()
  private val eyeFrameExecutor = Executors.newFixedThreadPool(2) { runnable ->
    Thread(runnable, "GazeCoreEyeFrames").apply { isDaemon = true }
  }
  private val sceneFrameIds = AtomicLong(0)
  private val sceneInferenceExecutor = Executors.newSingleThreadExecutor { runnable ->
    Thread(runnable, "GazeCoreSceneInference").apply { isDaemon = true }
  }
  private val sceneInferencePending = AtomicBoolean(false)
  private val handDetectorErrorSent = AtomicBoolean(false)
  private val videoRecorders = java.util.concurrent.ConcurrentHashMap<String, SurfaceFrameRecorder>()
  private val recordingStopRequested = AtomicBoolean(false)
  private val recordingFrameOrigins = java.util.concurrent.ConcurrentHashMap<String, Pair<Long, Long>>()
  private val recordingSnapshotPending = java.util.concurrent.ConcurrentHashMap<String, AtomicBoolean>()
  private val recordingExecutor = Executors.newSingleThreadExecutor { runnable ->
    Thread(runnable, "GazeCoreVideoRecording").apply { isDaemon = true }
  }
  @Volatile private var recordingStartedAtMs = 0L
  @Volatile private var recordingSessionId: String? = null
  @Volatile private var activityForeground = true
  private var handLandmarker: HandLandmarkerAdapter? = null
  private var lastHandTimestampMs = 0L
  private var lastSceneObservationAtNs = 0L
  private val permissionPromises = java.util.concurrent.ConcurrentHashMap<Int, Promise>()
  private val permissionAction = "${context.packageName}.CAMERA_RUNTIME_USB_PERMISSION"
  private var usbReceiverRegistered = false
  @Volatile private var closed = false

  private val usbReceiver = object : BroadcastReceiver() {
    override fun onReceive(receiverContext: Context, intent: Intent) {
      when (intent.action) {
        permissionAction -> {
          val device = intent.usbDeviceExtra()
          val granted = intent.getBooleanExtra(UsbManager.EXTRA_PERMISSION_GRANTED, false)
          val id = device?.deviceId
          if (id != null) permissionPromises.remove(id)?.resolve(granted)
        }
        UsbManager.ACTION_USB_DEVICE_ATTACHED -> notifySourceListChanged()
        UsbManager.ACTION_USB_DEVICE_DETACHED -> {
          val device = intent.usbDeviceExtra()
          if (device != null) handleUsbDetached(device)
          notifySourceListChanged()
        }
      }
    }
  }

  fun startObservingUsbChanges() {
    moduleDetached = false
    if (usbReceiverRegistered) {
      CameraRuntimeRegistry.current = this
      return
    }
    val filter = IntentFilter().apply {
      addAction(permissionAction)
      addAction(UsbManager.ACTION_USB_DEVICE_ATTACHED)
      addAction(UsbManager.ACTION_USB_DEVICE_DETACHED)
    }
    if (Build.VERSION.SDK_INT >= 33) {
      context.registerReceiver(usbReceiver, filter, Context.RECEIVER_NOT_EXPORTED)
    } else {
      @Suppress("DEPRECATION")
      context.registerReceiver(usbReceiver, filter)
    }
    usbReceiverRegistered = true
    CameraRuntimeRegistry.current = this
  }

  fun onActivityBackground() {
    activityForeground = false
  }

  fun onActivityForeground() {
    activityForeground = true
  }

  fun stopObservingUsbChanges(clearRegistry: Boolean = true) {
    if (usbReceiverRegistered) {
      runCatching { context.unregisterReceiver(usbReceiver) }
      usbReceiverRegistered = false
      permissionPromises.values.forEach { it.resolve(false) }
      permissionPromises.clear()
    }
    if (clearRegistry && CameraRuntimeRegistry.current === this) CameraRuntimeRegistry.current = null
  }

  fun setEventSink(sink: (Map<String, Any?>) -> Unit) {
    moduleDetached = false
    sendEvent = sink
  }

  fun detachFromModule() {
    moduleDetached = true
    sendEvent = {}
    stopObservingUsbChanges(clearRegistry = false)
  }

  fun discoverSources(): List<Map<String, Any>> = catalog.discoverSources()

  fun getCameraModes(sourceId: String): List<Map<String, Any>> {
    val cameraId = catalog.cameraId(sourceId)
    if (cameraId != null) return catalog.supportedMjpegModes(cameraId, catalog.physicalCameraId(sourceId))

    val deviceId = catalog.usbDeviceId(sourceId)
      ?: throw IllegalArgumentException("Choose an available camera.")
    val device = usbManager.deviceList.values.firstOrNull { it.deviceId == deviceId }
      ?: throw IllegalStateException("The USB camera was disconnected.")
    if (!usbManager.hasPermission(device)) {
      throw IllegalStateException("Allow USB camera access before loading its modes.")
    }
    val connection = usbManager.openDevice(device)
      ?: throw IllegalStateException("Android could not open the USB camera. Check the hub's power and connection.")
    return try {
      UvcCamera.open(connection.fileDescriptor).use { camera ->
        camera.supportedModes().map { mode ->
          buildMap<String, Any> {
            put("width", mode.width)
            put("height", mode.height)
            put("fps", mode.exactFps)
            put("interval100ns", mode.interval100ns)
            put("format", mode.format.name.lowercase(Locale.ROOT))
            mode.intervalRange100ns?.let { range ->
              put("intervalRange100ns", mapOf("min" to range.min, "max" to range.max,
                "step" to range.step, "default" to range.defaultInterval))
            }
          }
        }.distinctBy { listOf(it["width"], it["height"], it["interval100ns"], it["intervalRange100ns"], it["format"]) }
      }
    } finally {
      connection.close()
    }
  }

  fun startMjpegBatch(selections: List<Map<String, Any?>>): List<Map<String, Any?>> {
    val usesUsb = selections.any { selection ->
      (selection["source"] as? Map<*, *>)?.get("kind") == "uvc"
    }
    CameraCaptureService.start(context, usesUsb)
    return try {
      streamManager.start(selections)
    } catch (error: Throwable) {
      if (CameraCaptureHost.snapshot()["mode"] != "mjpeg") CameraCaptureService.stop(context)
      throw error
    }
  }

  fun setMjpegTransform(sourceId: String, rotation: Int, flipX: Boolean, flipY: Boolean) = streamManager.setTransform(sourceId, rotation, flipX, flipY)
  fun startMjpegRecording(sourceId: String) = streamManager.startRecording(sourceId)
  fun stopMjpegRecording(sourceId: String): Map<String, Any> = streamManager.stopRecording(sourceId)
  fun listMjpegRecordings(): Map<String, Any> = streamManager.listRecordings()

  fun stopMjpegBatch() {
    if (!streamManager.stop()) {
      throw IllegalStateException("Android is still closing a camera. Retry Stop before starting another camera job.")
    }
    CameraCaptureService.stop(context)
  }

  fun stopBackgroundJob(reason: String): Boolean {
    return when (CameraCaptureHost.snapshot()["mode"] as? String) {
      "mjpeg" -> {
        val stopped = streamManager.stop()
        if (stopped) CameraCaptureService.stop(context)
        stopped
      }
      "eye-tracking" -> {
        val (sessionId, videos) = synchronized(this) {
          val id = recordingSessionId
          id to stopRecording(reason, stopService = false)
        }
        if (sessionId != null) {
          sendEvent(
            mapOf(
              "type" to "recording-stopped",
              "sessionId" to sessionId,
              "reason" to reason,
              "videos" to videos,
            ),
          )
        }
        close(reason)
      }
      else -> true
    }
  }

  fun startMjpegServer(): Map<String, Any> {
    if (!activeSourceIds.containsKey("scene")) {
      throw IllegalStateException("Connect a camera before starting the stream.")
    }
    if (mjpegServer != null) throw IllegalStateException("The MJPEG stream is already running.")
    CameraCaptureHost.claimMjpeg()
    val server = MjpegServer { count ->
      sendEvent(mapOf("type" to "mjpeg-clients", "count" to count))
    }
    return try {
      server.start().also { mjpegServer = server }
    } catch (error: Exception) {
      server.stop()
      CameraCaptureHost.releaseMjpeg()
      throw error
    }
  }

  fun stopMjpegServer() {
    mjpegServer?.stop()
    mjpegServer = null
    CameraCaptureHost.releaseMjpeg()
  }

  fun captureSceneSnapshot(sessionId: String): String {
    val view = previews["scene"] ?: throw IllegalStateException("Keep the scene preview visible before capturing a heatmap background.")
    val (width, height) = previewDimensions["scene"] ?: (640 to 480)
    val bitmap = snapshotOnMainThread(view, width, height)
      ?: throw IllegalStateException("Wait for a live scene frame before capturing a heatmap background.")
    val safeId = sessionId.replace(Regex("[^A-Za-z0-9._-]"), "_").take(80)
    val directory = java.io.File(context.filesDir, "recordings").apply { if (!exists()) mkdirs() }
    val file = java.io.File(directory, "$safeId-scene.jpg")
    try {
      file.outputStream().use { stream ->
        if (!bitmap.compress(android.graphics.Bitmap.CompressFormat.JPEG, 92, stream)) {
          throw IllegalStateException("Could not save a scene-camera snapshot.")
        }
      }
    } finally {
      bitmap.recycle()
    }
    return android.net.Uri.fromFile(file).toString()
  }

  fun requestPermission(sourceId: String, promise: Promise) {
    val deviceId = catalog.usbDeviceId(sourceId)
    if (deviceId == null) {
      promise.resolve(true)
      return
    }
    if (!catalog.supportsUsbHost()) {
      promise.resolve(false)
      return
    }
    val device = usbManager.deviceList.values.firstOrNull { it.deviceId == deviceId }
    if (device == null || !device.isUvc) {
      promise.resolve(false)
      return
    }
    if (usbManager.hasPermission(device)) {
      promise.resolve(true)
      return
    }

    permissionPromises[deviceId] = promise
    val permissionIntent = Intent(permissionAction).setPackage(context.packageName)
    val flags = PendingIntent.FLAG_UPDATE_CURRENT or
      if (Build.VERSION.SDK_INT >= 31) PendingIntent.FLAG_MUTABLE else 0
    val pendingIntent = PendingIntent.getBroadcast(context, deviceId, permissionIntent, flags)
    usbManager.requestPermission(device, pendingIntent)
  }

  fun canOpenPair(eye: Map<String, Any?>, scene: Map<String, Any?>): Map<String, Any?> {
    val eyeId = eye["id"] as? String
    val sceneId = scene["id"] as? String
    if (eyeId.isNullOrBlank() || sceneId.isNullOrBlank()) {
      return unsupported("Choose one camera for each role.")
    }
    if (eyeId == sceneId) return unsupported("Use a different physical camera for each role.")

    val eyeKind = eye["kind"] as? String
    val sceneKind = scene["kind"] as? String
    if (eyeKind !in setOf("builtin", "uvc", "stream") || sceneKind !in setOf("builtin", "uvc", "stream")) {
      return unsupported("One of the selected camera sources is not available on Android.")
    }
    if ((eyeKind == "uvc" || sceneKind == "uvc") && !catalog.supportsUsbHost()) {
      return unsupported("This Android device does not report USB-host support.")
    }
    if (eyeKind == "stream" || sceneKind == "stream") {
      if (eyeKind == "stream" && !validStreamUrl(eye["url"] as? String)) {
        return unsupported("Enter a complete HTTP(S) MJPEG / video stream URL without embedded credentials.")
      }
      if (sceneKind == "stream" && !validStreamUrl(scene["url"] as? String)) {
        return unsupported("Enter a complete HTTP(S) MJPEG / video stream URL without embedded credentials.")
      }
      return mapOf("supported" to true)
    }
    if (eyeKind == "builtin" && sceneKind == "builtin") {
      val first = catalog.cameraId(eyeId) ?: return unsupported("The eye camera is unavailable.")
      val second = catalog.cameraId(sceneId) ?: return unsupported("The scene camera is unavailable.")
      if (!catalog.concurrentBuiltIns(first, second)) {
        android.util.Log.w("GazeCoreCamera2", "CameraManager does not advertise $first and $second as concurrent; trying the requested sources and relying on camera open results.")
      }
    }
    return mapOf("supported" to true)
  }

  private fun validStreamUrl(value: String?): Boolean = runCatching {
    val url = java.net.URL(value?.trim() ?: return false)
    url.protocol in setOf("http", "https") && url.host.isNotBlank() && url.userInfo == null
  }.getOrDefault(false)

  fun openSource(role: String, source: Map<String, Any?>, promise: Promise) {
    if (role !in setOf("eye", "scene")) {
      promise.reject("CAMERA_ROLE_INVALID", "Choose the eye or scene camera role.", null)
      return
    }
    val sourceId = source["id"] as? String
    val kind = source["kind"] as? String
    if (sourceId.isNullOrBlank() || kind !in setOf("builtin", "uvc", "stream")) {
      promise.reject("CAMERA_SOURCE_INVALID", "Choose an available camera source.", null)
      return
    }
    if (kind == "uvc" && !catalog.supportsUsbHost()) {
      promise.reject("CAMERA_SOURCE_UNSUPPORTED", "This Android device does not report USB-host support.", null)
      return
    }
    if (kind == "stream" && !validStreamUrl(source["url"] as? String)) {
      promise.reject("CAMERA_SOURCE_INVALID", "Enter a complete HTTP(S) MJPEG / video stream URL without embedded credentials.", null)
      return
    }
    val view = previews[role]
    if (view?.surfaceTexture() == null) {
      promise.reject("CAMERA_PREVIEW_NOT_READY", "Keep the camera preview visible, then connect again.", null)
      return
    }

    if (!closeRole(role)) {
      promise.reject("CAMERA_CLOSE_PENDING", "Android is still closing this camera. Wait briefly, then retry.", null)
      return
    }
    try {
      CameraCaptureHost.claimEyeTracking()
    } catch (error: Exception) {
      promise.reject("CAMERA_CAPTURE_BUSY", error.message ?: "Another camera job is active.", error)
      return
    }
    closed = false
    if (source["streaming"] == true) mjpegSourceRoles.add(role)
    activeSourceIds[role] = sourceId
    emitSourceState(role, sourceId, "connecting")
    Thread({
      val firstFrame = CountDownLatch(1)
      val failure = arrayOfNulls<String>(1)
      try {
        openSource(role, source, view, firstFrame, failure)
        failure[0]?.let { throw IllegalStateException(it) }
        if (!firstFrame.await(15, TimeUnit.SECONDS)) {
          throw IllegalStateException("The camera opened but fresh preview frames did not arrive.")
        }
        promise.resolve(null)
      } catch (error: Exception) {
        closeRole(role)
        val message = error.message ?: "Could not start the camera source."
        emitError(role, "CAMERA_SOURCE_OPEN_FAILED", message)
        promise.reject("CAMERA_SOURCE_OPEN_FAILED", message, error)
      }
    }, "GazeCoreCameraOpen-$role").start()
  }

  fun openPair(input: Map<String, Any?>, promise: Promise) {
    val eye = input["eye"] as? Map<String, Any?>
    val scene = input["scene"] as? Map<String, Any?>
    if (eye == null || scene == null) {
      promise.reject("CAMERA_PAIR_INVALID", "Choose an eye and scene camera.", null)
      return
    }
    @Suppress("UNCHECKED_CAST")
    val secondEye = input["eye2"] as? Map<String, Any?>
    val sourcePairs = if (secondEye == null) listOf(eye to scene) else listOf(eye to secondEye, eye to scene, secondEye to scene)
    for ((first, second) in sourcePairs) {
      val allowed = canOpenPair(first, second)
      if (allowed["supported"] != true) {
        promise.reject("CAMERA_PAIR_UNSUPPORTED", allowed["reason"] as? String ?: "This camera combination is unavailable.", null)
        return
      }
    }

    val eyeId = eye["id"] as String
    val sceneId = scene["id"] as String
    val eyeView = previews["eye"]
    val sceneView = previews["scene"]
    val secondEyeView = if (secondEye != null) previews["eye2"] else null
    if (eyeView?.surfaceTexture() == null || sceneView?.surfaceTexture() == null || (secondEye != null && secondEyeView?.surfaceTexture() == null)) {
      promise.reject("CAMERA_PREVIEW_NOT_READY", "Keep both camera previews visible, then connect again.", null)
      return
    }

    if (!close("camera-switch")) {
      promise.reject("CAMERA_CLOSE_PENDING", "Android is still closing a camera. Wait briefly, then retry.", null)
      return
    }
    try {
      CameraCaptureHost.claimEyeTracking()
    } catch (error: Exception) {
      promise.reject("CAMERA_CAPTURE_BUSY", error.message ?: "Another camera job is active.", error)
      return
    }
    closed = false
    val latch = CountDownLatch(if (secondEye == null) 2 else 3)
    val failure = arrayOfNulls<String>(1)
    activeSourceIds["eye"] = eyeId
    activeSourceIds["scene"] = sceneId
    emitSourceState("eye", eyeId, "connecting")
    emitSourceState("scene", sceneId, "connecting")
    if (secondEye != null) {
      val secondId = secondEye["id"] as String
      activeSourceIds["eye2"] = secondId
      emitSourceState("eye2", secondId, "connecting")
    }

    val optimizeUsbBandwidth = listOfNotNull(eye, secondEye, scene).count { it["kind"] == "uvc" } > 1
    Thread({
      try {
        openSource("eye", eye, eyeView, latch, failure, optimizeUsbBandwidth)
        if (secondEye != null && secondEyeView != null) openSource("eye2", secondEye, secondEyeView, latch, failure, optimizeUsbBandwidth)
        openSource("scene", scene, sceneView, latch, failure, optimizeUsbBandwidth)
        if (failure[0] != null) throw IllegalStateException(failure[0])
        val firstFramesArrived = latch.await(15, TimeUnit.SECONDS)
        if (!firstFramesArrived) throw IllegalStateException("The camera opened but fresh preview frames did not arrive.")
        promise.resolve(null)
      } catch (error: Exception) {
        close()
        val message = error.message ?: "Could not start both camera sources."
        emitError(null, "CAMERA_PAIR_OPEN_FAILED", message)
        promise.reject("CAMERA_PAIR_OPEN_FAILED", message, error)
      }
    }, "GazeCoreCameraPairOpen").start()
  }

  private fun openSource(
    role: String,
    source: Map<String, Any?>,
    view: CameraPreviewView,
    firstFrames: CountDownLatch,
    failure: Array<String?>,
    optimizeUsbBandwidth: Boolean = false,
  ) {
    val sourceId = source["id"] as String
    when (source["kind"] as? String) {
      "builtin" -> {
        val cameraId = catalog.cameraId(sourceId)
          ?: throw IllegalStateException("The selected $role camera is no longer available.")
        val texture = view.surfaceTexture()
          ?: throw IllegalStateException("The $role camera preview is not ready.")
        val streaming = source["streaming"] == true
        val selectedMode = source["selectedMode"] as? Map<String, Any?>
        val feed = Camera2Feed(
          context,
          cameraId,
          texture,
          { firstFrames.countDown() },
          { message -> failure[0] = message },
          if (streaming) ({ jpeg -> mjpegServer?.publishFrame(jpeg) }) else null,
          catalog.physicalCameraId(sourceId),
          { jpeg ->
            headlessFrameRoles.add(role)
            onNativeJpegFrame(role, jpeg)
          },
        )
        activeCamera2Feeds[role] = feed
        val configuration = catalog.previewConfiguration(cameraId, role, selectedMode, true, catalog.physicalCameraId(sourceId))
        val size = configuration.size
        previewDimensions[role] = size.width to size.height
        previewFrameRates[role] = configuration.framesPerSecond
          previewBufferSizes[role] = configuration.previewSize.width to configuration.previewSize.height
          view.setBufferSize(configuration.previewSize.width, configuration.previewSize.height)
        feed.start(
          size.width,
          size.height,
          configuration.frameRateRange,
          configuration.previewSize.width,
          configuration.previewSize.height,
        )
        if (!feed.awaitOpened()) throw IllegalStateException("Android could not open the selected $role camera.")
      }
      "uvc" -> {
        val deviceId = catalog.usbDeviceId(sourceId)
          ?: throw IllegalStateException("The selected USB camera is unavailable.")
        val device = usbManager.deviceList.values.firstOrNull { it.deviceId == deviceId }
          ?: throw IllegalStateException("The USB camera was disconnected.")
        if (!device.isUvc) throw IllegalStateException("The attached USB device does not expose a UVC video interface.")
        if (!usbManager.hasPermission(device)) throw IllegalStateException("Allow USB camera access before connecting this source.")
        val connection = usbManager.openDevice(device)
          ?: throw IllegalStateException("Android could not open the USB camera. Check the hub's power and connection.")
        var camera: UvcCamera? = null
        var surface: Surface? = null
        try {
          val openedCamera = UvcCamera.open(connection.fileDescriptor)
          camera = openedCamera
          val supportedModes = openedCamera.supportedModes()
          if (supportedModes.isEmpty()) {
            throw IllegalStateException("This UVC camera did not report a renderable MJPEG or YUYV mode.")
          }
          val previewSurface = view.createSurface()
            ?: throw IllegalStateException("The $role camera preview is not ready.")
          surface = previewSurface
          val selectedMode = source["selectedMode"] as? Map<String, Any?>
          val requestedWidth = (selectedMode?.get("width") as? Number)?.toInt()
          val requestedHeight = (selectedMode?.get("height") as? Number)?.toInt()
          val requestedFps = (selectedMode?.get("fps") as? Number)?.toDouble()
          val requestedInterval = (selectedMode?.get("interval100ns") as? Number)?.toLong()
          val requestedFormat = (selectedMode?.get("format") as? String)?.uppercase(Locale.ROOT)
          val requestedSelectedMode = supportedModes.asSequence().filter { mode ->
            requestedWidth == mode.width && requestedHeight == mode.height &&
              (requestedFormat == null || requestedFormat == mode.format.name)
          }.mapNotNull { mode ->
            if (requestedInterval != null) mode.forInterval(requestedInterval)
            else mode.takeIf { requestedFps != null && kotlin.math.abs(requestedFps - it.exactFps) < 0.05 }
          }.firstOrNull()
          if (selectedMode != null && requestedSelectedMode == null) {
            throw IllegalArgumentException("The selected USB camera mode is no longer available. Choose another resolution and frame rate.")
          }
          val candidates = if (requestedSelectedMode != null) {
            listOf(requestedSelectedMode)
          } else if (role == "scene") {
            supportedModes.sortedWith(
              compareByDescending<StreamMode> { it.exactFps }
                .thenByDescending { it.width.toLong() * it.height }
                .thenBy { if (it.format == StreamFormat.MJPEG) 0 else 1 },
            )
          } else {
            supportedModes.sortedWith(
              compareBy<StreamMode> { kotlin.math.abs(it.width - 640) + kotlin.math.abs(it.height - 480) }
                .thenByDescending { it.exactFps }
                .thenBy { if (it.format == StreamFormat.MJPEG) 0 else 1 },
            )
          }
          var selected: StreamMode? = null
          var lastError: Exception? = null
          var selectedFrameCallback: com.mikimn.droiduvc.UvcFrameCallback? = null
          uvcFirstFrameLatches[role] = firstFrames
          for (mode in candidates) {
            try {
              val callback = com.mikimn.droiduvc.UvcFrameCallback { data, width, height, format ->
                onUvcFrame(role, data, width, height, format, source["streaming"] == true)
              }
              selectedFrameCallback = callback
              val actualMode = openedCamera.start(previewSurface, mode, callback, optimizeUsbBandwidth)
              if (requestedSelectedMode != null && !actualMode.matchesCapture(requestedSelectedMode)) {
                openedCamera.stop()
                throw IllegalStateException("The USB camera could not negotiate the selected resolution and frame rate.")
              }
              selected = actualMode
              break
            } catch (error: Exception) {
              lastError = error
            }
          }
          val negotiated = selected ?: throw lastError ?: IllegalStateException("No advertised camera mode could be started.")
          previewDimensions[role] = negotiated.width to negotiated.height
          previewFrameRates[role] = negotiated.fps
          view.setBufferSize(negotiated.width, negotiated.height)
          val modesSummary = supportedModes.joinToString { mode ->
            "${mode.format} ${mode.width}x${mode.height}@${mode.fps}"
          }
          android.util.Log.i(
            "GazeCoreUvc",
            "${device.productName ?: "USB camera ${device.deviceId}"}: modes=$modesSummary; " +
              "negotiated=${negotiated.format} ${negotiated.width}x${negotiated.height}@${negotiated.fps}",
          )
          val frameCallback = selectedFrameCallback
            ?: throw IllegalStateException("The USB camera did not accept a frame callback.")
          activeFeeds[role] = UvcFeed(connection, openedCamera, previewSurface, negotiated, frameCallback)
          emitSourceState(role, sourceId, "connecting", negotiated.width, negotiated.height, negotiated.exactFps)
        } catch (error: Exception) {
          uvcFirstFrameLatches.remove(role)
          runCatching { camera?.stop() }
          runCatching { camera?.close() }
          runCatching { surface?.release() }
          runCatching { connection.close() }
          throw error
        }
      }
      "stream" -> {
        val url = source["url"] as? String
          ?: throw IllegalStateException("Enter an MJPEG / video stream URL.")
        val surface = view.createSurface()
          ?: throw IllegalStateException("The $role camera preview is not ready.")
        val feed = NetworkStreamFeed(
          context,
          url,
          surface,
          { onPreviewFrame(role, view) },
          { width, height ->
            previewDimensions[role] = width to height
            view.setBufferSize(width, height)
          },
          { message ->
            liveRoles.remove(role)
            emitSourceState(role, sourceId, "reconnecting")
            emitError(role, "STREAM_RETRY", message)
          },
          { message ->
            failure[0] = message
            emitSourceState(role, sourceId, "stalled")
            emitError(role, "STREAM_OPEN_FAILED", message)
          },
          { jpeg, _, _ ->
            headlessFrameRoles.add(role)
            firstFrames.countDown()
            onNativeJpegFrame(role, jpeg)
          },
        )
        activeFeeds[role] = feed
        previewDimensions.putIfAbsent(role, 640 to 480)
        previewFrameRates.putIfAbsent(role, 60)
        feed.start()
      }
      else -> throw IllegalStateException("The selected camera source is unsupported.")
    }
  }

  private val uvcFirstFrameLatches = java.util.concurrent.ConcurrentHashMap<String, CountDownLatch>()

  private fun onUvcFrame(role: String, data: ByteArray, width: Int, height: Int, format: Int, stream: Boolean) {
    if (format == StreamFormat.MJPEG.code) {
      deliverUvcJpeg(role, data, stream)
      return
    }
    if (format != StreamFormat.YUYV.code || width <= 0 || height <= 0) return
    // Do not JPEG-encode frames that the eye tracker cannot accept. Recording
    // remains independent and still receives every available video frame.
    if (!stream && (role == "eye" || role == "eye2") && recordingSessionId == null &&
      !eyeFrameDemand.computeIfAbsent(role) { EyeFrameDemand() }.isReady(SystemClock.elapsedRealtimeNanos())) return
    val pending = uvcFramePending.getOrPut(role) { AtomicBoolean(false) }
    if (!pending.compareAndSet(false, true)) return
    val frame = data.copyOf()
    uvcFrameExecutor.execute {
      try {
        val output = ByteArrayOutputStream()
        val image = YuvImage(frame, ImageFormat.YUY2, width, height, null)
        if (image.compressToJpeg(Rect(0, 0, width, height), 88, output)) {
          deliverUvcJpeg(role, output.toByteArray(), stream)
        }
      } catch (error: Exception) {
        android.util.Log.w("GazeCoreUvc", "Could not encode a UVC frame", error)
      } finally {
        pending.set(false)
      }
    }
  }

  private fun deliverUvcJpeg(role: String, jpeg: ByteArray, stream: Boolean) {
    uvcFirstFrameLatches.remove(role)?.countDown()
    headlessFrameRoles.add(role)
    onNativeJpegFrame(role, jpeg)
    if (stream) mjpegServer?.publishFrame(jpeg)
  }

  fun attachPreview(role: String, view: CameraPreviewView) {
    previews[role] = view
  }

  fun detachPreview(role: String, view: CameraPreviewView) {
    if (previews[role] === view) previews.remove(role)
  }

  fun onPreviewSurfaceAvailable(role: String, view: CameraPreviewView) {
    attachPreview(role, view)
    if (CameraCaptureHost.snapshot()["recording"] != true) return
    val texture = view.surfaceTexture() ?: return
    val camera2Feed = activeCamera2Feeds[role]
    if (camera2Feed != null) {
      val (width, height) = previewBufferSizes[role] ?: previewDimensions[role] ?: (640 to 480)
      Thread({
        val reconfigurationStartedAtNs = SystemClock.elapsedRealtimeNanos()
        val attached = camera2Feed.attachPreview(texture, width, height)
        if (!attached) {
          emitError(role, "CAMERA_PREVIEW_RESTORE_FAILED", "Recording continues, but the camera preview could not be restored.")
        }
        runCatching { Thread.sleep(2_000) }
        val lastFrameAtNs = camera2Feed.lastFrameAtNs
        if (
          activeSourceIds.containsKey(role) &&
          (lastFrameAtNs < reconfigurationStartedAtNs || SystemClock.elapsedRealtimeNanos() - lastFrameAtNs > 2_000_000_000L)
        ) {
          finalizeRecordingAfterPreviewLoss(role)
        }
      }, "GazeCorePreviewRestore-$role").start()
      return
    }
    val surface = view.createSurface() ?: return
    when (val feed = activeFeeds[role]) {
      is UvcFeed -> Thread({
        if (!feed.attachPreview(surface)) {
          surface.release()
          if (feed.headlessActive) {
            emitError(role, "CAMERA_PREVIEW_RESTORE_FAILED", "Recording continues, but the USB camera preview could not be restored.")
          } else {
            finalizeRecordingAfterPreviewLoss(role)
          }
        }
      }, "GazeCorePreviewRestore-$role").start()
      is NetworkStreamFeed -> Thread({
        if (!feed.attachPreview(surface)) {
          surface.release()
          finalizeRecordingAfterPreviewLoss(role)
        }
      }, "GazeCorePreviewRestore-$role").start()
      else -> surface.release()
    }
  }

  fun onPreviewSurfaceDestroyed(role: String, view: CameraPreviewView) {
    detachPreview(role, view)
    if (CameraCaptureHost.snapshot()["recording"] == true) {
      val camera2Feed = activeCamera2Feeds[role]
      if (camera2Feed != null) {
        Thread({
          if (!camera2Feed.detachPreview()) finalizeRecordingAfterPreviewLoss(role)
        }, "GazeCorePreviewDetach-$role").start()
        return
      }
      when (val feed = activeFeeds[role]) {
        is UvcFeed -> Thread({
          if (!feed.detachPreview()) finalizeRecordingAfterPreviewLoss(role)
        }, "GazeCorePreviewDetach-$role").start()
        is NetworkStreamFeed -> Thread({
          if (!feed.detachPreview()) finalizeRecordingAfterPreviewLoss(role)
        }, "GazeCorePreviewDetach-$role").start()
        else -> Thread({ finalizeRecordingAfterPreviewLoss(role) }, "GazeCorePreviewDetach-$role").start()
      }
      return
    }
    closeRole(role)
  }

  private fun finalizeRecordingAfterPreviewLoss(role: String) {
    val (sessionId, videos) = synchronized(this) {
      val id = recordingSessionId
      id to stopRecording("preview-surface-lost", stopService = false)
    }
    if (sessionId != null) {
      sendEvent(
        mapOf(
          "type" to "recording-stopped",
          "sessionId" to sessionId,
          "reason" to "preview-surface-lost",
          "message" to "The $role camera surface was lost and background capture could not continue.",
          "videos" to videos,
        ),
      )
    }
    close("preview-surface-lost")
    emitError(role, "CAMERA_PREVIEW_LOST", "The camera stopped because its preview surface was destroyed.")
  }

  fun onPreviewFrame(role: String, view: CameraPreviewView) {
    if (previews[role] !== view || closed || !activeSourceIds.containsKey(role)) return
    if (activeCamera2Feeds.containsKey(role) || role in headlessFrameRoles) return
    uvcFirstFrameLatches.remove(role)?.countDown()
    if (liveRoles.add(role)) {
      val sourceId = activeSourceIds[role] ?: return
      val (width, height) = previewDimensions[role] ?: (0 to 0)
      emitSourceState(role, sourceId, "live", width, height, previewFrameRates[role])
    }
    if (mjpegSourceRoles.contains(role)) return
    recordPreviewFrame(role, view)
    if (role == "eye" || role == "eye2") emitEyeFrame(role, view)
    if (role == "scene") emitSceneObservation(view)
  }

  private fun onNativeJpegFrame(role: String, jpeg: ByteArray) {
    if (closed || !activeSourceIds.containsKey(role)) return
    activeCamera2Feeds[role]?.noteFrame()
    uvcFirstFrameLatches.remove(role)?.countDown()
    if (liveRoles.add(role)) {
      val sourceId = activeSourceIds[role] ?: return
      val (width, height) = previewDimensions[role] ?: (0 to 0)
      emitSourceState(role, sourceId, "live", width, height, previewFrameRates[role])
    }
    if (mjpegSourceRoles.contains(role)) return

    val timestampNs = SystemClock.elapsedRealtimeNanos()
    if (role == "eye" || role == "eye2") emitEyeJpegFrame(role, jpeg, timestampNs)
    if (role == "scene") emitSceneObservation(jpeg, timestampNs)
    recordJpegFrame(role, jpeg, timestampNs)
  }

  @Synchronized
  fun startRecording(sessionId: String, metadataJson: String): Map<String, Any> {
    if (!activeSourceIds.containsKey("eye") || !activeSourceIds.containsKey("scene")) {
      throw IllegalStateException("Connect both camera sources before recording.")
    }
    if (activeSourceIds.keys.any { it !in headlessFrameRoles }) {
      throw IllegalStateException("Background recording needs frame-capable cameras or an MJPEG stream URL.")
    }
    if (videoRecorders.isNotEmpty()) throw IllegalStateException("A camera recording is already active.")
    recordingStopRequested.set(false)
    recordingFrameOrigins.clear()
    val safeId = sessionId.replace(Regex("[^A-Za-z0-9._-]"), "_").take(80)
    val directory = java.io.File(context.filesDir, "recordings").apply {
      if (!exists() && !mkdirs()) throw IllegalStateException("Could not create local recording storage.")
    }
    CameraCaptureService.start(context, activeSourceIds.values.any { it.startsWith("uvc:") })
    val startedAt = SystemClock.elapsedRealtime()
    val startedAtNs = SystemClock.elapsedRealtimeNanos()
    val startedAtWallMs = System.currentTimeMillis()
    val created = mutableMapOf<String, SurfaceFrameRecorder>()
    try {
      recordingSessionStore.begin(safeId, metadataJson)
      val recordingRoles = activeSourceIds.keys.toSet()
      for (role in recordingRoles) {
        val file = java.io.File(directory, "$safeId-$role.mp4")
        val (width, height) = if (role == "scene") previewDimensions[role] ?: (640 to 480) else (640 to 480)
        val framesPerSecond = previewFrameRates[role] ?: 30
        val bitRate = recordingBitRate(width, height, framesPerSecond)
        created[role] = SurfaceFrameRecorder(file, width, height, framesPerSecond, bitRate)
      }
      recordingSessionStore.updateMetadata(safeId, JSONObject().put("recordingStartedAtNs", startedAtNs).put("recordingStartedAtWallMs", startedAtWallMs).toString())
      check(activeSourceIds.keys == recordingRoles) {
        "The camera sources changed while the recording was starting. Connect both cameras and retry."
      }
      recordingSessionId = safeId
      videoRecorders.putAll(created)
      recordingStartedAtMs = startedAt
      created.forEach { (role, _) -> recordingSnapshotPending[role] = AtomicBoolean(false) }
      CameraCaptureHost.beginEyeRecording(sessionId)
    } catch (error: Exception) {
      videoRecorders.clear()
      recordingSnapshotPending.clear()
      recordingSessionId = null
      created.values.forEach { runCatching { it.close() } }
      CameraCaptureHost.finishEyeRecording()
      runCatching {
        recordingSessionStore.finish(
          safeId,
          JSONObject().put("stoppedAt", System.currentTimeMillis()).put("truncated", true).toString(),
        )
      }
      CameraCaptureService.stop(context)
      throw error
    }
    return mapOf("sessionId" to safeId, "startedAtMs" to startedAt, "startedAtNs" to startedAtNs, "startedAtWallMs" to startedAtWallMs, "mimeType" to "video/mp4")
  }

  @Synchronized
  fun stopRecording(reason: String = "user", stopService: Boolean = true): List<Map<String, Any>> {
    if (videoRecorders.isEmpty()) return emptyList()
    recordingStopRequested.set(true)
    CameraCaptureHost.finishEyeRecording()
    val sessionId = recordingSessionId
    val recorders = videoRecorders.toMap()
    videoRecorders.clear()
    recordingSnapshotPending.clear()
    recordingSessionId = null
    val artifacts = recorders.mapNotNull { (role, recorder) ->
      runCatching { recorder.finish() }.onFailure { error ->
        emitError(role, "VIDEO_FINALIZE_FAILED", error.message ?: "A camera video could not be finalized.")
      }.getOrNull()?.takeIf { it.isFile && it.length() > 0L }?.let { file ->
        buildMap<String, Any> {
          put("role", role)
          put("uri", android.net.Uri.fromFile(file).toString())
          put("mimeType", "video/mp4")
          put("sizeBytes", file.length())
          put("reason", reason)
          recordingFrameOrigins[role]?.let { origin ->
            put("firstFrameTimestampNs", origin.first)
            put("firstFrameSourceTimestampNs", origin.second)
            put("timebase", "android-elapsed-realtime-ns")
          }
        }
      }
    }
    recorders.values.forEach { runCatching { it.close() } }
    recordingFrameOrigins.clear()
    if (sessionId != null) {
      runCatching {
        recordingSessionStore.finish(
          sessionId,
          JSONObject()
            .put("stoppedAt", System.currentTimeMillis())
            .put("videos", JSONArray(artifacts))
            .put("truncated", reason != "user")
            .toString(),
        )
      }.onFailure { error -> android.util.Log.e("GazeCoreRecording", "Could not finalize gaze session metadata", error) }
    }
    if (stopService) {
      if (activityForeground) {
        CameraCaptureService.stop(context)
      } else if (!close("recording-$reason")) {
        CameraCaptureService.retryStop("recording-$reason")
      }
    }
    return artifacts
  }

  fun appendRecordingBatch(sessionId: String, batchJson: String) {
    recordingSessionStore.append(sessionId, batchJson)
  }

  fun loadRecordingSession(sessionId: String): String? = recordingSessionStore.load(sessionId)

  private fun stopRecordingWithEvent(reason: String, message: String? = null) {
    if (!recordingStopRequested.compareAndSet(false, true)) return
    val sessionId = recordingSessionId ?: return
    val artifacts = stopRecording(reason)
    sendEvent(mapOf("type" to "recording-stopped", "sessionId" to sessionId, "reason" to reason, "message" to message, "videos" to artifacts))
  }

  private fun recordPreviewFrame(role: String, view: CameraPreviewView) {
    val recorder = videoRecorders[role] ?: return
    val now = SystemClock.elapsedRealtime()
    if (now - recordingStartedAtMs >= 10 * 60 * 1000L || recorder.outputSizeBytes() >= 64L * 1024 * 1024) {
      stopRecordingWithEvent("limit")
      return
    }
    val pending = recordingSnapshotPending[role] ?: return
    if (!pending.compareAndSet(false, true)) return
    recordingExecutor.execute {
      val (width, height) = if (role == "scene") previewDimensions[role] ?: (640 to 480) else (640 to 480)
      val bitmap = snapshotOnMainThread(view, width, height)
      try {
        if (bitmap != null) synchronized(this) {
          if (videoRecorders[role] === recorder) {
            val submittedAt = SystemClock.elapsedRealtimeNanos()
            recordingFrameOrigins.putIfAbsent(role, submittedAt to submittedAt)
            recorder.append(bitmap)
          }
        }
      } catch (error: Exception) {
        stopRecordingWithEvent("encoder-error", error.message ?: "Video encoding failed.")
      } finally {
        bitmap?.recycle()
        pending.set(false)
      }
    }
  }

  private fun recordJpegFrame(role: String, jpeg: ByteArray, sourceTimestampNs: Long) {
    val recorder = videoRecorders[role] ?: return
    val now = SystemClock.elapsedRealtime()
    if (now - recordingStartedAtMs >= 10 * 60 * 1000L || recorder.outputSizeBytes() >= 64L * 1024 * 1024) {
      stopRecordingWithEvent("limit")
      return
    }
    val pending = recordingSnapshotPending[role] ?: return
    if (!pending.compareAndSet(false, true)) return
    recordingExecutor.execute {
      val options = BitmapFactory.Options().apply { inPreferredConfig = android.graphics.Bitmap.Config.ARGB_8888 }
      val bitmap = BitmapFactory.decodeByteArray(jpeg, 0, jpeg.size, options)
      try {
        if (bitmap != null) synchronized(this) {
          if (videoRecorders[role] === recorder) {
            val submittedAt = SystemClock.elapsedRealtimeNanos()
            recordingFrameOrigins.putIfAbsent(role, submittedAt to sourceTimestampNs)
            recorder.append(bitmap)
          }
        }
      } catch (error: Exception) {
        stopRecordingWithEvent("encoder-error", error.message ?: "Video encoding failed.")
      } finally {
        bitmap?.recycle()
        pending.set(false)
      }
    }
  }

  private fun snapshotOnMainThread(view: CameraPreviewView, width: Int, height: Int): android.graphics.Bitmap? {
    if (Looper.myLooper() == Looper.getMainLooper()) return view.snapshot(width, height)
    val latch = CountDownLatch(1)
    val result = arrayOfNulls<android.graphics.Bitmap>(1)
    Handler(Looper.getMainLooper()).post {
      result[0] = view.snapshot(width, height)
      latch.countDown()
    }
    if (!latch.await(2, TimeUnit.SECONDS)) return null
    return result[0]
  }

  private fun recordingBitRate(width: Int, height: Int, framesPerSecond: Int): Int =
    (width.toLong() * height * framesPerSecond / 8L).coerceIn(650_000L, 20_000_000L).toInt()

  fun acknowledgeEyeFrame(role: String, frameId: Long) {
    eyeFrameDemand[role]?.complete(frameId)
  }

  private fun emitEyeFrame(role: String, view: CameraPreviewView) {
    val timestampNs = SystemClock.elapsedRealtimeNanos()
    if (!eyeFrameDemand.computeIfAbsent(role) { EyeFrameDemand() }.isReady(timestampNs)) return
    val pending = eyeFramePending.computeIfAbsent(role) { AtomicBoolean(false) }
    if (!pending.compareAndSet(false, true)) return
    val bitmap = snapshotOnMainThread(view, 640, 480)
    if (bitmap == null) {
      pending.set(false)
      return
    }
    val frameId = eyeFrameIds.incrementAndGet()
    val demand = eyeFrameDemand.computeIfAbsent(role) { EyeFrameDemand() }
    if (!demand.begin(frameId, timestampNs)) { bitmap.recycle(); pending.set(false); return }
    eyeFrameExecutor.execute {
      try {
        val jpeg = ByteArrayOutputStream()
        if (!bitmap.compress(android.graphics.Bitmap.CompressFormat.JPEG, 92, jpeg)) { demand.complete(frameId); return@execute }
        sendEvent(mapOf(
          "type" to "eye-frame",
          "role" to role,
          "frameId" to frameId,
          "timestampNs" to timestampNs,
          "width" to bitmap.width,
          "height" to bitmap.height,
          "jpegBase64" to Base64.encodeToString(jpeg.toByteArray(), Base64.NO_WRAP),
        ))
      } finally {
        bitmap.recycle()
        pending.set(false)
      }
    }
  }

  private fun emitEyeJpegFrame(role: String, jpeg: ByteArray, timestampNs: Long) {
    if (!eyeFrameDemand.computeIfAbsent(role) { EyeFrameDemand() }.isReady(timestampNs)) return
    val pending = eyeFramePending.computeIfAbsent(role) { AtomicBoolean(false) }
    if (!pending.compareAndSet(false, true)) return
    val frameId = eyeFrameIds.incrementAndGet()
    if (!eyeFrameDemand.computeIfAbsent(role) { EyeFrameDemand() }.begin(frameId, timestampNs)) { pending.set(false); return }
    eyeFrameExecutor.execute {
      try {
        sendEvent(mapOf(
          "type" to "eye-frame",
          "role" to role,
          "frameId" to frameId,
          "timestampNs" to timestampNs,
          "width" to (previewDimensions[role]?.first ?: 640),
          "height" to (previewDimensions[role]?.second ?: 480),
          "jpegBase64" to Base64.encodeToString(jpeg, Base64.NO_WRAP),
        ))
      } finally {
        pending.set(false)
      }
    }
  }

  private fun emitSceneObservation(view: CameraPreviewView) {
    val timestampNs = SystemClock.elapsedRealtimeNanos()
    if (timestampNs - lastSceneObservationAtNs < 125_000_000L) return
    lastSceneObservationAtNs = timestampNs
    if (!sceneInferencePending.compareAndSet(false, true)) return
    val bitmap = view.snapshot(320, 240)
    if (bitmap == null) {
      sceneInferencePending.set(false)
      return
    }
    sceneInferenceExecutor.execute {
      try {
        if (closed) return@execute
        val nextTimestampMs = maxOf(timestampNs / 1_000_000L, lastHandTimestampMs + 1)
        lastHandTimestampMs = nextTimestampMs
        val detector = handLandmarker ?: HandLandmarkerAdapter(context).also { handLandmarker = it }
        val hands = detector.detect(bitmap, nextTimestampMs).map { hand ->
          mapOf(
            "handedness" to hand.handedness,
            "landmarks" to hand.landmarks,
            "confidence" to hand.confidence,
          )
        }
        val marker = SceneMarkerDetector.detect(bitmap)
        sendSceneObservation(timestampNs, bitmap, hands, marker)
      } catch (error: Throwable) {
        if (error !is Exception && error !is LinkageError) throw error
        if (handDetectorErrorSent.compareAndSet(false, true)) {
          emitError("scene", "HAND_LANDMARKER_FAILED", error.message ?: "Scene hand tracking could not start.")
        }
        sendSceneObservation(timestampNs, bitmap, emptyList(), SceneMarkerDetector.detect(bitmap))
      } finally {
        bitmap.recycle()
        sceneInferencePending.set(false)
      }
    }
  }

  private fun emitSceneObservation(jpeg: ByteArray, timestampNs: Long) {
    if (timestampNs - lastSceneObservationAtNs < 125_000_000L) return
    lastSceneObservationAtNs = timestampNs
    if (!sceneInferencePending.compareAndSet(false, true)) return
    sceneInferenceExecutor.execute {
      val sourceWidth = previewDimensions["scene"]?.first ?: 640
      val options = BitmapFactory.Options().apply {
        inSampleSize = when {
          sourceWidth >= 2560 -> 8
          sourceWidth >= 1280 -> 4
          sourceWidth >= 640 -> 2
          else -> 1
        }
        inPreferredConfig = android.graphics.Bitmap.Config.ARGB_8888
      }
      val bitmap = BitmapFactory.decodeByteArray(jpeg, 0, jpeg.size, options)
      try {
        if (bitmap == null || closed) return@execute
        val nextTimestampMs = maxOf(timestampNs / 1_000_000L, lastHandTimestampMs + 1)
        lastHandTimestampMs = nextTimestampMs
        val detector = handLandmarker ?: HandLandmarkerAdapter(context).also { handLandmarker = it }
        val hands = detector.detect(bitmap, nextTimestampMs).map { hand ->
          mapOf(
            "handedness" to hand.handedness,
            "landmarks" to hand.landmarks,
            "confidence" to hand.confidence,
          )
        }
        val marker = SceneMarkerDetector.detect(bitmap)
        sendSceneObservation(timestampNs, bitmap, hands, marker)
      } catch (error: Throwable) {
        if (error !is Exception && error !is LinkageError) throw error
        if (handDetectorErrorSent.compareAndSet(false, true)) {
          emitError("scene", "HAND_LANDMARKER_FAILED", error.message ?: "Scene hand tracking could not start.")
        }
        if (bitmap != null) sendSceneObservation(timestampNs, bitmap, emptyList(), SceneMarkerDetector.detect(bitmap))
      } finally {
        bitmap?.recycle()
        sceneInferencePending.set(false)
      }
    }
  }

  private fun sendSceneObservation(
    timestampNs: Long,
    bitmap: android.graphics.Bitmap,
    hands: List<Map<String, Any>>,
    marker: Map<String, Any?>?,
  ) {
    sendEvent(
      mapOf(
        "type" to "scene-observation",
        "observation" to mapOf(
          "frameId" to sceneFrameIds.incrementAndGet(),
          "timestampNs" to timestampNs,
          "width" to bitmap.width,
          "height" to bitmap.height,
          "hands" to hands,
          "marker" to marker,
        ),
      ),
    )
  }

  fun close(reason: String = "camera-disconnected"): Boolean {
    if (!streamManager.stop()) {
      emitError(null, "CAMERA_CLOSE_PENDING", "Android is still closing an MJPEG camera. Retry Stop before changing camera modes.")
      return false
    }
    stopMjpegServer()
    val (sessionId, recordedVideos) = synchronized(this) {
      val id = recordingSessionId
      id to stopRecording(reason, stopService = false)
    }
    if (sessionId != null) {
      sendEvent(mapOf("type" to "recording-stopped", "sessionId" to sessionId, "reason" to reason, "videos" to recordedVideos))
    }
    closed = true
    var fullyClosed = true
    activeCamera2Feeds.toMap().forEach { (role, feed) ->
      if (runCatching { feed.close() }.getOrDefault(false)) {
        activeCamera2Feeds.remove(role, feed)
      } else {
        fullyClosed = false
      }
    }
    activeFeeds.toMap().forEach { (role, feed) ->
      if (runCatching { feed.close() }.getOrDefault(false)) {
        activeFeeds.remove(role, feed)
      } else {
        fullyClosed = false
      }
    }
    if (!fullyClosed) {
      CameraCaptureHost.markStopping()
      activeSourceIds.forEach { (role, sourceId) -> emitSourceState(role, sourceId, "stopping") }
      emitError(null, "CAMERA_CLOSE_PENDING", "Android is still closing a camera. Retry Stop before starting another camera job.")
      return false
    }
    val sources = activeSourceIds.toMap()
    previewDimensions.clear()
    previewBufferSizes.clear()
    previewFrameRates.clear()
    activeSourceIds.clear()
    mjpegSourceRoles.clear()
    headlessFrameRoles.clear()
    liveRoles.clear()
    uvcFirstFrameLatches.clear()
    uvcFramePending.clear()
    eyeFrameDemand.clear()
    CameraCaptureHost.releaseEyeTracking()
    sources.forEach { (role, sourceId) -> emitSourceState(role, sourceId, "disconnected") }
    sceneInferenceExecutor.execute {
      handLandmarker?.close()
      handLandmarker = null
      lastHandTimestampMs = 0L
    }
    CameraCaptureService.stop(context)
    if (moduleDetached && CameraRuntimeRegistry.current === this) CameraRuntimeRegistry.current = null
    return true
  }

  private fun closeRole(role: String): Boolean {
    val camera2Feed = activeCamera2Feeds[role]
    if (camera2Feed != null && !runCatching { camera2Feed.close() }.getOrDefault(false)) {
      activeSourceIds[role]?.let { emitSourceState(role, it, "stopping") }
      return false
    }
    if (camera2Feed != null) activeCamera2Feeds.remove(role, camera2Feed)
    val feed = activeFeeds[role]
    if (feed != null && !runCatching { feed.close() }.getOrDefault(false)) {
      activeSourceIds[role]?.let { emitSourceState(role, it, "stopping") }
      return false
    }
    if (feed != null) activeFeeds.remove(role, feed)
    previewDimensions.remove(role)
    previewBufferSizes.remove(role)
    previewFrameRates.remove(role)
    val sourceId = activeSourceIds.remove(role)
    mjpegSourceRoles.remove(role)
    headlessFrameRoles.remove(role)
    liveRoles.remove(role)
    uvcFramePending.remove(role)
    if (sourceId != null) emitSourceState(role, sourceId, "disconnected")
    if (activeSourceIds.isEmpty()) CameraCaptureHost.releaseEyeTracking()
    return true
  }

  private fun handleUsbDetached(device: UsbDevice) {
    streamManager.handleUsbDetach(device.deviceId)
    val sourceId = "uvc:${device.deviceId}"
    if (activeSourceIds.values.contains(sourceId)) {
      close()
      emitError(null, "USB_CAMERA_DISCONNECTED", "The USB camera disconnected. Reconnect it and try again.")
    }
  }

  private fun notifySourceListChanged() {
    sendEvent(
      mapOf(
        "type" to "error",
        "code" to "SOURCE_LIST_CHANGED",
        "message" to "A USB device was attached or removed. Refresh the camera choices.",
        "recoverable" to true,
      ),
    )
  }

  private fun emitSourceState(
    role: String,
    sourceId: String,
    status: String,
    width: Int? = null,
    height: Int? = null,
    fps: Number? = null,
  ) {
    val event = mutableMapOf<String, Any?>(
      "type" to "source-state",
      "role" to role,
      "sourceId" to sourceId,
      "status" to status,
    )
    if (width != null) event["width"] = width
    if (height != null) event["height"] = height
    if (fps != null) event["fps"] = fps
    sendEvent(event)
  }

  private fun emitError(role: String?, code: String, message: String) {
    val event = mutableMapOf<String, Any?>(
      "type" to "error",
      "code" to code,
      "message" to message,
      "recoverable" to true,
    )
    if (role != null) event["role"] = role
    sendEvent(event)
  }

  private fun unsupported(reason: String) = mapOf("supported" to false, "reason" to reason)
}

private fun Intent.usbDeviceExtra(): UsbDevice? = try {
  if (Build.VERSION.SDK_INT >= 33) getParcelableExtra(UsbManager.EXTRA_DEVICE, UsbDevice::class.java)
  else {
    @Suppress("DEPRECATION")
    getParcelableExtra(UsbManager.EXTRA_DEVICE)
  }
} catch (_: Exception) {
  null
}

private fun CameraPreviewView.createSurface(): Surface? =
  surfaceTexture()?.let(::Surface)
