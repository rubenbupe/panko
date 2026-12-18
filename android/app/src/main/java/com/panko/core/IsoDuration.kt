package com.panko.core

/** ISO 8601 durations (PT1H30M, P0DT1H, PT20M30S) → minutes (0 if invalid). */
object IsoDuration {
    private const val NUM = "(\\d+(?:[.,]\\d+)?)"
    private val regex = Regex(
        "^P(?:${NUM}W)?(?:${NUM}D)?(?:T(?:${NUM}H)?(?:${NUM}M)?(?:${NUM}S)?)?$",
        RegexOption.IGNORE_CASE,
    )

    fun minutes(iso: String?): Int {
        val s = iso?.trim() ?: return 0
        if (s.length < 2) return 0
        val m = regex.matchEntire(s) ?: return 0
        fun g(i: Int): Double = m.groupValues[i].replace(',', '.').toDoubleOrNull() ?: 0.0
        val seconds = g(1) * 7 * 86400 + g(2) * 86400 + g(3) * 3600 + g(4) * 60 + g(5)
        return (seconds / 60).toInt()
    }
}
