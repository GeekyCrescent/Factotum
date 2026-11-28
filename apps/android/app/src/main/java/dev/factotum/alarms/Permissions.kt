package dev.factotum.alarms

import android.Manifest
import android.app.AlarmManager
import android.app.NotificationManager
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Build
import android.provider.Settings
import androidx.core.app.NotificationManagerCompat

/** The three permissions the alarm needs, in the order of the setup (crit. 18). */
enum class Perm(val title: String, val why: String) {
    NOTIFICATIONS("Notifications", "Without them the alarm rings but shows nothing you can tap."),
    EXACT("Alarms & reminders", "Rings at the exact minute, even when the phone is asleep."),
    FULL_SCREEN("Full-screen alarm", "Wakes a locked phone and takes the screen, like the Clock app."),
}

/**
 * What is granted, and the system screen that grants what is not (design D6; crit. 18). Measured on
 * the owner's phone (A1): Android 16 grants the exact alarm at install and NEVER the full screen.
 */
object Permissions {
    fun granted(ctx: Context, perm: Perm): Boolean = when (perm) {
        Perm.NOTIFICATIONS -> NotificationManagerCompat.from(ctx).areNotificationsEnabled()
        Perm.EXACT -> ctx.getSystemService(AlarmManager::class.java).canScheduleExactAlarms()
        Perm.FULL_SCREEN -> Build.VERSION.SDK_INT < 34 || ctx.getSystemService(NotificationManager::class.java).canUseFullScreenIntent()
    }

    fun current(ctx: Context): Perms = Perms(granted(ctx, Perm.NOTIFICATIONS), granted(ctx, Perm.EXACT), granted(ctx, Perm.FULL_SCREEN))

    fun missing(ctx: Context): List<Perm> = Perm.entries.filter { !granted(ctx, it) }

    /** Notifications are asked with the runtime dialog first; once refused, only their settings page is left. */
    fun asksWithDialog(ctx: Context): Boolean = Build.VERSION.SDK_INT >= 33 &&
        ctx.checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED &&
            !AlarmStore.of(ctx).notificationsAsked()

    fun settingsIntent(ctx: Context, perm: Perm): Intent {
        val pkg = Uri.parse("package:${ctx.packageName}")
        return when (perm) {
            Perm.NOTIFICATIONS -> Intent(Settings.ACTION_APP_NOTIFICATION_SETTINGS).putExtra(Settings.EXTRA_APP_PACKAGE, ctx.packageName)
            Perm.EXACT -> Intent(Settings.ACTION_REQUEST_SCHEDULE_EXACT_ALARM, pkg)
            Perm.FULL_SCREEN ->
                if (Build.VERSION.SDK_INT >= 34) Intent(Settings.ACTION_MANAGE_APP_USE_FULL_SCREEN_INTENT, pkg)
                else Intent(Settings.ACTION_APP_NOTIFICATION_SETTINGS).putExtra(Settings.EXTRA_APP_PACKAGE, ctx.packageName)
        }
    }

    /** The label of the one button that fixes it. */
    fun actionLabel(perm: Perm): String = when (perm) {
        Perm.NOTIFICATIONS -> "Allow notifications"
        Perm.EXACT -> "Open alarm setting"
        Perm.FULL_SCREEN -> "Open full-screen setting"
    }
}
