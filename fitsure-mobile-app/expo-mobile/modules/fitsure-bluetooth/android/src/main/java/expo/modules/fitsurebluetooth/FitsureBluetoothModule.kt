package expo.modules.fitsurebluetooth

import android.annotation.SuppressLint
import android.bluetooth.BluetoothAdapter
import android.bluetooth.BluetoothDevice
import android.bluetooth.BluetoothManager
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.media.AudioAttributes
import android.media.AudioFocusRequest
import android.media.AudioManager
import android.os.Build
import android.os.Bundle
import android.speech.tts.TextToSpeech
import android.speech.tts.UtteranceProgressListener
import android.speech.tts.Voice
import expo.modules.kotlin.Promise
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import java.util.Locale

class FitsureBluetoothModule : Module() {
  private var receiver: BroadcastReceiver? = null
  private var tts: TextToSpeech? = null
  private var ttsReady: Boolean = false
  private var pendingSpeak: Triple<String, String, Float>? = null
  private var focusRequest: AudioFocusRequest? = null

  private fun audioManager(): AudioManager? {
    return appContext.reactContext?.getSystemService(Context.AUDIO_SERVICE) as? AudioManager
  }

  private fun requestSpeechAudioFocus() {
    val am = audioManager() ?: return
    try {
      if (Build.VERSION.SDK_INT >= 26) {
        if (focusRequest == null) {
          focusRequest = AudioFocusRequest.Builder(AudioManager.AUDIOFOCUS_GAIN_TRANSIENT_MAY_DUCK)
            .setAudioAttributes(
              AudioAttributes.Builder()
                .setUsage(AudioAttributes.USAGE_ASSISTANT)
                .setContentType(AudioAttributes.CONTENT_TYPE_SPEECH)
                .build()
            )
            .build()
        }
        focusRequest?.let { am.requestAudioFocus(it) }
      } else {
        @Suppress("DEPRECATION")
        am.requestAudioFocus(null, AudioManager.STREAM_MUSIC, AudioManager.AUDIOFOCUS_GAIN_TRANSIENT_MAY_DUCK)
      }
    } catch (_: Exception) {}
  }

  private fun abandonSpeechAudioFocus() {
    val am = audioManager() ?: return
    try {
      if (Build.VERSION.SDK_INT >= 26) {
        focusRequest?.let { am.abandonAudioFocusRequest(it) }
      } else {
        @Suppress("DEPRECATION")
        am.abandonAudioFocus(null)
      }
    } catch (_: Exception) {}
  }

  private fun performSpeak(text: String, languageTag: String, speechRate: Float) {
    val engine = tts ?: return
    val ctx = appContext.reactContext ?: return
    try {
      val loc = Locale.forLanguageTag(languageTag)
      val bestVoice = FitSurePrefs.selectBestVoice(ctx, engine, loc)
      if (bestVoice != null) {
        engine.voice = bestVoice
      } else {
        val res = engine.setLanguage(loc)
        if (res == TextToSpeech.LANG_MISSING_DATA || res == TextToSpeech.LANG_NOT_SUPPORTED) {
          val fallback = Locale("en", "IN")
          FitSurePrefs.selectBestVoice(ctx, engine, fallback)?.let { engine.voice = it } ?: engine.setLanguage(fallback)
        }
      }

      engine.setAudioAttributes(
        AudioAttributes.Builder()
          .setUsage(AudioAttributes.USAGE_ASSISTANT)
          .setContentType(AudioAttributes.CONTENT_TYPE_SPEECH)
          .build()
      )
      engine.setSpeechRate(speechRate)
      engine.setPitch(1.0f)

      requestSpeechAudioFocus()
      val params = Bundle().apply {
        putFloat(TextToSpeech.Engine.KEY_PARAM_VOLUME, 1.0f)
      }
      engine.speak(text, TextToSpeech.QUEUE_FLUSH, params, "fitsure_tts_${System.currentTimeMillis()}")
    } catch (_: Exception) {
      abandonSpeechAudioFocus()
    }
  }

  private fun ensureTts(onReady: () -> Unit) {
    if (tts != null && ttsReady) {
      onReady()
      return
    }
    val ctx = appContext.reactContext ?: return
    if (tts == null) {
      tts = TextToSpeech(ctx) { status ->
        ttsReady = (status == TextToSpeech.SUCCESS)
        if (ttsReady) {
          tts?.setOnUtteranceProgressListener(object : UtteranceProgressListener() {
            override fun onStart(utteranceId: String?) {}
            override fun onDone(utteranceId: String?) { abandonSpeechAudioFocus() }
            @Deprecated("Deprecated in Java")
            override fun onError(utteranceId: String?) { abandonSpeechAudioFocus() }
            override fun onError(utteranceId: String?, errorCode: Int) { abandonSpeechAudioFocus() }
          })
          val p = pendingSpeak
          pendingSpeak = null
          if (p != null) {
            performSpeak(p.first, p.second, p.third)
          }
          onReady()
        }
      }
    }
  }

  private fun adapter(): BluetoothAdapter? {
    val ctx = appContext.reactContext ?: return null
    return (ctx.getSystemService(Context.BLUETOOTH_SERVICE) as? BluetoothManager)?.adapter
  }

  @SuppressLint("MissingPermission")
  private fun describe(d: BluetoothDevice, rssi: Int? = null): Map<String, Any?> {
    val alias = if (Build.VERSION.SDK_INT >= 30) {
      try { d.alias } catch (e: SecurityException) { null }
    } else null
    val bondState = try { d.bondState } catch (e: SecurityException) { BluetoothDevice.BOND_NONE }
    return mapOf(
      "id" to d.address,
      "name" to (try { d.name } catch (e: SecurityException) { null }),
      "alias" to alias,
      "bonded" to (bondState == BluetoothDevice.BOND_BONDED),
      "major" to (try { d.bluetoothClass?.majorDeviceClass } catch (e: SecurityException) { null }),
      "rssi" to rssi
    )
  }

  @SuppressLint("MissingPermission")
  private fun stop() {
    try { adapter()?.cancelDiscovery() } catch (e: SecurityException) {}
    receiver?.let { try { appContext.reactContext?.unregisterReceiver(it) } catch (e: Exception) {} }
    receiver = null
  }

  @SuppressLint("MissingPermission", "UnspecifiedRegisterReceiverFlag")
  override fun definition() = ModuleDefinition {
    Name("FitsureBluetooth")
    Events("onDevice", "onDone")

    // Devices saved in the phone's Bluetooth settings
    AsyncFunction("getBondedDevices") {
      val list = try { adapter()?.bondedDevices?.toList() ?: emptyList() } catch (e: SecurityException) { emptyList() }
      list.map { describe(it) }
    }

    // Look up Android's cached BT stack name/alias/class for a scanned BLE MAC address
    AsyncFunction("lookupDevice") { address: String ->
      try {
        val dev = adapter()?.getRemoteDevice(address)
        if (dev != null) describe(dev) else null
      } catch (e: Exception) {
        null
      }
    }

    // The same search the phone's own "Pair new device" screen runs (classic Bluetooth and low energy together)
    AsyncFunction("startDiscovery") {
      val ctx = appContext.reactContext ?: return@AsyncFunction false
      stop()
      val r = object : BroadcastReceiver() {
        override fun onReceive(c: Context, i: Intent) {
          when (i.action) {
            BluetoothDevice.ACTION_FOUND -> {
              val d: BluetoothDevice? = if (Build.VERSION.SDK_INT >= 33) i.getParcelableExtra(BluetoothDevice.EXTRA_DEVICE, BluetoothDevice::class.java) else @Suppress("DEPRECATION") i.getParcelableExtra(BluetoothDevice.EXTRA_DEVICE)
              val rssi = i.getShortExtra(BluetoothDevice.EXTRA_RSSI, Short.MIN_VALUE).toInt()
              if (d != null) sendEvent("onDevice", describe(d, if (rssi == Short.MIN_VALUE.toInt()) null else rssi))
            }
            BluetoothAdapter.ACTION_DISCOVERY_FINISHED -> sendEvent("onDone", mapOf("done" to true))
          }
        }
      }
      receiver = r
      val f = IntentFilter().apply { addAction(BluetoothDevice.ACTION_FOUND); addAction(BluetoothAdapter.ACTION_DISCOVERY_FINISHED) }
      if (Build.VERSION.SDK_INT >= 33) ctx.registerReceiver(r, f, Context.RECEIVER_EXPORTED) else ctx.registerReceiver(r, f)
      try { adapter()?.startDiscovery() ?: false } catch (e: SecurityException) { false }
    }

    // Pair with a device the way the phone's own screen does (Android shows its pairing question). Resolves "bonded" or "failed".
    AsyncFunction("pairDevice") { address: String, promise: Promise ->
      val ctx = appContext.reactContext
      val ad = adapter()
      if (ctx == null || ad == null) { promise.resolve("failed"); return@AsyncFunction }
      try {
        val dev = ad.getRemoteDevice(address)
        if (dev.bondState == BluetoothDevice.BOND_BONDED) { promise.resolve("bonded"); return@AsyncFunction }
        var done = false
        val handler = android.os.Handler(android.os.Looper.getMainLooper())
        lateinit var r: BroadcastReceiver
        val finish = { result: String ->
          if (!done) { done = true; try { ctx.unregisterReceiver(r) } catch (e: Exception) {}; promise.resolve(result) }
        }
        r = object : BroadcastReceiver() {
          override fun onReceive(c: Context, i: Intent) {
            val d: BluetoothDevice? = if (Build.VERSION.SDK_INT >= 33) i.getParcelableExtra(BluetoothDevice.EXTRA_DEVICE, BluetoothDevice::class.java) else @Suppress("DEPRECATION") i.getParcelableExtra(BluetoothDevice.EXTRA_DEVICE)
            if (d?.address != address) return
            when (i.getIntExtra(BluetoothDevice.EXTRA_BOND_STATE, BluetoothDevice.ERROR)) {
              BluetoothDevice.BOND_BONDED -> finish("bonded")
              BluetoothDevice.BOND_NONE -> finish("failed")
            }
          }
        }
        val f = IntentFilter(BluetoothDevice.ACTION_BOND_STATE_CHANGED)
        if (Build.VERSION.SDK_INT >= 33) ctx.registerReceiver(r, f, Context.RECEIVER_EXPORTED) else ctx.registerReceiver(r, f)
        handler.postDelayed({ finish("failed") }, 45000)
        try { ad.cancelDiscovery() } catch (e: SecurityException) {}
        if (!dev.createBond()) finish("failed")
      } catch (e: Exception) { promise.resolve("failed") }
    }

    // Save a file into the phone's Downloads folder (no storage permission needed). Returns the file's address.
    AsyncFunction("saveToDownloads") { filename: String, base64: String, mime: String ->
      val ctx = appContext.reactContext ?: throw Exception("No context")
      val bytes = android.util.Base64.decode(base64, android.util.Base64.DEFAULT)
      val values = android.content.ContentValues().apply {
        put(android.provider.MediaStore.Downloads.DISPLAY_NAME, filename)
        put(android.provider.MediaStore.Downloads.MIME_TYPE, mime)
        put(android.provider.MediaStore.Downloads.RELATIVE_PATH, android.os.Environment.DIRECTORY_DOWNLOADS)
      }
      val uri = ctx.contentResolver.insert(android.provider.MediaStore.Downloads.EXTERNAL_CONTENT_URI, values) ?: throw Exception("Could not create the file")
      ctx.contentResolver.openOutputStream(uri)?.use { it.write(bytes) } ?: throw Exception("Could not write the file")
      uri.toString()
    }

    AsyncFunction("stopDiscovery") { stop() }

    AsyncFunction("speakText") { text: String, languageTag: String?, rate: Double? ->
      val speechRate = (rate ?: 0.92).toFloat().coerceIn(0.68f, 1.30f)
      val tag = if (!languageTag.isNullOrBlank()) languageTag else "en-IN"
      val clean = FitSurePrefs.cleanSpeech(text)
      if (tts != null && ttsReady) {
        performSpeak(clean, tag, speechRate)
      } else {
        pendingSpeak = Triple(clean, tag, speechRate)
        ensureTts {}
      }
      true
    }

    AsyncFunction("stopSpeaking") {
      pendingSpeak = null
      try { tts?.stop() } catch (_: Exception) {}
      abandonSpeechAudioFocus()
      true
    }

    AsyncFunction("syncBackgroundConfig") { apiUrl: String?, token: String?, voiceEnabled: Boolean?, voiceLang: String? ->
      val ctx = appContext.reactContext ?: return@AsyncFunction false
      FitSurePrefs.saveConfig(ctx, apiUrl, token, voiceEnabled, voiceLang)
      FitSureAlarmReceiver.ensureChannels(ctx)
      FitSureAlarmReceiver.schedulePeriodicPoll(ctx)
      true
    }

    AsyncFunction("scheduleDoseAlarms") { dosesJson: String ->
      val ctx = appContext.reactContext ?: return@AsyncFunction false
      FitSureAlarmReceiver.scheduleDoseAlarms(ctx, dosesJson)
      true
    }

    AsyncFunction("showActionableNotification") {
      title: String,
      body: String,
      doseId: String?,
      notifId: String?,
      medName: String?,
      isCritical: Boolean?,
      spokenText: String? ->
      val ctx = appContext.reactContext ?: return@AsyncFunction false
      val appCtx = ctx.applicationContext
      if (!notifId.isNullOrBlank()) {
        if (isCritical != true && FitSurePrefs.hasNotifIdShown(appCtx, notifId)) {
          return@AsyncFunction false
        }
        FitSurePrefs.markNotifIdShown(appCtx, notifId)
      }
      if (!doseId.isNullOrBlank()) {
        FitSurePrefs.markSemanticShown(appCtx, "dose:$doseId")
      }
      val key = (notifId?.ifBlank { doseId } ?: title).hashCode() and 0x7fffffff
      FitSureAlarmReceiver.showActionableNotification(
        ctx = appCtx,
        notifIntId = 4000 + (key % 4000),
        title = title,
        body = body,
        doseId = doseId ?: "",
        notifId = notifId ?: "",
        medName = medName ?: title,
        isCritical = isCritical == true,
        spokenText = spokenText ?: "",
      )
      true
    }

    AsyncFunction("uploadMultipart") {
      urlStr: String,
      token: String,
      fieldName: String,
      filename: String,
      mime: String,
      base64Data: String,
      hint: String?,
      promise: Promise ->
      Thread {
        try {
          val cleanB64 = base64Data.substringAfter("base64,", base64Data)
          val bytes = android.util.Base64.decode(cleanB64, android.util.Base64.DEFAULT)
          val boundary = "----FitSureBoundary${System.currentTimeMillis()}"
          val bodyBuf = java.io.ByteArrayOutputStream()
          val out = java.io.DataOutputStream(bodyBuf)
          if (!hint.isNullOrBlank()) {
            out.writeBytes("--$boundary\r\n")
            out.writeBytes("Content-Disposition: form-data; name=\"dishHint\"\r\n\r\n")
            out.write(hint.toByteArray(Charsets.UTF_8))
            out.writeBytes("\r\n")
          }
          out.writeBytes("--$boundary\r\n")
          out.writeBytes("Content-Disposition: form-data; name=\"$fieldName\"; filename=\"$filename\"\r\n")
          out.writeBytes("Content-Type: $mime\r\n\r\n")
          out.write(bytes)
          out.writeBytes("\r\n--$boundary--\r\n")
          out.flush()
          val payload = bodyBuf.toByteArray()

          var lastErr: Exception? = null
          for (attempt in 1..2) {
            var conn: java.net.HttpURLConnection? = null
            try {
              conn = (java.net.URL(urlStr).openConnection() as java.net.HttpURLConnection).apply {
                requestMethod = "POST"
                connectTimeout = 20000
                readTimeout = 75000
                doOutput = true
                useCaches = false
                setFixedLengthStreamingMode(payload.size)
                setRequestProperty("Authorization", "Bearer $token")
                setRequestProperty("Accept", "application/json")
                setRequestProperty("Connection", "close")
                setRequestProperty("Content-Type", "multipart/form-data; boundary=$boundary")
              }
              conn.outputStream.use { it.write(payload); it.flush() }

              val code = conn.responseCode
              val stream = if (code in 200..299) conn.inputStream else (conn.errorStream ?: conn.inputStream)
              val bodyText = stream?.bufferedReader(Charsets.UTF_8)?.use { it.readText() } ?: "{}"
              promise.resolve(mapOf("status" to code, "body" to bodyText))
              return@Thread
            } catch (e: java.io.IOException) {
              lastErr = e
              if (attempt == 1) {
                try { Thread.sleep(300) } catch (_: InterruptedException) {}
              }
            } finally {
              try { conn?.disconnect() } catch (_: Exception) {}
            }
          }
          promise.reject("UPLOAD_ERR", lastErr?.message ?: "Native upload failed", lastErr)
        } catch (e: Exception) {
          promise.reject("UPLOAD_ERR", e.message ?: "Native upload failed", e)
        }
      }.start()
    }

    OnDestroy {
      stop()
      try { tts?.stop(); tts?.shutdown() } catch (_: Exception) {}
      abandonSpeechAudioFocus()
      tts = null
      ttsReady = false
    }
  }
}
