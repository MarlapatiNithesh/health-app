package expo.modules.fitsurebluetooth

import android.app.NotificationManager
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import androidx.core.app.NotificationCompat
import androidx.core.app.RemoteInput
import org.json.JSONObject
import java.io.OutputStreamWriter
import java.net.HttpURLConnection
import java.net.URL
import java.util.concurrent.Executors

/**
 * Handles Notification Actions ("Mark Taken", "Snooze 15m", and Direct Voice/Text Reply via RemoteInput)
 * directly in the background without ever forcing the user to open the app.
 */
class FitSureActionReceiver : BroadcastReceiver() {
  companion object {
    const val ACTION_DOSE_TAKE = "expo.modules.fitsurebluetooth.ACTION_DOSE_TAKE"
    const val ACTION_DOSE_SNOOZE = "expo.modules.fitsurebluetooth.ACTION_DOSE_SNOOZE"
    const val ACTION_DOSE_SKIP = "expo.modules.fitsurebluetooth.ACTION_DOSE_SKIP"
    const val ACTION_VOICE_REPLY = "expo.modules.fitsurebluetooth.ACTION_VOICE_REPLY"
    const val KEY_TEXT_REPLY = "fitsure_voice_reply"

    const val EXTRA_NOTIF_INT_ID = "notif_int_id"
    const val EXTRA_DOSE_ID = "dose_id"
    const val EXTRA_NOTIF_ID = "notif_id"
    const val EXTRA_MED_NAME = "med_name"
  }

  private val io = Executors.newSingleThreadExecutor()

  override fun onReceive(context: Context, intent: Intent) {
    val notifIntId = intent.getIntExtra(EXTRA_NOTIF_INT_ID, 1001)
    val doseId = intent.getStringExtra(EXTRA_DOSE_ID) ?: ""
    val notifId = intent.getStringExtra(EXTRA_NOTIF_ID) ?: ""
    val medName = intent.getStringExtra(EXTRA_MED_NAME) ?: "medicine"

    val command: String = when (intent.action) {
      ACTION_DOSE_TAKE -> "TAKE"
      ACTION_DOSE_SNOOZE -> "SNOOZE"
      ACTION_DOSE_SKIP -> "SKIP"
      ACTION_VOICE_REPLY -> {
        val replyText = RemoteInput.getResultsFromIntent(intent)?.getCharSequence(KEY_TEXT_REPLY)?.toString()?.lowercase()?.trim() ?: ""
        when {
          Regex("\\b(snooze|later|wait|15|10|baad|appuram)\\b").containsMatchIn(replyText) -> "SNOOZE"
          Regex("\\b(skip|cancel|no|not today|chhodo)\\b").containsMatchIn(replyText) -> "SKIP"
          else -> "TAKE"
        }
      }
      else -> return
    }

    val pending = goAsync()
    val appCtx = context.applicationContext
    io.execute {
      try {
        val apiUrl = FitSurePrefs.getApiUrl(appCtx)
        val token = FitSurePrefs.getToken(appCtx)
        var syncedOk = false

        if (apiUrl.isNotEmpty() && token.isNotEmpty()) {
          if (doseId.isNotEmpty()) {
            val endpoint = when (command) {
              "SNOOZE" -> "$apiUrl/me/care/doses/$doseId/snooze"
              "SKIP" -> "$apiUrl/me/care/doses/$doseId/skip"
              else -> "$apiUrl/me/care/doses/$doseId/take"
            }
            val bodyJson = if (command == "SNOOZE") """{"minutes":15}""" else "{}"
            syncedOk = postJson(endpoint, token, bodyJson)
          } else if (notifId.isNotEmpty()) {
            val label = when (command) {
              "SNOOZE" -> "Snooze 15m"
              "SKIP" -> "Dismiss"
              else -> "Take Now"
            }
            val body = JSONObject().put("actionLabel", label).toString()
            syncedOk = postJson("$apiUrl/notifications/$notifId/action", token, body)
          }
        }

        val nm = appCtx.getSystemService(Context.NOTIFICATION_SERVICE) as? NotificationManager
        if (syncedOk) {
          if (notifId.isNotEmpty()) FitSurePrefs.markNotifIdShown(appCtx, notifId)
          if (doseId.isNotEmpty()) {
            if (command == "SNOOZE") {
              FitSurePrefs.clearDoseSemantic(appCtx, doseId)
            } else {
              FitSureAlarmReceiver.cancelDoseAlarms(appCtx, doseId)
            }
          }
          val label = when (command) {
            "SNOOZE" -> "Snoozed $medName for 15 minutes"
            "SKIP" -> "Skipped $medName for today"
            else -> "Marked $medName as taken"
          }
          val confirm = NotificationCompat.Builder(appCtx, FitSureAlarmReceiver.CHANNEL_MEDICINE)
            .setSmallIcon(android.R.drawable.ic_popup_reminder)
            .setContentTitle("FitSure · Done")
            .setContentText(label)
            .setColor(0xFF84CC16.toInt())
            .setAutoCancel(true)
            .setTimeoutAfter(4500)
            .build()
          nm?.notify(notifIntId, confirm)

          if (FitSurePrefs.isVoiceEnabled(appCtx)) {
            val lang = FitSurePrefs.getVoiceLang(appCtx)
            FitSureVoiceService.enqueueSpeak(appCtx, FitSurePrefs.spokenPhraseForAction(lang, command, medName), lang, 0.93f, 120L)
          }
        } else {
          val retryNotif = NotificationCompat.Builder(appCtx, FitSureAlarmReceiver.CHANNEL_MEDICINE)
            .setSmallIcon(android.R.drawable.ic_popup_reminder)
            .setContentTitle("FitSure · Open app to finish")
            .setContentText("Could not reach FitSure server for $medName right now.")
            .setAutoCancel(true)
            .build()
          nm?.notify(notifIntId, retryNotif)
        }
      } finally {
        pending.finish()
      }
    }
  }

  private fun postJson(urlStr: String, token: String, jsonBody: String): Boolean {
    return try {
      val conn = (URL(urlStr).openConnection() as HttpURLConnection).apply {
        requestMethod = "POST"
        connectTimeout = 8000
        readTimeout = 8000
        doOutput = true
        setRequestProperty("Authorization", "Bearer $token")
        setRequestProperty("Content-Type", "application/json")
        setRequestProperty("Accept", "application/json")
      }
      OutputStreamWriter(conn.outputStream, Charsets.UTF_8).use { it.write(jsonBody) }
      val code = conn.responseCode
      conn.disconnect()
      code in 200..299
    } catch (_: Exception) {
      false
    }
  }
}
