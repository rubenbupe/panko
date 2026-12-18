package com.panko.i18n

import android.app.Activity
import android.app.LocaleManager
import android.content.Context
import android.content.res.Configuration
import android.content.res.Resources
import android.os.Build
import android.os.LocaleList
import androidx.annotation.PluralsRes
import androidx.annotation.StringRes
import com.panko.core.Lexicon
import java.util.Locale

/**
 * UI language (docs/I18N.md §2): the system's, or the one chosen in Settings → Language.
 *
 * - The choice is a UI language code of shared/data/languages.json (`fr`, `pt-BR`) or [AUTO]. On Android 13+ it is the
 *   per-app language ([LocaleManager], `locales_config.xml`), the same value the system Settings show; before 13 it
 *   is stored in the app's preferences.
 * - `auto` = system language, mapped by [Lexicon.uiLanguageOf] (`pt-AO` → `pt-PT`; unsupported → the fallback).
 *   Since `values/` is Spanish (default language), a system in an unsupported language needs English forced: that's
 *   why activities always apply the resolved locale and code without a UI `Context` uses [str]/[plural], which read
 *   resources in that locale.
 */
object AppLocale {
    const val AUTO = "auto"

    private lateinit var app: Context

    /** The session's `users.locale` (set by AccountService): preferred region if it's in the chosen language. */
    @Volatile var userLocale: String? = null

    /** Language changes (Android 8–12: MainActivity is recreated on change; on 13+ the system does it). */
    val changes = kotlinx.coroutines.flow.MutableStateFlow(0)
    @Volatile private var cached: Pair<String, Context>? = null

    fun init(context: Context) {
        app = context.applicationContext
        Locale.setDefault(locale())
    }

    /** [AUTO] (system language) or the UI language chosen in Settings → Language (on 13+, also in system Settings). */
    fun choice(): String {
        if (Build.VERSION.SDK_INT >= 33) {
            val list = app.getSystemService(LocaleManager::class.java)?.applicationLocales
            if (list == null || list.isEmpty) return AUTO
            return uiLanguage(list[0].toLanguageTag())
        }
        return prefs().getString(CHOICE_KEY, null)?.let(::uiLanguage) ?: AUTO
    }

    /** Sets the app language: a UI language code or [AUTO]. The activity is recreated in the new language. */
    fun setChoice(code: String) {
        if (Build.VERSION.SDK_INT >= 33) {
            app.getSystemService(LocaleManager::class.java)?.applicationLocales =
                if (code == AUTO) LocaleList.getEmptyLocaleList() else LocaleList.forLanguageTags(code)
        } else {
            prefs().edit().apply { if (code == AUTO) remove(CHOICE_KEY) else putString(CHOICE_KEY, code) }.apply()
            Locale.setDefault(locale())
            changes.value++
        }
    }

    /**
     * UI languages for a picker: code → its own name (`Español`, `Português (Brasil)`), in languages.json order.
     * Only the ones this build has translations for (BuildConfig.TRANSLATED_LANGUAGES, from res/values-xx).
     */
    fun languages(): List<Pair<String, String>> {
        val shipped = com.panko.app.BuildConfig.TRANSLATED_LANGUAGES.split(',').toSet()
        return Lexicon.uiLanguages.filter { it in shipped }.map { it to Lexicon.languageName(it) }
    }

    /** Effective language: a UI language code of shared/data/languages.json (`es`, `pt-BR`…). */
    fun language(): String = when (val c = choice()) {
        AUTO -> uiLanguage(systemLocale().toLanguageTag())
        else -> c
    }

    /** Supported UI language of a tag (`pt-AO` → `pt-PT`), or the fallback language (languages.json) for any other. */
    private fun uiLanguage(tag: String): String = Lexicon.uiLanguageOf(tag) ?: Lexicon.fallbackLanguage

    /** Whether a locale tag is of a UI language: same language and, for a regional one (`pt-BR`), same region. */
    private fun isOf(tag: String, lang: String): Boolean {
        val t = Lexicon.normalizeTag(tag)
        return Lexicon.primaryLanguage(t) == Lexicon.primaryLanguage(lang) && (!lang.contains('-') || t == lang)
    }

    /** BCP 47 sent to the server (`Accept-Language`, `locale`): the system's if it's in the chosen language. */
    fun localeTag(userLocale: String? = this.userLocale): String {
        val lang = language()
        val sys = systemLocale()
        if (sys.country.isNotEmpty() && isOf(sys.toLanguageTag(), lang)) return sys.toLanguageTag()
        if (userLocale != null && userLocale.contains('-') && isOf(userLocale, lang)) return userLocale
        return tagFor(lang)
    }

    private const val CHOICE_KEY = "choice"
    private fun prefs() = app.getSharedPreferences("panko_locale", Context.MODE_PRIVATE)

    fun locale(): Locale = Locale.forLanguageTag(localeTag())

    /** Context with the app language, for resources outside Compose (notifications, PDF, errors, widgets). */
    fun context(): Context {
        val tag = localeTag()
        cached?.let { (t, c) -> if (t == tag) return c }
        val conf = Configuration(app.resources.configuration).apply { setLocales(LocaleList(Locale.forLanguageTag(tag))) }
        val c = app.createConfigurationContext(conf)
        cached = tag to c
        return c
    }

    fun str(@StringRes id: Int, vararg args: Any): String = context().getString(id, *args)

    /** Like [str], but with [fallback] if the app isn't initialized (`core` code in JVM tests). */
    fun strOr(@StringRes id: Int, fallback: String): String = if (::app.isInitialized) context().getString(id) else fallback
    fun plural(@PluralsRes id: Int, count: Int, vararg args: Any): String =
        context().resources.getQuantityString(id, count, *(if (args.isEmpty()) arrayOf<Any>(count) else args))

    /** For `Activity.attachBaseContext`: applies the resolved locale with only the language configuration. */
    fun overrideConfiguration(): Configuration = Configuration().apply {
        fontScale = 0f // Configuration() sets 1; 0 = undefined (doesn't override the system font size)
        setLocales(LocaleList(locale()))
    }

    private fun tagFor(lang: String) = Lexicon.defaultRegion(lang)

    private fun systemLocale(): Locale =
        if (Build.VERSION.SDK_INT >= 33) app.getSystemService(LocaleManager::class.java)?.systemLocales?.takeIf { !it.isEmpty }?.get(0)
            ?: Resources.getSystem().configuration.locales[0]
        else Resources.getSystem().configuration.locales[0]
}
