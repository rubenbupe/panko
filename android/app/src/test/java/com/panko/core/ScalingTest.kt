package com.panko.core

import kotlinx.serialization.json.double
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

class ScalingTest {
    @Test
    fun scalesAllFixtureLines() {
        val cases = Fixtures.json("scaling.json").jsonArray
        assertTrue(cases.isNotEmpty())
        for (case in cases) {
            val o = case.jsonObject
            val line = o.getValue("line").jsonPrimitive.content
            val factor = o.getValue("factor").jsonPrimitive.double
            val expected = o.getValue("expected").jsonPrimitive.content
            val locale = o["locale"]?.jsonPrimitive?.content
            withDisplayLocale(locale) { assertEquals("scaled('$line', $factor, $locale)", expected, scaled(line, factor)) }
        }
    }

    @Test
    fun formatQuantityRules() {
        assertEquals("300", formatQuantity(300.0, "g"))
        assertEquals("3,5", formatQuantity(3.5, "g"))
        assertEquals("12", formatQuantity(12.4, "ml"))
        assertEquals("0,75", formatQuantity(0.75, "kg"))
        assertEquals("1,33", formatQuantity(4.0 / 3, "l"))
        assertEquals("1½", formatQuantity(1.5, null))
        assertEquals("2⅓", formatQuantity(2.34, "cup"))
        assertEquals("¾", formatQuantity(0.75, "tsp"))
        assertEquals("1,4", formatQuantity(1.4, null))
        assertEquals("3", formatQuantity(2.98, null))
    }

    @Test
    fun factorFallsBackToOneWhenServingsUnknown() {
        assertEquals(1.0, Scaling.factor(4, 0), 0.0)
        assertEquals(2.0, Scaling.factor(8, 4), 0.0)
    }

    @Test
    fun nonFiniteQuantitiesDoNotCrash() {
        // Factor x/0 (0 servings or 0 quantity in "scale by ingredient") must not throw NumberFormatException.
        assertEquals("", Scaling.formatQuantity(Double.POSITIVE_INFINITY, "g"))
        assertEquals("", Scaling.formatQuantity(Double.NaN, null))
    }
}
