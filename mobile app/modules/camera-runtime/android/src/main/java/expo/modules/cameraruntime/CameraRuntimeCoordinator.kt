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

object CameraRuntimeRegistry {
  @Volatile var current: CameraRuntimeCoordinator? = null
}

internal interface CameraFeed {
  fun close()
}

private class UvcFeed(
  private val connection: android.hardware.usb.UsbDeviceConnection,
  private val camera: UvcCamera,
  private val surface: Surface,
  val mode: StreamMode,
) : CameraFeed {
  override fun close() {
    runCatching { camera.stop() }
    runCatching { camera.close() }
    runCatching { connection.close() }
    runCatching { surface.release() }
  }
}

class CameraRuntimeCoordinator(
  private val context: Context,
  private val usbManager: UsbManager,
  private val sendEvent: (Map<String, Any?>) -> Unit,
) {
  private val catalog = CameraSourceManager(context, usbManager)
  private val previews = java.util.concurrent.ConcurrentHashMap<String, CameraPreviewView>()
  private val activeFeeds = java.util.concurrent.ConcurrentHashMap<String, CameraFeed>()
  private val activeCamera2Feeds = java.util.concurrent.ConcurrentHashMap<String, Camera2Feed>()
  @Volatile private var mjpegServer: MjpegServer? = null
  private val uvcFrameExecutor = Executors.newSingleThreadExecutor { runnable ->
    Thread(runnable, "GazeCoreUvcJpegFrames").apply { isDaemon = true }
  }
  private val uvcFramePending = AtomicBoolean(false)
  private val previewDimensions = java.util.concurrent.ConcurrentHashMap<String, Pair<Int, Int>>()
  private val previewFrameRates = java.util.concurrent.ConcurrentHashMap<String, Int>()
  private val activeSourceIds = java.util.concurrent.ConcurrentHashMap<String, String>()
  private val mjpegSourceRoles = java.util.concurrent.ConcurrentHashMap.newKeySet<String>()
  private val liveRoles = java.util.concurrent.ConcurrentHashMap.newKeySet<String>()
  private val eyeFrameIds = AtomicLong(0)
  private val eyeFramePending = AtomicBoolean(false)
  private val eyeFrameExecutor = Executors.newSingleThreadExecutor { runnable ->
    Thread(runnable, "GazeCoreEyeFrames").apply { isDaemon = true }
  }
  private val sceneFrameIds = AtomicLong(0)
  private val sceneInferenceExecutor = Executors.newSingleThreadExecutor { runnable ->
    Thread(runnable, "GazeCoreSceneInference").apply { isDaemon = true }
  }
  private val sceneInferencePending = AtomicBoolean(false)
  private val handDetectorErrorSent = AtomicBoolean(false)
  private val videoRecorders = java.util.concurrent.ConcurrentHashMap<String, SurfaceFrameRecorder>()
  private val recordingSnapshotPending = java.util.concurrent.ConcurrentHashMap<String, AtomicBoolean>()
  private val recordingExecutor = Executors.newSingleThreadExecutor { runnable ->
    Thread(runnable, "GazeCoreVideoRecording").apply { isDaemon = true }
  }
  @Volatile private var recordingStartedAtMs = 0L
  @Volatile private var recordingSessionId: String? = null
  private var handLandmarker: HandLandmarkerAdapter? = null
  private var lastHandTimestampMs = 0L
  private var lastEyeFrameAtNs = 0L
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
    if (usbReceiverRegistered) return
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

  fun stopObservingUsbChanges() {
    if (!usbReceiverRegistered) return
    runCatching { context.unregisterReceiver(usbReceiver) }
    usbReceiverRegistered = false
    permissionPromises.values.forEach { it.resolve(false) }
    permissionPromises.clear()
    if (CameraRuntimeRegistry.current === this) CameraRuntimeRegistry.current = null
  }

  fun discoverSources(): List<Map<String, Any>> = catalog.discoverSources()

  fun getCameraModes(sourceId: String): List<Map<String, Any>> {
    val cameraId = catalog.cameraId(sourceId)
    if (cameraId != null) return catalog.supportedMjpegModes(cameraId)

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
          mapOf(
            "width" to mode.width,
            "height" to mode.height,
            "fps" to mode.fps,
            "format" to mode.format.name.lowercase(Locale.ROOT),
          )
        }.distinctBy { listOf(it["width"], it["height"], it["fps"], it["format"]) }
      }
    } finally {
      connection.close()
    }
  }

  fun startMjpegServer(): Map<String, Any> {
    if (!activeSourceIds.containsKey("scene")) {
      throw IllegalStateException("Connect a camera before starting the stream.")
    }
    if (mjpegServer != null) throw IllegalStateException("The MJPEG stream is already running.")
    val server = MjpegServer { count ->
      sendEvent(mapOf("type" to "mjpeg-clients", "count" to count))
    }
    return try {
      server.start().also { mjpegServer = server }
    } catch (error: Exception) {
      server.stop()
      throw error
    }
  }

  fun stopMjpegServer() {
    mjpegServer?.stop()
    mjpegServer = null
  }

  private fun publishUvcFrame(data: ByteArray, width: Int, height: Int, format: Int) {
    val server = mjpegServer ?: return
    if (format == 0) {
      server.publishFrame(data)
      return
    }
    if (format != 1 || width <= 0 || height <= 0 || !uvcFramePending.compareAndSet(false, true)) return
    uvcFrameExecutor.execute {
      try {
        val output = ByteArrayOutputStream()
        val image = YuvImage(data, ImageFormat.YUY2, width, height, null)
        if (image.compressToJpeg(Rect(0, 0, width, height), 88, output)) {
          server.publishFrame(output.toByteArray())
        }
      } catch (error: Exception) {
        android.util.Log.w("GazeCoreMjpeg", "Could not encode a YUYV camera frame", error)
      } finally {
        uvcFramePending.set(false)
      }
    }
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
        return unsupported("Android does not report this built-in camera pair as concurrent.")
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

    closeRole(role)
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
    val allowed = canOpenPair(eye, scene)
    if (allowed["supported"] != true) {
      promise.reject("CAMERA_PAIR_UNSUPPORTED", allowed["reason"] as? String ?: "This camera pair is unavailable.", null)
      return
    }

    val eyeId = eye["id"] as String
    val sceneId = scene["id"] as String
    val eyeView = previews["eye"]
    val sceneView = previews["scene"]
    if (eyeView?.surfaceTexture() == null || sceneView?.surfaceTexture() == null) {
      promise.reject("CAMERA_PREVIEW_NOT_READY", "Keep both camera previews visible, then connect again.", null)
      return
    }

    close()
    closed = false
    val latch = CountDownLatch(2)
    val failure = arrayOfNulls<String>(1)
    activeSourceIds["eye"] = eyeId
    activeSourceIds["scene"] = sceneId
    emitSourceState("eye", eyeId, "connecting")
    emitSourceState("scene", sceneId, "connecting")

    Thread({
      try {
        openSource("eye", eye, eyeView, latch, failure)
        openSource("scene", scene, sceneView, latch, failure)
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
        )
        activeCamera2Feeds[role] = feed
        val configuration = catalog.previewConfiguration(cameraId, role, selectedMode, streaming)
        val size = configuration.size
        previewDimensions[role] = size.width to size.height
        previewFrameRates[role] = configuration.framesPerSecond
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
          val requestedFps = (selectedMode?.get("fps") as? Number)?.toInt()
          val requestedFormat = (selectedMode?.get("format") as? String)?.uppercase(Locale.ROOT)
          val requestedSelectedMode = supportedModes.firstOrNull { mode ->
            requestedWidth == mode.width && requestedHeight == mode.height && requestedFps == mode.fps &&
              (requestedFormat == null || requestedFormat == mode.format.name)
          }
          val candidates = if (requestedSelectedMode != null) {
            listOf(requestedSelectedMode)
          } else if (role == "scene") {
            supportedModes.sortedWith(
              compareByDescending<StreamMode> { it.fps }
                .thenByDescending { it.width.toLong() * it.height }
                .thenBy { if (it.format == StreamFormat.MJPEG) 0 else 1 },
            )
          } else {
            supportedModes.sortedWith(
              compareBy<StreamMode> { kotlin.math.abs(it.width - 640) + kotlin.math.abs(it.height - 480) }
                .thenByDescending { it.fps }
                .thenBy { if (it.format == StreamFormat.MJPEG) 0 else 1 },
            )
          }
          var selected: StreamMode? = null
          var lastError: Exception? = null
          for (mode in candidates) {
            try {
              val callback = if (source["streaming"] == true) {
                com.mikimn.droiduvc.UvcFrameCallback(::publishUvcFrame)
              } else null
              selected = openedCamera.start(previewSurface, mode, callback)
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
          activeFeeds[role] = UvcFeed(connection, openedCamera, previewSurface, negotiated)
          uvcFirstFrameLatches[role] = firstFrames
          emitSourceState(role, sourceId, "connecting", negotiated.width, negotiated.height, negotiated.fps)
        } catch (error: Exception) {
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

  fun attachPreview(role: String, view: CameraPreviewView) {
    previews[role] = view
  }

  fun detachPreview(role: String, view: CameraPreviewView) {
    if (previews[role] === view) previews.remove(role)
  }

  fun onPreviewSurfaceAvailable(role: String, view: CameraPreviewView) {
    attachPreview(role, view)
  }

  fun onPreviewSurfaceDestroyed(role: String, view: CameraPreviewView) {
    detachPreview(role, view)
    closeRole(role)
  }

  fun onPreviewFrame(role: String, view: CameraPreviewView) {
    if (previews[role] !== view || closed || !activeSourceIds.containsKey(role)) return
    activeCamera2Feeds[role]?.noteFrame()
    uvcFirstFrameLatches.remove(role)?.countDown()
    if (liveRoles.add(role)) {
      val sourceId = activeSourceIds[role] ?: return
      val (width, height) = previewDimensions[role] ?: (0 to 0)
      emitSourceState(role, sourceId, "live", width, height, previewFrameRates[role])
    }
    if (mjpegSourceRoles.contains(role)) return
    recordPreviewFrame(role, view)
    if (role == "eye") emitEyeFrame(view)
    if (role == "scene") emitSceneObservation(view)
  }

  fun startRecording(sessionId: String): Map<String, Any> {
    if (activeSourceIds.size != 2 || !activeSourceIds.containsKey("eye") || !activeSourceIds.containsKey("scene")) {
      throw IllegalStateException("Connect both camera sources before recording.")
    }
    if (videoRecorders.isNotEmpty()) throw IllegalStateException("A camera recording is already active.")
    val safeId = sessionId.replace(Regex("[^A-Za-z0-9._-]"), "_").take(80)
    val directory = java.io.File(context.filesDir, "recordings").apply {
      if (!exists() && !mkdirs()) throw IllegalStateException("Could not create local recording storage.")
    }
    val startedAt = SystemClock.elapsedRealtime()
    val startedAtNs = SystemClock.elapsedRealtimeNanos()
    val created = mutableMapOf<String, SurfaceFrameRecorder>()
    try {
      for (role in listOf("eye", "scene")) {
        val file = java.io.File(directory, "$safeId-$role.mp4")
        val (width, height) = if (role == "scene") previewDimensions[role] ?: (640 to 480) else (640 to 480)
        val framesPerSecond = previewFrameRates[role] ?: 30
        val bitRate = recordingBitRate(width, height, framesPerSecond)
        created[role] = SurfaceFrameRecorder(file, width, height, framesPerSecond, bitRate)
      }
    } catch (error: Exception) {
      created.values.forEach { runCatching { it.close() } }
      throw error
    }
    videoRecorders.putAll(created)
    recordingSessionId = safeId
    recordingStartedAtMs = startedAt
    created.forEach { (role, _) ->
      recordingSnapshotPending[role] = AtomicBoolean(false)
    }
    return mapOf("sessionId" to safeId, "startedAtMs" to startedAt, "startedAtNs" to startedAtNs, "mimeType" to "video/mp4")
  }

  fun stopRecording(reason: String = "user"): List<Map<String, Any>> {
    if (videoRecorders.isEmpty()) return emptyList()
    val recorders = videoRecorders.toMap()
    videoRecorders.clear()
    recordingSnapshotPending.clear()
    recordingSessionId = null
    val artifacts = recorders.mapNotNull { (role, recorder) ->
      runCatching { recorder.finish() }.getOrNull()?.takeIf { it.isFile && it.length() > 0L }?.let { file ->
        mapOf(
          "role" to role,
          "uri" to android.net.Uri.fromFile(file).toString(),
          "mimeType" to "video/mp4",
          "sizeBytes" to file.length(),
          "reason" to reason,
        )
      }
    }
    recorders.values.forEach { runCatching { it.close() } }
    return artifacts
  }

  private fun recordPreviewFrame(role: String, view: CameraPreviewView) {
    val recorder = videoRecorders[role] ?: return
    val now = SystemClock.elapsedRealtime()
    if (now - recordingStartedAtMs >= 10 * 60 * 1000L || recorder.outputSizeBytes() >= 64L * 1024 * 1024) {
      val sessionId = recordingSessionId
      val artifacts = stopRecording("limit")
      sendEvent(mapOf("type" to "recording-stopped", "sessionId" to sessionId, "reason" to "limit", "videos" to artifacts))
      return
    }
    val pending = recordingSnapshotPending[role] ?: return
    if (!pending.compareAndSet(false, true)) return
    recordingExecutor.execute {
      val (width, height) = if (role == "scene") previewDimensions[role] ?: (640 to 480) else (640 to 480)
      val bitmap = snapshotOnMainThread(view, width, height)
      try {
        if (bitmap != null && videoRecorders[role] === recorder) recorder.append(bitmap)
      } catch (error: Exception) {
        val sessionId = recordingSessionId
        val artifacts = stopRecording("encoder-error")
        sendEvent(mapOf("type" to "recording-stopped", "sessionId" to sessionId, "reason" to "encoder-error", "message" to (error.message ?: "Video encoding failed."), "videos" to artifacts))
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

  private fun emitEyeFrame(view: CameraPreviewView) {
    val timestampNs = SystemClock.elapsedRealtimeNanos()
    if (timestampNs - lastEyeFrameAtNs < 41_666_667L) return
    lastEyeFrameAtNs = timestampNs
    if (!eyeFramePending.compareAndSet(false, true)) return
    val bitmap = snapshotOnMainThread(view, 640, 480)
    if (bitmap == null) {
      eyeFramePending.set(false)
      return
    }
    val frameId = eyeFrameIds.incrementAndGet()
    eyeFrameExecutor.execute {
      try {
        val jpeg = ByteArrayOutputStream()
        if (!bitmap.compress(android.graphics.Bitmap.CompressFormat.JPEG, 92, jpeg)) return@execute
        sendEvent(mapOf(
          "type" to "eye-frame",
          "frameId" to frameId,
          "timestampNs" to timestampNs,
          "width" to bitmap.width,
          "height" to bitmap.height,
          "jpegBase64" to Base64.encodeToString(jpeg.toByteArray(), Base64.NO_WRAP),
        ))
      } finally {
        bitmap.recycle()
        eyeFramePending.set(false)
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
      } catch (error: Exception) {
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

  fun close() {
    stopMjpegServer()
    val sessionId = recordingSessionId
    val recordedVideos = stopRecording("camera-disconnected")
    if (recordedVideos.isNotEmpty()) {
      sendEvent(mapOf("type" to "recording-stopped", "sessionId" to sessionId, "reason" to "camera-disconnected", "videos" to recordedVideos))
    }
    closed = true
    activeCamera2Feeds.values.forEach { it.close() }
    activeFeeds.values.forEach { it.close() }
    val sources = activeSourceIds.toMap()
    activeCamera2Feeds.clear()
    activeFeeds.clear()
    previewDimensions.clear()
    previewFrameRates.clear()
    activeSourceIds.clear()
    mjpegSourceRoles.clear()
    liveRoles.clear()
    uvcFirstFrameLatches.clear()
    sources.forEach { (role, sourceId) -> emitSourceState(role, sourceId, "disconnected") }
    sceneInferenceExecutor.execute {
      handLandmarker?.close()
      handLandmarker = null
      lastHandTimestampMs = 0L
    }
  }

  private fun closeRole(role: String) {
    activeCamera2Feeds.remove(role)?.close()
    activeFeeds.remove(role)?.close()
    previewDimensions.remove(role)
    previewFrameRates.remove(role)
    val sourceId = activeSourceIds.remove(role)
    mjpegSourceRoles.remove(role)
    liveRoles.remove(role)
    if (sourceId != null) emitSourceState(role, sourceId, "disconnected")
  }

  private fun handleUsbDetached(device: UsbDevice) {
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
    fps: Int? = null,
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
