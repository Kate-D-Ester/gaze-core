package expo.modules.cameraruntime

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.net.wifi.WifiManager
import android.os.Build
import android.os.IBinder
import android.os.PowerManager
import java.util.concurrent.atomic.AtomicBoolean

/** Keeps a user-started camera job alive after Home and while the display is locked. */
internal class CameraCaptureService : Service() {
  private var cpuLock: PowerManager.WakeLock? = null
  private var wifiLock: WifiManager.WifiLock? = null
  private var serviceTypes = ServiceInfo.FOREGROUND_SERVICE_TYPE_CAMERA
  private val stopRequested = AtomicBoolean(false)

  override fun onCreate() {
    super.onCreate()
    instance = this
    createNotificationChannel()
  }

  override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
    if (intent?.action == ACTION_STOP) {
      requestStop("notification-stop")
      return START_NOT_STICKY
    }

    serviceTypes = ServiceInfo.FOREGROUND_SERVICE_TYPE_CAMERA
    if (intent?.getBooleanExtra(EXTRA_USB, false) == true && Build.VERSION.SDK_INT >= 29) {
      serviceTypes = serviceTypes or ServiceInfo.FOREGROUND_SERVICE_TYPE_CONNECTED_DEVICE
    }
    val notification = buildNotification(CameraCaptureHost.snapshot())
    if (Build.VERSION.SDK_INT >= 29) {
      startForeground(NOTIFICATION_ID, notification, serviceTypes)
    } else {
      @Suppress("DEPRECATION")
      startForeground(NOTIFICATION_ID, notification)
    }
    acquireLocks()
    return START_NOT_STICKY
  }

  override fun onTaskRemoved(rootIntent: Intent?) {
    requestStop("task-removed")
    super.onTaskRemoved(rootIntent)
  }

  override fun onDestroy() {
    val state = CameraCaptureHost.snapshot()
    val needsCleanup = state["mode"] == "mjpeg" || (state["mode"] == "eye-tracking" && state["recording"] == true)
    if (needsCleanup) {
      Thread({
        try { CameraRuntimeRegistry.current?.stopBackgroundJob("service-stopped") }
        finally { releaseLocks() }
      }, "GazeCoreCaptureDestroy").start()
    } else {
      releaseLocks()
    }
    if (instance === this) instance = null
    super.onDestroy()
  }

  override fun onBind(intent: Intent?): IBinder? = null

  private fun requestStop(reason: String) {
    if (!stopRequested.compareAndSet(false, true)) return
    Thread({
      while (!Thread.currentThread().isInterrupted) {
        val runtime = CameraRuntimeRegistry.current
        val stopped = runtime?.stopBackgroundJob(reason)
          ?: (CameraCaptureHost.snapshot()["mode"] == "idle")
        if (stopped) {
          stopSelf()
          return@Thread
        }
        refresh(this, CameraCaptureHost.snapshot())
        try {
          Thread.sleep(1_000)
        } catch (_: InterruptedException) {
          Thread.currentThread().interrupt()
        }
      }
    }, "GazeCoreCaptureStop").start()
  }

  private fun createNotificationChannel() {
    if (Build.VERSION.SDK_INT < 26) return
    val manager = getSystemService(NotificationManager::class.java)
    manager.createNotificationChannel(
      NotificationChannel(CHANNEL_ID, "Camera capture", NotificationManager.IMPORTANCE_LOW).apply {
        description = "Shows while GazeCore is streaming or recording camera data."
        setShowBadge(false)
      },
    )
  }

  private fun buildNotification(state: Map<String, Any?>): Notification {
    val mode = state["mode"] as? String
    val streams = state["streams"] as? List<*> ?: emptyList<Any>()
    val text = if (state["stopping"] == true) "Stopping camera" else when (mode) {
      "mjpeg" -> {
        val recordingCount = (state["recordingSources"] as? List<*>)?.size ?: 0
        "MJPEG · ${streams.count { (it as? Map<*, *>)?.get("status") == "live" }} cameras" +
          if (recordingCount > 0) " · recording $recordingCount" else ""
      }
      "eye-tracking" -> if (state["recording"] == true) "Eye recording" else "Eye tracking"
      else -> "Camera capture active"
    }
    val stopIntent = Intent(this, CameraCaptureService::class.java).setAction(ACTION_STOP)
    val stopPendingIntent = PendingIntent.getService(
      this,
      STOP_REQUEST_CODE,
      stopIntent,
      PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
    )
    val builder = if (Build.VERSION.SDK_INT >= 26) {
      Notification.Builder(this, CHANNEL_ID)
    } else {
      @Suppress("DEPRECATION")
      Notification.Builder(this)
    }
    return builder
      .setSmallIcon(android.R.drawable.ic_menu_camera)
      .setContentTitle("GazeCore")
      .setContentText(text)
      .setCategory(Notification.CATEGORY_SERVICE)
      .setOngoing(true)
      .setOnlyAlertOnce(true)
      .addAction(android.R.drawable.ic_menu_close_clear_cancel, "Stop", stopPendingIntent)
      .build()
  }

  private fun acquireLocks() {
    val power = getSystemService(PowerManager::class.java)
    if (cpuLock?.isHeld != true) {
      cpuLock = power.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "GazeCore:CameraCapture").apply {
        setReferenceCounted(false)
        acquire()
      }
    }
    val wifi = getSystemService(WifiManager::class.java)
    if (wifiLock?.isHeld != true) {
      @Suppress("DEPRECATION")
      wifiLock = wifi.createWifiLock(WifiManager.WIFI_MODE_FULL_HIGH_PERF, "GazeCore:CameraStream").apply {
        setReferenceCounted(false)
        acquire()
      }
    }
  }

  private fun releaseLocks() {
    runCatching { if (cpuLock?.isHeld == true) cpuLock?.release() }
    runCatching { if (wifiLock?.isHeld == true) wifiLock?.release() }
    cpuLock = null
    wifiLock = null
  }

  companion object {
    private const val CHANNEL_ID = "gazecore-camera-capture"
    private const val NOTIFICATION_ID = 5041
    private const val STOP_REQUEST_CODE = 5042
    private const val ACTION_STOP = "com.gazecore.scenemobile.action.STOP_CAPTURE"
    private const val EXTRA_USB = "usesUsbCamera"

    @Volatile private var instance: CameraCaptureService? = null

    fun retryStop(reason: String) {
      instance?.requestStop(reason)
    }

    fun requireNotificationPermission(context: Context) {
      if (Build.VERSION.SDK_INT >= 33 &&
        context.checkSelfPermission(android.Manifest.permission.POST_NOTIFICATIONS) != android.content.pm.PackageManager.PERMISSION_GRANTED
      ) {
        throw IllegalStateException("Allow notifications before starting a background camera job.")
      }
    }

    fun start(context: Context, usesUsbCamera: Boolean) {
      requireNotificationPermission(context)
      val intent = Intent(context, CameraCaptureService::class.java).putExtra(EXTRA_USB, usesUsbCamera)
      if (Build.VERSION.SDK_INT >= 26) context.startForegroundService(intent) else context.startService(intent)
    }

    fun stop(context: Context) {
      context.stopService(Intent(context, CameraCaptureService::class.java))
    }

    fun refresh(context: Context, state: Map<String, Any?>) {
      instance?.let { service ->
        val manager = context.getSystemService(NotificationManager::class.java)
        manager.notify(NOTIFICATION_ID, service.buildNotification(state))
      }
    }
  }
}
