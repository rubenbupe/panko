package com.panko.sync

import com.panko.core.Fixtures
import com.panko.sync.Canon
import com.panko.sync.FieldValue
import com.panko.sync.Hlc
import com.panko.sync.PankoExport
import com.panko.sync.RecordCodec
import com.panko.sync.RecordTypes
import com.panko.sync.SyncEngine
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import kotlinx.serialization.json.long
import kotlinx.serialization.json.longOrNull
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * `.panko` conformance (shared/vectors/panko-export.json): importing the `panko.export` document and exporting it again gives the
 * same records (ignoring key order and exportedAt). Follows the path the app takes: [PankoExport.rows] → values seeded
 * with a fresh HLC and stored as `sync_records` fields ([SyncEngine.importRows]) → projected to the UI tables → read back
 * ([SyncEngine.exportRows]) → [PankoExport.document].
 */
class PankoExportTest {
    private val vector = Fixtures.vector("panko-export.json").jsonObject

    /** Import + store + export, as the app does it. */
    private fun roundTrip(doc: JsonObject): JsonObject {
        assertTrue(PankoExport.isDocument(doc))
        val clock = Hlc("0123456789abcdef")
        val stored = PankoExport.rows(doc).map { r ->
            val t = clock.now(System.currentTimeMillis())
            val fields = SyncEngine.encodeFields(r.values.mapValues { (_, v) -> FieldValue(v, t) })
            // Projection to the UI table (as a remote merge) must not alter the stored values nor look like a local edit.
            if (r.type in RecordTypes.all) {
                val entity = RecordCodec.project(r.type, r.id, r.values, null, 1L, null)
                assertEquals("${r.type} ${r.id}: projection reads as a local edit", emptyMap<String, Any>(), RecordCodec.localEdits(r.type, r.id, entity, r.values, null))
            }
            PankoExport.Row(r.type, r.id, SyncEngine.decodeFields(fields).mapValues { it.value.v })
        }
        return PankoExport.document(stored, (doc["spaceName"] as JsonPrimitive).content, 42L)
    }

    @Test
    fun importThenExportKeepsEveryRecord() {
        val out = roundTrip(vector)
        assertEquals("panko.export", out["format"]!!.jsonPrimitive.content)
        assertEquals(1, out["version"]!!.jsonPrimitive.content.toInt())
        assertEquals(vector["spaceName"], out["spaceName"])
        val expected = vector["records"]!!.jsonObject
        val actual = out["records"]!!.jsonObject
        assertEquals(PankoExport.TYPES.toSet(), actual.keys)
        for (type in PankoExport.TYPES) {
            val want = expected[type]?.jsonArray.orEmpty().associate { it.jsonObject["id"]!!.jsonPrimitive.content to Canon.of(it) }
            val got = actual[type]!!.jsonArray.associate { it.jsonObject["id"]!!.jsonPrimitive.content to Canon.of(it) }
            assertEquals(type, want, got)
        }
    }

    /** `panko.json` matches shared/schema/panko-export.schema.json: exact top-level and `records` keys, live records. */
    @Test
    fun exportedDocumentHasExactlyTheSchemaKeys() {
        val out = roundTrip(vector)
        assertEquals(setOf("format", "version", "exportedAt", "spaceName", "records"), out.keys)
        assertEquals("panko.export", out["format"]!!.jsonPrimitive.content)
        assertEquals(JsonPrimitive(1), out["version"])
        assertEquals(42L, out["exportedAt"]!!.jsonPrimitive.long)
        assertTrue(out["spaceName"]!!.jsonPrimitive.isString)
        val records = out["records"]!!.jsonObject
        assertEquals(
            setOf("recipe", "collection", "tag", "mealPlanEntry", "shoppingItem", "feed", "cookLog", "mealSection"),
            records.keys,
        )
        var count = 0
        for ((type, list) in records) {
            for (r in list.jsonArray) {
                val o = r.jsonObject
                val id = o["id"]?.jsonPrimitive?.content
                assertTrue("$type: id", id != null && Regex("^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$").matches(id))
                assertEquals("$type $id: deleted", JsonPrimitive(false), o["deleted"])
                assertTrue("$type $id: createdAt", o["createdAt"]?.jsonPrimitive?.longOrNull != null)
                count++
            }
        }
        assertTrue(count > 0)
        // Empty library: every type is still present, as an empty array.
        val empty = PankoExport.document(emptyList(), "", 1L)
        assertEquals(records.keys, empty["records"]!!.jsonObject.keys)
        assertTrue(empty["records"]!!.jsonObject.values.all { it.jsonArray.isEmpty() })
    }

    /** `manifest.json` matches shared/schema/panko-archive-manifest.schema.json. */
    @Test
    fun manifestHasExactlyTheSchemaKeys() {
        val m = PankoExport.manifest(1765000000000L, "android")
        assertEquals(setOf("format", "version", "createdAt", "app", "platform"), m.keys)
        assertEquals(JsonPrimitive("panko-archive"), m["format"])
        assertEquals(JsonPrimitive(1), m["version"])
        assertEquals(JsonPrimitive(1765000000000L), m["createdAt"])
        assertEquals(JsonPrimitive("panko"), m["app"])
        assertEquals(JsonPrimitive("android"), m["platform"])
    }

    /** Only `panko.export` version 1 is a library document; `blobs` (if any) is ignored on import. */
    @Test
    fun onlyKnownExportDocumentsAreLibraries() {
        assertTrue(!PankoExport.isDocument(JsonObject(mapOf("format" to JsonPrimitive("panko.export"), "version" to JsonPrimitive(2)))))
        assertTrue(!PankoExport.isDocument(JsonObject(mapOf("version" to JsonPrimitive(1), "recipes" to JsonArray(emptyList())))))
        val withBlobs = JsonObject(vector + ("blobs" to JsonObject(mapOf("ab" to JsonPrimitive("AAAA")))))
        assertEquals(PankoExport.rows(vector), PankoExport.rows(withBlobs))
    }

    /** A single recipe document becomes a new, alive recipe without links, ids or metadata. */
    @Test
    fun recipeDocumentValues() {
        val recipe = JsonObject(
            mapOf(
                "format" to JsonPrimitive("panko.recipe"), "formatVersion" to JsonPrimitive(1),
                "id" to JsonPrimitive("3f2a9c1e-8b4d-4e6f-9a1b-2c3d4e5f6a7b"), "updatedAt" to JsonPrimitive(5),
                "title" to JsonPrimitive("Tortilla"), "ingredients" to JsonArray(emptyList()), "steps" to JsonArray(emptyList()),
                "tags" to JsonArray(listOf(JsonPrimitive("quick"))),
            ),
        )
        assertEquals(recipe, PankoExport.recipeDocument(recipe))
        assertEquals(recipe, PankoExport.recipeDocument(JsonObject(mapOf("format" to JsonPrimitive("panko.recipe"), "recipe" to recipe))))
        assertEquals(null, PankoExport.recipeDocument(vector))
        val v = PankoExport.recipeValues(recipe, 7L)
        assertEquals(setOf("title", "ingredients", "steps", "createdAt", "collectionIds", "tagIds", "deleted"), v.keys)
        assertEquals(JsonPrimitive(7L), v["createdAt"])
        assertEquals(JsonPrimitive(false), v["deleted"])
    }

    @Test
    fun exportingTwiceIsStable() {
        val once = roundTrip(vector)
        val twice = roundTrip(once)
        assertEquals(Canon.of(once["records"]), Canon.of(twice["records"]))
    }

    @Test
    fun photosAreEveryReferencedHash() {
        for (r in vector["records"]!!.jsonObject[RecordTypes.RECIPE]!!.jsonArray) {
            val o = r.jsonObject
            val images = o["images"]!!.jsonArray.map { it.jsonObject["hash"]!!.jsonPrimitive.content }
            val steps = o["steps"]!!.jsonArray.flatMap { s ->
                s.jsonObject["items"]!!.jsonArray.mapNotNull { (it.jsonObject["imageHash"] as? JsonPrimitive)?.takeIf { p -> p.isString }?.content }
            }
            val cutouts = com.panko.core.Cutout.blobs(com.panko.core.Cutout.entries(o["cutouts"]))
            assertEquals((images + steps + cutouts).distinct(), PankoExport.referencedBlobs(RecordTypes.RECIPE, o))
        }
    }

    @Test
    fun importSkipsUnknownTypesAndBadIdsAndRevivesDeleted() {
        val doc = JsonObject(
            vector + ("records" to JsonObject(
                mapOf(
                    RecordTypes.TAG to JsonArray(
                        listOf(
                            JsonObject(mapOf("id" to JsonPrimitive("C3D4E5F6-A7B8-4C9D-8E0F-2A3B4C5D6E7F"), "deleted" to JsonPrimitive(true), "name" to JsonPrimitive("x"), "updatedAt" to JsonPrimitive(1))),
                            JsonObject(mapOf("id" to JsonPrimitive("not-a-uuid"), "name" to JsonPrimitive("y"))),
                        ),
                    ),
                    RecordTypes.FEED_ITEM_STATE to JsonArray(listOf(JsonObject(mapOf("id" to JsonPrimitive("d3d4e5f6-a7b8-4c9d-8e0f-2a3b4c5d6e7f"))))),
                ),
            )),
        )
        val rows = PankoExport.rows(doc)
        assertEquals(1, rows.size)
        assertEquals("c3d4e5f6-a7b8-4c9d-8e0f-2a3b4c5d6e7f", rows[0].id)
        assertEquals(JsonPrimitive(false), rows[0].values["deleted"])
        assertTrue("updatedAt" !in rows[0].values)
        // Deleted records are never exported.
        val tomb = PankoExport.Row(RecordTypes.TAG, rows[0].id, rows[0].values + ("deleted" to JsonPrimitive(true)))
        assertEquals(0, PankoExport.records(listOf(tomb))[RecordTypes.TAG]!!.jsonArray.size)
    }
}
