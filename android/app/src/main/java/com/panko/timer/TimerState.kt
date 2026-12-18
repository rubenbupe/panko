package com.panko.timer

import kotlinx.serialization.Serializable
import kotlinx.serialization.builtins.ListSerializer
import kotlinx.serialization.json.Json

/**
 * Running or paused timer. Immutable and serializable: saved to disk so the app's strip,
 * notifications and alarms can be rebuilt after process death.
 *
 * @param totalSeconds duration it was created with (identifies a step's timer).
 * @param durationMs current duration, including "+1 min" additions (for the progress bar).
 * @param endsAt end time in epoch milliseconds while running.
 * @param pausedRemainingMs remaining time frozen while paused (null = running).
 * @param link `panko://…` link that opens the recipe or cook mode when tapping the notification.
 */
@Serializable
data class RunningTimer(
    val id: String,
    val label: String,
    val totalSeconds: Int,
    val endsAt: Long,
    val durationMs: Long = totalSeconds * 1000L,
    val pausedRemainingMs: Long? = null,
    val link: String? = null,
) {
    val isPaused: Boolean get() = pausedRemainingMs != null

    fun remainingMs(now: Long = System.currentTimeMillis()): Long =
        (pausedRemainingMs ?: (endsAt - now)).coerceAtLeast(0)

    /** Remaining seconds rounded up (a countdown shows 00:01 until the end). */
    fun remainingSeconds(now: Long = System.currentTimeMillis()): Int = ((remainingMs(now) + 999) / 1000).toInt()

    fun isDone(now: Long = System.currentTimeMillis()): Boolean = !isPaused && endsAt <= now

    /** Elapsed fraction 0..1. */
    fun progress(now: Long = System.currentTimeMillis()): Float =
        if (durationMs <= 0) 1f else (1f - remainingMs(now).toFloat() / durationMs).coerceIn(0f, 1f)

    fun pause(now: Long = System.currentTimeMillis()): RunningTimer =
        if (isPaused) this else copy(pausedRemainingMs = remainingMs(now))

    fun resume(now: Long = System.currentTimeMillis()): RunningTimer =
        if (!isPaused) this else copy(endsAt = now + pausedRemainingMs!!, pausedRemainingMs = null)

    fun addTime(ms: Long, now: Long = System.currentTimeMillis()): RunningTimer =
        if (isPaused) {
            copy(pausedRemainingMs = pausedRemainingMs!! + ms, durationMs = durationMs + ms)
        } else {
            // If it had already expired, the extra minute counts from now.
            copy(endsAt = maxOf(endsAt, now) + ms, durationMs = durationMs + ms)
        }

    /** Sets the remaining time to [ms] (and the duration, so the ring is full again). */
    fun withRemaining(ms: Long, now: Long = System.currentTimeMillis()): RunningTimer =
        if (isPaused) copy(pausedRemainingMs = ms, durationMs = ms) else copy(endsAt = now + ms, durationMs = ms)

    companion object {
        fun start(id: String, label: String, seconds: Int, now: Long = System.currentTimeMillis(), link: String? = null) =
            RunningTimer(id, label, seconds, now + seconds * 1000L, link = link)
    }
}

/** Tolerant serialization (corrupt JSON doesn't prevent startup). */
object TimerCodec {
    private val json = Json { ignoreUnknownKeys = true; encodeDefaults = true }
    private val serializer = ListSerializer(RunningTimer.serializer())

    fun encode(timers: List<RunningTimer>): String = json.encodeToString(serializer, timers)

    fun decode(text: String?): List<RunningTimer> =
        if (text.isNullOrBlank()) emptyList() else runCatching { json.decodeFromString(serializer, text) }.getOrDefault(emptyList())

    /**
     * When loading after a process restart: separates the ones still alive from the expired ones.
     * Those expired less than [graceMs] ago must still alert (the alarm may arrive right after);
     * older ones are silently dropped (the alarm already fired or the user wasn't around).
     */
    fun partitionOnLoad(timers: List<RunningTimer>, now: Long, graceMs: Long = 60_000): Pair<List<RunningTimer>, List<RunningTimer>> {
        val alive = timers.filter { !it.isDone(now) }
        val recent = timers.filter { it.isDone(now) && now - it.endsAt <= graceMs }
        return alive to recent
    }
}
