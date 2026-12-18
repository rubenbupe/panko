package com.panko.ui.plan

import androidx.compose.animation.core.Spring
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.animation.core.spring
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.gestures.Orientation
import androidx.compose.foundation.gestures.draggable
import androidx.compose.foundation.gestures.rememberDraggableState
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.wrapContentHeight
import androidx.compose.foundation.pager.HorizontalPager
import androidx.compose.foundation.pager.PagerState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.clipToBounds
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.selected
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.IntOffset
import androidx.compose.ui.unit.dp
import java.time.DayOfWeek
import java.time.LocalDate
import java.time.YearMonth
import java.time.format.DateTimeFormatter
import java.time.temporal.ChronoUnit
import java.time.temporal.TemporalAdjusters
import kotlin.math.roundToInt
import androidx.compose.runtime.remember
import androidx.compose.ui.res.pluralStringResource
import androidx.compose.ui.res.stringArrayResource
import androidx.compose.ui.res.stringResource
import com.panko.app.R
import com.panko.i18n.AppLocale

/** Center page of the month pager (current month); allows navigating ~80 years each way. */
internal const val MONTH_BASE_PAGE = 1000

/** Center page of the week pager (current week); ~90 years each way. */
internal const val WEEK_BASE_PAGE = 5000

/** Height of a row of days and spacing between rows. The month view always has 6 rows. */
private val ROW_HEIGHT = 44.dp
private val ROW_GAP = 2.dp
private const val MONTH_ROWS = 6
internal val CALENDAR_COLLAPSED_HEIGHT = ROW_HEIGHT
internal val CALENDAR_EXPANDED_HEIGHT = ROW_HEIGHT * MONTH_ROWS + ROW_GAP * (MONTH_ROWS - 1)

internal fun monthForPage(page: Int, base: YearMonth): YearMonth = base.plusMonths((page - MONTH_BASE_PAGE).toLong())
internal fun pageForMonth(month: YearMonth, base: YearMonth): Int = MONTH_BASE_PAGE + ChronoUnit.MONTHS.between(base, month).toInt()

/** First day of the week of page [page]; [baseWeek] is the start of the current week. */
internal fun weekForPage(page: Int, baseWeek: LocalDate): LocalDate = baseWeek.plusWeeks((page - WEEK_BASE_PAGE).toLong())
internal fun pageForWeek(day: LocalDate, baseWeek: LocalDate, weekStart: DayOfWeek): Int =
    WEEK_BASE_PAGE + ChronoUnit.WEEKS.between(baseWeek, day.with(TemporalAdjusters.previousOrSame(weekStart))).toInt()

/** First day of the 6-week grid of [month]. */
internal fun monthGridStart(month: YearMonth, weekStart: DayOfWeek): LocalDate =
    month.atDay(1).with(TemporalAdjusters.previousOrSame(weekStart))

/** Row (0–5) of [day] in the grid of [month], or null if it doesn't appear. */
internal fun rowInMonthGrid(day: LocalDate, month: YearMonth, weekStart: DayOfWeek): Int? {
    val row = ChronoUnit.DAYS.between(monthGridStart(month, weekStart), day).let { if (it < 0) -1 else (it / 7).toInt() }
    return row.takeIf { it in 0 until MONTH_ROWS }
}

/** Day initials (L M X J V S D / M T W T F S S, Monday to Sunday) starting at [weekStart]. */
@Composable
private fun weekdayInitials(weekStart: DayOfWeek): List<String> {
    val initials = stringArrayResource(R.array.plan_weekday_initials)
    return (0L..6L).map { initials[weekStart.plus(it).value - 1] }
}

/**
 * Plan calendar, part of the header. [progress] goes from 0 (one row: the week) to 1 (the whole month) and follows
 * the finger when dragging vertically, like a bottom sheet: the height grows continuously and, when collapsing, the
 * week of the selected day moves up until it's the first row. At rest, weeks and months are pages of a
 * [HorizontalPager] (changing with inertia); during the drag the fixed grid of [transitionMonth] is shown.
 */
@Composable
internal fun PlanCalendar(
    progress: Float,
    transitionMonth: YearMonth,
    onDrag: (deltaPx: Float, rangePx: Float) -> Unit,
    onDragStopped: (velocityPx: Float) -> Unit,
    onToggle: () -> Unit,
    monthPager: PagerState,
    weekPager: PagerState,
    baseMonth: YearMonth,
    baseWeek: LocalDate,
    weekStart: DayOfWeek,
    today: LocalDate,
    selected: LocalDate,
    counts: Map<String, Int>,
    onSelect: (LocalDate) -> Unit,
    modifier: Modifier = Modifier,
) {
    val cs = MaterialTheme.colorScheme
    val density = LocalDensity.current
    val rangePx = with(density) { (CALENDAR_EXPANDED_HEIGHT - CALENDAR_COLLAPSED_HEIGHT).toPx() }
    val rowStepPx = with(density) { (ROW_HEIGHT + ROW_GAP).toPx() }
    val dragState = rememberDraggableState { delta -> onDrag(delta, rangePx) }
    Column(
        modifier
            .fillMaxWidth()
            .draggable(dragState, Orientation.Vertical, onDragStopped = { v -> onDragStopped(v) })
            .padding(horizontal = 8.dp),
    ) {
        Row(Modifier.fillMaxWidth().padding(bottom = 4.dp)) {
            weekdayInitials(weekStart).forEach { d ->
                Text(
                    d,
                    style = MaterialTheme.typography.labelMedium,
                    fontWeight = FontWeight.SemiBold,
                    color = cs.onSurfaceVariant,
                    textAlign = TextAlign.Center,
                    modifier = Modifier.weight(1f),
                )
            }
        }
        val height = CALENDAR_COLLAPSED_HEIGHT + (CALENDAR_EXPANDED_HEIGHT - CALENDAR_COLLAPSED_HEIGHT) * progress
        Box(Modifier.fillMaxWidth().height(height).clipToBounds()) {
            when (progress) {
                0f -> HorizontalPager(state = weekPager, verticalAlignment = Alignment.Top, beyondViewportPageCount = 1) { page ->
                    WeekRow(weekForPage(page, baseWeek), inMonth = null, today, selected, counts, onSelect)
                }
                1f -> HorizontalPager(state = monthPager, verticalAlignment = Alignment.Top, beyondViewportPageCount = 1) { page ->
                    MonthGrid(monthForPage(page, baseMonth), weekStart, today, selected, counts, onSelect)
                }
                else -> {
                    // The selected day's row moves up to the top as it collapses.
                    val anchor = rowInMonthGrid(selected, transitionMonth, weekStart) ?: 0
                    Box(
                        Modifier
                            .wrapContentHeight(Alignment.Top, unbounded = true)
                            .offset { IntOffset(0, -(anchor * rowStepPx * (1f - progress)).roundToInt()) },
                    ) {
                        MonthGrid(transitionMonth, weekStart, today, selected, counts, onSelect)
                    }
                }
            }
        }
        // Handle: tap to toggle week / month; vertical drag works on the whole calendar.
        val expanded = progress > 0.5f
    val toggleLabel = stringResource(if (expanded) R.string.plan_show_week else R.string.plan_show_month)
        Box(
            Modifier
                .fillMaxWidth()
                .height(20.dp)
                .clickable(role = Role.Button, onClickLabel = toggleLabel, onClick = onToggle)
                .semantics { contentDescription = toggleLabel },
            contentAlignment = Alignment.Center,
        ) {
            Box(Modifier.size(width = 32.dp, height = 4.dp).clip(CircleShape).background(cs.onSurfaceVariant.copy(alpha = 0.4f)))
        }
    }
}

@Composable
private fun MonthGrid(
    month: YearMonth,
    weekStart: DayOfWeek,
    today: LocalDate,
    selected: LocalDate,
    counts: Map<String, Int>,
    onSelect: (LocalDate) -> Unit,
) {
    val first = monthGridStart(month, weekStart)
    // Always 6 rows: every page has the same height and the header doesn't jump when swiping months.
    Column(Modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(ROW_GAP)) {
        repeat(MONTH_ROWS) { w -> WeekRow(first.plusWeeks(w.toLong()), month, today, selected, counts, onSelect) }
    }
}

/** A row of 7 days from [start]. With [inMonth] (month view) days of other months are dimmed. */
@Composable
private fun WeekRow(
    start: LocalDate,
    inMonth: YearMonth?,
    today: LocalDate,
    selected: LocalDate,
    counts: Map<String, Int>,
    onSelect: (LocalDate) -> Unit,
) {
    Row(Modifier.fillMaxWidth()) {
        repeat(7) { d ->
            val day = start.plusDays(d.toLong())
            DayCell(
                day = day,
                inMonth = inMonth == null || YearMonth.from(day) == inMonth,
                isToday = day == today,
                isSelected = day == selected,
                count = counts[day.toString()] ?: 0,
                onClick = { onSelect(day) },
                modifier = Modifier.weight(1f),
            )
        }
    }
}

/**
 * Calendar day. The selected one has a soft accent circle (primary at 22 %) with the number in
 * onSurface; the circle grows and appears on the new day and shrinks and fades on the previous one. Today, if not
 * selected, has its number in primary.
 */
@Composable
private fun DayCell(
    day: LocalDate,
    inMonth: Boolean,
    isToday: Boolean,
    isSelected: Boolean,
    count: Int,
    onClick: () -> Unit,
    modifier: Modifier,
) {
    val cs = MaterialTheme.colorScheme
    val pattern = stringResource(R.string.plan_pattern_day_long)
    val cellDescription = remember(pattern) { DateTimeFormatter.ofPattern(pattern, AppLocale.locale()) }
    var description = cellDescription.format(day)
    if (isToday) description = stringResource(R.string.plan_cell_today, description)
    if (count > 0) description = pluralStringResource(R.plurals.plan_cell_entries, count, description, count)
    val sel by animateFloatAsState(
        targetValue = if (isSelected) 1f else 0f,
        animationSpec = spring(dampingRatio = 0.75f, stiffness = Spring.StiffnessMediumLow),
        label = "selección",
    )
    Column(
        modifier
            .height(ROW_HEIGHT)
            .clip(RoundedCornerShape(12.dp))
            .clickable(role = Role.Button, onClick = onClick)
            .semantics(mergeDescendants = true) {
                contentDescription = description
                selected = isSelected
            },
        horizontalAlignment = Alignment.CenterHorizontally,
        verticalArrangement = Arrangement.Center,
    ) {
        Box(Modifier.size(34.dp), contentAlignment = Alignment.Center) {
            Box(
                Modifier
                    .matchParentSize()
                    .graphicsLayer {
                        val s = 0.4f + 0.6f * sel
                        scaleX = s
                        scaleY = s
                        alpha = sel.coerceIn(0f, 1f)
                    }
                    .background(cs.primary.copy(alpha = 0.22f), CircleShape),
            )
            Text(
                day.dayOfMonth.toString(),
                style = MaterialTheme.typography.bodyLarge,
                fontWeight = if (isSelected || isToday) FontWeight.Bold else null,
                color = when {
                    isSelected -> cs.onSurface
                    isToday -> cs.primary
                    !inMonth -> cs.outline
                    else -> cs.onSurface
                },
            )
        }
        Spacer(Modifier.height(2.dp))
        // Planned indicator: a 6 dp bar per entry (max 3).
        val shown = if (inMonth) count.coerceAtMost(3) else 0
        Box(
            Modifier
                .height(3.dp)
                .width((shown * 6).dp)
                .clip(RoundedCornerShape(2.dp))
                .background(if (shown > 0) cs.primary else androidx.compose.ui.graphics.Color.Transparent),
        )
    }
}
