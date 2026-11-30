package dev.factotum.alarms

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.net.ConnectivityManager
import android.net.NetworkCapabilities
import android.util.Log
import java.util.concurrent.Executors
import java.util.concurrent.TimeUnit
import java.util.concurrent.TimeoutException
import kotlin.concurrent.thread

/**
 * The hour came (design D8, step 1–2). With network, ask `check` by key, 3 s at most; ring unless the
 * answer is a `200` with `ring: false` (crit. 17). A snooze asks with the ORIGINAL `at`: `check` does
 * not look at the clock, so it still stands 10 minutes late (crit. 8b).
 *
 * NEVER LOST TO AN EXCEPTION: anything that throws on the way (the foreground service refused, the
 * store) falls back to a notification that rings on the alarm stream by itself, insistent, until it is
 * opened. The 3 s are a hard deadline on the whole check, DNS and a slow body included.
 */
class AlarmReceiver : BroadcastReceiver() {
    override fun onReceive(ctx: Context, intent: Intent) {
        val alarm = Scheduler.alarmOf(intent) ?: return
        val isSnooze = intent.getBooleanExtra(Scheduler.EXTRA_SNOOZE, false)
        val isTest = intent.getBooleanExtra(Scheduler.EXTRA_TEST, false)
        val pending = goAsync()
        thread(name = "alarm-check") {
            try {
                decide(ctx.applicationContext, alarm, isSnooze, isTest)
            } catch (e: Throwable) {
                Log.e(TAG, "alarm ${alarm.key}: the ring failed (${e.javaClass.simpleName}); the fallback notice rings")
                runCatching { RingService.fallback(ctx.applicationContext, alarm) }
            } finally {
                pending.finish()
            }
        }
    }

    private fun decide(ctx: Context, alarm: LocalAlarm, isSnooze: Boolean, isTest: Boolean) {
        val store = AlarmStore.of(ctx)
        if (isSnooze) store.setSnooze(null)
        val result = if (isTest || !hasNetwork(ctx)) CheckResult.NoNetwork else checkWith(store, alarm)
        if (!isTest && !Decisions.shouldRing(result)) {
            store.removeAlarm(alarm.key)
            Log.i(TAG, "alarm ${alarm.key} no longer stands: quiet")
            return
        }
        Log.i(TAG, "alarm ${alarm.key} rings (snooze=$isSnooze, check=${result.javaClass.simpleName})")
        ctx.startForegroundService(RingService.start(ctx, alarm))
    }

    private fun checkWith(store: AlarmStore, alarm: LocalAlarm): CheckResult {
        val url = store.url() ?: return CheckResult.NoNetwork
        val asking = CHECKS.submit<CheckResult> { Api(url, store.deviceId()).check(alarm.key, alarm.at) }
        return try {
            asking.get(Api.RING_CHECK_TIMEOUT_MS.toLong(), TimeUnit.MILLISECONDS)
        } catch (_: TimeoutException) {
            asking.cancel(true)
            CheckResult.Timeout
        } catch (_: Exception) {
            CheckResult.NoNetwork
        }
    }

    private fun hasNetwork(ctx: Context): Boolean {
        val cm = ctx.getSystemService(ConnectivityManager::class.java)
        val caps = cm.getNetworkCapabilities(cm.activeNetwork) ?: return false
        return caps.hasCapability(NetworkCapabilities.NET_CAPABILITY_INTERNET)
    }

    private companion object {
        const val TAG = "FactotumAlarms"
        /** The checks run here, so the deadline holds whatever the connection does. */
        val CHECKS = Executors.newCachedThreadPool()
    }
}
