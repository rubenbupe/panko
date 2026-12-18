package com.panko.timer

import android.app.PendingIntent
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.net.Uri
import com.panko.appContainer

/** Timer notification buttons (+1 min, Pause/Resume, Cancel, Stop). */
class TimerActionReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        val id = intent.getStringExtra(EXTRA_ID) ?: return
        val timers = context.appContainer.timers
        when (intent.action) {
            ACTION_ADD_MINUTE -> timers.addMinute(id)
            ACTION_PAUSE -> timers.pause(id)
            ACTION_RESUME -> timers.resume(id)
            ACTION_CANCEL -> timers.cancel(id)
            ACTION_STOP -> timers.dismissFinished(id)
            ACTION_SNOOZE -> timers.snooze(
                id,
                intent.getStringExtra(EXTRA_LABEL) ?: com.panko.i18n.AppLocale.str(com.panko.app.R.string.timer_notif_default_label),
                intent.getStringExtra(EXTRA_LINK),
            )
        }
    }

    companion object {
        const val ACTION_ADD_MINUTE = "com.panko.timer.ADD_MINUTE"
        const val ACTION_PAUSE = "com.panko.timer.PAUSE"
        const val ACTION_RESUME = "com.panko.timer.RESUME"
        const val ACTION_CANCEL = "com.panko.timer.CANCEL"
        const val ACTION_STOP = "com.panko.timer.STOP"
        const val ACTION_SNOOZE = "com.panko.timer.SNOOZE"
        private const val EXTRA_ID = "id"
        private const val EXTRA_LABEL = "label"
        private const val EXTRA_LINK = "link"

        fun pendingIntent(context: Context, action: String, t: RunningTimer): PendingIntent {
            val intent = Intent(context, TimerActionReceiver::class.java)
                .setAction(action)
                // Distinct data per timer and action: each button gets its own PendingIntent.
                .setData(Uri.parse("panko-timer://${t.id}/$action"))
                .putExtra(EXTRA_ID, t.id)
                .putExtra(EXTRA_LABEL, t.label)
                .putExtra(EXTRA_LINK, t.link)
            return PendingIntent.getBroadcast(
                context, (t.id + action).hashCode(), intent,
                PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT,
            )
        }
    }
}
