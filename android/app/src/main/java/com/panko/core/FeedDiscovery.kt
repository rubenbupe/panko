package com.panko.core

import java.net.URI

/** Discovers RSS/Atom feeds announced in an HTML page (`<link rel="alternate" type="application/rss+xml">`). */
object FeedDiscovery {
    private val linkTag = Regex("<link\\b[^>]*>", RegexOption.IGNORE_CASE)
    private fun attr(tag: String, name: String): String? =
        Regex("\\b$name\\s*=\\s*(?:\"([^\"]*)\"|'([^']*)'|([^\\s>]+))", RegexOption.IGNORE_CASE).find(tag)?.let { m ->
            m.groupValues.drop(1).firstOrNull { it.isNotEmpty() }
        }

    /** Does it look like feed XML (and not HTML)? */
    fun looksLikeFeed(text: String): Boolean {
        val head = text.trimStart('\uFEFF', ' ', '\n', '\r', '\t').take(2048).lowercase()
        if (head.startsWith("<!doctype html") || head.startsWith("<html")) return false
        return "<rss" in head || "<feed" in head || "<rdf:rdf" in head
    }

    /** Absolute URLs of the announced feeds, RSS/Atom first in page order. */
    fun findFeedLinks(html: String, baseUrl: String): List<String> =
        linkTag.findAll(html).mapNotNull { m ->
            val tag = m.value
            val rel = attr(tag, "rel")?.lowercase()?.split(Regex("\\s+")) ?: return@mapNotNull null
            if ("alternate" !in rel) return@mapNotNull null
            val type = attr(tag, "type")?.lowercase() ?: return@mapNotNull null
            if (type != "application/rss+xml" && type != "application/atom+xml") return@mapNotNull null
            val href = attr(tag, "href")?.let(Html::decodeEntities)?.trim()?.takeIf { it.isNotEmpty() } ?: return@mapNotNull null
            // WordPress comment feeds at the end.
            val comments = "comments" in href.lowercase()
            (runCatching { URI(baseUrl).resolve(href).toString() }.getOrNull() ?: href) to comments
        }.sortedBy { it.second }.map { it.first }.distinct().toList()

    /** Normalizes what the user types ("directoalpaladar.com" → "https://directoalpaladar.com"). */
    fun normalizeInput(input: String): String {
        val t = input.trim()
        return if (t.startsWith("http://", true) || t.startsWith("https://", true)) t else "https://$t"
    }

    /**
     * Common paths to try when the page doesn't announce its feed (many WordPress sites remove the `<link>`
     * but still serve /feed/). Absolute URLs at the site root, excluding [exclude].
     */
    fun fallbackCandidates(pageUrl: String, exclude: Collection<String> = emptyList()): List<String> {
        val root = runCatching { URI(pageUrl).resolve("/").toString() }.getOrNull() ?: return emptyList()
        return listOf("feed/", "rss/", "index.xml", "feed.xml", "rss.xml", "atom.xml")
            .map { root + it }
            .filter { c -> exclude.none { it.trimEnd('/').equals(c.trimEnd('/'), ignoreCase = true) } }
    }
}
