package com.panko.core

import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.doubleOrNull
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class IngredientParserTest {
    @Test
    fun parsesAllFixtureLines() {
        val cases = Fixtures.cases("ingredients.json")
        assertTrue(cases.isNotEmpty())
        for (case in cases) {
            val o = case.jsonObject
            val line = o.getValue("line").jsonPrimitive.content
            val p = parseIngredient(line)
            assertDouble(line, "quantity", o.getValue("quantity").jsonPrimitive.doubleOrNull, p.quantity)
            assertDouble(line, "quantityMax", o.getValue("quantityMax").jsonPrimitive.doubleOrNull, p.quantityMax)
            assertEquals("unit de '$line'", o.getValue("unit").jsonPrimitive.contentOrNull, p.unit)
            assertEquals("name de '$line'", o.getValue("name").jsonPrimitive.content, p.name)
            assertEquals("isSection de '$line'", o.getValue("isSection").jsonPrimitive.content.toBoolean(), p.isSection)
            assertEquals(line, p.original)
        }
    }

    @Test
    fun unitCaseSensitivityForTAndt() {
        assertEquals("tbsp", parseIngredient("1 T butter").unit)
        assertEquals("tsp", parseIngredient("1 t salt").unit)
        assertEquals("cup", parseIngredient("2 C flour").unit)
    }

    private fun assertDouble(line: String, field: String, expected: Double?, actual: Double?) {
        if (expected == null) {
            assertNull("$field of '$line'", actual)
        } else {
            assertEquals("$field of '$line'", expected, actual ?: Double.NaN, 1e-9)
        }
    }
}
