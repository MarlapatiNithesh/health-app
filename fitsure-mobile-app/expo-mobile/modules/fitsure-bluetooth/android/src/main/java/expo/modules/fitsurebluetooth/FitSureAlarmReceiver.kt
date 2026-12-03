package expo.modules.fitsurebluetooth

import android.app.AlarmManager
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.media.AudioAttributes
import android.media.RingtoneManager
import android.os.Build
import androidx.core.app.NotificationCompat
import androidx.core.app.RemoteInput
import org.json.JSONArray
import org.json.JSONObject
import java.io.BufferedReader
import java.io.InputStreamReader
import java.net.HttpURLConnection
import java.net.URL
import java.time.Instant
import java.util.concurrent.Executors

/**
 * Background AlarmManager receiver + periodic server poller so scheduled medicine reminders and urgent
 * alerts arrive & speak cleanly even when FitSure is completely closed, with Lockscreen Direct Actions
 * ("Mark Taken", "Snooze 15m", and Voice/Text Reply).
 */
class FitSureAlarmReceiver : BroadcastReceiver() {
  companion object {
    const val CHANNEL_MEDICINE = "fitsure_medicine_voice"
    const val CHANNEL_URGENT = "fitsure_urgent_voice"
    const val ACTION_MEDICINE_ALARM = "expo.modules.fitsurebluetooth.ACTION_MEDICINE_ALARM"
    const val ACTION_POLL_NOTIFICATIONS = "expo.modules.fitsurebluetooth.ACTION_POLL_NOTIFICATIONS"

    private const val POLL_INTERVAL_MS = 10 * 60 * 1000L

    fun ensureChannels(ctx: Context) {
      if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return
      val nm = ctx.getSystemService(Context.NOTIFICATION_SERVICE) as? NotificationManager ?: return
      val soundUri = RingtoneManager.getDefaultUri(RingtoneManager.TYPE_NOTIFICATION)
      val audioAttrs = AudioAttributes.Builder()
        .setUsage(AudioAttributes.USAGE_NOTIFICATION)
        .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION)
        .build()

      if (nm.getNotificationChannel(CHANNEL_MEDICINE) == null) {
        val ch = NotificationChannel(CHANNEL_MEDICINE, "FitSure Medicine & Voice Alerts", NotificationManager.IMPORTANCE_HIGH).apply {
          description = "Scheduled medicine reminders with voice guidance and Mark Taken quick actions"
          enableVibration(true)
          vibrationPattern = longArrayOf(0, 220, 120, 220)
          setSound(soundUri, audioAttrs)
          lockscreenVisibility = android.app.Notification.VISIBILITY_PUBLIC
        }
        nm.createNotificationChannel(ch)
      }
      if (nm.getNotificationChannel(CHANNEL_URGENT) == null) {
        val ch = NotificationChannel(CHANNEL_URGENT, "FitSure Urgent Vitals & Emergency", NotificationManager.IMPORTANCE_HIGH).apply {
          description = "Urgent vitals anomalies and safety alerts"
          enableVibration(true)
          vibrationPattern = longArrayOf(0, 350, 200, 350)
          setSound(soundUri, audioAttrs)
          setBypassDnd(true)
          lockscreenVisibility = android.app.Notification.VISIBILITY_PUBLIC
        }
        nm.createNotificationChannel(ch)
      }
    }

    fun cancelDoseAlarms(ctx: Context, doseId: String) {
      if (doseId.isBlank()) return
      val appCtx = ctx.applicationContext
      FitSurePrefs.markDoseResolved(appCtx, doseId)
      FitSurePrefs.clearDoseSemantic(appCtx, doseId)
      val reqCode = (doseId.hashCode() and 0x7fffffff)
      val am = appCtx.getSystemService(Context.ALARM_SERVICE) as? AlarmManager
      if (am != null) {
        try {
          val alarmIntent = Intent(appCtx, FitSureAlarmReceiver::class.java).apply { action = ACTION_MEDICINE_ALARM }
          val existing = PendingIntent.getBroadcast(
            appCtx, reqCode, alarmIntent, PendingIntent.FLAG_NO_CREATE or PendingIntent.FLAG_IMMUTABLE,
          )
          if (existing != null) {
            am.cancel(existing)
            existing.cancel()
          }
        } catch (_: Exception) {}
      }
      val nm = appCtx.getSystemService(Context.NOTIFICATION_SERVICE) as? NotificationManager
      if (nm != null) {
        val tag = "dose:$doseId"
        try {
          nm.cancel(tag, 2000 + (reqCode % 5000))
          nm.cancel(tag, 4000 + (reqCode % 4000))
          nm.cancel(2000 + (reqCode % 5000))
          nm.cancel(4000 + (reqCode % 4000))
          if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
            for (sbn in nm.activeNotifications) {
              val ex = sbn.notification?.extras
              val extraDose = ex?.getString("doseId") ?: ""
              if (sbn.tag == tag || extraDose == doseId) {
                nm.cancel(sbn.tag, sbn.id)
              }
            }
          }
        } catch (_: Exception) {}
      }
    }

    fun scheduleDoseAlarms(ctx: Context, dosesJson: String) {
      FitSurePrefs.saveScheduledDosesJson(ctx, dosesJson)
      val arr = try { JSONArray(dosesJson) } catch (_: Exception) { return }
      val am = ctx.getSystemService(Context.ALARM_SERVICE) as? AlarmManager ?: return
      val now = System.currentTimeMillis()

      for (i in 0 until arr.length()) {
        val item = arr.optJSONObject(i) ?: continue
        val id = item.optString("id", "")
        val name = item.optString("name", "").ifBlank { item.optString("title", "Medicine") }
        val note = item.optString("note", "").ifBlank { item.optString("instructions", "") }
        val status = item.optString("status", "")
        if (id.isEmpty()) continue
        if (status == "taken" || status == "skipped") {
          cancelDoseAlarms(ctx, id)
          continue
        }
        if (FitSurePrefs.isDoseResolved(ctx, id)) continue

        val targetIso = item.optString("snoozedUntil", "").ifBlank { item.optString("dueAt", "") }
        if (targetIso.isBlank()) continue
        val triggerMs = try { Instant.parse(targetIso).toEpochMilli() } catch (_: Exception) { 0L }
        if (triggerMs <= now - 60_000L || triggerMs > now + 24 * 3600_000L) continue
        if (FitSurePrefs.hasDoseTargetFired(ctx, id, targetIso)) continue

        val reqCode = (id.hashCode() and 0x7fffffff)
        val alarmIntent = Intent(ctx.applicationContext, FitSureAlarmReceiver::class.java).apply {
          action = ACTION_MEDICINE_ALARM
          putExtra("dose_id", id)
          putExtra("target_iso", targetIso)
          putExtra("med_name", name)
          putExtra("med_note", note)
          putExtra("notif_int_id", 2000 + (reqCode % 5000))
        }
        val pi = PendingIntent.getBroadcast(
          ctx.applicationContext,
          reqCode,
          alarmIntent,
          PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
        )
        val fireAt = maxOf(now + 1500L, triggerMs)
        try {
          if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S && am.canScheduleExactAlarms()) {
            am.setExactAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, fireAt, pi)
          } else if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
            am.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, fireAt, pi)
          } else {
            am.set(AlarmManager.RTC_WAKEUP, fireAt, pi)
          }
        } catch (_: Exception) {}
      }
      schedulePeriodicPoll(ctx)
    }

    fun schedulePeriodicPoll(ctx: Context) {
      val am = ctx.getSystemService(Context.ALARM_SERVICE) as? AlarmManager ?: return
      val pollIntent = Intent(ctx.applicationContext, FitSureAlarmReceiver::class.java).apply {
        action = ACTION_POLL_NOTIFICATIONS
      }
      val pi = PendingIntent.getBroadcast(
        ctx.applicationContext,
        9901,
        pollIntent,
        PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
      )
      val nextAt = System.currentTimeMillis() + POLL_INTERVAL_MS
      try {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
          am.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, nextAt, pi)
        } else {
          am.set(AlarmManager.RTC_WAKEUP, nextAt, pi)
        }
      } catch (_: Exception) {}
    }

    fun showActionableNotification(
      ctx: Context,
      notifIntId: Int,
      title: String,
      body: String,
      doseId: String = "",
      notifId: String = "",
      medName: String = "",
      isCritical: Boolean = false,
      spokenText: String = "",
    ) {
      ensureChannels(ctx)
      val channelId = if (isCritical) CHANNEL_URGENT else CHANNEL_MEDICINE
      val nm = ctx.getSystemService(Context.NOTIFICATION_SERVICE) as? NotificationManager ?: return

      val launchIntent = ctx.packageManager.getLaunchIntentForPackage(ctx.packageName)?.apply {
        flags = Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TOP
        putExtra("openNotifications", true)
      }
      val contentPi = if (launchIntent != null) {
        PendingIntent.getActivity(ctx, notifIntId, launchIntent, PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE)
      } else null

      val extras = android.os.Bundle().apply {
        putString("doseId", doseId)
        putString("notifId", notifId)
      }
      val builder = NotificationCompat.Builder(ctx, channelId)
        .setSmallIcon(android.R.drawable.ic_popup_reminder)
        .setContentTitle(title)
        .setContentText(body)
        .setStyle(NotificationCompat.BigTextStyle().bigText(body))
        .setPriority(NotificationCompat.PRIORITY_HIGH)
        .setCategory(if (isCritical) NotificationCompat.CATEGORY_ALARM else NotificationCompat.CATEGORY_REMINDER)
        .setColor(if (isCritical) 0xFFDC2626.toInt() else 0xFF84CC16.toInt())
        .setVisibility(NotificationCompat.VISIBILITY_PUBLIC)
        .addExtras(extras)
        .setAutoCancel(true)
      if (contentPi != null) builder.setContentIntent(contentPi)

      val isDoseActionable = doseId.isNotEmpty()
      if (isDoseActionable) {
        val labelName = medName.ifBlank { title }

        // Action 1: Mark as Taken
        val takeIntent = Intent(ctx, FitSureActionReceiver::class.java).apply {
          action = FitSureActionReceiver.ACTION_DOSE_TAKE
          putExtra(FitSureActionReceiver.EXTRA_NOTIF_INT_ID, notifIntId)
          putExtra(FitSureActionReceiver.EXTRA_DOSE_ID, doseId)
          putExtra(FitSureActionReceiver.EXTRA_NOTIF_ID, notifId)
          putExtra(FitSureActionReceiver.EXTRA_MED_NAME, labelName)
        }
        val takePi = PendingIntent.getBroadcast(
          ctx, notifIntId * 10 + 1, takeIntent, PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
        )
        builder.addAction(0, "Mark as Taken", takePi)

        // Action 2: Remind Me Later (Snooze 15m)
        val snoozeIntent = Intent(ctx, FitSureActionReceiver::class.java).apply {
          action = FitSureActionReceiver.ACTION_DOSE_SNOOZE
          putExtra(FitSureActionReceiver.EXTRA_NOTIF_INT_ID, notifIntId)
          putExtra(FitSureActionReceiver.EXTRA_DOSE_ID, doseId)
          putExtra(FitSureActionReceiver.EXTRA_NOTIF_ID, notifId)
          putExtra(FitSureActionReceiver.EXTRA_MED_NAME, labelName)
        }
        val snoozePi = PendingIntent.getBroadcast(
          ctx, notifIntId * 10 + 2, snoozeIntent, PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
        )
        builder.addAction(0, "Remind Me Later", snoozePi)

        // Action 3: Skip dose directly
        val skipIntent = Intent(ctx, FitSureActionReceiver::class.java).apply {
          action = FitSureActionReceiver.ACTION_DOSE_SKIP
          putExtra(FitSureActionReceiver.EXTRA_NOTIF_INT_ID, notifIntId)
          putExtra(FitSureActionReceiver.EXTRA_DOSE_ID, doseId)
          putExtra(FitSureActionReceiver.EXTRA_NOTIF_ID, notifId)
          putExtra(FitSureActionReceiver.EXTRA_MED_NAME, labelName)
        }
        val skipPi = PendingIntent.getBroadcast(
          ctx, notifIntId * 10 + 3, skipIntent, PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
        )
        builder.addAction(0, "Skip", skipPi)
      }

      val notifTag = when {
        doseId.isNotEmpty() -> "dose:$doseId"
        notifId.isNotEmpty() -> "notif:$notifId"
        else -> null
      }
      if (notifTag != null) nm.notify(notifTag, notifIntId, builder.build()) else nm.notify(notifIntId, builder.build())

      if (FitSurePrefs.isVoiceEnabled(ctx) && spokenText.isNotBlank()) {
        FitSureVoiceService.enqueueSpeak(ctx, spokenText, FitSurePrefs.getVoiceLang(ctx), 0.92f, 450L)
      }
    }
  }

  private val io = Executors.newSingleThreadExecutor()

  override fun onReceive(context: Context, intent: Intent) {
    val appCtx = context.applicationContext
    when (intent.action) {
      Intent.ACTION_BOOT_COMPLETED -> {
        val saved = FitSurePrefs.getScheduledDoses(appCtx).toString()
        scheduleDoseAlarms(appCtx, saved)
        schedulePeriodicPoll(appCtx)
      }
      ACTION_MEDICINE_ALARM -> {
        val doseId = intent.getStringExtra("dose_id") ?: ""
        val targetIso = intent.getStringExtra("target_iso") ?: ""
        val medName = intent.getStringExtra("med_name") ?: "Medicine"
        val medNote = intent.getStringExtra("med_note") ?: ""
        val notifIntId = intent.getIntExtra("notif_int_id", 2001)
        if (doseId.isNotEmpty() && FitSurePrefs.isDoseResolved(appCtx, doseId)) {
          cancelDoseAlarms(appCtx, doseId)
          return
        }
        if (doseId.isNotEmpty() && targetIso.isNotEmpty() && FitSurePrefs.hasDoseTargetFired(appCtx, doseId, targetIso)) {
          return
        }
        if (doseId.isNotEmpty() && targetIso.isNotEmpty()) {
          FitSurePrefs.markDoseTargetFired(appCtx, doseId, targetIso)
        }
        if (doseId.isNotEmpty()) {
          FitSurePrefs.markSemanticShown(appCtx, "dose:$doseId")
        }
        val lang = FitSurePrefs.getVoiceLang(appCtx)
        val body = medNote.ifBlank { "Time to take your medicine: $medName." }
        showActionableNotification(
          ctx = appCtx,
          notifIntId = notifIntId,
          title = "Time to take your medicine: $medName.",
          body = body,
          doseId = doseId,
          medName = medName,
          spokenText = FitSurePrefs.spokenPhraseForDose(lang, medName, medNote),
        )
      }
      ACTION_POLL_NOTIFICATIONS -> {
        schedulePeriodicPoll(appCtx)
        val apiUrl = FitSurePrefs.getApiUrl(appCtx)
        val token = FitSurePrefs.getToken(appCtx)
        if (apiUrl.isEmpty() || token.isEmpty()) return

        val pending = goAsync()
        io.execute {
          try {
            val res = getJson("$apiUrl/notifications?limit=10", token)
            val list = res?.optJSONArray("notifications")
            val nowMs = System.currentTimeMillis()
            if (list != null && list.length() > 0) {
              for (i in 0 until list.length()) {
                val n = list.optJSONObject(i) ?: continue
                val status = n.optString("status", "")
                if (status == "read" || status == "dismissed" || status == "suppressed" || status == "failed") continue
                val id = n.optString("id", "")
                if (id.isEmpty() || FitSurePrefs.hasNotifIdShown(appCtx, id)) continue
                val priority = n.optString("priority", "normal")
                val category = n.optString("category", "")
                val isCritical = priority == "critical" || category == "emergency_protocol"
                val createdIso = n.optString("createdAt", "").ifBlank { n.optString("created_at", "") }
                val createdMs = try { if (createdIso.isNotBlank()) Instant.parse(createdIso).toEpochMilli() else nowMs } catch (_: Exception) { nowMs }
                if (!isCritical && (nowMs - createdMs) > 35 * 60_000L) {
                  FitSurePrefs.markNotifIdShown(appCtx, id)
                  continue
                }
                val title = n.optString("title", "FitSure Update")
                val body = n.optString("body", "")
                val meta = n.optJSONObject("metadata")
                val sourceType = n.optString("sourceType", "")
                val phase = meta?.optString("phase", "") ?: ""
                val isRealDose = (category == "medication_reminder" || category == "chrono_regimen") &&
                  sourceType == "care_task" &&
                  meta?.optString("taskKind", "") != "meal" &&
                  phase !in listOf("course_completed", "course_ending_tomorrow", "insufficient_supply", "updated_prescription_needed")
                val doseRefId = if (isRealDose) {
                  n.optString("sourceRefId", "").ifBlank { meta?.optString("doseId", "") ?: "" }
                } else {
                  ""
                }
                if (doseRefId.isNotBlank() && FitSurePrefs.isDoseResolved(appCtx, doseRefId)) {
                  FitSurePrefs.markNotifIdShown(appCtx, id)
                  continue
                }
                val semKey = if (doseRefId.isNotBlank()) {
                  "dose:$doseRefId"
                } else {
                  "cat:$category:${title.lowercase()}"
                }
                FitSurePrefs.markNotifIdShown(appCtx, id)
                FitSurePrefs.markSemanticShown(appCtx, semKey)
                val medName = meta?.optString("medication", "") ?: ""
                showActionableNotification(
                  ctx = appCtx,
                  notifIntId = 3000 + ((id.hashCode() and 0x7fffffff) % 4000),
                  title = title.replace(Regex("MediBot\\s*(?:Care)?", RegexOption.IGNORE_CASE), "FitSure"),
                  body = body.replace(Regex("MediBot", RegexOption.IGNORE_CASE), "FitSure"),
                  doseId = doseRefId,
                  notifId = id,
                  medName = medName.ifBlank { title },
                  isCritical = isCritical,
                  spokenText = "$title. $body",
                )
                break
              }
            }
          } finally {
            pending.finish()
          }
        }
      }
    }
  }

  private fun getJson(urlStr: String, token: String): JSONObject? {
    return try {
      val conn = (URL(urlStr).openConnection() as HttpURLConnection).apply {
        requestMethod = "GET"
        connectTimeout = 8000
        readTimeout = 8000
        setRequestProperty("Authorization", "Bearer $token")
        setRequestProperty("Accept", "application/json")
      }
      if (conn.responseCode !in 200..299) {
        conn.disconnect()
        return null
      }
      val text = BufferedReader(InputStreamReader(conn.inputStream, Charsets.UTF_8)).use { it.readText() }
      conn.disconnect()
      JSONObject(text)
    } catch (_: Exception) {
      null
    }
  }
}
