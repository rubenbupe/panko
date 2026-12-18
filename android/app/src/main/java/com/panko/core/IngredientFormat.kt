package com.panko.core

/**
 * Settings → Ingredient format. The defaults reproduce the previous output exactly
 * (nice fractions when scaling, bold quantity and visible parenthesized notes).
 *
 * @param decimals scaled or converted quantities as decimals ("0,5") instead of fractions ("½"); also
 *   rewrites fractions in the original text ("1/2", "½") as decimals.
 * @param boldQuantity quantity + unit in bold (only affects rendering; the text doesn't change).
 * @param showNotes show the ingredient's parenthesized clarifications ("(opcional)", "(unos 200 g)").
 */
data class IngredientFormat(
    val decimals: Boolean = false,
    val boldQuantity: Boolean = true,
    val showNotes: Boolean = true,
) {
    companion object {
        val Default = IngredientFormat()

        private val parenthesized = Regex("\\s*\\([^)]*\\)")

        /** Removes parenthesized notes and extra spaces: "harina (de trigo) tamizada" → "harina tamizada". */
        fun stripNotes(text: String): String =
            text.replace(parenthesized, "").replace(Regex(" {2,}"), " ").replace(Regex(" ([,;.])"), "$1")
    }
}

/**
 * Bottom bar tabs: order and visibility, stored as text ("recipes,plan,-shopping,discover,settings";
 * "-" = hidden). Recipes is never hidden; unknown keys are ignored and missing ones are appended at the end
 * (visible), so a new tab shows up without losing the configuration.
 */
object TabLayout {
    const val RECIPES = "recipes"
    const val PLAN = "plan"
    const val SHOPPING = "shopping"
    const val DISCOVER = "discover"
    const val SEARCH = "search"
    val defaultOrder = listOf(RECIPES, PLAN, SHOPPING, DISCOVER, SEARCH)

    data class Entry(val key: String, val visible: Boolean)

    fun parse(raw: String): List<Entry> {
        val seen = LinkedHashMap<String, Boolean>()
        raw.split(',').map { it.trim() }.filter { it.isNotEmpty() }.forEach { token ->
            val hidden = token.startsWith("-")
            val key = token.removePrefix("-")
            if (key in defaultOrder && key !in seen) seen[key] = !hidden || key == RECIPES
        }
        defaultOrder.forEach { if (it !in seen) seen[it] = true }
        return seen.map { (k, v) -> Entry(k, v) }
    }

    fun serialize(entries: List<Entry>): String =
        entries.joinToString(",") { if (it.visible || it.key == RECIPES) it.key else "-${it.key}" }

    /** Visible keys, in order. */
    fun visible(raw: String): List<String> = parse(raw).filter { it.visible }.map { it.key }
}
