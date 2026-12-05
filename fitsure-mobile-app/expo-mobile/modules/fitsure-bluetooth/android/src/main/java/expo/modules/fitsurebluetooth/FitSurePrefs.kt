package expo.modules.fitsurebluetooth

import android.content.Context
import android.content.SharedPreferences
import android.net.ConnectivityManager
import android.net.NetworkCapabilities
import android.os.Build
import android.speech.tts.TextToSpeech
import android.speech.tts.Voice
import org.json.JSONArray
import java.util.Locale

internal object FitSurePrefs {
  private const val PREF_NAME = "fitsure_bg_prefs"
  private const val KEY_API_URL = "api_url"
  private const val KEY_TOKEN = "auth_token"
  private const val KEY_REFRESH = "auth_refresh"
  private const val KEY_VOICE_ENABLED = "voice_enabled"
  private const val KEY_VOICE_LANG = "voice_lang"
  private const val KEY_DOSES_JSON = "scheduled_doses_json"
  private const val KEY_LAST_NOTIF_ID = "last_bg_notif_id"
  private const val KEY_SHOWN_NOTIF_IDS = "shown_notif_ids_json"
  private const val KEY_SHOWN_DOSE_TARGETS = "shown_dose_targets_json"
  private const val KEY_SHOWN_SEMANTIC = "shown_semantic_json"
  private const val KEY_RESOLVED_DOSES = "resolved_doses_json"

  private fun prefs(ctx: Context): SharedPreferences =
    ctx.applicationContext.getSharedPreferences(PREF_NAME, Context.MODE_PRIVATE)

  fun saveConfig(ctx: Context, apiUrl: String?, token: String?, voiceEnabled: Boolean?, voiceLang: String?, refreshToken: String? = null) {
    prefs(ctx).edit().apply {
      if (!apiUrl.isNullOrBlank()) putString(KEY_API_URL, apiUrl.trimEnd('/'))
      if (!token.isNullOrBlank()) putString(KEY_TOKEN, token)
      if (!refreshToken.isNullOrBlank()) putString(KEY_REFRESH, refreshToken)
      if (voiceEnabled != null) putBoolean(KEY_VOICE_ENABLED, voiceEnabled)
      if (!voiceLang.isNullOrBlank()) putString(KEY_VOICE_LANG, voiceLang)
    }.apply()
  }

  fun getApiUrl(ctx: Context): String = prefs(ctx).getString(KEY_API_URL, "") ?: ""
  fun getRefreshToken(ctx: Context): String = prefs(ctx).getString(KEY_REFRESH, "") ?: ""
  fun saveTokens(ctx: Context, access: String, refresh: String?) {
    prefs(ctx).edit().apply {
      putString(KEY_TOKEN, access)
      if (!refresh.isNullOrBlank()) putString(KEY_REFRESH, refresh)
    }.apply()
  }
  fun clearSession(ctx: Context) { prefs(ctx).edit().remove(KEY_TOKEN).remove(KEY_REFRESH).apply() }
  fun getToken(ctx: Context): String = prefs(ctx).getString(KEY_TOKEN, "") ?: ""
  fun isVoiceEnabled(ctx: Context): Boolean = prefs(ctx).getBoolean(KEY_VOICE_ENABLED, true)
  fun getVoiceLang(ctx: Context): String = prefs(ctx).getString(KEY_VOICE_LANG, "en-IN") ?: "en-IN"

  fun saveScheduledDosesJson(ctx: Context, json: String) {
    prefs(ctx).edit().putString(KEY_DOSES_JSON, json).apply()
  }

  fun getScheduledDoses(ctx: Context): JSONArray {
    val raw = prefs(ctx).getString(KEY_DOSES_JSON, "[]") ?: "[]"
    return try { JSONArray(raw) } catch (_: Exception) { JSONArray() }
  }

  fun getLastNotifId(ctx: Context): String = prefs(ctx).getString(KEY_LAST_NOTIF_ID, "") ?: ""
  fun setLastNotifId(ctx: Context, id: String) {
    prefs(ctx).edit().putString(KEY_LAST_NOTIF_ID, id).apply()
  }

  @Synchronized
  fun hasNotifIdShown(ctx: Context, id: String): Boolean {
    if (id.isBlank()) return false
    if (id == getLastNotifId(ctx)) return true
    val raw = prefs(ctx).getString(KEY_SHOWN_NOTIF_IDS, "[]") ?: "[]"
    return try {
      val arr = JSONArray(raw)
      for (i in 0 until arr.length()) {
        if (arr.optString(i) == id) return true
      }
      false
    } catch (_: Exception) {
      false
    }
  }

  @Synchronized
  fun markNotifIdShown(ctx: Context, id: String) {
    if (id.isBlank()) return
    val p = prefs(ctx)
    val raw = p.getString(KEY_SHOWN_NOTIF_IDS, "[]") ?: "[]"
    val arr = try { JSONArray(raw) } catch (_: Exception) { JSONArray() }
    val next = JSONArray()
    val start = maxOf(0, arr.length() - 119)
    for (i in start until arr.length()) {
      val item = arr.optString(i, "")
      if (item.isNotBlank() && item != id) next.put(item)
    }
    next.put(id)
    p.edit()
      .putString(KEY_LAST_NOTIF_ID, id)
      .putString(KEY_SHOWN_NOTIF_IDS, next.toString())
      .apply()
  }

  @Synchronized
  fun hasDoseTargetFired(ctx: Context, doseId: String, targetIso: String): Boolean {
    if (doseId.isBlank() || targetIso.isBlank()) return false
    val raw = prefs(ctx).getString(KEY_SHOWN_DOSE_TARGETS, "{}") ?: "{}"
    return try {
      org.json.JSONObject(raw).optString(doseId, "") == targetIso
    } catch (_: Exception) {
      false
    }
  }

  @Synchronized
  fun markDoseTargetFired(ctx: Context, doseId: String, targetIso: String) {
    if (doseId.isBlank() || targetIso.isBlank()) return
    val p = prefs(ctx)
    val obj = try { org.json.JSONObject(p.getString(KEY_SHOWN_DOSE_TARGETS, "{}") ?: "{}") } catch (_: Exception) { org.json.JSONObject() }
    obj.put(doseId, targetIso)
    if (obj.length() > 100) {
      val firstKey = obj.keys().next()
      obj.remove(firstKey)
    }
    p.edit().putString(KEY_SHOWN_DOSE_TARGETS, obj.toString()).apply()
  }

  @Synchronized
  fun isSemanticCoolingDown(ctx: Context, key: String, cooldownMs: Long): Boolean {
    if (key.isBlank()) return false
    val raw = prefs(ctx).getString(KEY_SHOWN_SEMANTIC, "{}") ?: "{}"
    return try {
      val obj = org.json.JSONObject(raw)
      val lastAt = obj.optLong(key, 0L)
      lastAt > 0L && (System.currentTimeMillis() - lastAt) < cooldownMs
    } catch (_: Exception) {
      false
    }
  }

  @Synchronized
  fun markSemanticShown(ctx: Context, key: String) {
    if (key.isBlank()) return
    val p = prefs(ctx)
    val now = System.currentTimeMillis()
    val obj = try { org.json.JSONObject(p.getString(KEY_SHOWN_SEMANTIC, "{}") ?: "{}") } catch (_: Exception) { org.json.JSONObject() }
    val clean = org.json.JSONObject()
    val keys = obj.keys()
    while (keys.hasNext()) {
      val k = keys.next()
      val ts = obj.optLong(k, 0L)
      if (now - ts < 24 * 3600_000L) clean.put(k, ts)
    }
    clean.put(key, now)
    p.edit().putString(KEY_SHOWN_SEMANTIC, clean.toString()).apply()
  }

  @Synchronized
  fun clearDoseSemantic(ctx: Context, doseId: String) {
    if (doseId.isBlank()) return
    val p = prefs(ctx)
    val obj = try { org.json.JSONObject(p.getString(KEY_SHOWN_SEMANTIC, "{}") ?: "{}") } catch (_: Exception) { return }
    obj.remove("dose:$doseId")
    p.edit().putString(KEY_SHOWN_SEMANTIC, obj.toString()).apply()
  }

  @Synchronized
  fun markDoseResolved(ctx: Context, doseId: String) {
    if (doseId.isBlank()) return
    val p = prefs(ctx)
    val now = System.currentTimeMillis()
    val obj = try { org.json.JSONObject(p.getString(KEY_RESOLVED_DOSES, "{}") ?: "{}") } catch (_: Exception) { org.json.JSONObject() }
    val clean = org.json.JSONObject()
    val keys = obj.keys()
    while (keys.hasNext()) {
      val k = keys.next()
      val ts = obj.optLong(k, 0L)
      if (now - ts < 48 * 3600_000L) clean.put(k, ts)
    }
    clean.put(doseId, now)
    p.edit().putString(KEY_RESOLVED_DOSES, clean.toString()).apply()
  }

  @Synchronized
  fun isDoseResolved(ctx: Context, doseId: String): Boolean {
    if (doseId.isBlank()) return false
    val raw = prefs(ctx).getString(KEY_RESOLVED_DOSES, "{}") ?: "{}"
    return try {
      val ts = org.json.JSONObject(raw).optLong(doseId, 0L)
      ts > 0L && (System.currentTimeMillis() - ts) < 48 * 3600_000L
    } catch (_: Exception) {
      false
    }
  }

  fun isOnline(ctx: Context): Boolean {
    return try {
      val cm = ctx.applicationContext.getSystemService(Context.CONNECTIVITY_SERVICE) as? ConnectivityManager ?: return false
      val net = cm.activeNetwork ?: return false
      val caps = cm.getNetworkCapabilities(net) ?: return false
      caps.hasCapability(NetworkCapabilities.NET_CAPABILITY_INTERNET) &&
        caps.hasCapability(NetworkCapabilities.NET_CAPABILITY_VALIDATED)
    } catch (_: Exception) {
      false
    }
  }

  fun selectBestVoice(ctx: Context, engine: TextToSpeech, targetLocale: Locale): Voice? {
    val voices = try { engine.voices } catch (_: Exception) { null } ?: return null
    val lang = targetLocale.language.lowercase()
    val country = targetLocale.country.lowercase()
    val online = isOnline(ctx)

    return voices
      .filter { it.locale != null && it.locale.language.lowercase() == lang }
      .maxByOrNull { v ->
        var score = 0
        val vCountry = v.locale.country.lowercase()
        val nameLower = v.name.lowercase()
        val needsNet = v.isNetworkConnectionRequired

        // Cannot speak network voices when offline; penalize heavily offline, reward HD neural voices online.
        if (needsNet && !online) return@maxByOrNull -1000
        if (needsNet && online) score += 28

        if (country.isNotEmpty() && vCountry == country) score += 50
        else if (vCountry == "in") score += 25

        score += when {
          v.quality >= Voice.QUALITY_VERY_HIGH -> 60
          v.quality >= Voice.QUALITY_HIGH -> 42
          v.quality >= Voice.QUALITY_NORMAL -> 18
          else -> 0
        }

        // Prefer natural/neural/Google studio voice timbres
        if (nameLower.contains("natural") || nameLower.contains("neural") || nameLower.contains("wavenet") || nameLower.contains("studio") || nameLower.contains("journey")) {
          score += 35
        }
        // Known warm Indian-English & regional HD Google TTS speaker IDs
        if (nameLower.contains("-enc") || nameLower.contains("-end") || nameLower.contains("-ene") || nameLower.contains("-hia") || nameLower.contains("-tpf") || nameLower.contains("-iol")) {
          score += 18
        }
        if (Build.VERSION.SDK_INT >= 21 && (v.features?.contains(TextToSpeech.Engine.KEY_FEATURE_NOT_INSTALLED) == true)) {
          score -= 500
        }
        score
      }
  }

  fun cleanSpeech(text: String): String =
    text
      .replace(Regex("```[\\s\\S]*?```"), " ")
      .replace(Regex("^#{1,6}\\s*", RegexOption.MULTILINE), "")
      .replace("**", "")
      .replace("`", "")
      .replace(Regex("[\\uD83C-\\uDBFF\\uDC00-\\uDFFF]+"), " ")
      .replace(Regex("\\s+"), " ")
      .trim()

  fun spokenPhraseForAction(langTag: String, action: String, itemName: String): String {
    val code = langTag.take(2).lowercase()
    return when (code) {
      "hi" -> when (action) {
        "TAKE" -> "बहुत अच्छे! $itemName ली गई के रूप में दर्ज हो गई है।"
        "SNOOZE" -> "ठीक है, 15 मिनट बाद फिर याद दिलाऊँगा।"
        else -> "ठीक है, आज के लिए छोड़ दिया गया है।"
      }
      "ta" -> when (action) {
        "TAKE" -> "நன்று! $itemName எடுத்துக்கொண்டதாக பதிவு செய்யப்பட்டது."
        "SNOOZE" -> "சரி, 15 நிமிடங்களில் மீண்டும் நினைவூட்டுகிறேன்."
        else -> "சரி, இன்று தவிர்க்கப்பட்டது."
      }
      "te" -> when (action) {
        "TAKE" -> "చాలా బాగుంది! $itemName తీసుకున్నట్లు నమోదు చేశాను."
        "SNOOZE" -> "సరే, 15 నిమిషాల్లో మళ్లీ గుర్తు చేస్తాను."
        else -> "సరే, ఈ రోజుకు దాటవేశాము."
      }
      else -> when (action) {
        "TAKE" -> "Great! Marked $itemName as taken."
        "SNOOZE" -> "Okay, I will remind you about $itemName again in 15 minutes."
        else -> "Okay, marked $itemName as skipped."
      }
    }
  }

  fun spokenPhraseForDose(langTag: String, medName: String, note: String): String {
    val code = langTag.take(2).lowercase()
    val cleanNote = cleanSpeech(note)
    return when (code) {
      "hi" -> "फिटश्योर याद दिला रहा है। अब दवा लेने का समय है, $medName। ${if (cleanNote.isNotEmpty()) cleanNote else "कृपया पानी के साथ लें।"}"
      "ta" -> "ஃபிட்ஷ்யூர் நினைவூட்டல். மருந்து எடுத்துக்கொள்ளும் நேரம், $medName. ${if (cleanNote.isNotEmpty()) cleanNote else "தண்ணீருடன் எடுத்துக்கொள்ளுங்கள்."}"
      "te" -> "ఫిట్‌ష్యూర్ గుర్తు చేస్తోంది. మందు వేసుకునే సమయం, $medName. ${if (cleanNote.isNotEmpty()) cleanNote else "దయచేసి నీటితో తీసుకోండి."}"
      else -> "FitSure reminder. Time to take $medName. ${if (cleanNote.isNotEmpty()) "$cleanNote." else "Please take it with water."} Tap Mark Taken or reply taken on the notification."
    }
  }
}
