package dev.factotum.alarms

import kotlin.math.abs

/** An alarm as the daemon lists it (`GET /phone/alarms`). `key` is opaque: never parsed here (crit. 30). */
data class RemoteAlarm(val key: String, val taskId: String, val title: String, val at: String, val atMs: Long)

/** An alarm this phone holds and has scheduled. `at` goes back to the daemon as it came, in the `ack`. */
data class LocalAlarm(val key: String, val taskId: String, val title: String, val at: String, val atMs: Long)

/** What a sync does with the alarms (design D7, step 3). */
data class Plan(
    /** What to schedule with `setAlarmClock`: everything held, again (idempotent), so nothing the system dropped stays lost. */
    val schedule: List<LocalAlarm>,
    /** Keys to cancel: future alarms the board no longer has, more than MAX_SKEW_MS from their hour. */
    val unschedule: List<String>,
    /** Every future alarm the phone holds after the plan, with today's titles. */
    val holds: List<LocalAlarm>,
    /** What to confirm: all it holds, or nothing without exact alarms (crit. 19). */
    val toAck: List<LocalAlarm>,
)

data class AckAnswer(val accepted: List<String>, val late: List<String>, val unknown: List<String>)

/** The answer of `POST /phone/check` at ring time, or why there was none (design D8). */
sealed interface CheckResult {
    /** `ring` is null when the body did not say (any non-200, or a 200 without it). */
    data class Answered(val status: Int, val ring: Boolean?) : CheckResult
    data object Timeout : CheckResult
    data object NoNetwork : CheckResult
}

/**
 * The decisions of the app, pure, so the JVM tests cover them (crit. 17, 19, 24).
 *
 * THE PAST IS NOT THE LIST'S TO DECIDE. `GET /phone/alarms` only carries future alarms, so a key that
 * is absent says nothing about an alarm already due or snoozed. Those are left to the ring check
 * (`check`), which asks by key without looking at the clock. Deciding them here would cancel every
 * snooze on the next sync.
 */
object Decisions {
    /** The board and the phone disagree on the time by more than this: the app says so (requirements §6). */
    const val MAX_SKEW_MS = 2 * 60_000L

    fun plan(local: List<LocalAlarm>, remote: List<RemoteAlarm>, nowMs: Long, canExact: Boolean): Plan {
        val future = remote.filter { it.atMs > nowMs }
        val remoteKeys = future.associateBy { it.key }
        val localFuture = local.filter { it.atMs > nowMs }
        val localKeys = localFuture.map { it.key }.toSet()

        // Gone from the list, but under MAX_SKEW_MS from its hour: the daemon cut the list with its own
        // clock, which may be ahead. Kept, never confirmed again: `check` decides when it rings (design D7).
        val (gone, nearGone) = localFuture.filter { it.key !in remoteKeys }.partition { it.atMs > nowMs + MAX_SKEW_MS }
        val unschedule = gone.map { it.key }
        val holds = future.map { LocalAlarm(it.key, it.taskId, it.title, it.at, it.atMs) }
        if (!canExact) return Plan(schedule = emptyList(), unschedule = unschedule, holds = holds.filter { it.key in localKeys } + nearGone, toAck = emptyList())

        // EVERY hold, not only the new ones: a force stop (or an OEM killer) empties AlarmManager while the
        // store still lists the alarms. `setAlarmClock` with the same PendingIntent replaces, so it is idempotent.
        return Plan(schedule = holds + nearGone, unschedule = unschedule, holds = holds + nearGone, toAck = holds)
    }

    /** Keys the board will push instead: unschedule them, or they ring twice (crit. 24). */
    fun afterAck(held: List<LocalAlarm>, answer: AckAnswer): List<String> {
        val drop = (answer.late + answer.unknown).toSet()
        return held.map { it.key }.filter { it in drop }
    }

    /** Silent only on a 200 that says `ring: false`. Anything else rings: never lost in silence (crit. 17). */
    fun shouldRing(result: CheckResult): Boolean = !(result is CheckResult.Answered && result.status == 200 && result.ring == false)

    fun isSkewed(skewMs: Long): Boolean = abs(skewMs) > MAX_SKEW_MS
}
