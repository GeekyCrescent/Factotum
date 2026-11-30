package dev.factotum.alarms

import android.content.Context
import android.content.SharedPreferences
import android.os.UserManager
import java.util.UUID

/**
 * The phone's state (design D6): the board's address, the `deviceId`, the alarms it holds, the snooze
 * in course and the queue of actions. `SharedPreferences` with JSON through `StoreCodec`.
 *
 * It keeps only the title and the hour of future alarms (requirements §5): an alarm acted on or past
 * is dropped. Every write is a `commit`, synchronised: the receiver, the worker and the screen write
 * from different threads, and an alarm must not be lost between two of them.
 */
class AlarmStore private constructor(private val prefs: SharedPreferences) {
    @Synchronized
    fun url(): String? = prefs.getString(URL, null)

    @Synchronized
    fun setUrl(url: String) {
        prefs.edit().putString(URL, url).putBoolean(NOT_PAIRED, false).commit()
    }

    /** A UUID made once, at the first read. Not a secret (design D2). */
    @Synchronized
    fun deviceId(): String = prefs.getString(DEVICE_ID, null) ?: UUID.randomUUID().toString().also {
        prefs.edit().putString(DEVICE_ID, it).commit()
    }

    /** The FCM token of this install. Never in a log (crit. 34). */
    @Synchronized
    fun fcmToken(): String? = prefs.getString(FCM_TOKEN, null)

    /** A new token is not on the board yet: `Sync` pairs again until it is. */
    @Synchronized
    fun setFcmToken(token: String) {
        prefs.edit().putString(FCM_TOKEN, token).putBoolean(FCM_TOKEN_SENT, false).commit()
    }

    /** The board has this install's token: a `pair` carrying it answered 200. */
    @Synchronized
    fun isFcmTokenSent(): Boolean = prefs.getBoolean(FCM_TOKEN_SENT, false)

    @Synchronized
    fun setFcmTokenSent() {
        prefs.edit().putBoolean(FCM_TOKEN_SENT, true).remove(FCM_PROBLEM).commit()
    }

    /** Why the board has no token yet, for the screen: an error's class and code, never the token. */
    @Synchronized
    fun fcmProblem(): String? = prefs.getString(FCM_PROBLEM, null)

    @Synchronized
    fun setFcmProblem(what: String) {
        prefs.edit().putString(FCM_PROBLEM, what.take(MAX_PROBLEM_CHARS)).commit()
    }

    @Synchronized
    fun alarms(): List<LocalAlarm> = StoreCodec.decodeAlarms(prefs.getString(ALARMS, null))

    @Synchronized
    fun setAlarms(alarms: List<LocalAlarm>) {
        prefs.edit().putString(ALARMS, StoreCodec.encodeAlarms(alarms)).commit()
    }

    @Synchronized
    fun removeAlarm(key: String) = setAlarms(alarms().filter { it.key != key })

    @Synchronized
    fun snooze(): Snooze? = StoreCodec.decodeSnooze(prefs.getString(SNOOZE, null))

    @Synchronized
    fun setSnooze(snooze: Snooze?) {
        val edit = prefs.edit()
        if (snooze == null) edit.remove(SNOOZE) else edit.putString(SNOOZE, StoreCodec.encodeSnooze(snooze))
        edit.commit()
    }

    @Synchronized
    fun queue(): List<QueuedAction> = StoreCodec.decodeQueue(prefs.getString(QUEUE, null))

    @Synchronized
    fun enqueue(action: QueuedAction) {
        prefs.edit().putString(QUEUE, StoreCodec.encodeQueue(StoreCodec.enqueue(queue(), action))).commit()
    }

    @Synchronized
    fun dequeue(action: QueuedAction) {
        prefs.edit().putString(QUEUE, StoreCodec.encodeQueue(queue() - action)).commit()
    }

    @Synchronized
    fun lastSyncMs(): Long = prefs.getLong(LAST_SYNC, 0L)

    @Synchronized
    fun skewMs(): Long = prefs.getLong(SKEW, 0L)

    @Synchronized
    fun setSynced(atMs: Long, skewMs: Long) {
        prefs.edit().putLong(LAST_SYNC, atMs).putLong(SKEW, skewMs).putBoolean(NOT_PAIRED, false).putBoolean(OFFLINE, false).commit()
    }

    /** The last sync could not reach the board: the screen says so, with the hour it last could. */
    @Synchronized
    fun isOffline(): Boolean = prefs.getBoolean(OFFLINE, false)

    @Synchronized
    fun setOffline() {
        prefs.edit().putBoolean(OFFLINE, true).commit()
    }

    /** What the last sync came to, and when it was tried: read off the screen when something is wrong. */
    @Synchronized
    fun lastOutcome(): Pair<Long, String>? {
        val at = prefs.getLong(LAST_ATTEMPT, 0L)
        val what = prefs.getString(LAST_OUTCOME, null) ?: return null
        return at to what
    }

    @Synchronized
    fun setLastOutcome(what: String) {
        prefs.edit().putLong(LAST_ATTEMPT, System.currentTimeMillis()).putString(LAST_OUTCOME, what).commit()
    }

    /** The runtime dialog for notifications is asked once; after that, only its settings page. */
    @Synchronized
    fun notificationsAsked(): Boolean = prefs.getBoolean(NOTIFICATIONS_ASKED, false)

    @Synchronized
    fun setNotificationsAsked() {
        prefs.edit().putBoolean(NOTIFICATIONS_ASKED, true).commit()
    }

    /** The daemon answered `409 not-paired`: the app says so and does not retry until paired again (D7). */
    @Synchronized
    fun isNotPaired(): Boolean = prefs.getBoolean(NOT_PAIRED, false)

    @Synchronized
    fun setNotPaired() {
        prefs.edit().putBoolean(NOT_PAIRED, true).commit()
    }

    companion object {
        private const val FILE = "alarms"
        private const val URL = "url"
        private const val DEVICE_ID = "deviceId"
        private const val ALARMS = "alarms"
        private const val SNOOZE = "snooze"
        private const val QUEUE = "queue"
        private const val LAST_SYNC = "lastSyncMs"
        private const val SKEW = "skewMs"
        private const val NOT_PAIRED = "notPaired"
        private const val OFFLINE = "offline"
        private const val LAST_ATTEMPT = "lastAttemptMs"
        private const val LAST_OUTCOME = "lastOutcome"
        private const val NOTIFICATIONS_ASKED = "notificationsAsked"
        private const val FCM_TOKEN = "fcmToken"
        private const val FCM_TOKEN_SENT = "fcmTokenSent"
        private const val FCM_PROBLEM = "fcmProblem"
        private const val MAX_PROBLEM_CHARS = 80

        @Volatile private var instance: AlarmStore? = null

        /**
         * In DEVICE-PROTECTED storage: after a reboot the phone can sit at the PIN screen all night, and an
         * alarm must be rescheduled and ring before the first unlock (direct boot), as the Clock app does.
         * The file of an older install, in credential storage, moves over once the user has unlocked.
         */
        fun of(context: Context): AlarmStore = instance ?: synchronized(this) {
            instance ?: run {
                val app = context.applicationContext
                val device = app.createDeviceProtectedStorageContext()
                if (isUnlocked(app)) device.moveSharedPreferencesFrom(app, FILE)
                AlarmStore(device.getSharedPreferences(FILE, Context.MODE_PRIVATE)).also { instance = it }
            }
        }

        /** Before the first unlock, credential storage (WorkManager, Firebase) is not there to use. */
        fun isUnlocked(context: Context): Boolean = context.getSystemService(UserManager::class.java).isUserUnlocked
    }
}
