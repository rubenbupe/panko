package com.panko.core

import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.boolean
import kotlinx.serialization.json.int
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

/** shared/vectors/crouton.json (docs/IMPORTERS.md §2). */
class CroutonImporterTest {
    @Test
    fun vectors() {
        val cases = Fixtures.vector("crouton.json").jsonObject.getValue("cases").jsonArray
        assertTrue(cases.isNotEmpty())
        for (case in cases) {
            val c = case.jsonObject
            val name = c.getValue("name").jsonPrimitive.content
            val e = c.getValue("expected").jsonObject
            val r = CroutonImporter.parse(c.getValue("input"))
            fun s(key: String) = e.getValue(key).let { if (it is JsonNull) null else it.jsonPrimitive.content }
            fun i(key: String) = e.getValue(key).jsonPrimitive.int
            assertEquals("$name.id", s("id"), r.id)
            assertEquals("$name.title", s("title"), r.title)
            assertEquals("$name.servings", i("servings"), r.servings)
            assertEquals("$name.prepMinutes", i("prepMinutes"), r.prepMinutes)
            assertEquals("$name.cookMinutes", i("cookMinutes"), r.cookMinutes)
            assertEquals("$name.sourceURL", s("sourceURL"), r.sourceUrl)
            assertEquals("$name.sourceName", s("sourceName"), r.sourceName)
            assertEquals("$name.notes", s("notes"), r.notes)
            assertEquals("$name.nutrition", s("nutrition"), r.nutrition)
            assertEquals("$name.isFavorite", e.getValue("isFavorite").jsonPrimitive.boolean, r.isFavorite)
            val tags = e.getValue("tags").jsonArray.map { (it as JsonObject).let { t ->
                CroutonTag(t.getValue("name").jsonPrimitive.content, t.getValue("color").jsonPrimitive.content)
            } }
            assertEquals("$name.tags", tags, r.tags)
            assertEquals("$name.ingredientsText", s("ingredientsText"), r.ingredientsText)
            assertEquals("$name.stepsText", s("stepsText"), r.stepsText)
            assertEquals("$name.imageCount", i("imageCount"), r.imageCount)
        }
    }

    @Test
    fun tagColorByHue() {
        assertEquals("blue", CroutonImporter.tagColor("#3398EE"))
        assertEquals("blue", CroutonImporter.tagColor("nope"))
        assertEquals("blue", CroutonImporter.tagColor(null))
        assertEquals("gray", CroutonImporter.tagColor("#000000"))
        assertEquals("gray", CroutonImporter.tagColor("#EEEEEE"))
        assertEquals("pink", CroutonImporter.tagColor("#D8567A")) // tono negativo → +360
        assertEquals("red", CroutonImporter.tagColor("#FF0000"))
        assertEquals("green", CroutonImporter.tagColor("#00FF00"))
        assertEquals("orange", CroutonImporter.tagColor("#FCBE56"))
    }

    @Test
    fun amounts() {
        assertEquals("½", CroutonImporter.formatAmount(0.5))
        assertEquals("1½", CroutonImporter.formatAmount(1.5))
        assertEquals("⅔", CroutonImporter.formatAmount(0.666))
        assertEquals("2¾", CroutonImporter.formatAmount(2.75))
        assertEquals("2,2", CroutonImporter.formatAmount(2.2))
        assertEquals("0,13", CroutonImporter.formatAmount(0.125))
        assertEquals("3", CroutonImporter.formatAmount(2.999))
        assertEquals("750", CroutonImporter.formatAmount(750.0))
    }

    @Test
    fun favoriteTagIsJustATag() {
        val r = CroutonImporter.parse("""{"uuid":"0026813E-486D-4B6D-9A75-21594CD544EB","name":"X","tags":[{"name":"Favorite","color":"#FCBE56"}]}""")
        assertEquals(false, r.isFavorite)
        assertEquals(listOf(CroutonTag("Favorite", "orange")), r.tags)
    }
}
