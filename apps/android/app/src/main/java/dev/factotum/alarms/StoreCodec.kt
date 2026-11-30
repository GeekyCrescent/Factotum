package dev.factotum.alarms

import org.json.JSONArray
import org.json.JSONObject

/** An action pressed on the alarm, waiting for the network (crit. 14). `action` is `dismiss` or `complete`. */
data class QueuedAction(val key: String, val at: String, val action: String)

/** The snooze in course: the alarm, and the hour it rings again. Local only; the board is not told. */
data class Snooze(val alarm: LocalAlarm, val ringAtMs: Long)

/**
 * What `AlarmStore` writes, as JSON, pure. A value that does not read back is EMPTY, never a crash:
 * the alarms are rebuilt by the next sync, and an app that cannot start cannot ring.
 */
object StoreCodec {
    private fun alarmJson(a: LocalAlarm): JSONObject =
        JSONObject().put("key", a.key).put("taskId", a.taskId).put("title", a.title).put("at", a.at).put("atMs", a.atMs)

    private fun alarmOf(o: JSONObject): LocalAlarm =
        LocalAlarm(o.getString("key"), o.getString("taskId"), o.getString("title"), o.getString("at"), o.getLong("atMs"))

    fun encodeAlarms(alarms: List<LocalAlarm>): String = JSONArray().apply { alarms.forEach { put(alarmJson(it)) } }.toString()

    fun decodeAlarms(text: String?): List<LocalAlarm> = try {
        val array = JSONArray(text ?: return emptyList())
        (0 until array.length()).map { alarmOf(array.getJSONObject(it)) }
    } catch (_: Exception) {
        emptyList()
    }

    fun encodeQueue(queue: List<QueuedAction>): String =
        JSONArray().apply { queue.forEach { put(JSONObject().put("key", it.key).put("at", it.at).put("action", it.action)) } }.toString()

    fun decodeQueue(text: String?): List<QueuedAction> = try {
        val array = JSONArray(text ?: return emptyList())
        (0 until array.length()).map {
            val o = array.getJSONObject(it)
            QueuedAction(o.getString("key"), o.getString("at"), o.getString("action"))
        }
    } catch (_: Exception) {
        emptyList()
    }

    /** Pressing twice before the network is back sends it once (crit. 14). */
    fun enqueue(queue: List<QueuedAction>, action: QueuedAction): List<QueuedAction> = if (action in queue) queue else queue + action

    fun encodeSnooze(snooze: Snooze): String = JSONObject().put("alarm", alarmJson(snooze.alarm)).put("ringAtMs", snooze.ringAtMs).toString()

    fun decodeSnooze(text: String?): Snooze? = try {
        val o = JSONObject(text ?: return null)
        Snooze(alarmOf(o.getJSONObject("alarm")), o.getLong("ringAtMs"))
    } catch (_: Exception) {
        null
    }
}
