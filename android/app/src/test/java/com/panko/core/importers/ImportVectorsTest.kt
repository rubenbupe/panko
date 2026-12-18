package com.panko.core.importers

import com.panko.core.Fixtures
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.buildJsonArray
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.doubleOrNull
import kotlinx.serialization.json.int
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import kotlinx.serialization.json.put
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.File

/**
 * Vectors for the other-apps importers (docs/IMPORTERS.md §4–§9): import-detect.json, import-common.json and one per
 * format over the synthetic files in shared/vectors/import-fixtures.
 */
class ImportVectorsTest {
    private fun vectorsDir(): File =
        listOf("../../shared/vectors", "../shared/vectors", "shared/vectors").map(::File).first { it.isDirectory }

    private fun JsonElement?.strOrNull(): String? = (this as? JsonPrimitive)?.takeIf { it !is JsonNull }?.content

    @Test
    fun detect() {
        val cases = Fixtures.vector("import-detect.json").jsonObject.getValue("cases").jsonArray
        assertTrue(cases.size >= 30)
        for (case in cases) {
            val c = case.jsonObject
            val name = c.getValue("fileName").jsonPrimitive.content
            val d = FormatDetector.detect(name, File(vectorsDir(), c.getValue("file").jsonPrimitive.content))
            val e = c.getValue("expect").jsonObject
            assertEquals("$name format", e.getValue("format").jsonPrimitive.content, d.format.key)
            assertEquals("$name container", e["container"].strOrNull(), d.container.key)
        }
    }

    @Test
    fun common() {
        val v = Fixtures.vector("import-common.json").jsonObject
        assertEquals(v.getValue("namespace").jsonPrimitive.content, ImportRules.NS_IMPORT.toString())
        fun list(key: String) = v.getValue(key).jsonArray.map { it.jsonObject }
        for (c in list("parseDurationText")) {
            val expect = c["expect"].strOrNull()?.toInt()
            assertEquals("duration ${c["text"]}", expect, ImportRules.parseDurationText(c["text"].strOrNull()))
        }
        for (c in list("parseServingsText")) {
            assertEquals("servings ${c["value"]}", c.getValue("expect").jsonPrimitive.int, ImportRules.parseServingsText(c["value"]))
        }
        for (c in list("parseDate")) {
            assertEquals("date ${c["text"]}", c["expect"].strOrNull()?.toLong(), ImportRules.parseDate(c["text"].strOrNull()))
        }
        for (c in list("melaDate")) {
            assertEquals("melaDate ${c["value"]}", c["expect"].strOrNull()?.toLong(), ImportRules.melaDate(c["value"]))
        }
        for (c in list("cleanIngredientLine")) {
            assertEquals("ing ${c["line"]}", c["expect"].strOrNull(), ImportRules.cleanIngredientLine(c["line"].strOrNull()))
        }
        for (c in list("cleanStepLine")) {
            assertEquals("step ${c["line"]}", c["expect"].strOrNull(), ImportRules.cleanStepLine(c["line"].strOrNull()))
        }
        for (c in list("sourceUuid")) {
            assertEquals("uuid ${c["value"]}", c["expect"].strOrNull(), ImportRules.sourceUuid(c["value"].strOrNull()))
        }
        for (c in list("nativeId")) {
            val fmt = c.getValue("format").jsonPrimitive.content
            assertEquals(c.getValue("expect").jsonPrimitive.content, ImportRules.nativeId(fmt, c.getValue("nativeId").jsonPrimitive.content))
            assertEquals(c.getValue("expect").jsonPrimitive.content, ImportRules.uuidv5(c.getValue("name").jsonPrimitive.content))
        }
        for (c in list("fallbackId")) {
            val fmt = c.getValue("format").jsonPrimitive.content
            val title = c.getValue("title").jsonPrimitive.content
            val url = c["sourceURL"].strOrNull()
            val occ = c.getValue("occurrence").jsonPrimitive.int
            assertEquals("fallback name $title", c.getValue("name").jsonPrimitive.content, ImportRules.fallbackName(fmt, title, url, occ))
            assertEquals("fallback $title", c.getValue("expect").jsonPrimitive.content, ImportRules.fallbackId(fmt, title, url, occ))
            // The per-file allocator produces the same sequence of occurrences.
            val alloc = ImportRules.IdAllocator(fmt)
            val last = (0..occ).map { alloc.id(null, null, title, url) }.last()
            assertEquals("allocator $title", c.getValue("expect").jsonPrimitive.content, last)
        }
        for (c in list("source")) {
            val input = c.getValue("input").jsonObject
            val src = ImportRules.source(input.getValue("url").jsonArray.map { it.strOrNull() }, input["name"].strOrNull())
            val e = c.getValue("expect").jsonObject
            assertEquals("source url $input", e["sourceURL"].strOrNull(), src.url)
            assertEquals("source name $input", e["sourceName"].strOrNull(), src.name)
        }
        for (c in list("quantityText")) {
            assertEquals(c.getValue("expect").jsonPrimitive.content, ImportRules.quantityText(c.getValue("value").jsonPrimitive.doubleOrNull!!))
        }
        for (c in list("dedupe")) {
            val dedupe = ImportRules.Dedupe()
            val trash = HashSet<String>()
            for (ex in c.getValue("existing").jsonArray.map { it.jsonObject }) {
                val id = ex.getValue("id").jsonPrimitive.content
                if (ex.getValue("deleted").jsonPrimitive.content == "true") trash += id
                else dedupe.addExisting(id, ex.getValue("title").jsonPrimitive.content, ex["sourceURL"].strOrNull())
            }
            val got = c.getValue("incoming").jsonArray.map { it.jsonObject }.map { inc ->
                val id = inc.getValue("id").jsonPrimitive.content
                val url = inc["sourceURL"].strOrNull()
                val d = dedupe.decide(id, inc.getValue("title").jsonPrimitive.content, url, id in trash && !dedupe.isActive(id))
                if (d != ImportRules.Decision.SKIP) {
                    dedupe.accept(id, url)
                    trash -= id
                }
                d.name.lowercase()
            }
            assertEquals(c.getValue("name").jsonPrimitive.content, c.getValue("expect").jsonArray.map { it.jsonPrimitive.content }, got)
        }
    }

    @Test fun paprika() = formatVectors("paprika.json")

    @Test fun mela() = formatVectors("mela.json")

    @Test fun recipeKeeper() = formatVectors("recipekeeper.json")

    @Test fun schemaOrg() = formatVectors("schemaorg-archive.json")

    @Test fun mealie() = formatVectors("mealie.json")

    private fun toJson(r: ArchiveRecipe): JsonObject = buildJsonObject {
        put("id", r.id)
        put("title", r.title)
        put("summary", r.summary)
        put("servings", r.servings)
        put("prepMinutes", r.prepMinutes)
        put("cookMinutes", r.cookMinutes)
        put("sourceURL", r.sourceUrl)
        put("sourceName", r.sourceName)
        put("notes", r.notes)
        put("nutrition", r.nutrition)
        put("rating", r.rating)
        put("isFavorite", r.isFavorite)
        put("tags", buildJsonArray { r.tags.forEach { t -> add(buildJsonObject { put("name", t.name); put("color", t.color) }) } })
        put("folders", JsonArray(r.folders.map { JsonPrimitive(it) }))
        put("ingredientsText", r.ingredientsText)
        put("stepsText", r.stepsText)
        put("createdAt", r.createdAt)
        put("photoCount", r.photos.take(ImportRules.MAX_PHOTOS).count { ImportRules.isImage(it.load()) })
    }

    /** Normalizes numbers (6 == 6.0) for comparison. */
    private fun norm(e: JsonElement): JsonElement = when (e) {
        is JsonObject -> JsonObject(e.mapValues { norm(it.value) })
        is JsonArray -> JsonArray(e.map(::norm))
        is JsonPrimitive -> if (!e.isString && e !is JsonNull && e.content.toBigDecimalOrNull() != null) {
            JsonPrimitive(e.content.toBigDecimal().stripTrailingZeros().toPlainString())
        } else e
    }

    private fun formatVectors(file: String) {
        val cases = Fixtures.vector(file).jsonObject.getValue("cases").jsonArray
        assertTrue(cases.isNotEmpty())
        for (case in cases) {
            val c = case.jsonObject
            val name = c.getValue("name").jsonPrimitive.content
            val path = File(vectorsDir(), c.getValue("file").jsonPrimitive.content)
            val expected = c.getValue("expected").jsonObject
            val detection = FormatDetector.detect(path.name, path)
            assertEquals("$name format", expected.getValue("format").jsonPrimitive.content, detection.format.key)
            assertEquals("$name container", expected.getValue("container").jsonPrimitive.content, detection.container.key)

            val recipes = mutableListOf<JsonObject>()
            val errors = mutableListOf<String>()
            val zip = if (detection.container == ArchiveContainer.ZIP) ZipSource(path) else null
            try {
                for (item in ArchiveImporter.items(path.name, detection, zip, if (zip == null) path.readBytes() else null)) {
                    when (item) {
                        is ImportItem.Recipe -> recipes += toJson(item.recipe)
                        is ImportItem.Failed -> errors += item.entry
                        is ImportItem.Total -> Unit
                    }
                }
            } finally {
                zip?.close()
            }
            val exp = expected.getValue("recipes").jsonArray.map { it.jsonObject }
            assertEquals("$name recipe count (got ${recipes.map { it["title"] }})", exp.size, recipes.size)
            for (e in exp) {
                val id = e.getValue("id").jsonPrimitive.content
                val got = recipes.firstOrNull { it.getValue("id").jsonPrimitive.content == id }
                    ?: throw AssertionError("$name: missing recipe $id (${e["title"]}); got ${recipes.map { it["id"] }}")
                for (key in e.keys) assertEquals("$name/${e["title"]}.$key", norm(e.getValue(key)), norm(got[key] ?: JsonNull))
                assertEquals("$name/${e["title"]} keys", e.keys, got.keys)
            }
            assertEquals("$name errors", expected.getValue("errors").jsonArray.map { it.jsonPrimitive.content }.sorted(), errors.sorted())
        }
    }
}
