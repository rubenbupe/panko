package com.panko.ui.components

import androidx.compose.animation.AnimatedVisibilityScope
import androidx.compose.animation.SharedTransitionScope
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.animation.core.tween
import androidx.compose.runtime.Composable
import androidx.compose.runtime.compositionLocalOf
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Shape
import androidx.compose.ui.layout.ContentScale

/**
 * "Container" transition from a recipe card to the detail (M3 container transform) with Compose shared
 * elements: the tapped card and the detail screen share bounds with the key `recipe-<origin>-<id>`.
 *
 * The origin tells apart the same recipe in two places at once (e.g. "Recently viewed" and the grid).
 */
object RecipeSharedTransition {
    /** Card tapped right before navigating to the detail: (id, origin). Consumed by the detail destination. */
    @Volatile
    var pending: Pair<String, String>? = null

    fun key(id: String, origin: String) = "recipe-$origin-$id"

    /** Saved state key of the detail where the origin is stored (to animate on the way back too). */
    const val ORIGIN_KEY = "sharedOrigin"
}

/** Scope of the [androidx.compose.animation.SharedTransitionLayout] wrapping the NavHost. */
val LocalSharedTransitionScope = staticCompositionLocalOf<SharedTransitionScope?> { null }

/** Animation scope of the current navigation destination (Navigation Compose's AnimatedContentScope). */
val LocalNavAnimatedScope = compositionLocalOf<AnimatedVisibilityScope?> { null }

/**
 * Shared bounds of a recipe (card ↔ detail). Without scopes (screens outside the NavHost, previews)
 * or without [origin], it does nothing.
 */
@Composable
fun Modifier.recipeSharedBounds(id: String, origin: String?, shape: Shape? = null): Modifier {
    if (origin == null) return this
    val shared = LocalSharedTransitionScope.current ?: return this
    val animated = LocalNavAnimatedScope.current ?: return this
    return with(shared) {
        val state = rememberSharedContentState(RecipeSharedTransition.key(id, origin))
        val resize = SharedTransitionScope.ResizeMode.scaleToBounds(ContentScale.Crop, Alignment.Center)
        val enter = fadeIn(tween(220, delayMillis = 60))
        val exit = fadeOut(tween(120))
        if (shape != null) {
            this@recipeSharedBounds.sharedBounds(
                state, animated, enter = enter, exit = exit, resizeMode = resize,
                clipInOverlayDuringTransition = OverlayClip(shape),
            )
        } else {
            this@recipeSharedBounds.sharedBounds(state, animated, enter = enter, exit = exit, resizeMode = resize)
        }
    }
}
