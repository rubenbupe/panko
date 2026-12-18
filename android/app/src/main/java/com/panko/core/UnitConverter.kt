package com.panko.core

/** Unit system for displaying ingredients. */
enum class UnitSystem { ORIGINAL, METRIC, IMPERIAL }

fun convert(line: String, system: UnitSystem): String = UnitConverter.convert(line, system)

/**
 * Unit conversion (docs/SPEC.md → Unit conversion, fixture conversion.json) with the rules of shared/data/units.json
 * `conversions`. Tablespoons/teaspoons and non-measurable units are kept.
 */
object UnitConverter {
    data class Converted(val quantity: Double, val max: Double?, val unit: String)

    /**
     * Converts an (already scaled) quantity. null = not convertible or already in the target system. The first
     * candidate whose `min`/`below` holds for the converted value wins; a range's maximum uses the same candidate.
     */
    fun convertValue(quantity: Double, max: Double?, unit: String?, system: UnitSystem): Converted? {
        if (unit == null) return null
        val rules = when (system) {
            UnitSystem.METRIC -> Lexicon.units.conversions.metric
            UnitSystem.IMPERIAL -> Lexicon.units.conversions.imperial
            UnitSystem.ORIGINAL -> return null
        }
        val candidates = rules[unit] ?: return null
        for (c in candidates) {
            val v = c.apply(quantity)
            if ((c.min == null || v >= c.min) && (c.below == null || v < c.below)) {
                return Converted(v, max?.let(c::apply), c.unit)
            }
        }
        return null
    }

    fun convert(line: String, system: UnitSystem): String = IngredientFormatter.format(line, 1.0, system).text

    /** "<quantity>[–<max>] <unit>" with the unit in the app language. */
    fun quantityText(c: Converted, decimals: Boolean = false): String {
        val q = Scaling.formatQuantity(c.quantity, c.unit, decimals) +
            (c.max?.let { "–" + Scaling.formatQuantity(it, c.unit, decimals) } ?: "")
        return "$q ${displayUnit(c.unit, c.max ?: c.quantity)}"
    }

    /**
     * Canonical unit → its name in [lang] (default: the display language) from the lexicon, in the CLDR plural form
     * of [quantity] ("1 taza", "½ taza", "2 tazas"); units without a name (g, kg, ml, l, oz, lb) as their id.
     */
    fun displayUnit(unit: String?, quantity: Double?, lang: String = Lexicon.displayLanguage()): String {
        if (unit == null) return ""
        return Lexicon.unitDisplayName(unit, quantity, lang) ?: unit
    }
}

/**
 * Ingredient line ready to display: scaled and converted, split into
 * [lead] + [emphasis] (quantity + unit, in the accent color) + [rest].
 */
data class IngredientParts(val lead: String, val emphasis: String?, val rest: String, val metric: String? = null) {
    /** Full text; [metric] (metric equivalent in Original mode) is not included. */
    val text: String get() = lead + (emphasis ?: "") + rest
}

object IngredientFormatter {
    /**
     * @param metricHint in [UnitSystem.ORIGINAL] mode, computes into [IngredientParts.metric] the metric equivalent
     *   of convertible imperial units (cup, oz, lb), e.g. "2 ¾ cups flour" → "660 ml".
     * @param format Settings → Ingredient format (decimals, parenthesized notes). Defaults to the usual output.
     */
    fun format(
        line: String,
        factor: Double,
        system: UnitSystem,
        metricHint: Boolean = false,
        format: IngredientFormat = IngredientFormat.Default,
    ): IngredientParts {
        val parts = formatRaw(line, factor, system, metricHint, format.decimals)
        if (format.showNotes || IngredientParser.parse(line).isSection) return parts
        return parts.copy(lead = IngredientFormat.stripNotes(parts.lead), rest = IngredientFormat.stripNotes(parts.rest).trimEnd())
    }

    private fun formatRaw(line: String, factor: Double, system: UnitSystem, metricHint: Boolean, decimals: Boolean): IngredientParts {
        val p = IngredientParser.parse(line)
        val q = p.quantity
        if (p.isSection || q == null) return IngredientParts("", null, line.trim())
        if (system != UnitSystem.ORIGINAL) {
            val c = UnitConverter.convertValue(q * factor, p.quantityMax?.times(factor), p.unit, system)
            if (c != null) {
                return IngredientParts("", UnitConverter.quantityText(c, decimals), if (p.name.isEmpty()) "" else " ${p.name}")
            }
        }
        val scaled = Scaling.scaleParts(line, factor, decimals)
        val unitText = line.substring(p.quantityEnd, p.unitEnd)
        val rest = line.substring(p.unitEnd)
        val metric = if (metricHint && system == UnitSystem.ORIGINAL) {
            UnitConverter.convertValue(q * factor, p.quantityMax?.times(factor), p.unit, UnitSystem.METRIC)
                ?.let { UnitConverter.quantityText(it, decimals) }
        } else {
            null
        }
        return IngredientParts(scaled.prefix.trimStart(), (scaled.quantity ?: "") + unitText, rest.trimEnd(), metric)
    }
}
