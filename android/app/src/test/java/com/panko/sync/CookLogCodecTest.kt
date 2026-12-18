package com.panko.sync

import com.panko.sync.CookLogCodec
import com.panko.sync.CookLogEntry
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonPrimitive
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

class CookLogCodecTest {
    private val recipe = "0d6f4c1e-8a3b-4b6e-9c1d-2f3a4b5c6d7e"

    @Test
    fun valuesMatchSchemaFields() {
        val v = CookLogCodec.toValues(CookLogEntry("x", recipe.uppercase(), 1_000L, 4, "  more salt ", 900L))
        assertEquals(setOf("deleted", "createdAt", "recipeId", "cookedAt", "servings", "note"), v.keys)
        assertEquals(JsonPrimitive(recipe), v["recipeId"])
        assertEquals(JsonPrimitive("more salt"), v["note"])
        assertEquals(JsonPrimitive(4), v["servings"])
        assertEquals(JsonPrimitive(false), v["deleted"])
    }

    @Test
    fun servingsNullWhenMissingOrInvalid() {
        assertEquals(JsonNull, CookLogCodec.toValues(CookLogEntry("x", recipe, 1, null, "", 1))["servings"])
        assertEquals(JsonNull, CookLogCodec.toValues(CookLogEntry("x", recipe, 1, 0, "", 1))["servings"])
    }

    @Test
    fun noteIsClipped() {
        val v = CookLogCodec.toValues(CookLogEntry("x", recipe, 1, null, "a".repeat(2500), 1))
        assertEquals(CookLogCodec.MAX_NOTE, (v["note"] as JsonPrimitive).content.length)
    }

    @Test
    fun roundTrip() {
        val e = CookLogEntry("id1", recipe, 1_700_000_000_000L, 3, "crispier next time", 1_700_000_000_500L)
        assertEquals(e, CookLogCodec.fromValues("id1", CookLogCodec.toValues(e)))
    }

    @Test
    fun invalidRecipeIdIsDropped() {
        assertNull(CookLogCodec.fromValues("x", mapOf("recipeId" to JsonPrimitive("not-a-uuid"))))
    }

    @Test
    fun servingsCookedScalesAndRounds() {
        assertNull(CookLogCodec.servingsCooked(0, 2.0))
        assertEquals(4, CookLogCodec.servingsCooked(4, 1.0))
        assertEquals(6, CookLogCodec.servingsCooked(4, 1.5))
        assertEquals(1, CookLogCodec.servingsCooked(4, 0.1))
        assertEquals(4, CookLogCodec.servingsCooked(4, Double.NaN))
    }
}
