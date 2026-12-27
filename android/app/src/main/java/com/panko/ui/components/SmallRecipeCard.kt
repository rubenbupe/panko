package com.panko.ui.components

import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.outlined.Notes
import androidx.compose.material.icons.filled.People
import androidx.compose.material.icons.outlined.Schedule
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.dropShadow
import androidx.compose.ui.draw.rotate
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.BlendMode
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.ColorFilter
import androidx.compose.ui.graphics.FilterQuality
import androidx.compose.ui.graphics.Shadow
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.res.pluralStringResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.Hyphens
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.IntOffset
import androidx.compose.ui.unit.IntSize
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.panko.app.R
import com.panko.core.CardDesign
import com.panko.core.TextUtils
import kotlin.math.roundToInt

// The library card as a row or a square (docs/ARCHITECTURE.md §4.8; web parts/DesignCard.tsx SmallRecipeCard, iOS
// Recipes/SmallRecipeCard.swift).

private val SmallRadius = 15.dp

/** The meal plan's card sizes (§4.8). */
enum class SmallCardLayout {
    /** The dish (or the photo tile) on the left, the title and meta beside it (the agenda). */
    ROW,

    /** ≈198:160, the dish large at the top-right, rotated −10° and clipped by the card, the title and meta at the
     *  bottom-left (the week calendar on wide windows). */
    SQUARE,
}

/**
 * The library card's small sizes, used by the meal plan: the same design as the recipe book's cards ([style]: the photo
 * card, the aura card or the designed card with its colours, background, pattern, key style, border, outline, shadow,
 * scheme and text), radius 15 dp, laid out ([layout]) as a row (the dish on the left, or, without a ready cutout
 * ([plate] null), [photo] in a rounded square: the photo or the no-photo art; the title, two lines, and meta beside it;
 * the pattern fading out towards the text) or as a square. Nothing here makes a cutout.
 */
@Composable
fun SmallRecipeCard(
    title: String,
    /** The entry's planned servings (0: none). */
    servings: Int,
    /** The recipe's time (0: unknown). */
    minutes: Int,
    plate: CardImage?,
    tint: String?,
    style: LibraryCardStyle,
    modifier: Modifier = Modifier,
    /** The cover photo: the aura behind an aura card without a cutout. */
    cover: CardImage? = null,
    /** Replaces the meta (e.g. "Recipe deleted"). */
    note: String? = null,
    systemDark: Boolean = com.panko.ui.theme.PankoTints.isDark(),
    layout: SmallCardLayout = SmallCardLayout.ROW,
    photo: @Composable () -> Unit,
) {
    val square = layout == SmallCardLayout.SQUARE
    val design = (style as? LibraryCardStyle.Designed)?.design
    val aura = style == LibraryCardStyle.Aura
    val dark = when (design?.scheme ?: CardDesign.Scheme.SYSTEM) {
        CardDesign.Scheme.SYSTEM -> systemDark
        CardDesign.Scheme.LIGHT -> false
        CardDesign.Scheme.DARK -> true
    }
    val shape = RoundedCornerShape(SmallRadius)
    val colors = design?.let { d ->
        val t = tint ?: remember(title) { com.panko.core.CardPalette.titleTint(title) }
        remember(d, t, dark) { CardColorsCache.colors(d, t, dark) }
    }
    val cs = MaterialTheme.colorScheme
    val images = if (style != LibraryCardStyle.Photo && plate != null) rememberPlate(plate, design?.outlineShare ?: 0.0, design?.outlineColor ?: "#ffffff") else null
    val s = (design?.textScale ?: 1.0).toFloat()
    val textShadow = if (aura || colors?.shadowText == true) with(LocalDensity.current) {
        Shadow(Color.Black.copy(alpha = 0.3f), Offset(0f, 1.dp.toPx()), blurRadius = 6.dp.toPx())
    } else null
    val titleColor = when {
        colors != null -> hex(colors.title)
        aura -> Color.White
        else -> cs.onSurface
    }
    val metaColor = when {
        colors != null -> hex(colors.meta)
        aura -> Color.White.copy(alpha = 0.88f)
        else -> cs.onSurfaceVariant
    }
    // the square's narrow column: a point smaller (and hyphenated), so common words fit a line
    val titleStyle = TextStyle(
        fontSize = ((if (square) 13 else 14) * s).sp, lineHeight = ((if (square) 17 else 18) * s).sp, fontWeight = FontWeight.Bold,
        color = titleColor, shadow = textShadow, hyphens = if (square) Hyphens.Auto else Hyphens.Unspecified,
    )
    val metaStyle = TextStyle(fontSize = (12 * s).sp, lineHeight = (16 * s).sp, fontWeight = FontWeight.SemiBold, color = metaColor, shadow = textShadow)
    val shownServings = if (design?.showServings == false) 0 else servings
    val shownMinutes = if (design?.showTime == false) 0 else minutes
    val key = design?.cardStyle == CardDesign.CardStyle.KEY
    val borderMod = when {
        style == LibraryCardStyle.Photo -> Modifier.border(1.dp, cs.outlineVariant.copy(alpha = 0.6f), shape)
        design?.border == true -> Modifier.border(1.dp, if (dark) Color.White.copy(alpha = 0.12f) else Color.Black.copy(alpha = 0.08f), shape)
        else -> Modifier
    }
    val text: @Composable (Modifier, Modifier) -> Unit = { m, titleMod ->
        Column(m, verticalArrangement = Arrangement.spacedBy(2.dp)) {
            Text(title.ifBlank { stringResource(R.string.ui_untitled) }, titleMod, style = titleStyle, maxLines = if (square) 3 else 2, overflow = TextOverflow.Ellipsis)
            // people + the planned servings, then the clock + the recipe's time; a missing value is left out
            when {
                note != null -> Text(note, style = metaStyle, maxLines = 1, overflow = TextOverflow.Ellipsis)
                shownServings > 0 || shownMinutes > 0 -> Row(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.CenterVertically) {
                    if (shownServings > 0) MetaLabel(Icons.Filled.People, pluralStringResource(R.plurals.plan_servings, shownServings, shownServings), "$shownServings", metaStyle, s)
                    if (shownMinutes > 0) MetaLabel(Icons.Outlined.Schedule, stringResource(R.string.ui_time), TextUtils.formatMinutes(shownMinutes), metaStyle, s)
                }
            }
        }
    }
    if (square) {
        // The square (docs/ARCHITECTURE.md §4.8): the background top to bottom (the pattern fading towards the title);
        // the text at the bottom-left (12 dp padding), the title (13 sp bold, three lines at most, hyphenated) in a left
        // column T = min(0.6 W, 100 dp) wide and the meta below it across the card; the dish never under the text: its box a
        // square of side s = min(W − T, H − R) (R = 16 + 16 × textScale, the meta's band) centred at
        // (W − 0.419 s, 0.419 s) and rotated −10°, leaving the card at the top-right (clipped). Without a cutout (and on
        // photo cards) the photo is an upright rounded square in that corner, 10 dp in.
        BoxWithConstraints(
            modifier.fillMaxWidth().aspectRatio(198f / 160f)
                .then(if (key && colors != null) Modifier.keyRelief(shape, colors, dark, 0f) else Modifier)
                .then(borderMod)
                .clip(shape)
                .semantics(mergeDescendants = true) {},
        ) {
            val w = maxWidth
            val h = maxHeight
            val column = minOf(w * 0.6f, 100.dp)
            val band = 16.dp + 16.dp * s
            val side = maxOf(0.dp, minOf(w - column, h - band))
            val tile = maxOf(0.dp, minOf(w - column - 10.dp, h - band - 10.dp))
            Box(
                Modifier.matchParentSize()
                    .background(
                        when {
                            colors != null -> hex(colors.base)
                            aura -> Color(android.graphics.Color.parseColor(tint?.let(com.panko.core.Cutout::auraBase) ?: "#4d3a26"))
                            else -> cs.surfaceContainerHigh
                        },
                    )
                    .then(if (key && colors != null) Modifier.keyFace(shape, colors, dark, 0f) else Modifier),
            ) {
                if (design != null && colors != null) {
                    val periodPx = with(LocalDensity.current) { 192.dp.toPx() }
                    CardDesignBackground(design, colors, if (design.background == CardDesign.Background.AURA) plate ?: cover else null, false, periodPx)
                } else if (aura) {
                    (plate ?: cover)?.let { CutoutAura(it.key, it.read) }
                }
            }
            when {
                images != null -> SmallDish(
                    images, style,
                    Modifier.offset(x = w - side * 0.919f, y = -side * 0.081f).size(side).rotate(-10f),
                )
                else -> SmallTile(
                    style,
                    Modifier.offset(x = w - 10.dp - tile, y = 10.dp).size(tile),
                    photo,
                )
            }
            // the title in its column, left of the dish; the meta below the dish, across the card
            text(
                Modifier.align(Alignment.BottomStart).padding(12.dp),
                Modifier.widthIn(max = maxOf(0.dp, column - 16.dp)),
            )
        }
        return
    }
    Box(
        modifier.fillMaxWidth()
            .then(if (key && colors != null) Modifier.keyRelief(shape, colors, dark, 0f) else Modifier)
            .then(borderMod)
            .semantics(mergeDescendants = true) {},
    ) {
        // the background: the design's (gradient across the row, the pattern fading to the right), the aura, or the surface
        Box(
            Modifier.matchParentSize().clip(shape)
                .background(
                    when {
                        colors != null -> hex(colors.base)
                        aura -> Color(android.graphics.Color.parseColor(tint?.let(com.panko.core.Cutout::auraBase) ?: "#4d3a26"))
                        else -> cs.surfaceContainerHigh
                    },
                )
                .then(if (key && colors != null) Modifier.keyFace(shape, colors, dark, 0f) else Modifier),
        ) {
            if (design != null && colors != null) {
                val periodPx = with(LocalDensity.current) { 180.dp.toPx() }
                CardDesignBackground(design, colors, if (design.background == CardDesign.Background.AURA) plate ?: cover else null, true, periodPx)
            } else if (aura) {
                (plate ?: cover)?.let { CutoutAura(it.key, it.read) }
            }
        }
        Row(
            Modifier.fillMaxWidth().heightIn(min = 72.dp).padding(start = 6.dp, end = 12.dp, top = 6.dp, bottom = 6.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Box(Modifier.size(60.dp), contentAlignment = Alignment.Center) {
                if (images != null) SmallDish(images, style, Modifier.fillMaxSize().padding(2.dp))
                else SmallTile(style, Modifier.size(if (style == LibraryCardStyle.Photo) 60.dp else 52.dp), photo)
            }
            Spacer(Modifier.width(10.dp))
            text(Modifier.weight(1f), Modifier)
        }
    }
}

/** The dish's shadow: the design's soft or hard one, the aura card's soft one, none on a photo card (share × 1 dp). */
private fun dishShadow(style: LibraryCardStyle) = when (style) {
    is LibraryCardStyle.Designed -> style.design.plateShadow
    LibraryCardStyle.Aura -> CardDesign.PlateShadow(0.0, 4.0, 6.0, 0.35)
    LibraryCardStyle.Photo -> null
}

/** The photo (or the no-photo art) as a rounded square with the card's shadow, the card's corner × 0.8 and a hairline. */
@Composable
private fun SmallTile(style: LibraryCardStyle, modifier: Modifier, photo: @Composable () -> Unit) {
    val shape = RoundedCornerShape(SmallRadius * 0.8f)
    val shadow = dishShadow(style)
    Box(
        modifier
            .then(
                if (shadow != null) Modifier.dropShadow(
                    shape,
                    androidx.compose.ui.graphics.shadow.Shadow(
                        radius = shadow.blur.dp,
                        color = Color.Black,
                        offset = androidx.compose.ui.unit.DpOffset(shadow.x.dp, shadow.y.dp),
                        alpha = shadow.opacity.toFloat(),
                    ),
                ) else Modifier,
            )
            .clip(shape)
            .background(Color.Black.copy(alpha = 0.06f)),
    ) {
        photo()
        Box(Modifier.matchParentSize().border(1.dp, Color.Black.copy(alpha = 0.08f), shape))
    }
}

/** The cut-out dish (with the design's outline), aspect-fit and centred in its box, with its soft (cached) or hard shadow. */
@Composable
private fun SmallDish(images: PlateImages, style: LibraryCardStyle, modifier: Modifier) {
    val shadow = dishShadow(style)
    Canvas(modifier) {
        val boxW = size.width
        val boxH = size.height
        if (boxW <= 0f || boxH <= 0f) return@Canvas
        val a = images.aspect.toFloat()
        val pw = if (a >= boxW / boxH) boxW else boxH * a
        val ph = pw / a
        val left = (boxW - pw) / 2
        val top = (boxH - ph) / 2
        val unit = 1.dp.toPx()
        shadow?.let { s ->
            val dx = (s.x * unit).toFloat()
            val dy = (s.y * unit).toFloat()
            if (s.blur > 0) {
                val sh = images.shadow
                val k = pw / sh.w
                drawImage(
                    sh.bitmap,
                    dstOffset = IntOffset((left - sh.pad * k + dx).roundToInt(), (top - sh.pad * k + dy).roundToInt()),
                    dstSize = IntSize(((sh.w + 2 * sh.pad) * k).roundToInt(), ((sh.h + 2 * sh.pad) * k).roundToInt()),
                    alpha = s.opacity.toFloat(),
                    filterQuality = FilterQuality.Low,
                )
            } else {
                drawImage(
                    images.bitmap,
                    dstOffset = IntOffset((left + dx).roundToInt(), (top + dy).roundToInt()),
                    dstSize = IntSize(pw.roundToInt(), ph.roundToInt()),
                    alpha = s.opacity.toFloat(),
                    colorFilter = ColorFilter.tint(Color.Black, BlendMode.SrcIn),
                    filterQuality = FilterQuality.Low,
                )
            }
        }
        drawImage(images.bitmap, dstOffset = IntOffset(left.roundToInt(), top.roundToInt()), dstSize = IntSize(pw.roundToInt(), ph.roundToInt()), filterQuality = FilterQuality.Medium)
    }
}

/** A note in the plan: a neutral card with the note icon. */
@Composable
fun PlanNoteCard(text: String, modifier: Modifier = Modifier) {
    val cs = MaterialTheme.colorScheme
    Row(
        modifier.fillMaxWidth().clip(RoundedCornerShape(SmallRadius)).background(cs.surfaceContainerHighest)
            .heightIn(min = 44.dp).padding(horizontal = 12.dp, vertical = 10.dp),
        verticalAlignment = Alignment.Top,
    ) {
        Icon(Icons.AutoMirrored.Outlined.Notes, contentDescription = stringResource(R.string.plan_note), tint = cs.onSurfaceVariant, modifier = Modifier.size(20.dp))
        Spacer(Modifier.width(10.dp))
        Text(text, style = MaterialTheme.typography.bodyMedium, color = cs.onSurface, maxLines = 4, overflow = TextOverflow.Ellipsis, modifier = Modifier.weight(1f))
    }
}
