package dev.factotum.alarms

import android.app.AlarmManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.util.Log

/**
 * `setAlarmClock`, one `PendingIntent` per key (design D7 step 4): exempt from Doze, it is what the
 * Clock app uses, and the system shows the next one in the status bar. A1 measured it firing 0.05 s
 * and 0.4 s after its hour on the owner's phone.
 *
 * The key travels in the intent's data, so two alarms never share a `PendingIntent` whatever their
 * request codes. Logs carry keys and hours, never a title (crit. 34).
 */
object Scheduler {
    private const val TAG = "FactotumAlarms"
    const val EXTRA_KEY = "key"
    const val EXTRA_TASK = "taskId"
    const val EXTRA_TITLE = "title"
    const val EXTRA_AT = "at"
    const val EXTRA_AT_MS = "atMs"
    const val EXTRA_SNOOZE = "snooze"
    const val EXTRA_TEST = "test"

    private fun fireIntent(ctx: Context, alarm: LocalAlarm, kind: String): Intent =
        Intent(ctx, AlarmReceiver::class.java)
            .setData(Uri.parse("factotum-alarm://$kind/${Uri.encode(alarm.key)}"))
            .let { put(it, alarm) }
            .putExtra(EXTRA_SNOOZE, kind == "snooze")
            .putExtra(EXTRA_TEST, kind == "test")

    fun put(intent: Intent, alarm: LocalAlarm): Intent = intent
        .putExtra(EXTRA_KEY, alarm.key).putExtra(EXTRA_TASK, alarm.taskId).putExtra(EXTRA_TITLE, alarm.title)
        .putExtra(EXTRA_AT, alarm.at).putExtra(EXTRA_AT_MS, alarm.atMs)

    fun alarmOf(intent: Intent): LocalAlarm? {
        val key = intent.getStringExtra(EXTRA_KEY) ?: return null
        return LocalAlarm(
            key, intent.getStringExtra(EXTRA_TASK) ?: "", intent.getStringExtra(EXTRA_TITLE) ?: "",
            intent.getStringExtra(EXTRA_AT) ?: "", intent.getLongExtra(EXTRA_AT_MS, 0L),
        )
    }

    private fun pending(ctx: Context, intent: Intent, flags: Int): PendingIntent? =
        PendingIntent.getBroadcast(ctx, 0, intent, flags or PendingIntent.FLAG_IMMUTABLE)

    /** False when it could not be scheduled: no exact alarms, or the system refused. */
    private fun set(ctx: Context, alarm: LocalAlarm, kind: String, atMs: Long): Boolean {
        val am = ctx.getSystemService(AlarmManager::class.java)
        if (!am.canScheduleExactAlarms()) return false
        val show = PendingIntent.getActivity(ctx, 0, Intent(ctx, MainActivity::class.java), PendingIntent.FLAG_IMMUTABLE)
        val fire = pending(ctx, fireIntent(ctx, alarm, kind), PendingIntent.FLAG_UPDATE_CURRENT) ?: return false
        try {
            am.setAlarmClock(AlarmManager.AlarmClockInfo(atMs, show), fire)
        } catch (e: SecurityException) {
            Log.w(TAG, "could not schedule $kind ${alarm.key} (${e.javaClass.simpleName})")
            return false
        }
        Log.i(TAG, "scheduled $kind ${alarm.key} for $atMs")
        return true
    }

    fun schedule(ctx: Context, alarm: LocalAlarm): Boolean = set(ctx, alarm, "alarm", alarm.atMs)

    /** A local snooze: the same alarm, its key and `at` unchanged, ringing at another hour (crit. 12). */
    fun scheduleSnooze(ctx: Context, snooze: Snooze): Boolean = set(ctx, snooze.alarm, "snooze", snooze.ringAtMs)

    fun scheduleTest(ctx: Context, alarm: LocalAlarm): Boolean = set(ctx, alarm, "test", alarm.atMs)

    private fun cancelKind(ctx: Context, key: String, kind: String) {
        val probe = Intent(ctx, AlarmReceiver::class.java).setData(Uri.parse("factotum-alarm://$kind/${Uri.encode(key)}"))
        val pi = pending(ctx, probe, PendingIntent.FLAG_NO_CREATE) ?: return
        ctx.getSystemService(AlarmManager::class.java).cancel(pi)
        pi.cancel()
        Log.i(TAG, "cancelled $kind $key")
    }

    fun cancel(ctx: Context, key: String) = cancelKind(ctx, key, "alarm")

    fun cancelSnooze(ctx: Context, key: String) = cancelKind(ctx, key, "snooze")
}
