package com.panko

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent

/**
 * After an app update (MY_PACKAGE_REPLACED) re-enables only the alias of the effective icon (chosen or the accent's), without
 * waiting for Panko to be opened: if the previously enabled alias disappears from the manifest, the app is not left without an icon.
 */
class AppIconUpdateReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        if (intent.action != Intent.ACTION_MY_PACKAGE_REPLACED) return
        val prefs = context.appContainer.preferences
        AppIcons.sync(context, prefs.accent.value, prefs.appIcon.value)
    }
}
