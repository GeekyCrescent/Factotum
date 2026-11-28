package dev.factotum.alarms

import java.io.IOException
import java.net.HttpURLConnection
import java.net.SocketTimeoutException
import java.net.URL
import java.net.URLEncoder

/**
 * The daemon's phone routes over HTTPS (design D6): `HttpURLConnection`, the system's trust (the
 * certificate of `tailscale serve` is public), and NO `Origin` header — the kernel lets a request
 * without one through, as it does the permission hook (requirements §0.3).
 *
 * Blocking: call it off the main thread (WorkManager, `goAsync`). It never logs a title (crit. 34).
 */
class Api(private val base: String, private val deviceId: String) {
    data class Http(val status: Int, val body: String)

    /** What became of a queued action: sent (200, or 409 which is taken as done), or to try again. */
    enum class Sent { DONE, RETRY }

    private fun url(path: String): URL = URL("$base/modules/tasks/phone$path")

    /** Throws `IOException` on any network failure; any status comes back as it is. */
    private fun call(method: String, path: String, body: String?, timeoutMs: Int): Http {
        val connection = url(path).openConnection() as HttpURLConnection
        try {
            connection.requestMethod = method
            connection.connectTimeout = timeoutMs
            connection.readTimeout = timeoutMs
            connection.instanceFollowRedirects = false
            connection.useCaches = false
            connection.setRequestProperty("Accept", "application/json")
            if (body != null) {
                connection.doOutput = true
                connection.setRequestProperty("Content-Type", "application/json")
                connection.outputStream.use { it.write(body.toByteArray(Charsets.UTF_8)) }
            }
            val status = connection.responseCode
            val stream = if (status >= 400) connection.errorStream else connection.inputStream
            val text = stream?.bufferedReader(Charsets.UTF_8)?.use { it.readText() } ?: ""
            return Http(status, text)
        } finally {
            connection.disconnect()
        }
    }

    fun pair(name: String, fcmToken: String?, perms: Perms): Http =
        call("POST", "/pair", Wire.pairBody(deviceId, name, fcmToken, perms), TIMEOUT_MS)

    fun alarms(): Http = call("GET", "/alarms?device=${URLEncoder.encode(deviceId, "UTF-8")}", null, TIMEOUT_MS)

    fun ack(held: List<LocalAlarm>, perms: Perms): Http = call("POST", "/ack", Wire.ackBody(deviceId, held, perms), TIMEOUT_MS)

    /** The ring check (design D8): three seconds at most, and every failure is a reason to ring. */
    fun check(key: String, at: String): CheckResult = try {
        val http = call("POST", "/check", Wire.checkBody(deviceId, key, at), RING_CHECK_TIMEOUT_MS)
        Wire.parseCheck(http.status, http.body)
    } catch (_: SocketTimeoutException) {
        CheckResult.Timeout
    } catch (_: IOException) {
        CheckResult.NoNetwork
    }

    fun action(action: QueuedAction): Sent = try {
        val status = call("POST", "/action", Wire.actionBody(deviceId, action), TIMEOUT_MS).status
        // 409 is the board saying it no longer applies (stale, not paired): done, never retried (D3).
        if (status == 200 || status == 409) Sent.DONE else Sent.RETRY
    } catch (_: IOException) {
        Sent.RETRY
    }

    companion object {
        const val TIMEOUT_MS = 10_000
        const val RING_CHECK_TIMEOUT_MS = 3_000
    }
}
