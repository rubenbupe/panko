package com.panko.core

fun detectTimers(step: String): List<Int> = TimerDetector.detect(step)

/**
 * Detects times in a step ("25 minutos", "1-2 horas", "1 hr") → seconds, in order of appearance. The word after the
 * number must be a duration word of every lexicon (or a units.json step symbol, "h") of a unit used in steps.
 */
object TimerDetector {
    private const val NUM = "(\\d+(?:[.,]\\d+)?)"
    private const val MAX_SECONDS = 7 * 24 * 3600

    /** Folded duration word or step symbol → seconds (units with `inSteps`). */
    private val stepUnits: Map<String, Int> by lazy {
        val out = HashMap<String, Int>()
        for ((word, unit) in Lexicon.merged.durationWords) {
            val info = Lexicon.units.durations.getValue(unit)
            if (info.inSteps) out[word] = info.seconds
        }
        for (info in Lexicon.units.durations.values) {
            if (info.inSteps) for (sym in info.stepSymbols) out[sym.lowercase()] = info.seconds
        }
        out
    }

    private val regex: Regex by lazy {
        Regex(
            "(?<![\\d\\p{L}])$NUM(?:\\s*(?:-|–|${Lexicon.alternation(Lexicon.merged.rangeWords)})\\s*$NUM)?\\s*" +
                "(\\p{L}+)(?![\\p{L}\\p{N}_])",
            RegexOption.IGNORE_CASE,
        )
    }

    data class Match(val seconds: Int, val start: Int, val end: Int)

    fun detect(step: String): List<Int> = matches(step).map { it.seconds }

    /** Like [detect] but with the position of the text that produced it. */
    fun matches(step: String): List<Match> = regex.findAll(step).mapNotNull { m ->
        val mult = stepUnits[Lexicon.fold(m.groupValues[3])] ?: return@mapNotNull null
        val a = m.groupValues[1].replace(',', '.').toDoubleOrNull() ?: return@mapNotNull null
        val b = m.groupValues[2].replace(',', '.').toDoubleOrNull()
        val total = (if (b != null) maxOf(a, b) else a) * mult
        if (!total.isFinite() || total > MAX_SECONDS) return@mapNotNull null
        total.toInt().takeIf { it > 0 }?.let { Match(it, m.range.first, m.range.last + 1) }
    }.toList()

    /** "25:00", "1:00:00". */
    fun format(seconds: Int): String {
        val s = seconds.coerceAtLeast(0)
        val h = s / 3600
        val m = (s % 3600) / 60
        val sec = s % 60
        return if (h > 0) "%d:%02d:%02d".format(h, m, sec) else "%d:%02d".format(m, sec)
    }
}
