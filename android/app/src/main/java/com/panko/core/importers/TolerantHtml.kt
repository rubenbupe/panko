package com.panko.core.importers

import com.panko.core.Html

/**
 * Tolerant HTML reader (docs/IMPORTERS.md §7): unquoted attributes, unclosed `<meta>`, `itemprop=photo0/>`,
 * mismatched closing tags. Builds a minimal tree, enough to read microdata by `itemprop`.
 */
object TolerantHtml {
    sealed class Node

    class Text(val text: String) : Node()

    class Element(val tag: String, val attrs: Map<String, String>, val parent: Element?) : Node() {
        val children = mutableListOf<Node>()

        fun attr(name: String): String? = attrs[name]

        fun hasClass(token: String): Boolean = attrs["class"]?.split(Regex("\\s+"))?.any { it == token } == true

        fun classContains(part: String): Boolean = attrs["class"]?.contains(part) == true

        /** Descendants in document order. */
        fun descendants(): Sequence<Element> = sequence {
            for (c in children) if (c is Element) {
                yield(c)
                yieldAll(c.descendants())
            }
        }

        /** Text of the descendants (decoded entities; `<br>` → space). */
        fun text(): String {
            val sb = StringBuilder()
            appendText(sb)
            return sb.toString()
        }

        internal fun appendText(sb: StringBuilder) {
            for (c in children) when (c) {
                is Text -> sb.append(c.text)
                is Element -> if (c.tag == "br") sb.append(' ') else if (c.tag != "script" && c.tag != "style") c.appendText(sb)
            }
        }
    }

    private val voidTags = setOf(
        "area", "base", "br", "col", "embed", "hr", "img", "input", "link", "meta", "param", "source", "track", "wbr",
    )
    private val rawText = setOf("script", "style", "textarea", "title")

    fun parse(html: String): Element {
        val root = Element("#root", emptyMap(), null)
        var current = root
        var i = 0
        val n = html.length
        val text = StringBuilder()

        fun flushText() {
            if (text.isNotEmpty()) {
                current.children += Text(Html.decodeEntities(text.toString()))
                text.clear()
            }
        }

        while (i < n) {
            val c = html[i]
            if (c != '<') {
                text.append(c)
                i++
                continue
            }
            // Comentario / doctype
            if (html.startsWith("<!--", i)) {
                flushText()
                val end = html.indexOf("-->", i + 4)
                i = if (end < 0) n else end + 3
                continue
            }
            if (html.startsWith("<!", i) || html.startsWith("<?", i)) {
                flushText()
                val end = html.indexOf('>', i)
                i = if (end < 0) n else end + 1
                continue
            }
            // Cierre
            if (i + 1 < n && html[i + 1] == '/') {
                val end = html.indexOf('>', i)
                if (end < 0) {
                    text.append(html, i, n)
                    break
                }
                flushText()
                val name = html.substring(i + 2, end).trim().lowercase().takeWhile { !it.isWhitespace() }
                // Closes the nearest open element with that name (if any); otherwise it's ignored.
                var e: Element? = current
                while (e != null && e.tag != name) e = e.parent
                if (e != null && e !== root) current = e.parent ?: root
                i = end + 1
                continue
            }
            if (i + 1 >= n || !html[i + 1].isLetter()) {
                text.append(c)
                i++
                continue
            }
            flushText()
            // Apertura: nombre
            var j = i + 1
            while (j < n && !html[j].isWhitespace() && html[j] != '>' && html[j] != '/') j++
            val tag = html.substring(i + 1, j).lowercase()
            val attrs = LinkedHashMap<String, String>()
            var selfClosing = false
            // Atributos
            while (j < n) {
                while (j < n && html[j].isWhitespace()) j++
                if (j >= n) break
                if (html[j] == '>') {
                    j++
                    break
                }
                if (html[j] == '/') {
                    if (j + 1 < n && html[j + 1] == '>') {
                        selfClosing = true
                        j += 2
                        break
                    }
                    j++
                    continue
                }
                val ns = j
                while (j < n && !html[j].isWhitespace() && html[j] != '=' && html[j] != '>' &&
                    !(html[j] == '/' && j + 1 < n && html[j + 1] == '>')
                ) j++
                val attrName = html.substring(ns, j).lowercase()
                while (j < n && html[j].isWhitespace()) j++
                var value = ""
                if (j < n && html[j] == '=') {
                    j++
                    while (j < n && html[j].isWhitespace()) j++
                    if (j < n && (html[j] == '"' || html[j] == '\'')) {
                        val q = html[j]
                        val end = html.indexOf(q, j + 1).let { if (it < 0) n else it }
                        value = html.substring(j + 1, end)
                        j = minOf(end + 1, n)
                    } else {
                        val vs = j
                        while (j < n && !html[j].isWhitespace() && html[j] != '>') j++
                        value = html.substring(vs, j)
                        // `itemprop=photo0/>`: the trailing slash closes the tag, it's not part of the value.
                        if (value.endsWith("/") && j < n && html[j] == '>') {
                            value = value.dropLast(1)
                            selfClosing = true
                        }
                    }
                }
                if (attrName.isNotEmpty() && attrName !in attrs) attrs[attrName] = Html.decodeEntities(value)
            }
            i = j
            // <p> implicitly closed by another <p>
            if (tag == "p" && current.tag == "p") current = current.parent ?: root
            val el = Element(tag, attrs, current)
            current.children += el
            if (tag in voidTags || selfClosing) continue
            if (tag in rawText) {
                val close = Regex("</\\s*$tag\\s*>", RegexOption.IGNORE_CASE).find(html, i)
                val end = close?.range?.first ?: n
                val raw = html.substring(i, end)
                el.children += Text(if (tag == "script" || tag == "style") raw else Html.decodeEntities(raw))
                i = close?.range?.last?.plus(1) ?: n
                continue
            }
            current = el
        }
        flushText()
        return root
    }
}
