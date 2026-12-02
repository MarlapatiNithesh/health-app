package expo.modules.fitsurebluetooth

import android.app.Service
import android.content.Context
import android.content.Intent
import android.media.AudioAttributes
import android.media.AudioFocusRequest
import android.media.AudioManager
import android.os.Build
import android.os.Bundle
import android.os.Handler
import android.os.IBinder
import android.os.Looper
import android.speech.tts.TextToSpeech
import android.speech.tts.UtteranceProgressListener
import java.util.Locale

/**
 * Lightweight background TTS service so FitSure notifications & action confirmations speak
 * cleanly even when the main Activity is closed or the screen is locked.
 */
class FitSureVoiceService : Service() {
  private var tts: TextToSpeech? = null
  private var focusRequest: AudioFocusRequest? = null
  private val handler = Handler(Looper.getMainLooper())
  private val timeoutStop = Runnable { finishService() }

  companion object {
    const val EXTRA_TEXT = "text"
    const val EXTRA_LANG = "lang"
    const val EXTRA_RATE = "rate"
    const val EXTRA_DELAY_MS = "delay_ms"

    private var bgTts: TextToSpeech? = null
    private var bgFocusRequest: AudioFocusRequest? = null
    private val mainHandler = Handler(Looper.getMainLooper())

    fun enqueueSpeak(ctx: Context, text: String, langTag: String? = null, rate: Float = 0.92f, delayMs: Long = 350L) {
      val clean = FitSurePrefs.cleanSpeech(text)
      if (clean.isEmpty()) return
      val appCtx = ctx.applicationContext
      val resolvedLang = langTag ?: FitSurePrefs.getVoiceLang(appCtx)
      val clampedRate = rate.coerceIn(0.70f, 1.25f)

      // Speak directly via MainLooper + WakeLock-safe handler (avoids Android 12+ background startService restrictions)
      mainHandler.postDelayed({
        speakDirect(appCtx, clean, resolvedLang, clampedRate)
      }, delayMs.coerceAtLeast(0L))
    }

    private fun speakDirect(appCtx: Context, clean: String, langTag: String, rate: Float) {
      val am = appCtx.getSystemService(Context.AUDIO_SERVICE) as? AudioManager
      val wl = try {
        val pm = appCtx.getSystemService(Context.POWER_SERVICE) as? android.os.PowerManager
        pm?.newWakeLock(android.os.PowerManager.PARTIAL_WAKE_LOCK, "FitSure:VoiceTTS")?.apply { acquire(16_000L) }
      } catch (_: Exception) { null }

      val releaseAudioAndWake = {
        try {
          if (Build.VERSION.SDK_INT >= 26) {
            bgFocusRequest?.let { am?.abandonAudioFocusRequest(it) }
          } else {
            @Suppress("DEPRECATION")
            am?.abandonAudioFocus(null)
          }
        } catch (_: Exception) {}
        try { if (wl?.isHeld == true) wl.release() } catch (_: Exception) {}
      }

      val runSpeak: (TextToSpeech) -> Unit = { engine ->
        try {
          val loc = Locale.forLanguageTag(langTag)
          val bestVoice = FitSurePrefs.selectBestVoice(appCtx, engine, loc)
          if (bestVoice != null) {
            engine.voice = bestVoice
          } else {
            val res = engine.setLanguage(loc)
            if (res == TextToSpeech.LANG_MISSING_DATA || res == TextToSpeech.LANG_NOT_SUPPORTED) {
              val fallback = Locale("en", "IN")
              FitSurePrefs.selectBestVoice(appCtx, engine, fallback)?.let { engine.voice = it }
                ?: engine.setLanguage(fallback)
            }
          }
          engine.setAudioAttributes(
            AudioAttributes.Builder()
              .setUsage(AudioAttributes.USAGE_MEDIA)
              .setContentType(AudioAttributes.CONTENT_TYPE_SPEECH)
              .build()
          )
          engine.setSpeechRate(rate)
          engine.setPitch(1.0f)

          if (am != null) {
            if (Build.VERSION.SDK_INT >= 26) {
              if (bgFocusRequest == null) {
                bgFocusRequest = AudioFocusRequest.Builder(AudioManager.AUDIOFOCUS_GAIN_TRANSIENT_MAY_DUCK)
                  .setAudioAttributes(
                    AudioAttributes.Builder()
                      .setUsage(AudioAttributes.USAGE_MEDIA)
                      .setContentType(AudioAttributes.CONTENT_TYPE_SPEECH)
                      .build()
                  )
                  .build()
              }
              bgFocusRequest?.let { am.requestAudioFocus(it) }
            } else {
              @Suppress("DEPRECATION")
              am.requestAudioFocus(null, AudioManager.STREAM_MUSIC, AudioManager.AUDIOFOCUS_GAIN_TRANSIENT_MAY_DUCK)
            }
          }

          val params = Bundle().apply {
            putFloat(TextToSpeech.Engine.KEY_PARAM_VOLUME, 1.0f)
            putInt(TextToSpeech.Engine.KEY_PARAM_STREAM, AudioManager.STREAM_MUSIC)
          }
          engine.speak(clean, TextToSpeech.QUEUE_FLUSH, params, "fitsure_bg_${System.currentTimeMillis()}")
          mainHandler.postDelayed({ releaseAudioAndWake() }, 15_000L)
        } catch (_: Exception) {
          releaseAudioAndWake()
        }
      }

      val existing = bgTts
      if (existing != null) {
        runSpeak(existing)
        return
      }
      bgTts = TextToSpeech(appCtx) { status ->
        val eng = bgTts
        if (status == TextToSpeech.SUCCESS && eng != null) {
          eng.setOnUtteranceProgressListener(object : UtteranceProgressListener() {
            override fun onStart(utteranceId: String?) {}
            override fun onDone(utteranceId: String?) { releaseAudioAndWake() }
            @Deprecated("Deprecated in Java")
            override fun onError(utteranceId: String?) { releaseAudioAndWake() }
            override fun onError(utteranceId: String?, errorCode: Int) { releaseAudioAndWake() }
          })
          runSpeak(eng)
        } else {
          releaseAudioAndWake()
        }
      }
    }
  }

  override fun onBind(intent: Intent?): IBinder? = null

  override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
    val text = intent?.getStringExtra(EXTRA_TEXT)?.trim() ?: ""
    val lang = intent?.getStringExtra(EXTRA_LANG) ?: FitSurePrefs.getVoiceLang(this)
    val rate = (intent?.getFloatExtra(EXTRA_RATE, 0.92f) ?: 0.92f).coerceIn(0.70f, 1.25f)
    val delayMs = intent?.getLongExtra(EXTRA_DELAY_MS, 350L) ?: 350L

    if (text.isEmpty()) {
      stopSelf(startId)
      return START_NOT_STICKY
    }

    handler.removeCallbacks(timeoutStop)
    handler.postDelayed(timeoutStop, 18_000)

    if (tts != null) {
      handler.postDelayed({ speakNow(text, lang, rate) }, delayMs)
    } else {
      tts = TextToSpeech(applicationContext) { status ->
        if (status == TextToSpeech.SUCCESS) {
          tts?.setOnUtteranceProgressListener(object : UtteranceProgressListener() {
            override fun onStart(utteranceId: String?) {}
            override fun onDone(utteranceId: String?) { finishService() }
            @Deprecated("Deprecated in Java")
            override fun onError(utteranceId: String?) { finishService() }
            override fun onError(utteranceId: String?, errorCode: Int) { finishService() }
          })
          handler.postDelayed({ speakNow(text, lang, rate) }, delayMs)
        } else {
          finishService()
        }
      }
    }
    return START_NOT_STICKY
  }

  private fun speakNow(text: String, lang: String, rate: Float) {
    val engine = tts ?: return finishService()
    try {
      val loc = Locale.forLanguageTag(lang)
      val bestVoice = FitSurePrefs.selectBestVoice(applicationContext, engine, loc)
      if (bestVoice != null) {
        engine.voice = bestVoice
      } else {
        val res = engine.setLanguage(loc)
        if (res == TextToSpeech.LANG_MISSING_DATA || res == TextToSpeech.LANG_NOT_SUPPORTED) {
          val fallback = Locale("en", "IN")
          FitSurePrefs.selectBestVoice(applicationContext, engine, fallback)?.let { engine.voice = it }
            ?: engine.setLanguage(fallback)
        }
      }

      engine.setAudioAttributes(
        AudioAttributes.Builder()
          .setUsage(AudioAttributes.USAGE_ASSISTANT)
          .setContentType(AudioAttributes.CONTENT_TYPE_SPEECH)
          .build()
      )
      engine.setSpeechRate(rate)
      engine.setPitch(1.0f)

      requestFocus()
      val params = Bundle().apply { putFloat(TextToSpeech.Engine.KEY_PARAM_VOLUME, 1.0f) }
      engine.speak(text, TextToSpeech.QUEUE_FLUSH, params, "fitsure_bg_tts_${System.currentTimeMillis()}")
    } catch (_: Exception) {
      finishService()
    }
  }

  private fun requestFocus() {
    val am = getSystemService(Context.AUDIO_SERVICE) as? AudioManager ?: return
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

  private fun abandonFocus() {
    val am = getSystemService(Context.AUDIO_SERVICE) as? AudioManager ?: return
    try {
      if (Build.VERSION.SDK_INT >= 26) {
        focusRequest?.let { am.abandonAudioFocusRequest(it) }
      } else {
        @Suppress("DEPRECATION")
        am.abandonAudioFocus(null)
      }
    } catch (_: Exception) {}
  }

  private fun finishService() {
    handler.removeCallbacks(timeoutStop)
    abandonFocus()
    stopSelf()
  }

  override fun onDestroy() {
    handler.removeCallbacks(timeoutStop)
    try { tts?.stop(); tts?.shutdown() } catch (_: Exception) {}
    abandonFocus()
    tts = null
    super.onDestroy()
  }
}
