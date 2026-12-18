package com.panko.ui.components

import androidx.compose.material3.SnackbarHostState
import androidx.compose.runtime.staticCompositionLocalOf

/**
 * A single [SnackbarHostState] for the whole app (M3): messages ("Undo", "Added to shopping"…) survive
 * navigation and each screen's Scaffold draws them in its SnackbarHost, above its FAB and the bottom bar.
 */
val LocalAppSnackbar = staticCompositionLocalOf { SnackbarHostState() }
