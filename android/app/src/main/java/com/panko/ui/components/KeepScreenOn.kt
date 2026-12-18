package com.panko.ui.components

import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.ui.platform.LocalView
import com.panko.app.R

/**
 * Keeps the screen on while [enabled] and in composition (recipe detail, cook mode). Reference-counted on the root
 * view, so two screens holding it during a navigation transition don't switch it off for each other.
 */
@Composable
fun KeepScreenOn(enabled: Boolean) {
    val view = LocalView.current.rootView
    DisposableEffect(view, enabled) {
        if (!enabled) return@DisposableEffect onDispose {}
        fun count() = view.getTag(R.id.keep_screen_on_holders) as? Int ?: 0
        view.setTag(R.id.keep_screen_on_holders, count() + 1)
        view.keepScreenOn = true
        onDispose {
            val left = (count() - 1).coerceAtLeast(0)
            view.setTag(R.id.keep_screen_on_holders, left)
            view.keepScreenOn = left > 0
        }
    }
}
