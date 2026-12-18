package com.panko.core

import java.math.BigDecimal
import java.math.RoundingMode
import java.util.Locale
import kotlin.math.abs
import kotlin.math.floor

fun formatQuantity(q: Double, unit: String?, decimals: Boolean = false): String = Scaling.formatQuantity(q, unit, decimals)

fun scaled(line: String, factor: Double): String = Scaling.scaleLine(line, factor)

object Scaling {
    /** factor = chosen / original (1 if either is 0 or unknown). */
    fun factor(chosenServings: Int, originalServings: Int): Double =
        if (originalServings <= 0 || chosenServings <= 0) 1.0
        else chosenServings.toDouble() / originalServings

    /** Scaled line split into parts: [prefix][quantity][rest]. quantity null = no quantity. */
    data class ScaledLine(val prefix: String, val quantity: String?, val rest: String) {
        val text: String get() = prefix + (quantity ?: "") + rest
    }

    /** Fractions written in the original text ("1/2", "½"): rewritten in decimals mode. */
    private val fractionChars = Regex("[/¼½¾⅓⅔⅛⅜⅝⅞⅕⅖⅗⅘⅙⅚]")

    /** @param decimals quantities as decimals ("0,5") instead of fractions ("½"). */
    fun scaleParts(line: String, factor: Double, decimals: Boolean = false): ScaledLine {
        val p = IngredientParser.parse(line)
        val q = p.quantity
        if (p.isSection || q == null) return ScaledLine("", null, line)
        val prefix = line.substring(0, p.quantityStart)
        val rest = line.substring(p.quantityEnd)
        val original = line.substring(p.quantityStart, p.quantityEnd)
        if (factor == 1.0 && (!decimals || !fractionChars.containsMatchIn(original))) return ScaledLine(prefix, original, rest)
        val max = p.quantityMax
        val text = formatQuantity(q * factor, p.unit, decimals) +
            (if (max != null) "–" + formatQuantity(max * factor, p.unit, decimals) else "")
        return ScaledLine(prefix, text, rest)
    }

    fun scaleLine(line: String, factor: Double, decimals: Boolean = false): String = scaleParts(line, factor, decimals).text

    /**
     * Formats a quantity for its canonical unit (SPEC.md "Scaling and formatting"): units with a decimal `format` in
     * shared/data/units.json (g, ml, kg, l) as decimals, the rest as fractions (or two decimals with [decimals]).
     * The decimal separator is that of [locale] (default: the display locale).
     */
    fun formatQuantity(q: Double, unit: String?, decimals: Boolean = false, locale: Locale = Lexicon.displayLocale()): String {
        if (!q.isFinite()) return ""
        val format = unit?.let { Lexicon.units.units[it]?.format }
        if (format != null) {
            val wholeFrom = format.wholeFrom
            if (wholeFrom != null && q >= wholeFrom) return decimal(q, 0, locale)
            return decimal(q, format.maxFractionDigits, locale)
        }
        return (if (decimals) null else prettyFraction(q)) ?: decimal(q, 2, locale)
    }

    private fun decimal(q: Double, places: Int, locale: Locale): String {
        val bd = BigDecimal.valueOf(q).setScale(places, RoundingMode.HALF_UP)
        if (bd.signum() == 0) return "0"
        return bd.stripTrailingZeros().toPlainString().replace('.', Lexicon.decimalSeparator(locale))
    }

    private val fractions = listOf(
        0.0 to "", 0.25 to "¼", 1.0 / 3 to "⅓", 0.5 to "½", 2.0 / 3 to "⅔", 0.75 to "¾", 1.0 to "",
    )

    /** "1½", "¾", "2⅓", "3"; null if it's not within ±0.05 of a nice fraction. */
    private fun prettyFraction(q: Double): String? {
        if (q <= 0) return null
        val whole = floor(q)
        val frac = q - whole
        var best: Pair<Double, String>? = null
        var bestDiff = Double.MAX_VALUE
        for (f in fractions) {
            val d = abs(frac - f.first)
            if (d <= 0.05 + 1e-9 && d < bestDiff) {
                best = f
                bestDiff = d
            }
        }
        val chosen = best ?: return null
        val w = whole.toLong() + if (chosen.first == 1.0) 1 else 0
        return when {
            chosen.second.isEmpty() -> if (w == 0L) null else w.toString()
            w == 0L -> chosen.second
            else -> "$w${chosen.second}"
        }
    }

    /** Label to display a canonical unit in the app language (shopping list). */
    fun unitLabel(unit: String?, quantity: Double?): String = UnitConverter.displayUnit(unit, quantity)
}
