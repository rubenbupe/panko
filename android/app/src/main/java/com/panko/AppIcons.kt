package com.panko

import android.content.ComponentName
import android.content.Context
import android.content.pm.PackageManager
import androidx.annotation.DrawableRes
import com.panko.app.R
import com.panko.ui.theme.AccentPalette

/**
 * App icon: by default it follows the accent color (Settings → App color); in Settings → App icon another one can
 * be pinned (`appIcon` preference: "auto" or an accent key). Each accent is an `activity-alias` of
 * MainActivity with MAIN/LAUNCHER in the manifest and its adaptive icon (`mipmap/ic_launcher_<accent>`: background with the
 * accent gradient —in `drawable-night`, near-black with sparkles tinted by the accent—, the Panko artwork
 * and the monochrome layer for themed icons).
 * Exactly one is always enabled. MainActivity doesn't change, so panko:// links, sharing, widgets and
 * explicit intents to com.panko.MainActivity keep working.
 *
 * Apricot (the default accent) keeps the historical alias name (`LauncherDefault`) and is the only one enabled in
 * the manifest: a fresh install, or a change that never gets applied, leaves the default icon. Aliases of retired
 * accents are gone; [AppIconUpdateReceiver] re-applies the icon after an update.
 */
enum class AppIcon(
    val accent: AccentPalette,
    val alias: String,
    @DrawableRes val background: Int,
    /** Sparkles of the artwork: cream in light mode, tinted with the accent in dark mode (`drawable-night`). */
    @DrawableRes val sparkles: Int,
) {
    APRICOT(AccentPalette.APRICOT, "com.panko.LauncherDefault", R.drawable.ic_launcher_bg_apricot, R.drawable.ic_launcher_sparkles_apricot),
    PEACH(AccentPalette.PEACH, "com.panko.LauncherPeach", R.drawable.ic_launcher_bg_peach, R.drawable.ic_launcher_sparkles_peach),
    BUTTER(AccentPalette.BUTTER, "com.panko.LauncherButter", R.drawable.ic_launcher_bg_butter, R.drawable.ic_launcher_sparkles_butter),
    PISTACHIO(AccentPalette.PISTACHIO, "com.panko.LauncherPistachio", R.drawable.ic_launcher_bg_pistachio, R.drawable.ic_launcher_sparkles_pistachio),
    MINT(AccentPalette.MINT, "com.panko.LauncherMint", R.drawable.ic_launcher_bg_mint, R.drawable.ic_launcher_sparkles_mint),
    SKY(AccentPalette.SKY, "com.panko.LauncherSky", R.drawable.ic_launcher_bg_sky, R.drawable.ic_launcher_sparkles_sky),
    LAVENDER(AccentPalette.LAVENDER, "com.panko.LauncherLavender", R.drawable.ic_launcher_bg_lavender, R.drawable.ic_launcher_sparkles_lavender),
    BLUSH(AccentPalette.BLUSH, "com.panko.LauncherBlush", R.drawable.ic_launcher_bg_blush, R.drawable.ic_launcher_sparkles_blush),
    CORAL(AccentPalette.CORAL, "com.panko.LauncherCoral", R.drawable.ic_launcher_bg_coral, R.drawable.ic_launcher_sparkles_coral);

    /** Enabled in the manifest (the component's default state). */
    val enabledByDefault: Boolean get() = this == APRICOT

    companion object {
        val DEFAULT = APRICOT
        /** Icon for an accent key ([AccentPalette.key]); legacy keys map to their pastel, unknown ones to apricot, like the theme. */
        fun forAccent(key: String?): AppIcon = AccentPalette.of(key).let { p -> entries.first { it.accent == p } }

        /** Effective icon: the chosen one ([choice] = accent key) or, with "auto"/empty, the one for accent [accentKey]. */
        fun effective(accentKey: String?, choice: String?): AppIcon =
            if (choice.isNullOrBlank() || choice == com.panko.data.AppPreferences.APP_ICON_AUTO) forAccent(accentKey) else forAccent(choice)
    }
}

object AppIcons {
    private fun component(context: Context, icon: AppIcon) = ComponentName(context.packageName, icon.alias)

    private fun isEnabled(context: Context, icon: AppIcon): Boolean =
        when (runCatching { context.packageManager.getComponentEnabledSetting(component(context, icon)) }.getOrNull()) {
            PackageManager.COMPONENT_ENABLED_STATE_ENABLED -> true
            PackageManager.COMPONENT_ENABLED_STATE_DEFAULT, null -> icon.enabledByDefault
            else -> false
        }

    /** Variants currently enabled (should be exactly one). */
    fun enabled(context: Context): List<AppIcon> = AppIcon.entries.filter { isEnabled(context, it) }

    /** Applies the effective icon ([AppIcon.effective]) unless it's already the only one enabled. */
    fun sync(context: Context, accentKey: String?, choice: String?) {
        val target = AppIcon.effective(accentKey, choice)
        if (enabled(context) != listOf(target)) runCatching { set(context, target) }
    }

    /**
     * Changes the icon: first enables the new one and then disables the others, so the app is never left without
     * a launcher entry. DONT_KILL_APP avoids closing the app (the launcher may take a few seconds to refresh).
     */
    fun set(context: Context, icon: AppIcon) {
        val pm = context.packageManager
        // The default one goes back to its manifest state (DEFAULT); the rest are forced.
        pm.setComponentEnabledSetting(
            component(context, icon),
            if (icon.enabledByDefault) PackageManager.COMPONENT_ENABLED_STATE_DEFAULT else PackageManager.COMPONENT_ENABLED_STATE_ENABLED,
            PackageManager.DONT_KILL_APP,
        )
        AppIcon.entries.filter { it != icon && isEnabled(context, it) }.forEach { other ->
            pm.setComponentEnabledSetting(
                component(context, other),
                if (other.enabledByDefault) PackageManager.COMPONENT_ENABLED_STATE_DISABLED else PackageManager.COMPONENT_ENABLED_STATE_DEFAULT,
                PackageManager.DONT_KILL_APP,
            )
        }
    }
}
