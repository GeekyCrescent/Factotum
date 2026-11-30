package dev.factotum.alarms

import org.json.JSONArray
import org.json.JSONObject
import java.net.URI
import java.time.OffsetDateTime

/** The three permissions the board shows (crit. 18, 29). */
data class Perms(val notifications: Boolean, val exactAlarm: Boolean, val fullScreen: Boolean)

data class AlarmsRead(val serverNowMs: Long, val alarms: List<RemoteAlarm>)

/**
 * What crosses the network, as pure functions: the board's address, the bodies sent and the answers
 * read (design D3, D6). Bodies are written by hand, field by field, so their order is stable and no
 * key goes that the daemon's strict schemas would refuse.
 */
object Wire {
    /** `name` in `pair`: the daemon takes at most 60 characters. */
    const val MAX_NAME_CHARS = 60

    /** `https://host[:port]` and nothing else, or null. The owner types it once (design D6). */
    fun validateUrl(raw: String): String? {
        val text = raw.trim().removeSuffix("/")
        val uri = try { URI(text) } catch (_: Exception) { return null }
        if (uri.scheme != "https" || uri.host.isNullOrBlank()) return null
        if (uri.rawUserInfo != null || uri.rawQuery != null || uri.rawFragment != null) return null
        if (!uri.rawPath.isNullOrEmpty()) return null
        val port = if (uri.port == -1) "" else ":${uri.port}"
        return "https://${uri.host.lowercase()}$port"
    }

    fun phoneName(model: String): String = model.trim().take(MAX_NAME_CHARS)

    private fun isoMillis(text: String): Long = OffsetDateTime.parse(text).toInstant().toEpochMilli()

    fun parseAlarms(body: String): AlarmsRead {
        val json = JSONObject(body)
        val list = json.getJSONArray("alarms")
        val alarms = (0 until list.length()).mapNotNull { i ->
            try {
                val a = list.getJSONObject(i)
                val at = a.getString("at")
                RemoteAlarm(a.getString("key"), a.getString("taskId"), a.getString("title"), at, isoMillis(at))
            } catch (_: Exception) {
                null // One alarm the app cannot read does not cost the others.
            }
        }
        return AlarmsRead(isoMillis(json.getString("now")), alarms)
    }

    private fun strings(array: JSONArray?): List<String> = if (array == null) emptyList() else (0 until array.length()).map { array.getString(it) }

    fun parseAck(body: String): AckAnswer {
        val json = JSONObject(body)
        return AckAnswer(strings(json.optJSONArray("accepted")), strings(json.optJSONArray("late")), strings(json.optJSONArray("unknown")))
    }

    fun parseCheck(status: Int, body: String): CheckResult {
        if (status != 200) return CheckResult.Answered(status, null)
        val ring = try {
            val json = JSONObject(body)
            if (json.opt("ring") is Boolean) json.getBoolean("ring") else null
        } catch (_: Exception) {
            null
        }
        return CheckResult.Answered(status, ring)
    }

    private fun q(text: String): String = JSONObject.quote(text)

    private fun permsJson(p: Perms): String =
        """{"notifications":${p.notifications},"exactAlarm":${p.exactAlarm},"fullScreen":${p.fullScreen}}"""

    fun pairBody(deviceId: String, name: String, fcmToken: String?, perms: Perms): String {
        val token = if (fcmToken == null) "" else ""","fcmToken":${q(fcmToken)}"""
        return """{"deviceId":${q(deviceId)},"name":${q(phoneName(name))}$token,"permissions":${permsJson(perms)}}"""
    }

    fun ackBody(deviceId: String, held: List<LocalAlarm>, perms: Perms): String {
        val scheduled = held.joinToString(",") { """{"key":${q(it.key)},"at":${q(it.at)}}""" }
        return """{"deviceId":${q(deviceId)},"scheduled":[$scheduled],"permissions":${permsJson(perms)}}"""
    }

    fun checkBody(deviceId: String, key: String, at: String): String =
        """{"deviceId":${q(deviceId)},"key":${q(key)},"at":${q(at)}}"""

    fun actionBody(deviceId: String, action: QueuedAction): String =
        """{"deviceId":${q(deviceId)},"key":${q(action.key)},"at":${q(action.at)},"action":${q(action.action)}}"""
}
