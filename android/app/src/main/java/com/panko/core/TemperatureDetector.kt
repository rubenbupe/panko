package com.panko.core

data class Temperature(val value: Int, val unit: String, val match: String, val start: Int, val end: Int)

fun detectTemperatures(text: String): List<Temperature> = TemperatureDetector.detect(text)

/**
 * Temperatures in a step's text (fixture temperatures.json):
 * `180 ºC`, `200°C`, `350 °F`, `425 F` (standalone letter as a whole word) and `220 grados` (a temperature word of
 * any lexicon = C).
 */
object TemperatureDetector {
    private val regex = Regex(
        "(?<![\\d\\p{L}])(\\d+)(?:" +
            "\\s?[º°˚]\\s?([CFcf])(?![\\p{L}\\d])" + // 180 ºC / 200°C
            "|\\s?([CF])(?![\\p{L}\\d])" + // 425 F
            "|\\s+(\\p{L}+)(?![\\p{L}\\p{N}_])" + // 220 grados (checked against the lexicons below)
            ")",
        RegexOption.IGNORE_CASE,
    )

    fun detect(text: String): List<Temperature> = regex.findAll(text).mapNotNull { m ->
        val value = m.groupValues[1].toIntOrNull() ?: return@mapNotNull null
        val symbolUnit = m.groupValues[2]
        val bareUnit = m.groupValues[3]
        val unit = when {
            symbolUnit.isNotEmpty() -> symbolUnit.uppercase()
            bareUnit.isNotEmpty() -> {
                // Standalone letter: only uppercase and with ≥ 2 digits ("2 C" is usually "2 cups").
                if (bareUnit != bareUnit.uppercase() || m.groupValues[1].length < 2) return@mapNotNull null
                bareUnit
            }
            Lexicon.fold(m.groupValues[4]) in Lexicon.merged.temperatureWords -> "C"
            else -> return@mapNotNull null
        }
        Temperature(value, unit, m.value, m.range.first, m.range.last + 1)
    }.toList()
}
