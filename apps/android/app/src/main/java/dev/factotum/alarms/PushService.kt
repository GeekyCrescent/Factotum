package dev.factotum.alarms

import android.content.Context
import android.util.Log
import com.google.android.gms.tasks.Tasks
import com.google.firebase.messaging.FirebaseMessaging
import com.google.firebase.messaging.FirebaseMessagingService
import com.google.firebase.messaging.RemoteMessage
import java.io.IOException
import java.util.concurrent.TimeUnit

/**
 * FCM (design D5, D7): a `{ kind: sync }` from the board brings a sync forward; a new token pairs again.
 *
 * THE MESSAGE CARRIES NOTHING OF THE CARD (crit. 25): only that something changed. The alarms come
 * through the tailnet, by `Sync`. Anything else in `data` is ignored.
 *
 * THE TOKEN IS NEVER IN A LOG (crit. 34).
 */
class PushService : FirebaseMessagingService() {
    override fun onMessageReceived(message: RemoteMessage) {
        if (message.data["kind"] != KIND_SYNC) return
        Log.i(TAG, "fcm: sync asked")
        SyncWorker.now(applicationContext)
    }

    /** Runs off the main thread: the pair goes at once, so the board sends to the new token. */
    override fun onNewToken(token: String) {
        val store = AlarmStore.of(applicationContext)
        store.setFcmToken(token)
        val url = store.url() ?: return
        val status = try {
            Sync.pair(applicationContext, url).status.toString()
        } catch (e: IOException) {
            e.javaClass.simpleName
        }
        Log.i(TAG, "fcm: new token, paired again ($status)")
    }

    companion object {
        private const val TAG = "PushService"
        private const val KIND_SYNC = "sync"
        private const val TOKEN_WAIT_S = 10L

        /** The token of this install, or null without Play services or network: the pull still works. Never on the main thread. */
        fun token(ctx: Context): String? {
            val store = AlarmStore.of(ctx)
            store.fcmToken()?.let { return it }
            return try {
                Tasks.await(FirebaseMessaging.getInstance().token, TOKEN_WAIT_S, TimeUnit.SECONDS).also { store.setFcmToken(it) }
            } catch (e: Exception) {
                // Firebase's messages are codes (SERVICE_NOT_AVAILABLE…), never a token.
                val cause = e.cause ?: e
                store.setFcmProblem("no token: ${cause.javaClass.simpleName} ${cause.message ?: ""}".trim())
                Log.w(TAG, "fcm: no token (${cause.javaClass.simpleName}); the pull covers it")
                null
            }
        }
    }
}
