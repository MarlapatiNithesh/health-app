package expo.modules.fitsurebluetooth

import android.content.Context
import org.json.JSONObject
import java.io.BufferedReader
import java.io.InputStreamReader
import java.io.OutputStreamWriter
import java.net.HttpURLConnection
import java.net.URL

/**
 * Tiny HTTP client for background work. The access token lives one hour, so a closed app would stop getting
 * alerts after that; on a 401 this refreshes it with the saved refresh token (30 days) and retries once.
 */
internal object FitSureApi {
  class Result(val code: Int, val body: String) {
    val ok get() = code in 200..299
  }

  @Synchronized
  private fun refresh(ctx: Context): Boolean {
    val base = FitSurePrefs.getApiUrl(ctx)
    val refresh = FitSurePrefs.getRefreshToken(ctx)
    if (base.isEmpty() || refresh.isEmpty()) return false
    val res = raw("POST", "$base/auth/refresh", null, JSONObject().put("refreshToken", refresh).toString()) ?: return false
    if (!res.ok) return false
    return try {
      val json = JSONObject(res.body)
      val access = json.optString("accessToken", "")
      if (access.isEmpty()) return false
      FitSurePrefs.saveTokens(ctx, access, json.optString("refreshToken", "").ifBlank { null })
      true
    } catch (_: Exception) {
      false
    }
  }

  /** [path] starts with "/". Returns null when the server cannot be reached at all. */
  fun call(ctx: Context, method: String, path: String, body: String? = null): Result? {
    val app = ctx.applicationContext
    val base = FitSurePrefs.getApiUrl(app)
    if (base.isEmpty()) return null
    var res = raw(method, base + path, FitSurePrefs.getToken(app).ifEmpty { null }, body)
    if (res != null && res.code == 401 && refresh(app)) {
      res = raw(method, base + path, FitSurePrefs.getToken(app), body)
    }
    return res
  }

  private fun raw(method: String, url: String, token: String?, body: String?): Result? {
    return try {
      val conn = (URL(url).openConnection() as HttpURLConnection).apply {
        requestMethod = method
        connectTimeout = 10000
        readTimeout = 15000
        setRequestProperty("Accept", "application/json")
        if (!token.isNullOrEmpty()) setRequestProperty("Authorization", "Bearer $token")
        if (body != null) {
          doOutput = true
          setRequestProperty("Content-Type", "application/json")
        }
      }
      if (body != null) OutputStreamWriter(conn.outputStream, Charsets.UTF_8).use { it.write(body) }
      val code = conn.responseCode
      val stream = if (code in 200..299) conn.inputStream else conn.errorStream
      val text = stream?.let { s -> BufferedReader(InputStreamReader(s, Charsets.UTF_8)).use { it.readText() } } ?: ""
      conn.disconnect()
      Result(code, text)
    } catch (_: Exception) {
      null
    }
  }
}
