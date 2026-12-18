package com.panko.core

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/** Port of `TabularRecipeTests.swift` (iOS): same cases and same expected results. */
class TabularRecipeTest {
    private val tortillaIngredients = listOf(
        "600 g de patatas (mejor monalisa)", "1 cebolla grande", "6 huevos",
        "250 ml de aceite de oliva virgen extra", "Sal al gusto",
    )
    private val tortillaSteps = listOf(
        "Pela y corta las patatas en láminas finas y la cebolla en juliana.",
        "Pocha las patatas y la cebolla en el aceite a fuego medio durante 20 minutos.",
        "Escurre el aceite y mezcla con los huevos batidos y la sal.",
        "Cuaja la tortilla 3 min por cada lado.",
    )

    @Test
    fun matcherReturnsIndices() {
        assertEquals(listOf(2, 3, 4), StepIngredientMatcher.indices(tortillaSteps[2], tortillaIngredients))
        assertEquals(
            listOf("600 g de patatas (mejor monalisa)", "1 cebolla grande"),
            StepIngredientMatcher.ingredients(tortillaSteps[0], tortillaIngredients),
        )
    }

    @Test
    fun tortillaIsAChainOfMergedGroups() {
        val t = TabularRecipe.build(tortillaIngredients, tortillaSteps)
        assertEquals(listOf(0, 1, 3, 2, 4), t.rows.map { it.ingredient }) // patatas, cebolla, aceite, huevos, sal
        assertEquals(listOf(0, 0, 1, 2, 2), t.rows.map { it.leaderEnd })
        assertEquals(4, t.columnCount)
        assertEquals(listOf(0..1, 0..2, 0..4, 0..4), t.blocks.map { it.rows })
        assertEquals(listOf(1..1, 2..2, 3..3, 4..4), t.blocks.map { it.columns })
        assertEquals(emptyList<Int>(), t.unused)
        assertEquals(emptyList<Int>(), t.unanchoredSteps)
        // "Cuaja la tortilla" mentions no ingredients: it continues the previous step.
        assertEquals(emptyList<Int>(), t.steps[3].mentioned)
    }

    @Test
    fun parallelBranchesStackInTheSameColumn() {
        val ingredients = listOf(
            "3 huevos", "100 g de azúcar", "Para la masa:", "200 g de harina", "1 sobre de levadura",
            "Mantequilla para el molde",
        )
        val steps = listOf(
            "Precalienta el horno a 180 °C.",
            "Bate los huevos con el azúcar.",
            "Tamiza la harina con la levadura.",
            "Mezcla los huevos con la harina.",
            "Hornea 30 minutos.",
        )
        val t = TabularRecipe.build(ingredients, steps)
        assertEquals(listOf(0), t.unanchoredSteps)
        assertEquals(listOf(0, 1, 3, 4), t.rows.map { it.ingredient })
        assertEquals(listOf(5), t.unused) // the section does not count as an ingredient
        assertEquals(3, t.columnCount)
        assertEquals(TabularRecipe.Block(step = 1, rows = 0..1, columns = 1..1), t.block(forStep = 1))
        assertEquals(TabularRecipe.Block(step = 2, rows = 2..3, columns = 1..1), t.block(forStep = 2))
        assertEquals(TabularRecipe.Block(step = 3, rows = 0..3, columns = 2..2), t.block(forStep = 3))
        assertEquals(TabularRecipe.Block(step = 4, rows = 0..3, columns = 3..3), t.block(forStep = 4))
        assertNull(t.block(forStep = 0))
    }

    @Test
    fun shallowGroupStretchesUntilItsParent() {
        // The sauce (step 3) joins the pasta at the end, which already has two steps: its block stretches to the right.
        val ingredients = listOf("Espaguetis", "Agua", "Tomate", "Albahaca")
        val steps = listOf(
            "Hierve el agua.",
            "Cuece los espaguetis en el agua 9 minutos.",
            "Tritura el tomate con la albahaca.",
            "Mezcla los espaguetis con el tomate.",
        )
        val t = TabularRecipe.build(ingredients, steps)
        assertEquals(listOf(1, 0, 2, 3), t.rows.map { it.ingredient })
        assertEquals(1..2, t.block(forStep = 2)?.columns)
        assertEquals(3..3, t.block(forStep = 3)?.columns)
        assertEquals(1, t.rows.first { it.ingredient == 0 }.leaderEnd) // spaghetti enters at step 2 (column 2)
    }

    @Test
    fun addingVerbJoinsThePreviousStep() {
        val ingredients = listOf(
            "1 cebolla", "2 dientes de ajo", "1 cda de curry en polvo", "1 lata de garbanzos (400 g)",
            "400 ml de leche de coco", "2 tazas de espinacas frescas", "Sal",
        )
        val steps = listOf(
            "Sofríe la cebolla y el ajo picados 5 minutos.",
            "Añade el curry y tuesta 30 segundos.",
            "Incorpora los garbanzos y la leche de coco y cuece 10 minutos.",
            "Añade las espinacas al final y rectifica de sal.",
        )
        val t = TabularRecipe.build(ingredients, steps)
        assertEquals(listOf(0, 1, 2, 3, 4, 5, 6), t.rows.map { it.ingredient })
        assertEquals(listOf(0..1, 0..2, 0..4, 0..6), t.blocks.map { it.rows })
        assertEquals(listOf(1..1, 2..2, 3..3, 4..4), t.blocks.map { it.columns })
        // Without an "add" verb, two parallel preparations stay separate (see parallelBranches…).
        assertFalse(TabularRecipe.addsToPrevious("Tamiza la harina con la levadura."))
    }

    @Test
    fun sectionsAndEmptyRecipes() {
        val t = TabularRecipe.build(emptyList(), listOf("Para el relleno:", "Mezcla todo."))
        assertEquals(1, t.steps.size)
        assertEquals("Para el relleno", t.steps[0].section)
        assertEquals(listOf(0), t.unanchoredSteps)
        assertEquals(0, t.columnCount)
        assertTrue(t.rows.isEmpty())

        val none = TabularRecipe.build(listOf("Sal"), emptyList())
        assertEquals(listOf(0), none.unused)
        assertTrue(none.blocks.isEmpty())
    }

    @Test
    fun summary() {
        assertEquals("Cuaja la tortilla.", TabularRecipe.summary("Cuaja la tortilla."))
        assertEquals("Bate los huevos…", TabularRecipe.summary("Bate los huevos. Añade la sal."))
        assertEquals(
            "Pocha las patatas y la…",
            TabularRecipe.summary("Pocha las patatas y la cebolla en el aceite a fuego medio durante 20 minutos", maxLength = 30),
        )
    }
}
