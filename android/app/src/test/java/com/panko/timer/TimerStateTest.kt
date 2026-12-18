package com.panko.timer

import com.panko.shortcuts.AppShortcuts
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class TimerStateTest {
    private val t0 = 1_000_000L

    @Test fun remainingRoundsUpAndClamps() {
        val t = RunningTimer.start("id", "Hornear", 90, now = t0)
        assertEquals(90, t.remainingSeconds(t0))
        assertEquals(90, t.remainingSeconds(t0 + 1))
        assertEquals(1, t.remainingSeconds(t0 + 89_001))
        assertEquals(0, t.remainingSeconds(t0 + 200_000))
        assertTrue(t.isDone(t0 + 90_000))
        assertFalse(t.isDone(t0 + 89_999))
        assertEquals(0.5f, t.progress(t0 + 45_000), 0.001f)
    }

    @Test fun pauseResumeKeepsRemaining() {
        val t = RunningTimer.start("id", "Hervir", 60, now = t0)
        val p = t.pause(t0 + 20_000)
        assertTrue(p.isPaused)
        assertEquals(40, p.remainingSeconds(t0 + 999_999)) // congelado
        assertFalse(p.isDone(t0 + 999_999))
        val r = p.resume(t0 + 100_000)
        assertEquals(t0 + 140_000, r.endsAt)
        assertEquals(40, r.remainingSeconds(t0 + 100_000))
        assertEquals(r, r.resume(t0)) // idempotente
    }

    @Test fun addMinuteRunningPausedAndExpired() {
        val t = RunningTimer.start("id", "x", 60, now = t0)
        val plus = t.addTime(60_000, now = t0 + 10_000)
        assertEquals(t0 + 120_000, plus.endsAt)
        assertEquals(120_000, plus.durationMs)
        assertEquals(60, plus.totalSeconds) // identifies the original timer
        val paused = t.pause(t0 + 30_000).addTime(60_000)
        assertEquals(90, paused.remainingSeconds())
        val expired = t.addTime(60_000, now = t0 + 300_000)
        assertEquals(t0 + 360_000, expired.endsAt)
    }

    @Test fun withRemainingRestartsRing() {
        val t = RunningTimer.start("id", "x", 600, now = t0)
        val e = t.withRemaining(120_000, now = t0 + 300_000)
        assertEquals(t0 + 420_000, e.endsAt)
        assertEquals(0f, e.progress(t0 + 300_000), 0.001f)
        assertEquals(600, e.totalSeconds)
        val p = t.pause(t0 + 1_000).withRemaining(30_000)
        assertTrue(p.isPaused)
        assertEquals(30, p.remainingSeconds(t0 + 999_999))
    }

    @Test fun codecRoundTripAndPartition() {
        val running = RunningTimer.start("a", "Hornear · Tortilla", 600, now = t0, link = "panko://cook/r1")
        val paused = RunningTimer.start("b", "Reposar", 300, now = t0).pause(t0 + 1000)
        val justDone = RunningTimer.start("c", "Hervir", 10, now = t0)
        val oldDone = RunningTimer.start("d", "Viejo", 10, now = t0 - 3_600_000)
        val all = listOf(running, paused, justDone, oldDone)
        assertEquals(all, TimerCodec.decode(TimerCodec.encode(all)))
        assertEquals(emptyList<RunningTimer>(), TimerCodec.decode("garbage"))
        assertEquals(emptyList<RunningTimer>(), TimerCodec.decode(null))
        // Old JSON / without the new fields
        assertEquals(1, TimerCodec.decode("""[{"id":"x","label":"y","totalSeconds":5,"endsAt":1}]""").size)

        val (alive, recent) = TimerCodec.partitionOnLoad(all, now = t0 + 20_000)
        assertEquals(listOf("a", "b"), alive.map { it.id })
        assertEquals(listOf("c"), recent.map { it.id })
    }

    @Test fun recentShortcutOrder() {
        assertEquals(listOf("c", "a", "b"), AppShortcuts.recentOrder(listOf("a", "b", "c"), "c", 3))
        assertEquals(listOf("d", "a", "b"), AppShortcuts.recentOrder(listOf("a", "b", "c"), "d", 3))
        assertEquals(listOf("a"), AppShortcuts.recentOrder(emptyList(), "a", 3))
    }
}
