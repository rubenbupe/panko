package com.panko.core

import java.text.Normalizer

object TextUtils {
    private val diacritics = Regex("\\p{Mn}+")
    private val whitespace = Regex("\\s+")

    /** Lowercase, no accents (ñ → n), collapsed spaces. */
    fun normalize(text: String): String {
        val decomposed = Normalizer.normalize(text.lowercase(), Normalizer.Form.NFD)
        return decomposed.replace(diacritics, "").replace(whitespace, " ").trim()
    }

    fun collapseWhitespace(text: String): String = text.replace(whitespace, " ").trim()

    /** "45 min", "1 h", "1 h 30 min"; empty if 0. */
    fun formatMinutes(minutes: Int): String {
        if (minutes <= 0) return ""
        val h = minutes / 60
        val m = minutes % 60
        return when {
            h == 0 -> "$m min"
            m == 0 -> "$h h"
            else -> "$h h $m min"
        }
    }

    /** First http(s) URL in a text (e.g. what's shared from the browser). */
    fun extractUrl(text: String): String? =
        Regex("https?://[^\\s\"'<>]+", RegexOption.IGNORE_CASE).find(text)?.value?.trimEnd('.', ',', ')', ';')
}

/** Section headers: a line ending in ':' or starting with '#'. */
object RecipeText {
    fun lines(text: String): List<String> = text.lines().map { it.trim() }.filter { it.isNotEmpty() }

    fun isSection(line: String): Boolean {
        val t = line.trim()
        return t.isNotEmpty() && (t.endsWith(":") || t.startsWith("#"))
    }

    fun sectionName(line: String): String = line.trim().trimStart('#').trimEnd(':').trim()

    /** A numbered step of the steps text, with the section it belongs to. */
    data class Step(val number: Int, val text: String, val section: String?)

    sealed interface StepLine {
        data class Section(val name: String) : StepLine
        data class Numbered(val step: Step) : StepLine
    }

    fun stepLines(stepsText: String): List<StepLine> {
        val out = mutableListOf<StepLine>()
        var n = 0
        var section: String? = null
        for (line in lines(stepsText)) {
            if (isSection(line)) {
                section = sectionName(line)
                out += StepLine.Section(section)
            } else {
                n++
                out += StepLine.Numbered(Step(n, line, section))
            }
        }
        return out
    }

    fun steps(stepsText: String): List<Step> =
        stepLines(stepsText).filterIsInstance<StepLine.Numbered>().map { it.step }
}
