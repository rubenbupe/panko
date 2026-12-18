package com.panko.cook

import android.app.PendingIntent
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import com.panko.appContainer
import kotlinx.coroutines.launch

/** Previous / Next / Finish buttons of the "recipe in progress" notification. */
class CookActionReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        val action = intent.action ?: return
        val container = context.appContainer
        val pending = goAsync()
        container.appScope.launch {
            try {
                container.cookNotifier.handle(action)
            } finally {
                pending.finish()
            }
        }
    }

    companion object {
        fun pendingIntent(context: Context, action: String): PendingIntent = PendingIntent.getBroadcast(
            context, action.hashCode(),
            Intent(context, CookActionReceiver::class.java).setAction(action),
            PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT,
        )
    }
}
