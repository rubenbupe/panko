package com.panko.ui.components

import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.setValue
import androidx.compose.runtime.staticCompositionLocalOf

/** Slot drawn above the whole app (navigation bar and rail included), e.g. the full-screen photo viewer. */
class RootOverlay {
    internal var content by mutableStateOf<(@Composable () -> Unit)?>(null)
}

val LocalRootOverlay = staticCompositionLocalOf<RootOverlay?> { null }

/** Draws the current [RootOverlay] content; place it last at the app root. */
@Composable
fun RootOverlayHost(overlay: RootOverlay) {
    overlay.content?.invoke()
}

/**
 * Shows [content] above the whole app while this call stays composed (removed on dispose). Without a
 * [LocalRootOverlay] host it's drawn in place.
 */
@Composable
fun FullScreenOverlay(content: @Composable () -> Unit) {
    val host = LocalRootOverlay.current
    if (host == null) {
        content()
        return
    }
    val latest by rememberUpdatedState(content)
    DisposableEffect(host) {
        val slot: @Composable () -> Unit = { latest() }
        host.content = slot
        onDispose { if (host.content === slot) host.content = null }
    }
}
