package com.panko.core

import kotlinx.serialization.json.int
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

class TimerDetectorTest {
    @Test
    fun detectsAllFixtureTimers() {
        val cases = Fixtures.cases("timers.json")
        assertTrue(cases.isNotEmpty())
        for (case in cases) {
            val o = case.jsonObject
            val step = o.getValue("step").jsonPrimitive.content
            val expected = o.getValue("seconds").jsonArray.map { it.jsonPrimitive.int }
            assertEquals("detectTimers('$step')", expected, detectTimers(step))
        }
    }

    @Test
    fun formatsCountdown() {
        assertEquals("25:00", TimerDetector.format(1500))
        assertEquals("1:00:00", TimerDetector.format(3600))
    }
}
