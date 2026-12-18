package com.panko.ui.detail

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.geometry.Rect
import androidx.compose.ui.graphics.Shape
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.text.LinkAnnotation
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.TextLayoutResult
import androidx.compose.ui.text.TextLinkStyles
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.withLink
import androidx.compose.ui.text.withStyle
import androidx.compose.ui.unit.IntOffset
import androidx.compose.ui.unit.IntRect
import androidx.compose.ui.unit.IntSize
import androidx.compose.ui.unit.LayoutDirection
import androidx.compose.ui.unit.dp
import androidx.compose.ui.window.Popup
import androidx.compose.ui.window.PopupPositionProvider
import com.panko.core.IngredientFormatter
import com.panko.core.StepHighlighter
import com.panko.core.TimerDetector
import com.panko.core.UnitSystem
import com.panko.ui.theme.PankoTints
import com.panko.ui.theme.Tint
import kotlin.math.roundToInt

/** Tooltip text and rectangle (text coordinates) of the tapped fragment. */
private data class Tip(val emphasis: String?, val text: String, val rect: Rect)

/**
 * Places the tooltip centered ABOVE the tapped fragment (inside the window); if it doesn't fit above,
 * below. [anchorInText] is in the Text's coordinates, and anchorBounds is the Text itself.
 */
private class AboveWordPositionProvider(private val anchorInText: Rect, private val gapPx: Int) : PopupPositionProvider {
    override fun calculatePosition(anchorBounds: IntRect, windowSize: IntSize, layoutDirection: LayoutDirection, popupContentSize: IntSize): IntOffset {
        val centerX = anchorBounds.left + anchorInText.center.x
        val x = (centerX - popupContentSize.width / 2f).roundToInt()
            .coerceIn(8, (windowSize.width - popupContentSize.width - 8).coerceAtLeast(8))
        val above = anchorBounds.top + anchorInText.top.roundToInt() - popupContentSize.height - gapPx
        val y = if (above >= 0) above else anchorBounds.top + anchorInText.bottom.roundToInt() + gapPx
        return IntOffset(x, y)
    }
}

/**
 * Step text with smart highlights: ingredients (accent, tooltip with the scaled quantity),
 * durations (tertiary, tap = timer) and temperatures (error, tooltip with the °C/°F conversion).
 */
@Composable
fun HighlightedStepText(
    text: String,
    ingredientLines: List<String>,
    factor: Double,
    unitSystem: UnitSystem,
    onStartTimer: (Int) -> Unit,
    modifier: Modifier = Modifier,
    style: TextStyle = MaterialTheme.typography.bodyLarge,
) {
    // "Smart highlighting" disabled in Settings: plain text (like iOS).
    val smart = LocalSmartHighlights.current
    val format = LocalIngredientFormat.current
    val highlights = remember(text, ingredientLines, smart) { if (smart) StepHighlighter.highlight(text, ingredientLines) else emptyList() }
    // The layout is only queried when tapping a link: it's kept outside the snapshot system. It used to be a
    // mutableState written in onTextLayout → recomposition → new AnnotatedString (new lambdas, not "equals")
    // → new layout → … a recomposition/relayout loop for every visible step.
    val layoutRef = remember { arrayOfNulls<TextLayoutResult>(1) }
    var tip by remember { mutableStateOf<Tip?>(null) }
    val currentOnStartTimer by androidx.compose.runtime.rememberUpdatedState(onStartTimer)
    val accent = MaterialTheme.colorScheme.primary
    val duration = PankoTints.duration()
    val temp = PankoTints.temperature()

    fun rectOf(start: Int, end: Int): Rect? {
        val l = layoutRef[0] ?: return null
        val a = l.getBoundingBox(start)
        val b = l.getBoundingBox((end - 1).coerceAtLeast(start))
        return if (a.top == b.top) Rect(a.left, a.top, b.right, b.bottom) else a
    }

    val annotated = remember(text, highlights, ingredientLines, factor, unitSystem, format, accent, duration, temp) { buildAnnotatedString {
        var last = 0
        highlights.forEach { h ->
            if (h.start < last) return@forEach
            append(text.substring(last, h.start))
            val piece = text.substring(h.start, h.end)
            when (val k = h.kind) {
                is StepHighlighter.Kind.Ingredient -> {
                    val line = ingredientLines.getOrNull(k.lineIndex).orEmpty()
                    withLink(
                        LinkAnnotation.Clickable(
                            "ing${h.start}",
                            TextLinkStyles(SpanStyle(color = accent, fontWeight = FontWeight.SemiBold)),
                        ) {
                            val parts = IngredientFormatter.format(line, factor, unitSystem, format = format)
                            rectOf(h.start, h.end)?.let { tip = Tip(parts.emphasis, parts.lead + parts.rest, it) }
                        },
                    ) { append(piece) }
                }
                is StepHighlighter.Kind.Duration -> withLink(
                    LinkAnnotation.Clickable(
                        "dur${h.start}",
                        TextLinkStyles(SpanStyle(color = duration, fontWeight = FontWeight.SemiBold, textDecoration = androidx.compose.ui.text.style.TextDecoration.Underline)),
                    ) { currentOnStartTimer(k.seconds) },
                ) { append(piece) }
                is StepHighlighter.Kind.Temp -> withLink(
                    LinkAnnotation.Clickable(
                        "tmp${h.start}",
                        TextLinkStyles(SpanStyle(color = temp, fontWeight = FontWeight.SemiBold)),
                    ) {
                        val other = if (k.unit.equals("F", true)) {
                            "${((k.value - 32) * 5 / 9.0).roundToInt()} °C"
                        } else {
                            "${(k.value * 9 / 5.0 + 32).roundToInt()} °F"
                        }
                        rectOf(h.start, h.end)?.let { tip = Tip(null, "$piece = $other", it) }
                    },
                ) { append(piece) }
            }
            last = h.end
        }
        append(text.substring(last))
    } }

    Box(modifier) {
        Text(annotated, style = style, onTextLayout = { layoutRef[0] = it })
        val t = tip
        if (t != null) {
            val gap = with(LocalDensity.current) { 6.dp.roundToPx() }
            Popup(popupPositionProvider = AboveWordPositionProvider(t.rect, gap), onDismissRequest = { tip = null }) {
                Surface(shape = MaterialTheme.shapes.small, color = MaterialTheme.colorScheme.inverseSurface, shadowElevation = 3.dp) {
                    val onInverse = MaterialTheme.colorScheme.inverseOnSurface
                    Text(
                        buildAnnotatedString {
                            t.emphasis?.let { withStyle(SpanStyle(color = MaterialTheme.colorScheme.inversePrimary, fontWeight = FontWeight.Bold)) { append(it) } }
                            append(t.text)
                        },
                        color = onInverse,
                        style = MaterialTheme.typography.bodyMedium,
                        modifier = Modifier.widthIn(max = 280.dp).padding(horizontal = 14.dp, vertical = 8.dp),
                    )
                }
            }
        }
    }
}

/** Step number colors: filled primary (same role in every step; never a pale tint with same-hue text). */
@Composable
fun stepTint(@Suppress("UNUSED_PARAMETER") number: Int): Tint =
    Tint(MaterialTheme.colorScheme.primaryContainer, MaterialTheme.colorScheme.onPrimaryContainer)

/**
 * Method step: tonal card (surfaceContainerLow) with the number in a primary circle and the text with
 * smart highlights. Steps stack with small gaps (M3 Expressive segmented list); [shape] is
 * decided by the caller based on position.
 */
@Composable
fun StepCard(
    number: Int,
    text: String,
    ingredientLines: List<String>,
    factor: Double,
    unitSystem: UnitSystem,
    onStartTimer: (Int) -> Unit,
    shape: Shape = MaterialTheme.shapes.large,
) {
    Surface(color = MaterialTheme.colorScheme.surfaceContainerLow, shape = shape, modifier = Modifier.fillMaxWidth()) {
        Row(Modifier.padding(horizontal = 16.dp, vertical = 14.dp), verticalAlignment = Alignment.Top) {
            val tint = stepTint(number)
            Box(
                Modifier.size(32.dp).clip(CircleShape).background(tint.container),
                contentAlignment = Alignment.Center,
            ) {
                Text("$number", color = tint.content, style = MaterialTheme.typography.titleSmall)
            }
            Spacer(Modifier.width(16.dp))
            HighlightedStepText(
                text = text,
                ingredientLines = ingredientLines,
                factor = factor,
                unitSystem = unitSystem,
                onStartTimer = onStartTimer,
                modifier = Modifier.weight(1f).padding(top = 4.dp),
            )
        }
    }
}

/** Duration formatted for messages. */
fun durationLabel(seconds: Int): String = TimerDetector.format(seconds)
