package com.panko.core

import kotlinx.serialization.json.int
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import org.junit.Assert.assertEquals
import org.junit.Assert.assertThrows
import org.junit.Test

class RecipeImporterTest {
    @Test
    fun mapsFixturePage() {
        val expected = Fixtures.json("recipe-page.expected.json").jsonObject
        fun s(key: String) = expected.getValue(key).jsonPrimitive.content
        val url = s("url")
        val r = RecipeImporter.parse(Fixtures.text("recipe-page.html"), url)

        assertEquals(s("title"), r.title)
        assertEquals(s("summary"), r.summary)
        assertEquals(s("imageUrl"), r.imageUrl)
        assertEquals(expected.getValue("servings").jsonPrimitive.int, r.servings)
        assertEquals(expected.getValue("prepMinutes").jsonPrimitive.int, r.prepMinutes)
        assertEquals(expected.getValue("cookMinutes").jsonPrimitive.int, r.cookMinutes)
        assertEquals(s("ingredientsText"), r.ingredientsText)
        assertEquals(s("stepsText"), r.stepsText)
        assertEquals(s("sourceName"), r.sourceName)
        assertEquals(url, r.sourceUrl)
    }

    @Test
    fun noRecipeThrowsSpanishError() {
        val html = """<html><script type="application/ld+json">{"@type":"WebSite"}</script></html>"""
        val e = assertThrows(RecipeNotFoundException::class.java) { RecipeImporter.parse(html, "https://x.com") }
        assertEquals("No se encontró ninguna receta en esta página", e.message)
    }

    @Test
    fun totalTimeOnlyGoesToCook() {
        val html = """<script type="application/ld+json">
            {"@type":"Recipe","name":"X","totalTime":"PT1H","recipeYield":6,"image":"https://a/b.jpg",
             "recipeInstructions":"Paso uno.\nPaso dos."}</script>"""
        val r = RecipeImporter.parse(html, "https://www.example.org/x")
        assertEquals(0, r.prepMinutes)
        assertEquals(60, r.cookMinutes)
        assertEquals(6, r.servings)
        assertEquals("https://a/b.jpg", r.imageUrl)
        assertEquals("Paso uno.\nPaso dos.", r.stepsText)
        assertEquals("example.org", r.sourceName)
    }

    @Test
    fun decodesEntities() {
        assertEquals("Tom & Jerry's “x” ", Html.decodeEntities("Tom &amp; Jerry&#39;s &ldquo;x&rdquo;&nbsp;"))
        assertEquals("it's", Html.decodeEntities("it&#x27;s"))
    }
}
