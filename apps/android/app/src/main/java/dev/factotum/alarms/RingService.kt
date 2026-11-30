package dev.factotum.alarms

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.media.AudioAttributes
import android.media.MediaPlayer
import android.media.RingtoneManager
import android.os.Build
import android.os.IBinder
import android.os.PowerManager
import android.os.VibrationAttributes
import android.os.VibrationEffect
import android.os.VibratorManager
import android.util.Log
import androidx.core.app.NotificationCompat

/**
 * Rings until acted on (design D8; crit. 11): the system's alarm sound on the alarm stream, in a loop,
 * vibration on the 1.6 s beat of the screen's waves, and a notification with a full-screen intent.
 * Locked, the system opens `AlarmActivity`; unlocked, it shows as a heads-up with its actions.
 *
 * Foreground type `systemExempted`: accepted on the owner's phone for an app with exact alarms (A1).
 *
 * A SECOND ALARM AT THE SAME TIME takes over: the first one's sound, vibration and wake lock are
 * released first, or they would loop on with nothing left to stop them. Killed mid-ring, the system
 * delivers the ring again (`START_REDELIVER_INTENT`); Dismiss and Complete stop the service for good.
 */
class RingService : Service() {
    private var player: MediaPlayer? = null
    private var wake: PowerManager.WakeLock? = null

    override fun onBind(intent: Intent?): IBinder? = null

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        if (intent?.action == ACTION_STOP) {
            stopSelf()
            return START_NOT_STICKY
        }
        val alarm = intent?.let { Scheduler.alarmOf(it) }
        if (alarm == null) {
            stopSelf()
            return START_NOT_STICKY
        }
        ringing = alarm
        ringingSinceMs = System.currentTimeMillis()
        channel(this)
        // systemExempted exists from API 34; before it, the type of the manifest is not needed to start.
        if (Build.VERSION.SDK_INT >= 34) startForeground(NOTIFICATION_ID, notification(alarm), ServiceInfo.FOREGROUND_SERVICE_TYPE_SYSTEM_EXEMPTED)
        else startForeground(NOTIFICATION_ID, notification(alarm))
        stopSound()
        startSound()
        return START_REDELIVER_INTENT
    }

    private fun notification(alarm: LocalAlarm): Notification {
        val screen = Scheduler.put(Intent(this, AlarmActivity::class.java), alarm)
            .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_NO_USER_ACTION)
        val full = PendingIntent.getActivity(this, 1, screen, PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE)
        // A notification shows three actions at most: the screen behind a tap has all five.
        return NotificationCompat.Builder(this, CHANNEL)
            .setSmallIcon(android.R.drawable.ic_lock_idle_alarm)
            .setContentTitle(alarm.title)
            .setContentText("Ringing · ${Clock.hhmm(alarm.atMs)}")
            .setPriority(NotificationCompat.PRIORITY_MAX)
            .setCategory(NotificationCompat.CATEGORY_ALARM)
            .setOngoing(true)
            .setAutoCancel(false)
            .setFullScreenIntent(full, true)
            .setContentIntent(full)
            .addAction(0, "5 min", ActionReceiver.pending(this, alarm, Action.SNOOZE_5))
            .addAction(0, "Dismiss", ActionReceiver.pending(this, alarm, Action.DISMISS))
            .addAction(0, "Complete", ActionReceiver.pending(this, alarm, Action.COMPLETE))
            .build()
    }

    private fun startSound() {
        wake = getSystemService(PowerManager::class.java).newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "factotum:ring").apply { acquire(MAX_RING_MS) }
        val uri = RingtoneManager.getDefaultUri(RingtoneManager.TYPE_ALARM) ?: RingtoneManager.getDefaultUri(RingtoneManager.TYPE_NOTIFICATION)
        try {
            player = MediaPlayer().apply {
                setAudioAttributes(AudioAttributes.Builder().setUsage(AudioAttributes.USAGE_ALARM).setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION).build())
                setDataSource(this@RingService, uri)
                isLooping = true
                prepare()
                start()
            }
        } catch (e: Exception) {
            Log.w(TAG, "the alarm sound could not start (${e.javaClass.simpleName}); vibration only")
        }
        val pattern = VibrationEffect.createWaveform(longArrayOf(0, 400, 200, 400, 600), 0)
        val vibrator = getSystemService(VibratorManager::class.java).defaultVibrator
        if (Build.VERSION.SDK_INT >= 33) vibrator.vibrate(pattern, VibrationAttributes.createForUsage(VibrationAttributes.USAGE_ALARM))
        else @Suppress("DEPRECATION") vibrator.vibrate(pattern, AudioAttributes.Builder().setUsage(AudioAttributes.USAGE_ALARM).build())
    }

    /** Everything a ring holds, released: before the next ring and when the service ends. */
    private fun stopSound() {
        player?.run {
            runCatching { stop() }
            release()
        }
        player = null
        getSystemService(VibratorManager::class.java).defaultVibrator.cancel()
        wake?.takeIf { it.isHeld }?.release()
        wake = null
    }

    override fun onDestroy() {
        stopSound()
        ringing = null
        super.onDestroy()
    }

    companion object {
        private const val TAG = "FactotumAlarms"
        private const val CHANNEL = "alarms"
        private const val NOTIFICATION_ID = 7
        private const val ACTION_STOP = "dev.factotum.alarms.STOP"
        /** The wake lock's ceiling. The sound itself has none: it rings until acted on (requirements §7). */
        private const val MAX_RING_MS = 60 * 60 * 1000L

        /** What rings now, for the screen that opens late (a tap on the heads-up). */
        @Volatile var ringing: LocalAlarm? = null
            private set
        @Volatile var ringingSinceMs: Long = 0L
            private set

        fun start(ctx: Context, alarm: LocalAlarm): Intent = Scheduler.put(Intent(ctx, RingService::class.java), alarm)

        private const val FALLBACK_CHANNEL = "alarms-fallback"
        private const val FALLBACK_ID = 8

        /**
         * When the service cannot start: a notice on a channel WITH the alarm sound, insistent (it repeats
         * until opened), full screen. Less than the service, never silence.
         */
        fun fallback(ctx: Context, alarm: LocalAlarm) {
            val nm = ctx.getSystemService(NotificationManager::class.java)
            val sound = RingtoneManager.getDefaultUri(RingtoneManager.TYPE_ALARM) ?: RingtoneManager.getDefaultUri(RingtoneManager.TYPE_NOTIFICATION)
            nm.createNotificationChannel(NotificationChannel(FALLBACK_CHANNEL, "Alarms (fallback)", NotificationManager.IMPORTANCE_HIGH).apply {
                setSound(sound, AudioAttributes.Builder().setUsage(AudioAttributes.USAGE_ALARM).build())
                setBypassDnd(true)
                lockscreenVisibility = Notification.VISIBILITY_PUBLIC
            })
            val screen = Scheduler.put(Intent(ctx, AlarmActivity::class.java), alarm)
                .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_NO_USER_ACTION)
            val full = PendingIntent.getActivity(ctx, 2, screen, PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE)
            val notice = NotificationCompat.Builder(ctx, FALLBACK_CHANNEL)
                .setSmallIcon(android.R.drawable.ic_lock_idle_alarm)
                .setContentTitle(alarm.title)
                .setContentText("Alarm · ${Clock.hhmm(alarm.atMs)}")
                .setPriority(NotificationCompat.PRIORITY_MAX)
                .setCategory(NotificationCompat.CATEGORY_ALARM)
                .setFullScreenIntent(full, true)
                .setContentIntent(full)
                .setAutoCancel(true)
                .build()
            notice.flags = notice.flags or Notification.FLAG_INSISTENT
            nm.notify(FALLBACK_ID, notice)
        }

        /** `stopService`, never a `startService` with an action: that one can be refused in the background. */
        fun stop(ctx: Context) {
            ctx.stopService(Intent(ctx, RingService::class.java))
        }

        /** High importance, no sound of its own: the service plays the alarm stream. */
        fun channel(ctx: Context) {
            val channel = NotificationChannel(CHANNEL, "Alarms", NotificationManager.IMPORTANCE_HIGH).apply {
                setSound(null, null)
                enableVibration(false)
                setBypassDnd(true)
                lockscreenVisibility = Notification.VISIBILITY_PUBLIC
            }
            ctx.getSystemService(NotificationManager::class.java).createNotificationChannel(channel)
        }
    }
}
