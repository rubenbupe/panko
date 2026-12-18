package com.panko.core

import org.junit.Assert.assertEquals
import org.junit.Test

/** Settings → Ingredient format and Settings → Tabs. */
class IngredientFormatTest {
    private fun text(line: String, factor: Double = 1.0, format: IngredientFormat = IngredientFormat.Default, system: UnitSystem = UnitSystem.ORIGINAL) =
        IngredientFormatter.format(line, factor, system, format = format).text

    private val decimals = IngredientFormat(decimals = true)
    private val noNotes = IngredientFormat(showNotes = false)

    @Test
    fun defaultsKeepPreviousOutput() {
        assertEquals("1/2 taza de leche (entera)", text("1/2 taza de leche (entera)"))
        assertEquals("¾ taza de leche (entera)", text("1/2 taza de leche (entera)", 1.5))
        assertEquals("300 g de harina", text("200 g de harina", 1.5))
        assertEquals(IngredientFormatter.format("2 cups flour", 2.0, UnitSystem.METRIC), IngredientFormatter.format("2 cups flour", 2.0, UnitSystem.METRIC, format = IngredientFormat.Default))
    }

    @Test
    fun decimalsRewriteFractions() {
        assertEquals("0,75 taza de leche", text("1/2 taza de leche", 1.5, decimals))
        assertEquals("0,5 taza de leche", text("1/2 taza de leche", 1.0, decimals))
        assertEquals("1,5 tazas", text("1½ tazas", 1.0, decimals))
        assertEquals("1,33 huevos", text("2 huevos", 2.0 / 3, decimals))
        // No fraction in the original and not scaled: the text doesn't change.
        assertEquals("200 g de harina", text("200 g de harina", 1.0, decimals))
        assertEquals("2", Scaling.formatQuantity(2.0, null, decimals = true))
        assertEquals("0,25", formatQuantity(0.25, "tsp", decimals = true))
        assertEquals("¼", formatQuantity(0.25, "tsp"))
        assertEquals("1–1,5 cdtas", text("2-3 cdtas", 0.5, decimals))
    }

    @Test
    fun hidesNotesInParentheses() {
        assertEquals("1/2 taza de leche", text("1/2 taza de leche (entera)", format = noNotes))
        assertEquals("200 g de harina tamizada", text("200 g de harina (de trigo) tamizada", format = noNotes))
        assertEquals("Sal, al gusto", text("Sal (fina), al gusto", format = noNotes))
        // Sections are left untouched.
        assertEquals("## Salsa (opcional)", text("## Salsa (opcional)", format = noNotes))
    }

    @Test
    fun shoppingQuantitiesFollowDecimals() {
        assertEquals("1½ tazas leche", ShoppingText.line("leche", 1.5, "cup"))
        assertEquals("1,5 tazas leche", ShoppingText.line("leche", 1.5, "cup", decimals = true))
    }

    @Test
    fun tabLayoutParsesAndRepairs() {
        assertEquals(listOf("recipes", "plan", "shopping", "discover", "search"), TabLayout.defaultOrder)
        assertEquals(TabLayout.defaultOrder, TabLayout.visible(""))
        assertEquals(listOf("plan", "recipes", "discover", "search"), TabLayout.visible("plan,recipes,-shopping,discover,search"))
        // Recipes is never hidden; unknown (e.g. the old "settings" tab) or repeated keys are ignored; missing ones are
        // appended at the end in the default order.
        assertEquals(listOf("recipes", "search", "plan", "shopping", "discover"), TabLayout.visible("-recipes,foo,settings,search,search"))
        val entries = TabLayout.parse("shopping,-search,-settings")
        assertEquals("shopping,-search,recipes,plan,discover", TabLayout.serialize(entries))
        assertEquals(listOf("shopping", "recipes", "plan", "discover"), TabLayout.visible("shopping,-search,-settings"))
    }
}
