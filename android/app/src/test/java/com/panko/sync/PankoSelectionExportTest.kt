package com.panko.sync

import com.panko.core.Fixtures
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

/** Selection export (bulk `.panko`) and the single recipe export (a one-recipe archive), from the shared vector. */
class PankoSelectionExportTest {
    private val rows = PankoExport.rows(Fixtures.vector("panko-export.json").jsonObject)
    private val recipe = rows.first { it.type == RecordTypes.RECIPE }

    private fun ids(v: kotlinx.serialization.json.JsonElement?) = (v as? JsonArray).orEmpty().map { it.jsonPrimitive.content }.toSet()

    @Test
    fun selectionKeepsTheRecipesWithTheirFoldersTagsAndCookLogs() {
        val picked = PankoExport.selection(rows, setOf(recipe.id))
        assertEquals(listOf(recipe.id), picked.filter { it.type == RecordTypes.RECIPE }.map { it.id })
        assertEquals(ids(recipe.values["collectionIds"]), picked.filter { it.type == RecordTypes.COLLECTION }.map { it.id }.toSet())
        assertEquals(ids(recipe.values["tagIds"]), picked.filter { it.type == RecordTypes.TAG }.map { it.id }.toSet())
        assertTrue(picked.filter { it.type == RecordTypes.COOK_LOG }.all { it.values["recipeId"]!!.jsonPrimitive.content == recipe.id })
        assertEquals(
            rows.count { it.type == RecordTypes.COOK_LOG && (it.values["recipeId"] as? JsonPrimitive)?.content == recipe.id },
            picked.count { it.type == RecordTypes.COOK_LOG },
        )
        assertTrue(picked.none { it.type in setOf(RecordTypes.MEAL_PLAN_ENTRY, RecordTypes.SHOPPING_ITEM, RecordTypes.FEED) })
    }

    /** Entries of a ZIP, in order. */
    private fun unzip(bytes: ByteArray): List<Pair<String, ByteArray>> =
        java.util.zip.ZipInputStream(bytes.inputStream()).use { zip ->
            generateSequence { zip.nextEntry }.map { it.name to zip.readBytes() }.toList()
        }

    private fun sha256(b: ByteArray) = java.security.MessageDigest.getInstance("SHA-256").digest(b).joinToString("") { "%02x".format(it) }

    /**
     * A single recipe `.panko` is the backup's archive with one recipe (docs/PANKO-FORMAT.md §1): manifest, the
     * `panko.export` document with that recipe and what belongs to it, and its photo; reading it back gives the same
     * recipe and the photo under its hash.
     */
    @Test
    fun singleRecipeExportIsAOneRecipeArchiveThatRoundTrips() {
        val photo = byteArrayOf(0xFF.toByte(), 0xD8.toByte(), 0xFF.toByte(), 1, 2, 3)
        val hash = sha256(photo)
        val withPhoto = recipe.copy(values = recipe.values + ("images" to JsonArray(listOf(JsonObject(mapOf("hash" to JsonPrimitive(hash)))))))
        val all = rows.map { if (it.type == RecordTypes.RECIPE && it.id == recipe.id) withPhoto else it }
        val doc = PankoExport.document(PankoExport.selection(all, setOf(recipe.id)), "Space", 42L)
        val out = java.io.ByteArrayOutputStream()
        val written = PankoExport.writeArchive(out, doc, 42L, "android") { h, id -> if (h == hash && id == recipe.id) photo else null }
        assertEquals(1, written)

        val entries = unzip(out.toByteArray())
        assertEquals(listOf("manifest.json", "panko.json", "photos/$hash.jpg"), entries.map { it.first })
        val manifest = kotlinx.serialization.json.Json.parseToJsonElement(entries[0].second.decodeToString()).jsonObject
        assertEquals("panko-archive", manifest["format"]!!.jsonPrimitive.content)
        val read = kotlinx.serialization.json.Json.parseToJsonElement(entries[1].second.decodeToString()).jsonObject
        assertTrue(PankoExport.isDocument(read))
        assertEquals(PankoExport.TYPES.toSet(), read["records"]!!.jsonObject.keys)
        val back = PankoExport.rows(read)
        assertEquals(listOf(recipe.id), back.filter { it.type == RecordTypes.RECIPE }.map { it.id })
        val r = back.first { it.type == RecordTypes.RECIPE }
        for (k in listOf("title", "ingredients", "steps", "summary", "notes")) assertEquals(k, recipe.values[k], r.values[k])
        assertEquals(listOf(hash), PankoExport.referencedBlobs(RecordTypes.RECIPE, r.values).filter { it == hash })
        assertTrue(entries[2].second.contentEquals(photo))
        assertEquals(ids(recipe.values["tagIds"]), back.filter { it.type == RecordTypes.TAG }.map { it.id }.toSet())
        assertTrue(back.none { it.type in setOf(RecordTypes.MEAL_PLAN_ENTRY, RecordTypes.SHOPPING_ITEM, RecordTypes.FEED) })
    }

    @Test
    fun singleRecipeExportSkipsMissingPhotos() {
        val doc = PankoExport.document(PankoExport.selection(rows, setOf(recipe.id)), "", 1L)
        val out = java.io.ByteArrayOutputStream()
        assertEquals(0, PankoExport.writeArchive(out, doc, 1L, "android") { _, _ -> null })
        assertEquals(listOf("manifest.json", "panko.json"), unzip(out.toByteArray()).map { it.first })
    }
}
