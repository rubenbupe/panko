package com.panko.core

/** Minimal HTML utilities: strip tags and decode entities. */
object Html {
    private val entity = Regex("&(#[0-9]+|#[xX][0-9a-fA-F]+|[a-zA-Z][a-zA-Z0-9]*);")
    private val tag = Regex("<[^>]+>")
    private val lineBreakTags = Regex("<\\s*(br\\s*/?|/p|/li|/div|/h[1-6])\\s*>", RegexOption.IGNORE_CASE)

    private val named: Map<String, String> = mapOf(
        "amp" to "&", "quot" to "\"", "apos" to "'", "lt" to "<", "gt" to ">", "nbsp" to " ",
        "aacute" to "á", "eacute" to "é", "iacute" to "í", "oacute" to "ó", "uacute" to "ú",
        "Aacute" to "Á", "Eacute" to "É", "Iacute" to "Í", "Oacute" to "Ó", "Uacute" to "Ú",
        "agrave" to "à", "egrave" to "è", "igrave" to "ì", "ograve" to "ò", "ugrave" to "ù",
        "acirc" to "â", "ecirc" to "ê", "icirc" to "î", "ocirc" to "ô", "ucirc" to "û",
        "auml" to "ä", "euml" to "ë", "iuml" to "ï", "ouml" to "ö", "uuml" to "ü", "Uuml" to "Ü",
        "ntilde" to "ñ", "Ntilde" to "Ñ", "ccedil" to "ç", "Ccedil" to "Ç", "szlig" to "ß",
        "iexcl" to "¡", "iquest" to "¿", "ordm" to "º", "ordf" to "ª", "deg" to "°",
        "frac12" to "½", "frac14" to "¼", "frac34" to "¾", "frac13" to "⅓", "frac23" to "⅔",
        "hellip" to "…", "mdash" to "—", "ndash" to "–", "rsquo" to "’", "lsquo" to "‘",
        "ldquo" to "“", "rdquo" to "”", "laquo" to "«", "raquo" to "»", "middot" to "·",
        "times" to "×", "copy" to "©", "reg" to "®", "trade" to "™", "euro" to "€", "bull" to "•",
    )

    fun decodeEntities(s: String): String = entity.replace(s) { m ->
        val body = m.groupValues[1]
        val decoded = when {
            body.startsWith("#x") || body.startsWith("#X") -> body.substring(2).toIntOrNull(16)?.let(::codePoint)
            body.startsWith("#") -> body.substring(1).toIntOrNull()?.let(::codePoint)
            else -> named[body]
        }
        decoded ?: m.value
    }

    private fun codePoint(cp: Int): String? = when {
        cp == 160 -> " "
        cp in 1..0x10FFFF -> String(Character.toChars(cp))
        else -> null
    }

    fun stripTags(s: String): String = s.replace(lineBreakTags, "\n").replace(tag, "")

    /** Single-line plain text: decoded entities, no tags, collapsed spaces. */
    fun toPlainText(s: String): String = TextUtils.collapseWhitespace(stripTags(decodeEntities(s)))

    /** Like [toPlainText] but keeping line breaks (returns non-empty lines). */
    fun toPlainLines(s: String): List<String> =
        stripTags(decodeEntities(s)).lines().map { TextUtils.collapseWhitespace(it) }.filter { it.isNotEmpty() }
}
