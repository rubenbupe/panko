package com.panko.timer

import android.Manifest
import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.media.AudioAttributes
import android.media.RingtoneManager
import android.net.Uri
import android.os.Build
import androidx.core.app.NotificationCompat
import androidx.core.app.NotificationManagerCompat
import androidx.core.content.ContextCompat
import com.panko.MainActivity
import com.panko.app.R
import com.panko.core.TimerDetector
import com.panko.i18n.AppLocale

/** Channels and PendingIntents shared by Panko's notifications. */
object PankoNotify {
    const val CHANNEL_TIMERS = "timers_running"
    const val CHANNEL_ALARM = "timers_alarm"
    const val CHANNEL_COOK = "cook_in_progress"
    private const val LEGACY_DONE = "timers_done"

    fun canNotify(context: Context): Boolean =
        (Build.VERSION.SDK_INT < 33 ||
            ContextCompat.checkSelfPermission(context, Manifest.permission.POST_NOTIFICATIONS) == PackageManager.PERMISSION_GRANTED) &&
            NotificationManagerCompat.from(context).areNotificationsEnabled()

    fun ensureChannels(context: Context) {
        val nm = context.getSystemService(NotificationManager::class.java) ?: return
        // If the channel already exists, createNotificationChannel only updates name and description (language change).
        nm.createNotificationChannel(
            NotificationChannel(CHANNEL_TIMERS, AppLocale.str(R.string.notif_channel_timers), NotificationManager.IMPORTANCE_LOW).apply {
                description = AppLocale.str(R.string.notif_channel_timers_desc)
                setShowBadge(false)
            },
        )
        nm.createNotificationChannel(
            NotificationChannel(CHANNEL_ALARM, AppLocale.str(R.string.notif_channel_alarm), NotificationManager.IMPORTANCE_HIGH).apply {
                description = AppLocale.str(R.string.notif_channel_alarm_desc)
                val sound = RingtoneManager.getDefaultUri(RingtoneManager.TYPE_ALARM)
                    ?: RingtoneManager.getDefaultUri(RingtoneManager.TYPE_NOTIFICATION)
                setSound(sound, AudioAttributes.Builder().setUsage(AudioAttributes.USAGE_ALARM).setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION).build())
                enableVibration(true)
                vibrationPattern = longArrayOf(0, 600, 400, 600, 400, 600)
                lockscreenVisibility = Notification.VISIBILITY_PUBLIC
            },
        )
        nm.createNotificationChannel(
            NotificationChannel(CHANNEL_COOK, AppLocale.str(R.string.notif_channel_cook), NotificationManager.IMPORTANCE_LOW).apply {
                description = AppLocale.str(R.string.notif_channel_cook_desc)
                setShowBadge(false)
            },
        )
        // The old channel had no alarm sound (channels can't be modified).
        if (nm.getNotificationChannel(LEGACY_DONE) != null) nm.deleteNotificationChannel(LEGACY_DONE)
    }

    /** Opens the app at [link] (`panko://…`); without a link, just brings it to the front. */
    fun openIntent(context: Context, link: String?): PendingIntent {
        val intent = Intent(context, MainActivity::class.java)
            .addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP or Intent.FLAG_ACTIVITY_NEW_TASK)
        if (link != null) intent.setAction(Intent.ACTION_VIEW).setData(Uri.parse(link))
        return PendingIntent.getActivity(
            context, (link ?: "").hashCode(), intent,
            PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT,
        )
    }

}

/** Requests promotion to Live Update (Android 16+); no effect on earlier versions. */
fun NotificationCompat.Builder.promoted(shortText: String?): NotificationCompat.Builder {
    setRequestPromotedOngoing(true)
    if (shortText != null && Build.VERSION.SDK_INT >= 36) setShortCriticalText(shortText)
    return this
}

/** Timer notifications: one ongoing per timer and an alarm on finish (same id). */
class TimerNotifications(private val context: Context, private val enabled: () -> Boolean = { true }) {
    private val manager = NotificationManagerCompat.from(context)

    private fun notificationId(timerId: String) = timerId.hashCode()

    private fun action(action: String, t: RunningTimer, title: String): NotificationCompat.Action {
        val pi = TimerActionReceiver.pendingIntent(context, action, t)
        return NotificationCompat.Action.Builder(null, title, pi).build()
    }

    @Suppress("MissingPermission")
    fun showRunning(t: RunningTimer) {
        if (!enabled() || !PankoNotify.canNotify(context)) return
        PankoNotify.ensureChannels(context)
        val now = System.currentTimeMillis()
        val b = NotificationCompat.Builder(context, PankoNotify.CHANNEL_TIMERS)
            .setSmallIcon(R.drawable.ic_stat_timer)
            .setContentTitle(t.label)
            .setCategory(NotificationCompat.CATEGORY_STOPWATCH)
            .setOngoing(true)
            .setOnlyAlertOnce(true)
            .setSilent(true)
            .setGroup(GROUP)
            .setVisibility(NotificationCompat.VISIBILITY_PUBLIC)
            .setContentIntent(PankoNotify.openIntent(context, t.link))
            .addAction(action(TimerActionReceiver.ACTION_ADD_MINUTE, t, AppLocale.str(R.string.timer_notif_add_minute)))
        if (t.isPaused) {
            val left = TimerDetector.format(t.remainingSeconds(now))
            b.setContentText(AppLocale.str(R.string.timer_notif_paused, left))
                .setShowWhen(false)
                .addAction(action(TimerActionReceiver.ACTION_RESUME, t, AppLocale.str(R.string.timer_notif_resume)))
            b.promoted(left)
        } else {
            // The system's own countdown: keeps running even if the process dies.
            b.setContentText(AppLocale.str(R.string.timer_notif_running, TimerDetector.format((t.durationMs / 1000).toInt())))
                .setWhen(t.endsAt)
                .setShowWhen(true)
                .setUsesChronometer(true)
                .setChronometerCountDown(true)
                .addAction(action(TimerActionReceiver.ACTION_PAUSE, t, AppLocale.str(R.string.timer_notif_pause)))
            // No short text: the status bar chip shows the countdown itself.
            b.promoted(null)
        }
        b.addAction(action(TimerActionReceiver.ACTION_CANCEL, t, AppLocale.str(R.string.common_cancel)))
        runCatching { manager.notify(notificationId(t.id), b.build()) }
    }

    /** @return false if it couldn't notify (no permission or disabled). */
    @Suppress("MissingPermission")
    fun showFinished(t: RunningTimer): Boolean {
        if (!enabled() || !PankoNotify.canNotify(context)) return false
        PankoNotify.ensureChannels(context)
        val n = NotificationCompat.Builder(context, PankoNotify.CHANNEL_ALARM)
            .setSmallIcon(R.drawable.ic_stat_timer)
            .setContentTitle(AppLocale.str(R.string.timer_notif_finished_title))
            .setContentText(AppLocale.str(R.string.timer_notif_finished_text, t.label, TimerDetector.format(t.totalSeconds)))
            .setPriority(NotificationCompat.PRIORITY_MAX)
            .setCategory(NotificationCompat.CATEGORY_ALARM)
            .setVisibility(NotificationCompat.VISIBILITY_PUBLIC)
            .setAutoCancel(true)
            .setTimeoutAfter(ALARM_TIMEOUT_MS)
            .setContentIntent(PankoNotify.openIntent(context, t.link))
            .setDeleteIntent(TimerActionReceiver.pendingIntent(context, TimerActionReceiver.ACTION_STOP, t))
            .addAction(action(TimerActionReceiver.ACTION_STOP, t, AppLocale.str(R.string.timer_notif_stop)))
            .addAction(action(TimerActionReceiver.ACTION_SNOOZE, t, AppLocale.str(R.string.timer_notif_add_minute)))
            .build()
        // Loops until stopped (like the system clock).
        n.flags = n.flags or Notification.FLAG_INSISTENT
        return runCatching { manager.notify(notificationId(t.id), n) }.isSuccess
    }

    fun cancel(timerId: String) {
        manager.cancel(notificationId(timerId))
    }

    private companion object {
        const val GROUP = "panko_timers"
        const val ALARM_TIMEOUT_MS = 10 * 60_000L
    }
}
