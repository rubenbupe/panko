package com.panko.core

import org.junit.Assert.assertEquals
import org.junit.Test
import java.time.LocalDate

class WidgetDatesTest {
    @Test fun shortDate() {
        assertEquals("sáb 5 dic", WidgetDates.short(LocalDate.of(2026, 12, 5)))
        assertEquals("lun 1 jun", WidgetDates.short(LocalDate.of(2026, 6, 1)))
        assertEquals("mié 31 dic", WidgetDates.short(LocalDate.of(2025, 12, 31)))
    }

    @Test fun weekCrossesMonthAndYear() {
        val days = WidgetDates.days(LocalDate.of(2026, 12, 28))
        assertEquals(7, days.size)
        assertEquals("2026-12-28", WidgetDates.key(days.first()))
        assertEquals("2027-01-03", WidgetDates.key(days.last()))
        assertEquals("dom", WidgetDates.weekday(days.last()))
    }
}
