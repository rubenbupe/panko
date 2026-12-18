package com.panko.ui.timer

import androidx.compose.animation.AnimatedContent
import androidx.compose.animation.EnterTransition
import androidx.compose.animation.ExitTransition
import androidx.compose.animation.SizeTransform
import androidx.compose.animation.animateColorAsState
import androidx.compose.animation.core.animateDpAsState
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.animation.core.snap
import androidx.compose.animation.core.spring
import androidx.compose.animation.core.tween
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.animation.slideInVertically
import androidx.compose.animation.slideOutVertically
import androidx.compose.animation.togetherWith
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.gestures.awaitEachGesture
import androidx.compose.foundation.gestures.awaitFirstDown
import androidx.compose.foundation.gestures.snapping.SnapPosition
import androidx.compose.foundation.gestures.snapping.rememberSnapFlingBehavior
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.interaction.collectIsPressedAsState
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Close
import androidx.compose.material.icons.filled.PlayArrow
import androidx.compose.material3.FilledIconButton
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.Stable
import androidx.compose.runtime.derivedStateOf
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.setValue
import androidx.compose.runtime.snapshotFlow
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.shadow
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.hapticfeedback.HapticFeedbackType
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.layout.onSizeChanged
import androidx.compose.ui.platform.LocalHapticFeedback
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.selected
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.IntOffset
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.panko.app.R
import com.panko.core.TextUtils
import kotlin.math.PI
import kotlin.math.abs
import kotlin.math.atan2
import kotlin.math.cos
import kotlin.math.roundToInt
import kotlin.math.sin

private const val MAX_HOURS = 99

/** Hours / minutes / seconds being picked. [includeSeconds] = false → hours and minutes only (editor durations). */
@Stable
private class DurationState(initialSeconds: Int, val includeSeconds: Boolean) {
    var hours by mutableIntStateOf(0)
    var minutes by mutableIntStateOf(0)
    var secs by mutableIntStateOf(0)

    init {
        setTotal(initialSeconds)
    }

    val total: Int get() = hours * 3600 + minutes * 60 + (if (includeSeconds) secs else 0)

    fun setTotal(value: Int) {
        val total = value.coerceIn(0, MAX_HOURS * 3600 + 59 * 60 + (if (includeSeconds) 59 else 0))
        hours = total / 3600
        minutes = (total % 3600) / 60
        secs = if (includeSeconds) total % 60 else 0
    }

    /** "MM:SS" or "H:MM:SS" (with seconds); "H:MM" without. */
    val display: String
        get() = if (includeSeconds) {
            if (hours > 0) "%d:%02d:%02d".format(hours, minutes, secs) else "%02d:%02d".format(minutes, secs)
        } else {
            "%d:%02d".format(hours, minutes)
        }

    /** Sets the minutes from the dial angle (0° = top, clockwise); wrapping past the top changes the hour. */
    fun turn(degrees: Double) {
        var next = (degrees / 6).roundToInt() % 60
        if (minutes >= 45 && next < 15) {
            if (hours < MAX_HOURS) hours += 1 else next = 59
        } else if (minutes < 15 && next >= 45) {
            if (hours > 0) hours -= 1 // at 0 h it simply wraps to 59 min
        }
        if (next != minutes) minutes = next
    }
}

/**
 * Duration picker: a kitchen-style dial (drag around it to set minutes; passing 12 o'clock adds or removes an
 * hour), wheels for fine-tuning and a row of quick durations. Used for new timers, editing a running one and
 * the editor's Prep / Cook fields ([includeSeconds] = false).
 */
@Composable
fun DurationPickerPanel(
    title: String,
    confirmLabel: String,
    onCancel: () -> Unit,
    onConfirm: (seconds: Int) -> Unit,
    modifier: Modifier = Modifier,
    includeSeconds: Boolean = true,
    initialSeconds: Int = 0,
    confirmIcon: ImageVector = Icons.Filled.PlayArrow,
    allowZero: Boolean = false,
) {
    val state = remember { DurationState(initialSeconds, includeSeconds) }
    val total = state.total
    val presets = remember(includeSeconds) {
        (if (includeSeconds) listOf(1, 3, 5, 10, 15, 20, 30, 45, 60) else listOf(5, 10, 15, 20, 30, 45, 60, 90, 120)).map { it * 60 }
    }

    Column(modifier.fillMaxWidth(), horizontalAlignment = Alignment.CenterHorizontally) {
        Row(Modifier.fillMaxWidth().padding(horizontal = 8.dp), verticalAlignment = Alignment.CenterVertically) {
            val cancel = stringResource(R.string.common_cancel)
            IconButton(onClick = onCancel, modifier = Modifier.semantics { contentDescription = cancel }) {
                Icon(Icons.Filled.Close, null)
            }
            Text(
                title,
                style = MaterialTheme.typography.titleMedium,
                modifier = Modifier.weight(1f).padding(horizontal = 8.dp),
                textAlign = TextAlign.Center,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis,
            )
            FilledIconButton(
                onClick = { onConfirm(total) },
                enabled = allowZero || total > 0,
                shape = CircleShape,
                modifier = Modifier.size(44.dp).semantics { contentDescription = confirmLabel },
            ) { Icon(confirmIcon, null) }
        }
        Spacer(Modifier.height(12.dp))
        DurationDial(state, Modifier.size(224.dp))
        Spacer(Modifier.height(16.dp))
        Wheels(state, Modifier.padding(horizontal = 24.dp))
        Spacer(Modifier.height(18.dp))
        Row(
            Modifier.fillMaxWidth().horizontalScroll(rememberScrollState()).padding(horizontal = 20.dp),
            horizontalArrangement = Arrangement.spacedBy(10.dp),
        ) {
            presets.forEach { preset ->
                PresetTile(preset, selected = total == preset) { state.setTotal(preset) }
            }
        }
    }
}

/**
 * Round dial like a kitchen timer: the arc shows the minutes (plus seconds) within the current hour, a knob
 * marks its end and dragging around the face sets the minutes. Crossing the top adds (clockwise) or removes
 * (counter-clockwise) an hour.
 */
@Composable
private fun DurationDial(state: DurationState, modifier: Modifier = Modifier) {
    var dragging by remember { mutableStateOf(false) }
    val haptics = LocalHapticFeedback.current
    var lastMinutes by remember { mutableIntStateOf(state.minutes) }
    LaunchedEffect(state.minutes) {
        if (state.minutes != lastMinutes) {
            haptics.performHapticFeedback(HapticFeedbackType.SegmentFrequentTick)
            lastMinutes = state.minutes
        }
    }

    val target = (state.minutes * 60 + (if (state.includeSeconds) state.secs else 0)) / 3600f
    val fraction by animateFloatAsState(
        target,
        if (dragging) snap() else spring(dampingRatio = 0.85f, stiffness = 500f),
        label = "dialFraction",
    )
    val knobSize by animateDpAsState(if (dragging) 32.dp else 24.dp, tween(180), label = "knobSize")
    val ink = MaterialTheme.colorScheme.onSurface
    val accent = MaterialTheme.colorScheme.primary
    val display = state.display
    val description = stringResource(R.string.timer_duration_description, display)

    var dialPx by remember { mutableIntStateOf(0) }
    Box(
        modifier
            .onSizeChanged { dialPx = minOf(it.width, it.height) }
            .clearAndSetSemantics { contentDescription = description }
            .pointerInput(state) {
                awaitEachGesture {
                    val down = awaitFirstDown(requireUnconsumed = false)
                    val center = Offset(size.width / 2f, size.height / 2f)
                    if ((down.position - center).getDistance() > size.width / 2f) return@awaitEachGesture
                    fun turnTo(p: Offset) {
                        var degrees = atan2((p.x - center.x).toDouble(), (center.y - p.y).toDouble()) * 180 / PI
                        if (degrees < 0) degrees += 360
                        state.turn(degrees)
                    }
                    dragging = true
                    try {
                        down.consume()
                        turnTo(down.position)
                        while (true) {
                            val change = awaitPointerEvent().changes.firstOrNull { it.id == down.id } ?: break
                            if (!change.pressed) break
                            change.consume()
                            turnTo(change.position)
                        }
                    } finally {
                        dragging = false
                    }
                }
            },
        contentAlignment = Alignment.Center,
    ) {
        Canvas(Modifier.fillMaxSize()) {
            val r = size.minDimension / 2 - 14.dp.toPx()
            val c = center
            drawCircle(ink.copy(alpha = 0.05f), radius = size.minDimension / 2)
            for (tick in 0 until 60) {
                val major = tick % 5 == 0
                val len = (if (major) 9 else 5).dp.toPx()
                val mid = r - 22.dp.toPx()
                val a = tick * 6 * PI / 180
                val dir = Offset(sin(a).toFloat(), -cos(a).toFloat())
                drawLine(
                    ink.copy(alpha = if (major) 0.35f else 0.14f),
                    c + dir * (mid - len / 2), c + dir * (mid + len / 2),
                    strokeWidth = (if (major) 2.5f else 1.5f).dp.toPx(),
                    cap = StrokeCap.Round,
                )
            }
            val stroke = 10.dp.toPx()
            val topLeft = Offset(c.x - r, c.y - r)
            val arcSize = Size(r * 2, r * 2)
            drawArc(ink.copy(alpha = 0.1f), 0f, 360f, false, topLeft, arcSize, style = Stroke(stroke))
            if (fraction > 0.0001f) {
                drawArc(accent, -90f, 360f * fraction, false, topLeft, arcSize, style = Stroke(stroke, cap = StrokeCap.Round))
            }
        }
        // Knob at the arc end.
        Box(
            Modifier
                .offset {
                    val r = dialPx / 2f - 14.dp.toPx()
                    val a = fraction * 2 * PI
                    IntOffset((sin(a) * r).roundToInt(), (-cos(a) * r).roundToInt())
                }
                .size(knobSize)
                .shadow(if (dragging) 5.dp else 3.dp, CircleShape)
                .background(Color.White, CircleShape)
                .border(3.dp, accent, CircleShape),
        )
        CounterText(display, animate = !dragging, Modifier.padding(horizontal = 40.dp))
    }
}

/** Big time text whose digits roll vertically like a counter when [animate] is on. */
@Composable
private fun CounterText(text: String, animate: Boolean, modifier: Modifier = Modifier) {
    val fontSize = when {
        text.length <= 5 -> 44.sp
        text.length <= 7 -> 34.sp
        else -> 30.sp
    }
    val style = MaterialTheme.typography.displayMedium.copy(
        fontSize = fontSize,
        lineHeight = fontSize,
        fontWeight = FontWeight.Bold,
        fontFeatureSettings = "tnum",
        color = MaterialTheme.colorScheme.onSurface,
    )
    Row(modifier, verticalAlignment = Alignment.CenterVertically) {
        val chars = text.toList()
        chars.forEachIndexed { i, ch ->
            // Keyed by position from the right so an hour digit appearing doesn't shift the rest.
            key(chars.size - i) {
                if (!ch.isDigit()) {
                    Text(ch.toString(), style = style)
                } else {
                    AnimatedContent(
                        targetState = ch,
                        transitionSpec = {
                            if (!animate) {
                                EnterTransition.None togetherWith ExitTransition.None
                            } else {
                                val up = targetState > initialState
                                (slideInVertically { h -> if (up) h else -h } + fadeIn()) togetherWith
                                    (slideOutVertically { h -> if (up) -h else h } + fadeOut()) using
                                    SizeTransform(clip = true)
                            }
                        },
                        label = "digit",
                    ) { d -> Text(d.toString(), style = style) }
                }
            }
        }
    }
}

/** Fine-tuning row: one wheel per unit with a shared highlight band behind the centre row. */
@Composable
private fun Wheels(state: DurationState, modifier: Modifier = Modifier) {
    Box(modifier.fillMaxWidth().height(WHEEL_ROW * 3), contentAlignment = Alignment.Center) {
        Box(
            Modifier.fillMaxWidth().height(WHEEL_ROW).clip(RoundedCornerShape(12.dp))
                .background(MaterialTheme.colorScheme.surfaceContainerHighest),
        )
        Row(Modifier.fillMaxWidth()) {
            NumberWheel(state.hours, 0..MAX_HOURS, "h", { state.hours = it }, Modifier.weight(1f))
            NumberWheel(state.minutes, 0..59, "min", { state.minutes = it }, Modifier.weight(1f))
            if (state.includeSeconds) NumberWheel(state.secs, 0..59, "s", { state.secs = it }, Modifier.weight(1f))
        }
    }
}

private val WHEEL_ROW = 40.dp

/** Compact vertical number picker: a snapping list with three visible rows, the centre one selected. */
@Composable
private fun NumberWheel(value: Int, range: IntRange, unit: String, onChange: (Int) -> Unit, modifier: Modifier = Modifier) {
    val listState = rememberLazyListState(initialFirstVisibleItemIndex = value - range.first)
    val fling = rememberSnapFlingBehavior(listState, SnapPosition.Center)
    val change by rememberUpdatedState(onChange)
    val centered by remember {
        derivedStateOf {
            val info = listState.layoutInfo
            val mid = (info.viewportStartOffset + info.viewportEndOffset) / 2
            info.visibleItemsInfo.minByOrNull { abs(it.offset + it.size / 2 - mid) }?.index ?: listState.firstVisibleItemIndex
        }
    }
    // Programmatic scrolls (dial, presets) must not feed back into the value.
    var auto by remember { mutableStateOf(false) }
    // User scroll → value, live while scrolling and once more when it settles.
    LaunchedEffect(listState) {
        var userScrolled = false
        snapshotFlow { centered to listState.isScrollInProgress }.collect { (index, scrolling) ->
            if (scrolling && !auto) {
                userScrolled = true
                change(range.first + index)
            } else if (!scrolling && userScrolled) {
                userScrolled = false
                change(range.first + index)
            }
        }
    }
    // External changes → wheel position.
    LaunchedEffect(value) {
        val index = value - range.first
        if (listState.isScrollInProgress || centered == index) return@LaunchedEffect
        auto = true
        try {
            listState.animateScrollToItem(index)
        } finally {
            auto = false
        }
    }

    Row(modifier, verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.Center) {
        LazyColumn(
            state = listState,
            flingBehavior = fling,
            contentPadding = PaddingValues(vertical = WHEEL_ROW),
            horizontalAlignment = Alignment.End,
            modifier = Modifier.width(56.dp).height(WHEEL_ROW * 3),
        ) {
            items(range.last - range.first + 1) { i ->
                val selected = i == centered
                val color by animateColorAsState(
                    if (selected) MaterialTheme.colorScheme.onSurface else MaterialTheme.colorScheme.onSurfaceVariant.copy(alpha = 0.55f),
                    label = "wheelColor",
                )
                Box(Modifier.height(WHEEL_ROW).fillMaxWidth().padding(end = 6.dp), contentAlignment = Alignment.CenterEnd) {
                    Text(
                        "${range.first + i}",
                        color = color,
                        style = MaterialTheme.typography.titleLarge.copy(
                            fontWeight = if (selected) FontWeight.SemiBold else FontWeight.Normal,
                            fontFeatureSettings = "tnum",
                        ),
                    )
                }
            }
        }
        Text(
            unit,
            style = MaterialTheme.typography.titleSmall,
            color = MaterialTheme.colorScheme.onSurfaceVariant,
            modifier = Modifier.width(36.dp).padding(start = 2.dp),
        )
    }
}

/** Quick duration as a small square tile: big number over its unit; the current one gets an accent outline. */
@Composable
private fun PresetTile(seconds: Int, selected: Boolean, onClick: () -> Unit) {
    val minutes = seconds / 60
    val (number, unit) = if (minutes >= 60 && minutes % 60 == 0) "${minutes / 60}" to "h" else "$minutes" to "min"
    val interaction = remember { MutableInteractionSource() }
    val pressed by interaction.collectIsPressedAsState()
    val scale by animateFloatAsState(if (pressed) 0.92f else 1f, spring(stiffness = 800f), label = "presetScale")
    val cs = MaterialTheme.colorScheme
    val numberColor by animateColorAsState(if (selected) cs.primary else cs.onSurface, label = "presetColor")
    val shape = RoundedCornerShape(16.dp)
    val label = TextUtils.formatMinutes(minutes)
    Surface(
        shape = shape,
        color = cs.surfaceContainerHigh,
        modifier = Modifier
            .graphicsLayer { scaleX = scale; scaleY = scale }
            .size(58.dp)
            .border(if (selected) 2.dp else 1.dp, if (selected) cs.primary else cs.outlineVariant.copy(alpha = 0.5f), shape)
            .clip(shape)
            .clickable(interactionSource = interaction, indication = androidx.compose.material3.ripple(), role = Role.Button, onClick = onClick)
            .semantics(mergeDescendants = true) {
                contentDescription = label
                this.selected = selected
            },
    ) {
        Column(Modifier.fillMaxSize(), horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.Center) {
            Text(
                number,
                color = numberColor,
                style = MaterialTheme.typography.titleLarge.copy(fontSize = 22.sp, lineHeight = 24.sp, fontWeight = FontWeight.Bold, fontFeatureSettings = "tnum"),
            )
            Text(
                unit,
                color = cs.onSurfaceVariant,
                style = MaterialTheme.typography.labelSmall.copy(fontWeight = FontWeight.SemiBold),
            )
        }
    }
}
