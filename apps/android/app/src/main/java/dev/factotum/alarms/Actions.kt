package dev.factotum.alarms

import android.app.PendingIntent
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.util.Log
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale

enum class Action { DISMISS, COMPLETE, SNOOZE_5, SNOOZE_10 }

object Clock {
    fun hhmm(ms: Long): String = SimpleDateFormat("HH:mm", Locale.getDefault()).format(Date(ms))
}

/**
 * What the alarm's buttons do, the same from the full screen and from the heads-up (design D8).
 *
 * - Dismiss and Complete stop the sound, queue the action and ask for a sync, which sends it now or
 *   as soon as the network is back, once (crit. 14). The alarm leaves the store.
 * - 5 and 10 min stop the sound and schedule the same key again, locally. NO CALL TO THE DAEMON
 *   (crit. 12): when it rings again it asks `check` with the original `at`.
 * - Open card stops the sound and opens the card on the board; the alarm stays unanswered there.
 */
object Actions {
    private const val TAG = "FactotumAlarms"
    const val SNOOZE_SHORT_MIN = 5
    const val SNOOZE_LONG_MIN = 10

    /** For a snooze, the hour it rings again — or null when it could not be scheduled, and it keeps ringing. */
    fun run(ctx: Context, alarm: LocalAlarm, action: Action): Long? = when (action) {
        Action.DISMISS -> settle(ctx, alarm, "dismiss").let { null }
        Action.COMPLETE -> settle(ctx, alarm, "complete").let { null }
        Action.SNOOZE_5 -> snooze(ctx, alarm, SNOOZE_SHORT_MIN)
        Action.SNOOZE_10 -> snooze(ctx, alarm, SNOOZE_LONG_MIN)
    }

    private fun settle(ctx: Context, alarm: LocalAlarm, action: String) {
        RingService.stop(ctx)
        val store = AlarmStore.of(ctx)
        if (alarm.key.isNotEmpty() && !alarm.key.startsWith(TEST_PREFIX)) store.enqueue(QueuedAction(alarm.key, alarm.at, action))
        store.removeAlarm(alarm.key)
        if (store.snooze()?.alarm?.key == alarm.key) store.setSnooze(null)
        Scheduler.cancelSnooze(ctx, alarm.key)
        Log.i(TAG, "alarm ${alarm.key}: $action queued")
        SyncWorker.now(ctx)
    }

    /** The hour it rings again; null if it could not be scheduled (no exact alarms): then it keeps ringing. */
    private fun snooze(ctx: Context, alarm: LocalAlarm, minutes: Int): Long? {
        val ringAt = System.currentTimeMillis() + minutes * 60_000L
        val snooze = Snooze(alarm, ringAt)
        if (!Scheduler.scheduleSnooze(ctx, snooze)) {
            Log.w(TAG, "alarm ${alarm.key}: the snooze could not be scheduled; it keeps ringing")
            return null
        }
        AlarmStore.of(ctx).setSnooze(snooze)
        RingService.stop(ctx)
        Log.i(TAG, "alarm ${alarm.key} snoozed $minutes min, locally")
        return ringAt
    }

    fun openCard(ctx: Context, alarm: LocalAlarm) {
        RingService.stop(ctx)
        val url = AlarmStore.of(ctx).url() ?: return
        val card = Intent(Intent.ACTION_VIEW, Uri.parse("$url/m/tasks/${Uri.encode(alarm.taskId)}")).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
        ctx.startActivity(card)
    }

    /** The setup's test alarm: rings without asking the board, and tells the board nothing. */
    const val TEST_PREFIX = "test@"

    fun testAlarm(ctx: Context, inMs: Long): Long {
        val at = System.currentTimeMillis() + inMs
        Scheduler.scheduleTest(ctx, LocalAlarm("$TEST_PREFIX$at", "", "Test alarm", "", at))
        return at
    }
}

/** The heads-up's buttons. */
class ActionReceiver : BroadcastReceiver() {
    override fun onReceive(ctx: Context, intent: Intent) {
        val alarm = Scheduler.alarmOf(intent) ?: return
        val action = intent.getStringExtra(EXTRA_ACTION)?.let { runCatching { Action.valueOf(it) }.getOrNull() } ?: return
        Actions.run(ctx, alarm, action)
    }

    companion object {
        private const val EXTRA_ACTION = "action"

        fun pending(ctx: Context, alarm: LocalAlarm, action: Action): PendingIntent {
            val intent = Scheduler.put(Intent(ctx, ActionReceiver::class.java), alarm)
                .setData(Uri.parse("factotum-action://${action.name}/${Uri.encode(alarm.key)}"))
                .putExtra(EXTRA_ACTION, action.name)
            return PendingIntent.getBroadcast(ctx, 0, intent, PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE)
        }
    }
}

/** Boot and app update (crit. 15): reschedule what is ahead, WITHOUT network, then sync. */
class BootReceiver : BroadcastReceiver() {
    override fun onReceive(ctx: Context, intent: Intent) {
        val known = setOf(Intent.ACTION_LOCKED_BOOT_COMPLETED, Intent.ACTION_BOOT_COMPLETED, Intent.ACTION_MY_PACKAGE_REPLACED)
        if (intent.action !in known) return
        val store = AlarmStore.of(ctx)
        val now = System.currentTimeMillis()
        // An alarm whose hour passed with the phone off does not ring now: the board pushed it, or will
        // mark it not answered (design D8).
        val ahead = store.alarms().filter { it.atMs > now }
        ahead.forEach { Scheduler.schedule(ctx, it) }
        store.snooze()?.takeIf { it.ringAtMs > now }?.let { Scheduler.scheduleSnooze(ctx, it) }
        Log.i("FactotumAlarms", "boot (${intent.action?.substringAfterLast('.')}): ${ahead.size} rescheduled")
        // Locked boot: rescheduled from device storage, no sync yet. BOOT_COMPLETED follows the first unlock.
        if (!AlarmStore.isUnlocked(ctx)) return
        SyncWorker.periodic(ctx)
        SyncWorker.now(ctx)
    }
}
