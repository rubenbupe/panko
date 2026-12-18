package com.panko.core

import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import org.junit.Assert.assertEquals
import org.junit.Test

/** Ingredient highlighting in steps, against shared/fixtures/highlights.json (same as iOS). */
class HighlightFixtureTest {
    @Test
    fun ingredientHighlightsMatchFixture() {
        // shared/fixtures/highlights.json plus lang/<code>/highlights.json (each with its own ingredient list).
        for (doc in Fixtures.docs("highlights.json")) {
        val fx = doc.jsonObject
        val lines = fx["ingredients"]!!.jsonArray.map { it.jsonPrimitive.content }
        fx["cases"]!!.jsonArray.forEach { c ->
            val step = c.jsonObject["step"]!!.jsonPrimitive.content
            val expected = c.jsonObject["highlighted"]!!.jsonArray.map { it.jsonPrimitive.content }
            val got = StepHighlighter.highlight(step, lines)
                .filter { it.kind is StepHighlighter.Kind.Ingredient }
                .map { step.substring(it.start, it.end) }
            assertEquals(step, expected, got)
        }
        }
    }
}
