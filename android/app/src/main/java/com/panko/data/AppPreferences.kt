package com.panko.data

import android.content.Context
import android.content.SharedPreferences
import com.panko.core.UnitSystem
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import java.time.DayOfWeek

enum class LibraryLayout { GRID, LIST }
enum class LibrarySort { NAME, DATE }

/** Ajustes → Apariencia → Tema. */
enum class ThemeMode { SYSTEM, LIGHT, DARK }

/** Settings → Shopping → Hide checked: instantly, after ~3 s (cancelled if unchecked) or never. */
enum class HideChecked { INSTANT, DELAYED, NEVER }

/** Settings → Cook mode → Hands-free: off or the front camera (face or hand gestures). */
enum class HandsFreeMode {
    OFF, FACE, HAND;

    val usesCamera: Boolean get() = this == FACE || this == HAND

    companion object {
        /** The build's camera hands-free (null in the foss flavor: no MediaPipe). */
        val cameraBackend: com.panko.ui.cook.CameraHandsFreeBackend? get() = com.panko.flavor.Flavor.cameraHandsFree

        /** Camera modes need a backend in this build and Android 9 (MediaPipe); otherwise only Off. */
        val cameraSupported: Boolean
            get() = cameraBackend != null && android.os.Build.VERSION.SDK_INT >= android.os.Build.VERSION_CODES.P

        /** The modes this device can offer. */
        val available: List<HandsFreeMode> get() = entries.filter { !it.usesCamera || cameraSupported }
    }
}

/** Settings → Plan → On day tap: open the recipe picker or add a note. */
enum class PlanDayTap { RECIPE, NOTE }

/** Local device preferences (not synced). SharedPreferences + StateFlow for the UI. */
class AppPreferences(context: Context) {
    private val prefs = context.getSharedPreferences("panko_prefs", Context.MODE_PRIVATE)

    init {
        // Accents of earlier palettes (amber, blue…) → their pastel, for the accent and a pinned app icon.
        for (key in listOf(KEY_ACCENT, KEY_APP_ICON)) {
            val mapped = prefs.getString(key, null)?.let { com.panko.ui.theme.AccentPalette.LEGACY[it] } ?: continue
            prefs.edit().putString(key, mapped.key).apply()
        }
    }

    /** Every [Pref], for [resetToDefaults]. */
    private val all = mutableListOf<Pref<*>>()

    /** Observable preference: reads on creation, writes and emits in [set]. */
    inner class Pref<T>(
        val key: String,
        private val default: T,
        read: SharedPreferences.(String) -> T?,
        private val write: SharedPreferences.Editor.(String, T) -> Unit,
    ) {
        private val state = MutableStateFlow(runCatching { prefs.read(key) }.getOrNull() ?: default)
        val flow: StateFlow<T> = state.asStateFlow()
        val value: T get() = state.value
        fun set(value: T) {
            prefs.edit().also { it.write(key, value) }.apply()
            state.value = value
        }
        internal fun reset() {
            prefs.edit().remove(key).apply()
            state.value = default
        }
        init { all += this }
    }

    /**
     * Settings → Reset settings: every preference back to its default. Never data: recent searches, hidden Discover
     * posts and the "already offered" memories are kept ([KEEP_ON_RESET]). The language is reset by the caller.
     */
    fun resetToDefaults() {
        all.filter { it.key !in KEEP_ON_RESET }.forEach { it.reset() }
        prefs.edit().remove("autoHideChecked").remove("cookHandsFree").apply()
        _sort.value = Sort(sortBy.value, sortAsc.value)
    }

    private fun bool(key: String, default: Boolean) = Pref(
        key, default,
        { if (contains(it)) getBoolean(it, default) else null },
        { k, v -> putBoolean(k, v) },
    )

    private fun string(key: String, default: String) = Pref(key, default, { getString(it, null) }, { k, v -> putString(k, v) })

    private inline fun <reified E : Enum<E>> enum(key: String, default: E) = Pref(
        key, default,
        { getString(it, null)?.let { name -> enumValues<E>().firstOrNull { e -> e.name == name } } },
        { k, v -> putString(k, v.name) },
    )

    // ---------- Apariencia ----------

    private val accentPref = string(KEY_ACCENT, DEFAULT_ACCENT)
    /** Key of [com.panko.ui.theme.AccentPalette]. */
    val accent: StateFlow<String> = accentPref.flow
    /**
     * Card photos and cutout method on this device (docs/ARCHITECTURE.md §4.6): shown signed out or with
     * [cardsDeviceOnly]; signed in and synced the account's win. [cutoutMethodAtLocal]: when this device's method was
     * chosen (ms), for the AI worker while it keeps its own settings.
     */
    val cardPhotosLocal = string("cards.photos", "full")
    val cutoutMethodLocal = string("cards.cutoutMethod", "device")
    val cutoutMethodAtLocal = Pref("cards.cutoutMethodAt", 0L, { if (contains(it)) getLong(it, 0L) else null }, { k, v -> putLong(k, v) })
    /** Count of covers the library's "cut them out with AI?" notice showed when it was dismissed (it comes back when the
     *  count changes). */
    val cutoutAiOfferDismissed = Pref("cards.cutoutAiOfferDismissed", 0, { if (contains(it)) getInt(it, 0) else null }, { k, v -> putInt(k, v) })

    /**
     * Settings → Recipe cards (docs/ARCHITECTURE.md §4.7): this device's copy of the library cards' design, in the same
     * JSON as the web and iOS. It mirrors what's shown (the account's design when synced); [CardDesignStore] decides.
     */
    val cardDesign = Pref(
        com.panko.core.StoredCardDesign.STORAGE_KEY, com.panko.core.StoredCardDesign.DEFAULT,
        { getString(it, null)?.let(com.panko.core.StoredCardDesign::read) },
        { k, v -> putString(k, v.json()) },
    )

    /** A design was ever stored on this device (a fresh one leaves the account's alone). */
    fun hasCardDesign(): Boolean = prefs.contains(com.panko.core.StoredCardDesign.STORAGE_KEY)

    /** A design change the account hasn't taken yet (sent before the account's copy is adopted again). */
    val cardDesignUnsent = bool("panko-card-design-unsent", false)

    /**
     * "Use these settings only on this device" (Settings → Recipe cards): Card photos, the cutout method and the design
     * stay on this device; the account's are neither read nor written.
     */
    val cardsDeviceOnly = bool("panko-card-design-device-only", false)

    fun setAccent(key: String) = accentPref.set(key)

    /**
     * App icon: [APP_ICON_AUTO] (default: same as the accent color) or the key of a specific accent.
     * See com.panko.AppIcon.effective.
     */
    val appIcon = string(KEY_APP_ICON, APP_ICON_AUTO)

    /** Theme: System (default), Light or Dark. */
    val themeMode = enum("themeMode", ThemeMode.SYSTEM)

    /** "System colors": Material You dynamic color (Android 12+). Off uses the chosen accent. */
    val dynamicColor = bool("dynamicColor", false)

    // ---------- Biblioteca ----------

    private val layoutPref = enum(KEY_LAYOUT, LibraryLayout.GRID)
    val layout: StateFlow<LibraryLayout> = layoutPref.flow
    fun setLayout(value: LibraryLayout) = layoutPref.set(value)

    data class Sort(val by: LibrarySort, val ascending: Boolean)

    private val sortBy = enum(KEY_SORT, LibrarySort.DATE)
    private val sortAsc = bool(KEY_SORT_ASC, false)
    private val _sort = MutableStateFlow(Sort(sortBy.value, sortAsc.value))
    val sort: StateFlow<Sort> = _sort.asStateFlow()
    fun setSort(value: Sort) {
        sortBy.set(value.by)
        sortAsc.set(value.ascending)
        _sort.value = value
    }

    /** Show the virtual "No folder" folder. */
    val showUnsorted = bool("showUnsorted", true)

    /** Search tab: recent searches (text + filter tokens), most recent first, as JSON (see SearchState). */
    val recentSearches = string("recentSearches", "[]")

    /** Units ingredients open with (detail and cook mode). */
    val defaultUnits = enum("defaultUnits", UnitSystem.ORIGINAL)

    /** In "Original" mode, adds the metric equivalent of cups, ounces and pounds in grey: "2 tazas harina (480 ml)". */
    val showMetricEquivalent = bool("showMetricEquivalent", true)

    /** "Smart highlighting": ingredients, times and temperatures highlighted in steps (like iOS). */
    val smartHighlights = bool("smartHighlights", true)

    // ---------- Ingredient format ----------

    /** Scaled/converted quantities as fractions (½, default) or decimals (0,5). */
    val quantityDecimals = bool("quantityDecimals", false)

    /** Quantity + unit in bold (default). */
    val boldQuantities = bool("boldQuantities", true)

    /** Show the ingredients' parenthesized notes ("(opcional)", "(unos 200 g)"). */
    val showIngredientNotes = bool("showIngredientNotes", true)

    /** Current format for [com.panko.core.IngredientFormatter] (exports, widgets…). */
    fun ingredientFormat() = com.panko.core.IngredientFormat(
        decimals = quantityDecimals.value,
        boldQuantity = boldQuantities.value,
        showNotes = showIngredientNotes.value,
    )

    // ---------- Tabs ----------

    /** Order and visibility of the tabs (see [com.panko.core.TabLayout]); empty = default. */
    val tabLayout = string("tabLayout", "")

    // ---------- Plan ----------

    /** First day of the plan's week. */
    val weekStart = enum("weekStart", DayOfWeek.MONDAY)

    // The per-device "hiddenMealSections" setting is gone: sections are shared by the space now (AR §4.5).

    /** What tapping a plan day does. */
    val planDayTap = enum("planDayTap", PlanDayTap.RECIPE)

    // ---------- Compra ----------

    /**
     * Hide checked items. Replaces the old "autoHideChecked" switch: if there's no new value yet it's migrated
     * (on → instantly, off → never), without losing the user's choice.
     */
    val hideChecked = Pref(
        "hideChecked", HideChecked.NEVER,
        { key ->
            getString(key, null)?.let { name -> HideChecked.entries.firstOrNull { it.name == name } }
                ?: if (contains("autoHideChecked")) (if (getBoolean("autoHideChecked", false)) HideChecked.INSTANT else HideChecked.NEVER) else null
        },
        { k, v -> putString(k, v.name) },
    )

    /** "Comprados" plegado. */
    val checkedCollapsed = bool("checkedCollapsed", false)

    /** Shopping list grouped by recipe instead of by aisle (manual items in their own group). */
    val shoppingByRecipe = bool("shoppingByRecipe", false)

    // ---------- Importar ----------

    /** Offer to import a recipe URL found in the clipboard. */
    val clipboardDetection = bool("clipboardDetection", true)

    /** Last clipboard URL already offered (so the prompt isn't repeated). */
    val lastOfferedClipboardUrl = string("lastOfferedClipboardUrl", "")

    /** After importing from a link, check whether the website has an RSS/Atom feed and offer to follow it in Discover. */
    val detectFeedsOnImport = bool("detectFeedsOnImport", true)

    /** Websites (host) whose feed was already offered, so the prompt isn't repeated. */
    val offeredFeedHosts = Pref<Set<String>>(
        "offeredFeedHosts", emptySet(),
        { getStringSet(it, null)?.toSet() },
        { k, v -> putStringSet(k, v) },
    )

    // ---------- Modo cocina ----------

    val keepScreenOn = bool("keepScreenOn", true)

    /** Forces a dark background in cook mode (by default follows the app theme: Settings → Appearance). */
    val cookDarkBackground = bool("cookDarkBackground", false)

    /** "Recipe in progress" notification while cook mode is active (Settings → Notifications). */
    val cookNotification = bool("cookNotification", true)

    /** Timer notifications: the countdown while running and the alarm when one ends (Settings → Notifications). */
    val timerNotifications = bool("timerNotifications", true)

    /**
     * Cook mode text scale: the size it opens with (Settings → Cook mode) and the one set by
     * A− / A+ inside cook mode (it's the same preference).
     */
    val cookTextScale = Pref(
        "cookTextScale", 1f,
        { if (contains(it)) getFloat(it, 1f) else null },
        { k, v -> putFloat(k, v) },
    )

    /**
     * Hands-free in cook mode: off or the front camera (face winks or hand poses, ui/cook/HandsFreeCamera.kt).
     * Earlier builds had a proximity-sensor wave (stored "WAVE", or the older "cookHandsFree" switch): it becomes
     * [HandsFreeMode.HAND] where the camera modes are supported, else Off.
     */
    val cookHandsFreeMode = Pref(
        "cookHandsFreeMode", HandsFreeMode.OFF,
        { key ->
            val wave = if (HandsFreeMode.cameraSupported) HandsFreeMode.HAND else HandsFreeMode.OFF
            when (val name = getString(key, null)) {
                null -> if (getBoolean("cookHandsFree", false)) wave else null
                "WAVE" -> wave
                else -> HandsFreeMode.entries.firstOrNull { it.name == name }
                    // A camera mode saved where it isn't available (e.g. a backup from the full build) reads as Off.
                    ?.let { if (it.usesCamera && !HandsFreeMode.cameraSupported) HandsFreeMode.OFF else it }
            }
        },
        { k, v -> putString(k, v.name).remove("cookHandsFree") },
    )

    /** Face-control sensitivity (0.6 = pronounced winks … 2.2 = very subtle), as on iOS. */
    val cookHandsFreeSensitivity = Pref(
        "cookHandsFreeSensitivity", com.panko.core.WinkGestureDetector.DEFAULT_SENSITIVITY.toFloat(),
        { if (contains(it)) getFloat(it, 1.2f) else null },
        { k, v -> putFloat(k, v) },
    )

    // ---------- Recipe detail ----------

    /** Recipe detail text scale (⋮ → Screen → Text size): same steps as cook mode (ui/components/TextScale). */
    val detailTextScale = Pref(
        "detailTextScale", 1f,
        { if (contains(it)) getFloat(it, 1f) else null },
        { k, v -> putFloat(k, v) },
    )

    /** Keep the screen on while a recipe's detail is open (⋮ → Screen). Off by default. */
    val detailKeepScreenOn = bool("detailKeepScreenOn", false)

    // ---------- Descubrir ----------

    /** Ids of hidden posts (local only). */
    val hiddenPosts = Pref<Set<String>>(
        "hiddenPosts", emptySet(),
        { getStringSet(it, null)?.toSet() },
        { k, v -> putStringSet(k, v) },
    )

    fun hidePost(id: String) = hiddenPosts.set(hiddenPosts.value + id)

    /** Discover: full-screen vertical feed (true, default) or a grid of cards. */
    val discoverFeedMode = bool("discoverFeed", true)

    companion object {
        const val DEFAULT_ACCENT = "apricot"
        const val APP_ICON_AUTO = "auto"
        private const val KEY_ACCENT = "accent"
        private const val KEY_APP_ICON = "appIcon"
        private const val KEY_LAYOUT = "libraryLayout"
        private const val KEY_SORT = "librarySort"
        private const val KEY_SORT_ASC = "librarySortAsc"
        /** Keys that hold the user's data or history, not settings: [resetToDefaults] keeps them. */
        private val KEEP_ON_RESET = setOf("recentSearches", "lastOfferedClipboardUrl", "offeredFeedHosts", "hiddenPosts", "cards.cutoutAiOfferDismissed")
    }
}
