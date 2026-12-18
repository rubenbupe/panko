package com.panko.core

import kotlinx.serialization.Serializable
import java.net.URI

/**
 * Result of opening a Discover post: only those containing a schema.org recipe are shown.
 * Cached per link so the page isn't downloaded again.
 */
@Serializable
data class PostRecipeInfo(
    val isRecipe: Boolean,
    val title: String = "",
    val imageUrl: String? = null,
    val servings: Int = 0,
    val totalMinutes: Int = 0,
    val checkedAt: Long = 0,
    /** Consecutive network failures (retried up to [DiscoverClassifier.MAX_FAILURES]). */
    val failures: Int = 0,
    /** Blog icon announced in the page (`<link rel="apple-touch-icon"|"icon">`). */
    val iconUrl: String? = null,
)

object DiscoverClassifier {
    const val MAX_FAILURES = 3

    /** Post HTML → recipe (title, absolute image, servings, time) or `isRecipe = false`. */
    fun classify(html: String, url: String, now: Long = 0): PostRecipeInfo {
        val r = runCatching { RecipeImporter.parse(html, url) }.getOrNull()
            ?: return PostRecipeInfo(isRecipe = false, checkedAt = now)
        return PostRecipeInfo(
            isRecipe = true,
            title = r.title,
            imageUrl = r.imageUrl?.let { absolute(it, url) },
            servings = r.servings,
            totalMinutes = r.totalMinutes,
            checkedAt = now,
            iconUrl = iconUrl(html, url),
        )
    }

    private val linkTag = Regex("<link\\b[^>]*>", RegexOption.IGNORE_CASE)
    private fun attr(tag: String, name: String): String? =
        Regex("\\b$name\\s*=\\s*(?:\"([^\"]*)\"|'([^']*)'|([^\\s>]+))", RegexOption.IGNORE_CASE).find(tag)
            ?.groupValues?.drop(1)?.firstOrNull { it.isNotEmpty() }

    /**
     * Best icon declared in the HTML: apple-touch-icon (large PNG) or else the largest icon that isn't
     * an SVG (Coil doesn't decode SVG without an extra module).
     */
    fun iconUrl(html: String, pageUrl: String): String? {
        val head = html.substringBefore("</head>", html.take(200_000))
        data class Icon(val href: String, val rank: Int, val size: Int)
        val icons = linkTag.findAll(head).mapNotNull { m ->
            val rel = attr(m.value, "rel")?.lowercase() ?: return@mapNotNull null
            val href = attr(m.value, "href")?.let(Html::decodeEntities)?.trim()?.takeIf { it.isNotEmpty() } ?: return@mapNotNull null
            if (href.substringBefore('?').endsWith(".svg", true) || attr(m.value, "type")?.contains("svg") == true) return@mapNotNull null
            val rank = when {
                "apple-touch-icon" in rel -> 2
                rel.split(Regex("\\s+")).contains("icon") -> 1
                else -> return@mapNotNull null
            }
            val size = attr(m.value, "sizes")?.substringBefore('x')?.toIntOrNull() ?: 0
            Icon(href, rank, size)
        }.toList()
        val best = icons.maxWithOrNull(compareBy<Icon>({ it.rank }, { it.size })) ?: return null
        return absolute(best.href, pageUrl)
    }

    fun absolute(href: String, base: String): String =
        runCatching { URI(base).resolve(href.trim().replace(" ", "%20")).toString() }.getOrDefault(href)

    /** Blog favicon: https://<host>/favicon.ico (null if the URL has no host). */
    fun faviconUrl(pageUrl: String?): String? {
        val host = pageUrl?.let { runCatching { URI(it.trim()).host }.getOrNull() } ?: return null
        return "https://$host/favicon.ico"
    }

    /** Key to compare source URLs (without scheme, www., fragment, query or trailing slash). */
    fun urlKey(url: String?): String? {
        val u = url?.trim()?.takeIf { it.isNotEmpty() } ?: return null
        return u.substringBefore('#').substringBefore('?')
            .replace(Regex("^https?://", RegexOption.IGNORE_CASE), "")
            .removePrefix("www.").trimEnd('/').lowercase()
    }
}
