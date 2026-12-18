package com.panko.core

import kotlinx.serialization.json.int
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

class IsoDurationTest {
    @Test
    fun parsesAllFixtureDurations() {
        val cases = Fixtures.json("durations.json").jsonArray
        assertTrue(cases.isNotEmpty())
        for (case in cases) {
            val o = case.jsonObject
            val iso = o.getValue("iso").jsonPrimitive.content
            assertEquals("minutes('$iso')", o.getValue("minutes").jsonPrimitive.int, IsoDuration.minutes(iso))
        }
    }
}
