package dev.factotum.alarms

import android.app.AlarmManager
import android.content.Context
import android.os.Build
import android.util.Log
import java.io.IOException

enum class SyncOutcome { SYNCED, OFFLINE, NOT_PAIRED, NOT_CONFIGURED, FAILED }

/**
 * THE ONE PATH of design D7, called by the app's screen, the periodic worker, FCM (`PushService`) and boot.
 *
 * 1. send the queued actions; 2. ask for the alarms; 3. plan; 4. schedule (never without exact
 * alarms, crit. 19); 5. confirm; 6. unschedule what came back late or unknown (crit. 24).
 *
 * SCHEDULE, THEN CONFIRM (requirements §5): if the `ack`'s answer is lost, the phone rings and the
 * board pushes too. Twice, never none. A failure at step 2 leaves what is scheduled as it is: what was
 * there still rings (crit. 13).
 */
object Sync {
    private const val TAG = "FactotumAlarms"
    /** A past alarm stays in the store this long, so an action pressed late still finds it. */
    private const val KEEP_PAST_MS = 24 * 60 * 60 * 1000L

    /**
     * Never throws. Anything unexpected — not only the network — is a FAILED with its class in the log,
     * and the outcome is kept for the screen: a sync that dies silently is a phone that stops syncing.
     */
    @Synchronized
    fun run(ctx: Context): SyncOutcome {
        val store = AlarmStore.of(ctx)
        val outcome = try {
            attempt(ctx, store)
        } catch (e: Throwable) {
            Log.e(TAG, "sync failed unexpectedly (${e.javaClass.simpleName})")
            store.setLastOutcome("failed: ${e.javaClass.simpleName}")
            return SyncOutcome.FAILED
        }
        store.setLastOutcome(outcome.name.lowercase().replace('_', ' '))
        return outcome
    }

    private fun attempt(ctx: Context, store: AlarmStore): SyncOutcome {
        val url = store.url() ?: return SyncOutcome.NOT_CONFIGURED
        if (store.isNotPaired()) return SyncOutcome.NOT_PAIRED
        val api = Api(url, store.deviceId())

        sendQueue(store, api)
        sendToken(ctx, store)

        val http = try {
            api.alarms()
        } catch (e: IOException) {
            Log.w(TAG, "sync: the board did not answer (${e.javaClass.simpleName})")
            store.setOffline()
            return SyncOutcome.OFFLINE
        }
        if (http.status == 409) {
            store.setNotPaired()
            return SyncOutcome.NOT_PAIRED
        }
        if (http.status != 200) {
            Log.w(TAG, "sync: the board answered ${http.status}")
            store.setOffline()
            return SyncOutcome.FAILED
        }
        val read = try {
            Wire.parseAlarms(http.body)
        } catch (e: Exception) {
            Log.w(TAG, "sync: the answer could not be read")
            return SyncOutcome.FAILED
        }
        val now = System.currentTimeMillis()
        val canExact = ctx.getSystemService(AlarmManager::class.java).canScheduleExactAlarms()
        val plan = Decisions.plan(store.alarms(), read.alarms, now, canExact)
        plan.unschedule.forEach { Scheduler.cancel(ctx, it) }
        plan.schedule.forEach { Scheduler.schedule(ctx, it) }
        val recentPast = store.alarms().filter { it.atMs <= now && it.atMs > now - KEEP_PAST_MS }
        store.setAlarms(plan.holds + recentPast)

        confirm(ctx, store, api, plan.toAck)
        store.setSynced(now, read.serverNowMs - now)
        Log.i(TAG, "sync: holds ${plan.holds.size}, scheduled ${plan.schedule.size}, unscheduled ${plan.unschedule.size}")
        return SyncOutcome.SYNCED
    }

    /**
     * Until the board has the token, pair again with it. `onNewToken` is not enough: a token made before
     * this version (the A1 spike shared the package) never fires it again.
     */
    private fun sendToken(ctx: Context, store: AlarmStore) {
        if (store.isFcmTokenSent() || PushService.token(ctx) == null) return
        val url = store.url() ?: return
        val status = try {
            pair(ctx, url).status
        } catch (e: IOException) {
            store.setFcmProblem("token not sent: ${e.javaClass.simpleName}")
            Log.w(TAG, "sync: the token could not be sent (${e.javaClass.simpleName})")
            return
        }
        if (status != 200) store.setFcmProblem("token not sent: the board answered $status")
        Log.i(TAG, "sync: token sent with a pair ($status)")
    }

    /** Step 1: one by one; a network failure leaves the rest for the next sync (crit. 14). */
    private fun sendQueue(store: AlarmStore, api: Api) {
        for (action in store.queue()) {
            if (api.action(action) == Api.Sent.RETRY) return
            store.dequeue(action)
            Log.i(TAG, "sent ${action.action} of ${action.key}")
        }
    }

    /** Steps 5–6. Also with nothing to confirm: the board learns the permissions from it (crit. 18). */
    private fun confirm(ctx: Context, store: AlarmStore, api: Api, toAck: List<LocalAlarm>) {
        val answer = try {
            val http = api.ack(toAck, Permissions.current(ctx))
            if (http.status != 200) return
            Wire.parseAck(http.body)
        } catch (e: Exception) {
            return // Lost: the phone rings and the board pushes too. Twice, never none.
        }
        val drop = Decisions.afterAck(toAck, answer).toSet()
        if (drop.isEmpty()) return
        drop.forEach { Scheduler.cancel(ctx, it) }
        store.setAlarms(store.alarms().filter { it.key !in drop })
        Log.i(TAG, "sync: ${drop.size} unscheduled after the ack, the board pushes them")
    }

    /** `pair` (crit. 5). The name is the model: the board shows it, and it is nobody's secret. */
    fun pair(ctx: Context, url: String): Api.Http {
        val store = AlarmStore.of(ctx)
        val name = "${Build.MANUFACTURER} ${Build.MODEL}"
        val token = PushService.token(ctx)
        val http = Api(url, store.deviceId()).pair(name, token, Permissions.current(ctx))
        if (http.status == 200 && token != null && token == store.fcmToken()) store.setFcmTokenSent()
        return http
    }
}
