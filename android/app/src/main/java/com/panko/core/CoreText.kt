package com.panko.core

import com.panko.i18n.AppLocale
import java.util.Locale

/**
 * User-visible texts of `core` (pure code with JVM tests): with the app initialized they come from resources in the app
 * language ([AppLocale]); without it (JVM tests), from the Spanish fallback text.
 */
internal object CoreText {
    private val es = Locale.forLanguageTag("es-ES")

    fun str(id: Int, fallback: String, vararg args: Any): String {
        val pattern = AppLocale.strOr(id, fallback)
        return if (args.isEmpty()) pattern else String.format(locale(), pattern, *args)
    }

    /** Plural with `%1$d` = [count]; without an app, [esOne] / [esOther]. */
    fun plural(id: Int, count: Long, esOne: String, esOther: String): String =
        runCatching { AppLocale.plural(id, count.toInt(), count) }
            .getOrElse { String.format(es, if (count == 1L) esOne else esOther, count) }

    /** Overrides [locale] (JVM tests: fixtures with a `locale`). */
    @Volatile var localeOverride: Locale? = null

    /** App locale; Spanish when the app isn't initialized. */
    fun locale(): Locale = localeOverride ?: runCatching { AppLocale.locale() }.getOrElse { es }
}
