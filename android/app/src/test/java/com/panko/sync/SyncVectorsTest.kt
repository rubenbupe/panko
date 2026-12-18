package com.panko.sync

import com.panko.core.Fixtures
import com.panko.sync.Canon
import com.panko.sync.DeterministicIds
import com.panko.sync.Durations
import com.panko.sync.FieldValue
import com.panko.sync.Hlc
import com.panko.sync.Merge
import com.panko.sync.RecordCodec
import com.panko.sync.RecordTypes
import com.panko.sync.Sections
import com.panko.sync.UrlNormalizer
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.booleanOrNull
import kotlinx.serialization.json.int
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import kotlinx.serialization.json.long
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/** Vectores de conformidad (shared/vectors): hlc, merge, sections, durations, url-normalize, ids. */
class SyncVectorsTest {
    private fun JsonElement.str() = jsonPrimitive.content
    private fun JsonElement?.strOrNull() = (this as? JsonPrimitive)?.takeIf { it.isString }?.content

    @Test
    fun hlc() {
        val v = Fixtures.vector("hlc.json").jsonObject
        for (case in v["clock"]!!.jsonArray) {
            val c = case.jsonObject
            val clock = Hlc(c["node"]!!.str(), c["initial"].strOrNull())
            for (step in c["steps"]!!.jsonArray) {
                val s = step.jsonObject
                when (s["op"]!!.str()) {
                    "now" -> assertEquals(c["name"]!!.str(), s["expect"]!!.str(), clock.now(s["pt"]!!.jsonPrimitive.long))
                    "observe" -> clock.observe(s["hlc"]!!.str())
                }
                assertEquals(c["name"]!!.str() + " state", s["state"]!!.str(), clock.current())
            }
        }
        for (case in v["compare"]!!.jsonArray) {
            val c = case.jsonObject
            assertEquals(c["expect"]!!.jsonPrimitive.int, Hlc.compare(c["a"]!!.str(), c["b"]!!.str()))
        }
        v["parse"]!!.jsonObject["valid"]!!.jsonArray.forEach { assertTrue(it.str(), Hlc.isValid(it.str())) }
        v["parse"]!!.jsonObject["invalid"]!!.jsonArray.forEach { assertFalse(it.str(), Hlc.isValid(it.str())) }
        for (case in v["fromMs"]!!.jsonArray) {
            val c = case.jsonObject
            assertEquals(c["expect"]!!.str(), Hlc.fromMs(c["ms"]!!.jsonPrimitive.long, c["node"]!!.str()))
        }
        assertEquals(Hlc.ZERO, v["zero"]!!.str())
    }

    private fun fieldMap(e: JsonElement?): Map<String, FieldValue>? =
        (e as? JsonObject)?.mapValues { (_, f) -> FieldValue(f.jsonObject["v"]!!, f.jsonObject["t"]!!.str()) }

    @Test
    fun merge() {
        for (case in Fixtures.vector("merge.json").jsonObject["cases"]!!.jsonArray) {
            val c = case.jsonObject
            val name = c["name"]!!.str()
            val r = Merge.mergeRecord(fieldMap(c["local"]), c["localDirty"]!!.jsonArray.map { it.str() }, fieldMap(c["remote"])!!)
            val expect = c["expect"]!!.jsonObject
            val fields = fieldMap(expect["fields"])!!
            assertEquals(name, fields.keys, r.fields.keys)
            for ((k, f) in fields) {
                assertEquals("$name.$k.t", f.t, r.fields[k]!!.t)
                assertEquals("$name.$k.v", Canon.of(f.v), Canon.of(r.fields[k]!!.v))
            }
            assertEquals(name, expect["dirty"]!!.jsonArray.map { it.str() }, r.dirty)
            assertEquals(name, expect["changed"]!!.jsonArray.map { it.str() }, r.changed)
            assertEquals(name, (expect["visible"] as? JsonPrimitive)?.booleanOrNull, r.visible)
        }
    }

    @Test
    fun canonNumbers() {
        assertEquals("600", Canon.number("600.0"))
        assertEquals("0.5", Canon.number("0.5"))
        assertEquals("1e-7", Canon.number("1.0E-7"))
        assertEquals("1e+21", Canon.number("1.0E21"))
        assertEquals("-2.25", Canon.number("-2.25"))
        assertEquals("{\"a\":1,\"b\":[true,null,\"ñ\\n\"]}", Canon.of(kotlinx.serialization.json.Json.parseToJsonElement("{\"b\":[true,null,\"ñ\\n\"],\"a\":1.0}")))
    }

    /** Subset comparison (shared/vectors/README.md). */
    private fun assertSubset(path: String, expect: JsonElement, actual: JsonElement?) {
        when (expect) {
            is JsonNull -> assertTrue("$path: expected null, was $actual", actual == null || actual is JsonNull)
            is JsonObject -> {
                assertTrue("$path: expected object, was $actual", actual is JsonObject)
                for ((k, v) in expect) assertSubset("$path.$k", v, (actual as JsonObject)[k])
            }
            is JsonArray -> {
                assertTrue("$path: expected array, was $actual", actual is JsonArray)
                val a = actual as JsonArray
                assertEquals("$path: length", expect.size, a.size)
                expect.forEachIndexed { i, e -> assertSubset("$path[$i]", e, a[i]) }
            }
            is JsonPrimitive -> {
                assertTrue("$path: expected $expect, was $actual", actual is JsonPrimitive)
                val a = actual as JsonPrimitive
                if (!expect.isString && expect.content.toDoubleOrNull() != null) {
                    assertEquals(path, expect.content.toDouble(), a.content.toDouble(), 1e-9)
                } else {
                    assertEquals(path, expect.content, a.content)
                    assertEquals("$path (type)", expect.isString, a.isString)
                }
            }
        }
    }

    @Test
    fun sections() {
        for (case in Fixtures.vector("sections.json").jsonObject["cases"]!!.jsonArray) {
            val c = case.jsonObject
            val name = c["name"]!!.str()
            val lines = c["lines"]!!.jsonArray.map { it.str() }
            val out = Sections.toSections(lines, c["kind"]!!.str())
            assertSubset(name, c["expect"]!!, out)
            // Inverse: non-empty trimmed lines, headers as "<name>:".
            val expected = lines.map { it.trim() }.filter { it.isNotEmpty() }.map {
                if (com.panko.core.RecipeText.isSection(it)) com.panko.core.RecipeText.sectionName(it) + ":" else it
            }
            assertEquals(name, expected, Sections.fromSections(c["expect"]))
        }
    }

    @Test
    fun durations() {
        val v = Fixtures.vector("durations.json").jsonObject
        for (c in v["parseMinutes"]!!.jsonArray.map { it.jsonObject }) {
            assertEquals(c["iso"]!!.str(), (c["minutes"] as? JsonPrimitive)?.content?.toIntOrNull(), Durations.parseMinutes(c["iso"]!!.str()))
        }
        for (c in v["formatMinutes"]!!.jsonArray.map { it.jsonObject }) {
            assertEquals(c["iso"]!!.str(), Durations.formatMinutes(c["minutes"]!!.jsonPrimitive.int))
        }
        for (c in v["normalize"]!!.jsonArray.map { it.jsonObject }) {
            assertEquals(c["iso"]!!.str(), c["expect"].strOrNull(), Durations.normalize(c["iso"]!!.str()))
        }
    }

    @Test
    fun urlNormalize() {
        for (c in Fixtures.vector("url-normalize.json").jsonObject["cases"]!!.jsonArray.map { it.jsonObject }) {
            val input = c["input"]!!.str()
            val out = UrlNormalizer.normalize(input)
            val expect = c["expect"]
            if (expect == null || expect is JsonNull) {
                assertNull(input, out)
                continue
            }
            val e = expect.jsonObject
            assertEquals(input, e["url"]!!.str(), out!!.url)
            assertEquals(input, e["platform"].strOrNull(), out.platform)
            assertEquals(input, e["videoId"].strOrNull(), out.videoId)
            assertEquals(input, e["shortLink"]!!.jsonPrimitive.booleanOrNull, out.shortLink)
        }
    }

    @Test
    fun ids() {
        val v = Fixtures.vector("ids.json").jsonObject
        assertEquals(v["namespace"]!!.str(), DeterministicIds.NAMESPACE.toString())
        for (c in v["cases"]!!.jsonArray.map { it.jsonObject }) {
            val out = when (c["fn"]!!.str()) {
                "feedItemStateId" -> DeterministicIds.feedItemStateId(c["itemId"]!!.str())
                "mealSectionId" -> com.panko.sync.MealSections.builtinId(c["key"]!!.str())
                else -> DeterministicIds.feedItemId(c["sourceId"]!!.str(), c["guid"]!!.str())
            }
            assertEquals(c["expect"]!!.str(), out)
        }
    }

    @Test
    fun localEditsOnlyChangedFields() {
        val values = RecordCodec.toValues(
            RecordTypes.RECIPE,
            com.panko.data.db.RecipeEntity(id = "0b9f6a3e-2c1d-4e5f-8a7b-9c0d1e2f3a4b", title = "Tortilla", createdAt = 1, ingredientsText = "2 huevos"),
            null,
        ).toMutableMap()
        // Data the UI doesn't represent: non-standard totalTime, structured note on an ingredient.
        values["prepTime"] = JsonPrimitive("PT90M")
        values["ingredients"] = kotlinx.serialization.json.Json.parseToJsonElement(
            "[{\"name\":null,\"items\":[{\"text\":\"2 huevos\",\"note\":\"camperos\"}]}]",
        )
        val id = "0b9f6a3e-2c1d-4e5f-8a7b-9c0d1e2f3a4b"
        val projected = RecordCodec.project(RecordTypes.RECIPE, id, values, null, 1, null) as com.panko.data.db.RecipeEntity
        assertEquals(90, projected.prepMinutes)
        assertTrue(RecordCodec.localEdits(RecordTypes.RECIPE, id, projected, values, null).isEmpty())
        val edited = projected.copy(title = "Tortilla de patatas", ingredientsText = "2 huevos\n1 cebolla")
        val edits = RecordCodec.localEdits(RecordTypes.RECIPE, id, edited, values, null)
        assertEquals(setOf("title", "ingredients"), edits.keys)
        val items = edits["ingredients"]!!.jsonArray[0].jsonObject["items"]!!.jsonArray
        assertEquals("camperos", items[0].jsonObject["note"]!!.str())
        assertEquals("cebolla", items[1].jsonObject["name"]!!.str())
    }
}
