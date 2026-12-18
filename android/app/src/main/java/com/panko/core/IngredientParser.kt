package com.panko.core

data class ParsedIngredient(
    val quantity: Double?,
    val quantityMax: Double?,
    val unit: String?,
    val name: String,
    val isSection: Boolean,
    val original: String,
    /** Range [quantityStart, quantityEnd) of the quantity text in [original]. */
    val quantityStart: Int = 0,
    val quantityEnd: Int = 0,
    /** End of the unit token (including an attached '.') in [original]; = [quantityEnd] if there's no unit. */
    val unitEnd: Int = quantityEnd,
)

fun parseIngredient(line: String): ParsedIngredient = IngredientParser.parse(line)

object IngredientParser {
    val unicodeFractions: Map<Char, Double> = mapOf(
        '½' to 0.5, '⅓' to 1.0 / 3, '⅔' to 2.0 / 3, '¼' to 0.25, '¾' to 0.75,
        '⅛' to 0.125, '⅜' to 0.375, '⅝' to 0.625, '⅞' to 0.875, '⅕' to 0.2,
    )

    /**
     * Canonical unit for a token, or null: units.json symbols and every lexicon's unit aliases (folded), after the
     * case-sensitive aliases (`T` = tbsp, `t` = tsp).
     */
    fun canonicalUnit(token: String): String? {
        val lex = Lexicon.merged
        return lex.caseSensitiveUnitAliases[token] ?: lex.unitAliases[Lexicon.fold(token)]
    }

    fun parse(line: String): ParsedIngredient {
        val trimmed = line.trim()
        if (trimmed.isEmpty()) return ParsedIngredient(null, null, null, "", false, line)
        if (RecipeText.isSection(trimmed)) {
            return ParsedIngredient(null, null, null, RecipeText.sectionName(trimmed), true, line)
        }
        val start = skipWs(line, 0)
        val qty = readQuantity(line, start)
            ?: return ParsedIngredient(null, null, null, cleanName(trimmed), false, line)

        var i = qty.end
        var unit: String? = null
        var unitEnd = qty.end
        val tokStart = skipWs(line, i)
        val tokEnd = readLetters(line, tokStart)
        if (tokEnd > tokStart) {
            val canonical = canonicalUnit(line.substring(tokStart, tokEnd))
            if (canonical != null) {
                unit = canonical
                i = tokEnd
                if (i < line.length && line[i] == '.') i++
                unitEnd = i
                val wStart = skipWs(line, i)
                val wEnd = readLetters(line, wStart)
                if (wEnd > wStart && wEnd < line.length && line[wEnd].isWhitespace()) {
                    if (Lexicon.fold(line.substring(wStart, wEnd)) in Lexicon.merged.ofWords) i = wEnd
                }
            }
        }
        return ParsedIngredient(
            quantity = qty.value,
            quantityMax = qty.max,
            unit = unit,
            name = cleanName(line.substring(i)),
            isSection = false,
            original = line,
            quantityStart = qty.start,
            quantityEnd = qty.end,
            unitEnd = unitEnd,
        )
    }

    private data class QuantityMatch(val value: Double, val max: Double?, val start: Int, val end: Int)

    private fun readQuantity(s: String, start: Int): QuantityMatch? {
        val first = readNumber(s, start)
        if (first == null) {
            // "una cebolla", "a pinch of salt"
            val wEnd = readLetters(s, start)
            if (wEnd > start && Lexicon.fold(s.substring(start, wEnd)) in Lexicon.merged.articles) {
                val next = skipWs(s, wEnd)
                if (next > wEnd && next < s.length) return QuantityMatch(1.0, null, start, wEnd)
            }
            return null
        }
        var end = first.second
        var max: Double? = null
        val i = skipWs(s, end)
        if (i < s.length) {
            var sepEnd = -1
            if (s[i] == '-' || s[i] == '–' || s[i] == '—') {
                sepEnd = i + 1
            } else {
                val w = readLetters(s, i)
                val word = Lexicon.fold(s.substring(i, w))
                if (word in Lexicon.merged.rangeWords && w < s.length && s[w].isWhitespace()) sepEnd = w
            }
            if (sepEnd > 0) {
                val second = readNumber(s, skipWs(s, sepEnd))
                if (second != null) {
                    max = second.first
                    end = second.second
                }
            }
        }
        return QuantityMatch(first.first, max, start, end)
    }

    /** Number at [start]: integer, decimal (.,), fraction a/b, mixed "1 1/2", unicode "½", attached "1½". */
    private fun readNumber(s: String, start: Int): Pair<Double, Int>? {
        if (start >= s.length) return null
        val c = s[start]
        unicodeFractions[c]?.let { return it to start + 1 }
        if (!c.isAsciiDigit()) return null
        val j = readDigits(s, start)
        val intPart = s.substring(start, j)
        // Decimal
        if (j + 1 < s.length && (s[j] == '.' || s[j] == ',') && s[j + 1].isAsciiDigit()) {
            val k = readDigits(s, j + 1)
            return (intPart + "." + s.substring(j + 1, k)).toDouble() to k
        }
        // Fraction a/b
        if (j + 1 < s.length && s[j] == '/' && s[j + 1].isAsciiDigit()) {
            val k = readDigits(s, j + 1)
            val den = s.substring(j + 1, k).toDouble()
            return if (den == 0.0) intPart.toDouble() to j else intPart.toDouble() / den to k
        }
        val whole = intPart.toDouble()
        // Attached unicode fraction: 1½
        if (j < s.length) unicodeFractions[s[j]]?.let { return whole + it to j + 1 }
        // Mixed: "1 1/2" or "1 ½"
        var k = j
        while (k < s.length && s[k] == ' ') k++
        if (k > j && k < s.length) {
            unicodeFractions[s[k]]?.let { return whole + it to k + 1 }
            val m = readDigits(s, k)
            if (m > k && m + 1 < s.length && s[m] == '/' && s[m + 1].isAsciiDigit()) {
                val n = readDigits(s, m + 1)
                val num = s.substring(k, m).toDouble()
                val den = s.substring(m + 1, n).toDouble()
                if (den != 0.0 && num < den) return whole + num / den to n
            }
        }
        return whole to j
    }

    private fun Char.isAsciiDigit() = this in '0'..'9'

    private fun readDigits(s: String, start: Int): Int {
        var i = start
        while (i < s.length && s[i].isAsciiDigit()) i++
        return i
    }

    private fun readLetters(s: String, start: Int): Int {
        var i = start
        while (i < s.length && s[i].isLetter()) i++
        return i
    }

    private fun skipWs(s: String, start: Int): Int {
        var i = start
        while (i < s.length && s[i].isWhitespace()) i++
        return i
    }

    private fun cleanName(s: String): String =
        TextUtils.collapseWhitespace(s).trimStart(',', ' ').trim()
}
