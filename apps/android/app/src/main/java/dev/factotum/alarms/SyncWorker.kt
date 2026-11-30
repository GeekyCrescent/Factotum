package dev.factotum.alarms

import android.content.Context
import androidx.work.Constraints
import androidx.work.ExistingPeriodicWorkPolicy
import androidx.work.ExistingWorkPolicy
import androidx.work.NetworkType
import androidx.work.OneTimeWorkRequestBuilder
import androidx.work.OutOfQuotaPolicy
import androidx.work.PeriodicWorkRequestBuilder
import androidx.work.WorkManager
import androidx.work.Worker
import androidx.work.WorkerParameters
import java.util.concurrent.TimeUnit

/**
 * The pull of design D7: every 15 minutes with network, and once and urgent on demand (after an action
 * pressed, at boot, and from FCM in block F). A one-time run that could not reach the board and still
 * has actions queued asks to be retried: they go as soon as the network is back (crit. 14).
 */
class SyncWorker(ctx: Context, params: WorkerParameters) : Worker(ctx, params) {
    override fun doWork(): Result {
        val outcome = Sync.run(applicationContext)
        val hasQueue = AlarmStore.of(applicationContext).queue().isNotEmpty()
        val isOneTime = tags.contains(TAG_NOW)
        return if (isOneTime && hasQueue && (outcome == SyncOutcome.OFFLINE || outcome == SyncOutcome.FAILED)) Result.retry() else Result.success()
    }

    companion object {
        private const val PERIODIC = "sync-periodic"
        private const val NOW = "sync-now"
        private const val TAG_NOW = "now"
        private const val PERIOD_MINUTES = 15L

        private val withNetwork = Constraints.Builder().setRequiredNetworkType(NetworkType.CONNECTED).build()

        fun periodic(ctx: Context) {
            if (!AlarmStore.isUnlocked(ctx)) return
            val request = PeriodicWorkRequestBuilder<SyncWorker>(PERIOD_MINUTES, TimeUnit.MINUTES).setConstraints(withNetwork).build()
            WorkManager.getInstance(ctx).enqueueUniquePeriodicWork(PERIODIC, ExistingPeriodicWorkPolicy.KEEP, request)
        }

        fun now(ctx: Context) {
            // Before the first unlock WorkManager is not there; BOOT_COMPLETED syncs after it.
            if (!AlarmStore.isUnlocked(ctx)) return
            val request = OneTimeWorkRequestBuilder<SyncWorker>()
                .setConstraints(withNetwork)
                .setExpedited(OutOfQuotaPolicy.RUN_AS_NON_EXPEDITED_WORK_REQUEST)
                .addTag(TAG_NOW)
                .build()
            WorkManager.getInstance(ctx).enqueueUniqueWork(NOW, ExistingWorkPolicy.REPLACE, request)
        }
    }
}
