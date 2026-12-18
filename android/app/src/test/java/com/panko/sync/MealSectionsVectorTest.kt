package com.panko.sync

import com.panko.core.Fixtures
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import org.junit.Assert.assertEquals
import org.junit.Test

/** shared/vectors/meal-sections.json: resolution, order and lookups of the space's meal sections (AR §4.5). */
class MealSectionsVectorTest {
    private fun JsonElement?.strOrNull() = (this as? JsonPrimitive)?.takeIf { it.isString }?.content

    @Test
    fun builtinIds() {
        val v = Fixtures.vector("meal-sections.json").jsonObject
        for ((key, id) in v["builtinIds"]!!.jsonObject) assertEquals(key, id.jsonPrimitive.content, MealSections.builtinId(key))
    }

    @Test
    fun cases() {
        val v = Fixtures.vector("meal-sections.json").jsonObject
        for (c in v["cases"]!!.jsonArray.map { it.jsonObject }) {
            val name = c["name"]!!.jsonPrimitive.content
            val records = c["records"]!!.jsonArray.map { it.jsonObject }.map { r ->
                MealSections.Record(r["id"]!!.jsonPrimitive.content, r.filterKeys { it != "id" })
            }
            val sections = MealSections.resolve(records)
            val expect = c["expect"]!!.jsonArray.map { it.jsonObject }
            assertEquals(name, expect.map { listOf(it["id"].strOrNull(), it["ref"].strOrNull(), it["title"].strOrNull()) },
                sections.map { listOf(it.id, it.ref, it.title) })
            for (l in c["lookups"]?.jsonArray.orEmpty().map { it.jsonObject }) {
                assertEquals("$name: ${l["meal"]}", l["expect"].strOrNull(), MealSections.effective(sections, l["meal"].strOrNull()))
            }
        }
    }
}
