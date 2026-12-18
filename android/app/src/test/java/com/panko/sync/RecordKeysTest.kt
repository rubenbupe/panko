package com.panko.sync

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotEquals
import org.junit.Test

/**
 * Built-in meal sections have the same fixed id in every space (AR §4.5), so sync_records keeps one copy per space
 * ([RecordKeys]); other record types keep their plain id.
 */
class RecordKeysTest {
    private val spaceA = "0b7c2a4e-1111-4a5b-8c9d-000000000001"
    private val spaceB = "0b7c2a4e-2222-4a5b-8c9d-000000000002"
    private val dinner = MealSections.builtinId("dinner")

    @Test
    fun builtInSectionIsStoredOncePerSpace() {
        val a = RecordKeys.local(RecordTypes.MEAL_SECTION, dinner, spaceA)
        val b = RecordKeys.local(RecordTypes.MEAL_SECTION, dinner, spaceB)
        assertNotEquals(a, b)
        // Both sync under the section's own id.
        assertEquals(dinner, RecordKeys.wire(RecordTypes.MEAL_SECTION, a))
        assertEquals(dinner, RecordKeys.wire(RecordTypes.MEAL_SECTION, b))
    }

    @Test
    fun localOnlySectionKeepsItsId() {
        assertEquals(dinner, RecordKeys.local(RecordTypes.MEAL_SECTION, dinner, null))
        assertEquals(dinner, RecordKeys.wire(RecordTypes.MEAL_SECTION, dinner))
    }

    @Test
    fun localKeyIsIdempotent() {
        val a = RecordKeys.local(RecordTypes.MEAL_SECTION, dinner, spaceA)
        // Re-keying a stored id (e.g. moving a copy to another space) starts from its wire id.
        assertEquals(a, RecordKeys.local(RecordTypes.MEAL_SECTION, a, spaceA))
        assertEquals(RecordKeys.local(RecordTypes.MEAL_SECTION, dinner, spaceB), RecordKeys.local(RecordTypes.MEAL_SECTION, a, spaceB))
    }

    @Test
    fun otherTypesAreNotScoped() {
        val id = "5d8f6a1c-3333-4a5b-8c9d-000000000003"
        for (type in RecordTypes.all + RecordTypes.COOK_LOG + RecordTypes.FEED_ITEM_STATE) {
            assertEquals(type, id, RecordKeys.local(type, id, spaceA))
            assertEquals(type, id, RecordKeys.wire(type, id))
        }
    }

    @Test
    fun eachSpaceResolvesItsOwnCopy() {
        // Dinner renamed in space A only: space B's records (read by wire id) still show the default name.
        val storedA = RecordKeys.local(RecordTypes.MEAL_SECTION, dinner, spaceA)
        val inA = listOf(MealSections.Record(RecordKeys.wire(RecordTypes.MEAL_SECTION, storedA), mapOf("title" to kotlinx.serialization.json.JsonPrimitive("Supper"))))
        assertEquals("Supper", MealSections.resolve(inA).first { it.id == dinner }.title)
        assertEquals(null, MealSections.resolve(emptyList()).first { it.id == dinner }.title)
    }
}
