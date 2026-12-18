package com.panko.core

import com.panko.app.R
import org.w3c.dom.Element
import org.w3c.dom.Node
import org.xml.sax.InputSource
import java.io.StringReader
import java.time.Instant
import java.time.OffsetDateTime
import java.time.ZonedDateTime
import java.time.format.DateTimeFormatter
import java.util.Locale
import javax.xml.parsers.DocumentBuilderFactory

data class FeedItem(
    val id: String,
    val title: String,
    val link: String?,
    val imageUrl: String?,
    /** Epoch ms or null. */
    val publishedAt: Long?,
)

data class ParsedFeed(val title: String, val siteUrl: String?, val items: List<FeedItem>)

class FeedParseException(message: String) : Exception(message)

/**
 * RSS 2.0 / Atom → [ParsedFeed] (docs/SPEC.md → RSS/Atom feeds; fixtures feed-*.xml + feeds.expected.json).
 * Uses DOM (javax.xml) so it works the same in JVM tests and on device.
 */
object FeedParser {
    private const val MRSS = "http://search.yahoo.com/mrss/"
    private const val CONTENT = "http://purl.org/rss/1.0/modules/content/"
    private const val DC = "http://purl.org/dc/elements/1.1/"
    private val imgRegex = Regex("<img\\b[^>]*?\\bsrc\\s*=\\s*[\"']([^\"']+)[\"']", RegexOption.IGNORE_CASE)

    fun parse(xml: String): ParsedFeed {
        val factory = DocumentBuilderFactory.newInstance().apply {
            isNamespaceAware = true
            isCoalescing = true
            isIgnoringComments = true
            runCatching { setFeature("http://apache.org/xml/features/disallow-doctype-decl", true) }
            runCatching { setFeature("http://xml.org/sax/features/external-general-entities", false) }
            runCatching { setFeature("http://xml.org/sax/features/external-parameter-entities", false) }
        }
        val trimmed = xml.trimStart('\uFEFF', ' ', '\n', '\r', '\t')
        fun parseDoc(text: String) = factory.newDocumentBuilder().parse(InputSource(StringReader(text)))
        val doc = try {
            parseDoc(trimmed)
        } catch (e: Exception) {
            // Real feeds with broken XML (e.g. WordPress emitting width=""1199""): common errors are repaired.
            runCatching { parseDoc(repair(trimmed)) }.getOrNull() ?: throw FeedParseException(CoreText.str(R.string.core_feed_invalid_xml, "El feed no es XML válido"))
        }
        val root = doc.documentElement ?: throw FeedParseException(CoreText.str(R.string.core_feed_empty, "Feed vacío"))
        return when (root.name()) {
            "rss", "RDF" -> parseRss(root)
            "feed" -> parseAtom(root)
            else -> throw FeedParseException(CoreText.str(R.string.core_feed_not_rss, "No es un feed RSS o Atom"))
        }
    }

    private val doubledQuotes = Regex("=\"\"([^\"\\s>]+)\"\"?")
    private val invalidXmlChars = Regex("[\\x00-\\x08\\x0B\\x0C\\x0E-\\x1F]")
    private val bareAmpersand = Regex("&(?!(?:[a-zA-Z][a-zA-Z0-9]*|#[0-9]+|#x[0-9a-fA-F]+);)")

    /** Conservative fixes for almost-valid XML: duplicated quotes, control characters, stray `&`. */
    internal fun repair(xml: String): String =
        declareMissingPrefixes(
            xml.replace(doubledQuotes) { "=\"${it.groupValues[1]}\"" }
                .replace(invalidXmlChars, "")
                .replace(bareAmpersand, "&amp;"),
        )

    private val usedPrefix = Regex("<([A-Za-z][\\w.-]*):[A-Za-z]")
    private val rootTag = Regex("<(rss|feed|rdf:RDF)\\b", RegexOption.IGNORE_CASE)
    private val knownNamespaces = mapOf("media" to MRSS, "content" to CONTENT, "dc" to DC, "atom" to "http://www.w3.org/2005/Atom")

    /** Prefixes used (e.g. `media:`) but not declared in the feed: they get declared on the root. */
    private fun declareMissingPrefixes(xml: String): String {
        val missing = usedPrefix.findAll(xml).map { it.groupValues[1] }.toSet()
            .filter { it != "xml" && "xmlns:$it=" !in xml }
        if (missing.isEmpty()) return xml
        val root = rootTag.find(xml) ?: return xml
        val decls = missing.joinToString("") { " xmlns:$it=\"${knownNamespaces[it] ?: "urn:panko:undeclared:$it"}\"" }
        return xml.substring(0, root.range.last + 1) + decls + xml.substring(root.range.last + 1)
    }

    // ---------- RSS ----------

    private fun parseRss(root: Element): ParsedFeed {
        val channel = root.child("channel") ?: root
        val title = channel.child("title")?.text()?.let(Html::toPlainText).orEmpty()
        val siteUrl = channel.children("link").firstOrNull { it.namespaceURI.isNullOrEmpty() }?.text()?.trim()
            ?.takeIf { it.isNotEmpty() }
            // RSS 2.0: item inside channel; RSS 1.0 (RDF): items are siblings of channel.
        val items = (channel.children("item") + if (channel !== root) root.children("item") else emptyList())
            .mapNotNull(::rssItem)
        return ParsedFeed(title, siteUrl, items)
    }

    private fun rssItem(item: Element): FeedItem? {
        val link = item.children("link").firstOrNull { it.namespaceURI.isNullOrEmpty() }?.text()?.trim()
            ?.takeIf { it.isNotEmpty() }
        val guid = item.child("guid")?.text()?.trim()?.takeIf { it.isNotEmpty() }
        val id = guid ?: link ?: return null
        val title = item.child("title")?.text()?.let(Html::toPlainText).orEmpty()
        val published = (item.child("pubDate")?.text() ?: item.child("date", DC)?.text())?.let(::parseDate)
        return FeedItem(id, title, link, rssImage(item), published)
    }

    private fun rssImage(item: Element): String? {
        val mediaContents = item.descendants("content", MRSS)
        mediaContents.firstOrNull { c ->
            val medium = c.getAttribute("medium")
            val type = c.getAttribute("type")
            // medium="image/webp" (wrong but common in WordPress) also counts as an image.
            (medium.isEmpty() || medium.startsWith("image")) && (type.isEmpty() || type.startsWith("image/") || medium.startsWith("image")) &&
                c.getAttribute("url").isNotBlank()
        }?.let { return it.getAttribute("url").trim() }
        item.descendants("thumbnail", MRSS).firstOrNull { it.getAttribute("url").isNotBlank() }
            ?.let { return it.getAttribute("url").trim() }
        item.children("enclosure").firstOrNull { it.getAttribute("type").startsWith("image/") && it.getAttribute("url").isNotBlank() }
            ?.let { return it.getAttribute("url").trim() }
        val html = listOfNotNull(item.child("encoded", CONTENT)?.text(), item.child("description")?.text())
        return html.firstNotNullOfOrNull(::firstImg)
    }

    // ---------- Atom ----------

    private fun parseAtom(root: Element): ParsedFeed {
        val title = root.child("title")?.text()?.let(Html::toPlainText).orEmpty()
        val items = root.children("entry").mapNotNull(::atomEntry)
        return ParsedFeed(title, alternateLink(root), items)
    }

    private fun alternateLink(parent: Element): String? =
        parent.children("link").firstOrNull { l ->
            val rel = l.getAttribute("rel")
            (rel.isEmpty() || rel == "alternate") && l.getAttribute("href").isNotBlank()
        }?.getAttribute("href")?.trim()

    private fun atomEntry(entry: Element): FeedItem? {
        val link = alternateLink(entry)
        val id = entry.child("id")?.text()?.trim()?.takeIf { it.isNotEmpty() } ?: link ?: return null
        val title = entry.child("title")?.text()?.let(Html::toPlainText).orEmpty()
        val published = (entry.child("published")?.text() ?: entry.child("updated")?.text())?.let(::parseDate)
        return FeedItem(id, title, link, atomImage(entry), published)
    }

    private fun atomImage(entry: Element): String? {
        entry.descendants("thumbnail", MRSS).firstOrNull { it.getAttribute("url").isNotBlank() }
            ?.let { return it.getAttribute("url").trim() }
        entry.descendants("content", MRSS).firstOrNull { it.getAttribute("url").isNotBlank() }
            ?.let { return it.getAttribute("url").trim() }
        for (name in listOf("content", "summary")) {
            val el = entry.child(name) ?: continue
            // type="xhtml": the HTML comes as elements; type="html": as escaped text.
            el.descendantsAnyNs("img").firstOrNull { it.getAttribute("src").isNotBlank() }
                ?.let { return Html.decodeEntities(it.getAttribute("src").trim()) }
            firstImg(el.text())?.let { return it }
        }
        return null
    }

    // ---------- Utilidades ----------

    private fun firstImg(html: String): String? =
        imgRegex.find(html)?.groupValues?.get(1)?.let { Html.decodeEntities(it).trim() }?.takeIf { it.isNotEmpty() }

    private val rfc822Fallback = DateTimeFormatter.ofPattern("d MMM yyyy HH:mm[:ss] [Z][zzz]", Locale.ENGLISH)

    /** RFC 822 (RSS) or ISO 8601 (Atom) → epoch ms; null if it can't be parsed. */
    fun parseDate(raw: String): Long? {
        val s = raw.trim().replace(Regex("\\s+"), " ")
        if (s.isEmpty()) return null
        runCatching { return ZonedDateTime.parse(s, DateTimeFormatter.RFC_1123_DATE_TIME).toInstant().toEpochMilli() }
        runCatching { return OffsetDateTime.parse(s).toInstant().toEpochMilli() }
        runCatching { return Instant.parse(s).toEpochMilli() }
        // Without a weekday (or with an inconsistent one) and zones like "EST".
        val noDay = s.substringAfter(", ", s)
        runCatching { return ZonedDateTime.parse(noDay, rfc822Fallback).toInstant().toEpochMilli() }
        return null
    }

    private fun Node.name(): String = localName ?: nodeName.substringAfter(':')

    private fun Element.text(): String = textContent ?: ""

    private fun Element.children(name: String, ns: String? = null): List<Element> {
        val out = mutableListOf<Element>()
        val list = childNodes
        for (i in 0 until list.length) {
            val n = list.item(i)
            if (n is Element && n.name() == name && (ns == null || n.namespaceURI == ns)) out += n
        }
        return out
    }

    private fun Element.child(name: String, ns: String? = null): Element? = children(name, ns).firstOrNull()

    private fun Element.descendants(name: String, ns: String): List<Element> {
        val list = getElementsByTagNameNS(ns, name)
        return (0 until list.length).mapNotNull { list.item(it) as? Element }
    }

    private fun Element.descendantsAnyNs(name: String): List<Element> {
        val list = getElementsByTagNameNS("*", name)
        return (0 until list.length).mapNotNull { list.item(it) as? Element }
    }
}
