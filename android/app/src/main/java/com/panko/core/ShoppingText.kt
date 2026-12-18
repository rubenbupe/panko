package com.panko.core

import com.panko.app.R
import java.time.Instant
import java.time.LocalDate
import java.time.ZoneId
import java.time.format.DateTimeFormatter

/** Shopping line independent of the data layer. */
data class ShoppingLine(
    val name: String,
    val quantity: Double?,
    val unit: String?,
    val category: String,
    val isChecked: Boolean = false,
)

/** Shopping text to copy (docs/SPEC.md → Shopping text to copy). */
object ShoppingText {
    /** "200 g harina", "1½ tazas leche", "Sal". */
    fun line(name: String, quantity: Double?, unit: String?, decimals: Boolean = false): String {
        val q = quantity ?: return name
        return listOf(Scaling.formatQuantity(q, unit, decimals), UnitConverter.displayUnit(unit, q), name)
            .filter { it.isNotBlank() }
            .joinToString(" ")
    }

    /** Unchecked items grouped by aisle (in aisle order) with the aisle as a header. */
    fun copyText(items: List<ShoppingLine>, decimals: Boolean = false): String =
        items.filter { !it.isChecked }
            .groupBy { it.category }
            .toList()
            .sortedBy { (category, _) -> ShoppingCategorizer.order(category) }
            .joinToString("\n\n") { (category, group) ->
                ShoppingCategorizer.label(category) + "\n" + group.joinToString("\n") { line(it.name, it.quantity, it.unit, decimals) }
            }
}

/** Relative time in the app language ("5 min ago", "yesterday"); Spanish without an app (JVM tests). */
object RelativeTime {
    private val dateFormatter: DateTimeFormatter
        get() = DateTimeFormatter.ofPattern(CoreText.str(R.string.core_date_medium_pattern, "d MMM yyyy"), CoreText.locale())

    fun format(thenMs: Long, nowMs: Long, zone: ZoneId = ZoneId.systemDefault()): String {
        val diff = (nowMs - thenMs).coerceAtLeast(0)
        val minutes = diff / 60_000
        val hours = minutes / 60
        val thenDay = Instant.ofEpochMilli(thenMs).atZone(zone).toLocalDate()
        val today = Instant.ofEpochMilli(nowMs).atZone(zone).toLocalDate()
        val days = today.toEpochDay() - thenDay.toEpochDay()
        return when {
            minutes < 1 -> CoreText.str(R.string.core_ago_moment, "hace un momento")
            minutes < 60 -> CoreText.str(R.string.core_ago_minutes, "hace %1\$d min", minutes)
            hours < 24 && days == 0L -> CoreText.plural(R.plurals.core_ago_hours, hours, "hace %1\$d hora", "hace %1\$d horas")
            days == 1L -> CoreText.str(R.string.core_yesterday, "ayer")
            days < 7 -> CoreText.plural(R.plurals.core_ago_days, days, "hace %1\$d día", "hace %1\$d días")
            days < 31 -> CoreText.plural(R.plurals.core_ago_weeks, days / 7, "hace %1\$d semana", "hace %1\$d semanas")
            else -> CoreText.str(R.string.core_on_date, "el %1\$s", dateFormatter.format(thenDay).replace(".", ""))
        }
    }

    /** Relative date of a post: "3 weeks ago", "last month", "4 months ago", "2 years ago". */
    fun formatAgo(thenMs: Long, nowMs: Long, zone: ZoneId = ZoneId.systemDefault()): String {
        val thenDay = Instant.ofEpochMilli(thenMs).atZone(zone).toLocalDate()
        val today = Instant.ofEpochMilli(nowMs).atZone(zone).toLocalDate()
        val days = today.toEpochDay() - thenDay.toEpochDay()
        if (days < 31) return format(thenMs, nowMs, zone)
        val months = java.time.Period.between(thenDay, today).toTotalMonths()
        return when {
            months <= 1 -> CoreText.str(R.string.core_last_month, "el mes pasado")
            months < 12 -> CoreText.plural(R.plurals.core_ago_months, months, "hace %1\$d mes", "hace %1\$d meses")
            else -> CoreText.plural(R.plurals.core_ago_years, months / 12, "hace %1\$d año", "hace %1\$d años")
        }
    }

    fun formatDay(day: LocalDate): String = dateFormatter.format(day)
}
