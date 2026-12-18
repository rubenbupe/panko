package com.panko.core

import com.panko.app.R
import com.panko.i18n.AppLocale
import java.time.LocalDate

/**
 * Widget date texts ("sáb 5 dic"). Own abbreviations instead of SimpleDateFormat so as not to depend
 * on the ICU version (which sometimes adds a period: "dic.").
 */
object WidgetDates {
    // "|"-separated lists in resources (in JVM tests, with no initialized app, the Spanish ones are used).
    private val weekdays get() = AppLocale.strOr(R.string.widget_weekdays_short, "lun|mar|mié|jue|vie|sáb|dom").split('|')
    private val months get() = AppLocale.strOr(R.string.widget_months_short, "ene|feb|mar|abr|may|jun|jul|ago|sep|oct|nov|dic").split('|')

    fun weekday(date: LocalDate): String = weekdays[date.dayOfWeek.value - 1]
    fun month(date: LocalDate): String = months[date.monthValue - 1]

    /** "sáb 5 dic" (en: "Sat, Dec 5") */
    fun short(date: LocalDate): String =
        AppLocale.strOr(R.string.widget_date_short, "%1\$s %2\$d %3\$s").format(weekday(date), date.dayOfMonth, month(date))

    /** Plan day key ("yyyy-MM-dd"). */
    fun key(date: LocalDate): String = date.toString()

    /** The [count] days starting at [from] (inclusive). */
    fun days(from: LocalDate, count: Int = 7): List<LocalDate> = (0 until count).map { from.plusDays(it.toLong()) }
}
