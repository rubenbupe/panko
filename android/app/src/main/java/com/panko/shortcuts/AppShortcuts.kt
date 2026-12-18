package com.panko.shortcuts

import android.content.Context
import android.content.Intent
import android.graphics.Bitmap
import android.net.Uri
import androidx.core.content.pm.ShortcutInfoCompat
import androidx.core.content.pm.ShortcutManagerCompat
import androidx.core.graphics.drawable.IconCompat
import com.panko.MainActivity
import com.panko.app.R
import com.panko.cook.CookNotifier
import com.panko.core.DeepLink
import com.panko.data.RecipeRepository
import com.panko.data.db.RecipeEntity
import com.panko.i18n.AppLocale

/**
 * Dynamic "Cook <recipe>" shortcuts for the most recently opened recipes (static ones are in res/xml/shortcuts.xml).
 * They also show up as system/Assistant suggestions thanks to pushDynamicShortcut.
 */
object AppShortcuts {
    const val MAX_RECENT = 3
    private const val PREFIX = "cook_"

    fun intentFor(context: Context, link: DeepLink): Intent =
        Intent(Intent.ACTION_VIEW, Uri.parse(link.toUri()), context, MainActivity::class.java)

    /** Publishes (or moves to the front) the shortcut for [recipe] and keeps only the [MAX_RECENT] most recent. */
    fun pushRecipe(context: Context, recipe: RecipeEntity, repository: RecipeRepository) {
        if (recipe.title.isBlank()) return
        runCatching {
            val id = PREFIX + recipe.id
            val icon = repository.imageFile(recipe)
                ?.let { CookNotifier.decodeSampled(it, 192) }
                ?.let { IconCompat.createWithAdaptiveBitmap(squareForAdaptive(it)) }
                ?: IconCompat.createWithResource(context, R.drawable.ic_shortcut_cook)
            val shortcut = ShortcutInfoCompat.Builder(context, id)
                .setShortLabel(ellipsize(recipe.title, 24))
                .setLongLabel(ellipsize(AppLocale.str(R.string.shortcut_cook_recipe, recipe.title), 48))
                .setIcon(icon)
                .setIntent(intentFor(context, DeepLink.Cook(recipe.id)))
                .setRank(0)
                .build()
            ShortcutManagerCompat.pushDynamicShortcut(context, shortcut)

            val recent = recentIds(context, recipe.id)
            val stale = ShortcutManagerCompat.getDynamicShortcuts(context).map { it.id }
                .filter { it.startsWith(PREFIX) && it.removePrefix(PREFIX) !in recent }
            if (stale.isNotEmpty()) ShortcutManagerCompat.removeDynamicShortcuts(context, stale)
        }
    }

    /** Removes shortcuts for recipes that no longer exist. */
    fun removeRecipes(context: Context, ids: Collection<String>) {
        runCatching { ShortcutManagerCompat.removeDynamicShortcuts(context, ids.map { PREFIX + it }) }
    }

    /** Recents list (most recent first), stored separately to trim deterministically. */
    private fun recentIds(context: Context, newest: String): List<String> {
        val prefs = context.getSharedPreferences("panko_shortcuts", Context.MODE_PRIVATE)
        val list = recentOrder(prefs.getString("recent", "").orEmpty().split(',').filter { it.isNotBlank() }, newest, MAX_RECENT)
        prefs.edit().putString("recent", list.joinToString(",")).apply()
        return list
    }

    fun ellipsize(text: String, max: Int): String =
        if (text.length <= max) text else text.take(max - 1).trimEnd() + "…"

    fun recentOrder(previous: List<String>, newest: String, max: Int): List<String> =
        (listOf(newest) + previous.filter { it != newest }).take(max)

    /** Square crop: adaptive icons show the center (66/108). */
    private fun squareForAdaptive(src: Bitmap): Bitmap {
        val side = minOf(src.width, src.height)
        val x = (src.width - side) / 2
        val y = (src.height - side) / 2
        return Bitmap.createBitmap(src, x, y, side, side)
    }
}
