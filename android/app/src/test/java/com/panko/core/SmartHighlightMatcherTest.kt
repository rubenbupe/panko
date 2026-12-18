package com.panko.core

import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

/** "Smart highlighting" matcher (port of iOS StepHighlighter): ingredients, plurals, joins and overlaps. */
class SmartHighlightMatcherTest {
    private val lines = listOf(
        "2 tomates maduros",
        "100 ml de aceite de oliva virgen extra",
        "1 diente de ajo, picado",
        "Sal (al gusto)",
        "## Para la salsa",
        "200 g de harina de trigo, para espolvorear",
    )

    private fun ingredients(step: String) = StepHighlighter.highlight(step, lines)
        .filter { it.kind is StepHighlighter.Kind.Ingredient }
        .map { step.substring(it.start, it.end) to (it.kind as StepHighlighter.Kind.Ingredient).lineIndex }

    @Test
    fun matchesSingularAndPluralAndAccents() {
        assertEquals(listOf("tomate" to 0, "ajo" to 2), ingredients("Pica el tomate y el ajo."))
        assertEquals(listOf("Tomates" to 0), ingredients("Tomates en dados."))
    }

    @Test
    fun joinsMultiWordIngredientAcrossDe() {
        assertEquals(listOf("aceite de oliva" to 1), ingredients("Calienta el aceite de oliva en una sartén."))
    }

    @Test
    fun ignoresNotesUnitsAndSections() {
        // "diente", "gusto", "picado" and "espolvorear" (after "para") don't identify ingredients; sections don't count.
        assertTrue(ingredients("Añade un diente, a tu gusto, picado, para la salsa.").isEmpty())
        assertEquals(listOf("harina" to 5, "sal" to 3), ingredients("Mezcla la harina con la sal."))
    }

    @Test
    fun durationsAndTemperaturesWinOverIngredients() {
        val step = "Hornea a 180 °C durante 20 minutos con el tomate."
        val kinds = StepHighlighter.highlight(step, lines).map { it.kind::class.simpleName }
        assertEquals(listOf("Temp", "Duration", "Ingredient"), kinds)
        // Sorted and without overlaps.
        val hs = StepHighlighter.highlight(step, lines)
        hs.zipWithNext().forEach { (a, b) -> assertTrue(a.end <= b.start) }
    }

    @Test
    fun mentionedIngredientsAreDistinctAndSorted() {
        assertEquals(listOf(0, 1), StepHighlighter.mentionedIngredients("Aceite y tomate, más tomate.", lines))
    }
}
