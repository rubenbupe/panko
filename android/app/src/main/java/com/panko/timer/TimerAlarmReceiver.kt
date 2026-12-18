package com.panko.timer

import android.app.AlarmManager
import android.app.PendingIntent
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.os.Build
import com.panko.appContainer

/** Timer finish alert even if the app is frozen or the process has died. */
class TimerAlarmReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        val id = intent.getStringExtra(EXTRA_ID) ?: return
        val label = intent.getStringExtra(EXTRA_LABEL) ?: com.panko.i18n.AppLocale.str(com.panko.app.R.string.timer_notif_default_label)
        val total = intent.getIntExtra(EXTRA_TOTAL, 0)
        context.appContainer.timers.onAlarm(id, label, total, intent.getStringExtra(EXTRA_LINK))
    }

    companion object {
        private const val ACTION = "com.panko.timer.FINISHED"
        private const val EXTRA_ID = "id"
        private const val EXTRA_LABEL = "label"
        private const val EXTRA_TOTAL = "total"
        private const val EXTRA_LINK = "link"

        private fun intent(context: Context, id: String) =
            Intent(context, TimerAlarmReceiver::class.java).setAction(ACTION).setData(android.net.Uri.parse("panko-timer://$id"))

        fun schedule(context: Context, t: RunningTimer) {
            val am = context.getSystemService(AlarmManager::class.java) ?: return
            val pi = PendingIntent.getBroadcast(
                context, t.id.hashCode(),
                intent(context, t.id).putExtra(EXTRA_ID, t.id).putExtra(EXTRA_LABEL, t.label).putExtra(EXTRA_TOTAL, t.totalSeconds)
                    .putExtra(EXTRA_LINK, t.link),
                PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT,
            )
            runCatching {
                if (Build.VERSION.SDK_INT < 31 || am.canScheduleExactAlarms()) {
                    am.setExactAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, t.endsAt, pi)
                } else {
                    am.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, t.endsAt, pi)
                }
            }
        }

        fun cancel(context: Context, id: String) {
            val am = context.getSystemService(AlarmManager::class.java) ?: return
            val pi = PendingIntent.getBroadcast(
                context, id.hashCode(), intent(context, id),
                PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_NO_CREATE,
            ) ?: return
            am.cancel(pi)
            pi.cancel()
        }
    }
}
