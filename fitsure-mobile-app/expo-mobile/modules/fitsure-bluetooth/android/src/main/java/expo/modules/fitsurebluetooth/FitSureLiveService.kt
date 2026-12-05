package expo.modules.fitsurebluetooth

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.os.Build
import android.os.IBinder
import androidx.core.app.NotificationCompat

/**
 * Keeps FitSure "live" while the app is closed: a quiet foreground service that checks the server every 30 seconds
 * for medicine, meal, water, steps and guardian/safety alerts and shows them as real phone notifications at once.
 * (The system shows one small silent "FitSure is watching over your health" icon while it runs.)
 */
class FitSureLiveService : Service() {
  companion object {
    private const val CHANNEL_LIVE = "fitsure_live_status"
    private const val NOTIF_ID = 7001
    private const val POLL_EVERY_MS = 30_000L
    private const val REARM_EVERY_MS = 10 * 60_000L

    @Volatile private var running = false

    fun start(ctx: Context) {
      if (running) return
      if (FitSurePrefs.getApiUrl(ctx).isEmpty()) return
      try {
        val i = Intent(ctx.applicationContext, FitSureLiveService::class.java)
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) ctx.applicationContext.startForegroundService(i)
        else ctx.applicationContext.startService(i)
      } catch (_: Exception) {
        // Android refuses a foreground start from the background in some states; the alarm poller still covers it.
      }
    }

    fun stop(ctx: Context) {
      try { ctx.applicationContext.stopService(Intent(ctx.applicationContext, FitSureLiveService::class.java)) } catch (_: Exception) {}
    }
  }

  @Volatile private var worker: Thread? = null

  override fun onBind(intent: Intent?): IBinder? = null

  override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
    showForeground()
    if (worker?.isAlive != true) {
      running = true
      worker = Thread({
        var lastRearm = 0L
        while (running) {
          try {
            FitSureAlarmReceiver.pollNow(applicationContext)
            val now = System.currentTimeMillis()
            if (now - lastRearm > REARM_EVERY_MS) {
              FitSureAlarmReceiver.refreshDoseAlarms(applicationContext)
              lastRearm = now
            }
          } catch (_: Exception) {}
          try { Thread.sleep(POLL_EVERY_MS) } catch (_: InterruptedException) { break }
        }
      }, "fitsure-live").also { it.isDaemon = true; it.start() }
    }
    return START_STICKY
  }

  private fun showForeground() {
    val nm = getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O && nm.getNotificationChannel(CHANNEL_LIVE) == null) {
      nm.createNotificationChannel(
        NotificationChannel(CHANNEL_LIVE, "FitSure is watching over your health", NotificationManager.IMPORTANCE_MIN).apply {
          description = "Keeps medicine, meal, water, steps and guardian alerts arriving even when the app is closed"
          setShowBadge(false)
        },
      )
    }
    val launch = packageManager.getLaunchIntentForPackage(packageName)
    val pi = launch?.let { PendingIntent.getActivity(this, 0, it, PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE) }
    val notif: Notification = NotificationCompat.Builder(this, CHANNEL_LIVE)
      .setSmallIcon(android.R.drawable.ic_popup_reminder)
      .setContentTitle("FitSure is watching over your health")
      .setContentText("Medicine, meal and safety alerts are on")
      .setPriority(NotificationCompat.PRIORITY_MIN)
      .setOngoing(true)
      .setSilent(true)
      .apply { if (pi != null) setContentIntent(pi) }
      .build()
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
      val type = if (Build.VERSION.SDK_INT >= 34) ServiceInfo.FOREGROUND_SERVICE_TYPE_SPECIAL_USE else ServiceInfo.FOREGROUND_SERVICE_TYPE_DATA_SYNC
      startForeground(NOTIF_ID, notif, type)
    } else {
      startForeground(NOTIF_ID, notif)
    }
  }

  override fun onTaskRemoved(rootIntent: Intent?) {
    // Swiping the app away must not stop alerts.
    start(applicationContext)
    super.onTaskRemoved(rootIntent)
  }

  override fun onDestroy() {
    running = false
    worker?.interrupt()
    super.onDestroy()
  }
}
