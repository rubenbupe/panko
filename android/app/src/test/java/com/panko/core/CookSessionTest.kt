package com.panko.core

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class CookSessionTest {
    private val counts = mapOf("a" to 3, "b" to 2)
    private val steps = { id: String -> counts[id] ?: 0 }

    @Test fun nextAdvancesStepsThenRecipes() {
        var s = CookSession(listOf("a", "b"))
        assertTrue(s.isAtStart())
        s = s.next(steps); assertEquals(1, s.page("a"))
        s = s.next(steps); assertEquals(2, s.page("a"))
        s = s.next(steps); assertEquals("b", s.currentId); assertEquals(0, s.page("b"))
        s = s.next(steps); assertEquals(1, s.page("b"))
        assertTrue(s.isAtEnd(steps))
        assertEquals(s, s.next(steps))
    }

    @Test fun previousGoesBackAcrossRecipes() {
        var s = CookSession(listOf("a", "b"), current = 1, pages = mapOf("a" to 2, "b" to 1))
        s = s.previous(); assertEquals(0, s.page("b"))
        s = s.previous(); assertEquals("a", s.currentId); assertEquals(2, s.page("a"))
        assertFalse(s.isAtStart())
        assertEquals(CookSession(listOf("a"), pages = mapOf("a" to 0)).previous().page("a"), 0)
    }

    @Test fun removeAndPruneKeepActiveRecipe() {
        val s = CookSession(listOf("a", "b", "c"), current = 2, pages = mapOf("a" to 1))
        val r = s.remove("a")
        assertEquals(listOf("b", "c"), r.recipeIds); assertEquals("c", r.currentId); assertNull(r.pages["a"])
        assertEquals(listOf("a"), CookSession(listOf("a")).remove("a").recipeIds) // never the last one
        val p = s.prune(setOf("b", "c"))
        assertEquals("c", p.currentId)
        assertEquals(1, s.add("b").currentIndex)
        assertEquals(listOf("a", "b", "c", "d"), s.add("d").recipeIds)
        assertEquals("d", s.add("d").currentId)
    }

    @Test fun serializationRoundTripAndCorruption() {
        val s = CookSession(listOf("a", "b"), current = 1, pages = mapOf("b" to 4), startedAt = 42)
        assertEquals(s, CookSession.decode(CookSession.encode(s)))
        assertNull(CookSession.decode("{not json"))
        assertNull(CookSession.decode(null))
        assertNull(CookSession.decode("""{"recipeIds":[]}"""))
    }
}
