package com.panko.core

import java.net.URI
import java.net.URLDecoder
import java.net.URLEncoder

/**
 * `panko://…` links shared with iOS (launcher shortcuts, App Actions, notifications):
 *
 * - `panko://plan/today`, `panko://plan`
 * - `panko://shopping`, `panko://shopping/add?item=…`
 * - `panko://recipes`, `panko://recipes/search?q=…`
 * - `panko://recipe/<id>`, `panko://cook/<id>` (`panko://cook` resumes the session)
 * - `panko://import?url=…`
 * - `panko://discover`, `panko://settings`
 * - `panko://timer/new` (opens the timer picker; Quick Settings tile)
 *
 * Pure (no android.net.Uri) so it can be tested on the JVM.
 */
sealed interface DeepLink {
    data object PlanToday : DeepLink
    data object Shopping : DeepLink
    data class ShoppingAdd(val item: String?) : DeepLink
    data object Recipes : DeepLink
    data class Search(val query: String?) : DeepLink
    data class Recipe(val id: String) : DeepLink
    /** Null [id]: resume the ongoing cook session. */
    data class Cook(val id: String?) : DeepLink
    data class Import(val url: String?) : DeepLink
    data object Discover : DeepLink
    data object Settings : DeepLink
    /** Settings → Account (e.g. to sign in from an invitation). */
    data object Account : DeepLink
    /** Opens the "Create timer" picker. */
    data object NewTimer : DeepLink

    fun toUri(): String = when (this) {
        PlanToday -> "$SCHEME://plan/today"
        Shopping -> "$SCHEME://shopping"
        is ShoppingAdd -> "$SCHEME://shopping/add" + query("item", item)
        Recipes -> "$SCHEME://recipes"
        is Search -> "$SCHEME://recipes/search" + query("q", query)
        is Recipe -> "$SCHEME://recipe/${encode(id)}"
        is Cook -> if (id == null) "$SCHEME://cook" else "$SCHEME://cook/${encode(id)}"
        is Import -> "$SCHEME://import" + query("url", url)
        Discover -> "$SCHEME://discover"
        Settings -> "$SCHEME://settings"
        Account -> "$SCHEME://settings/account"
        NewTimer -> "$SCHEME://timer/new"
    }

    companion object {
        const val SCHEME = "panko"

        private fun encode(s: String) = URLEncoder.encode(s, "UTF-8").replace("+", "%20")
        private fun query(key: String, value: String?) = if (value.isNullOrBlank()) "" else "?$key=${encode(value)}"

        fun parse(uri: String?): DeepLink? {
            if (uri.isNullOrBlank()) return null
            val parsed = runCatching { URI(uri.trim()) }.getOrNull() ?: return null
            if (!parsed.scheme.equals(SCHEME, ignoreCase = true)) return null
            // panko://host/seg1/seg2 → [host, seg1, seg2]
            val segments = buildList {
                parsed.host?.let { add(it) }
                    ?: parsed.authority?.let { add(it) }
                parsed.rawPath.orEmpty().split('/').filter { it.isNotEmpty() }.forEach { add(decode(it)) }
            }.map { it.trim() }.filter { it.isNotEmpty() }
            val params = parseQuery(parsed.rawQuery)
            val head = segments.firstOrNull()?.lowercase() ?: return null
            val second = segments.getOrNull(1)
            return when (head) {
                // "plan_today" = shortcutId of the static shortcut (App Actions passes the id as {feature}).
                "plan", "today", "plan_today" -> PlanToday
                "shopping", "groceries", "compra" -> when (second?.lowercase()) {
                    "add" -> ShoppingAdd(params["item"]?.trim()?.takeIf { it.isNotEmpty() })
                    else -> Shopping
                }
                "recipes" -> when (second?.lowercase()) {
                    "search" -> Search(params["q"]?.trim()?.takeIf { it.isNotEmpty() })
                    else -> Recipes
                }
                "search" -> Search(params["q"]?.trim()?.takeIf { it.isNotEmpty() })
                "recipe" -> second?.let { Recipe(it) }
                "cook" -> Cook(second)
                "import" -> Import(params["url"]?.trim()?.takeIf { it.isNotEmpty() })
                "discover" -> Discover
                "settings" -> if (second == "account") Account else Settings
                "timer", "timers" -> NewTimer
                else -> null
            }
        }

        private fun decode(s: String) = runCatching { URLDecoder.decode(s.replace("+", "%2B"), "UTF-8") }.getOrDefault(s)

        /** In the query, `+` does mean a space (forms / Assistant). */
        private fun parseQuery(raw: String?): Map<String, String> =
            raw.orEmpty().split('&').filter { it.isNotEmpty() }.associate { pair ->
                val i = pair.indexOf('=')
                val k = if (i < 0) pair else pair.substring(0, i)
                val v = if (i < 0) "" else pair.substring(i + 1)
                val dec = { s: String -> runCatching { URLDecoder.decode(s, "UTF-8") }.getOrDefault(s) }
                dec(k) to dec(v)
            }
    }
}
