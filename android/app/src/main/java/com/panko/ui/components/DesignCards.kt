package com.panko.ui.components

import android.text.format.DateUtils
import androidx.compose.animation.core.Animatable
import androidx.compose.animation.core.tween
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.ExperimentalFoundationApi
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.combinedClickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.People
import androidx.compose.material.icons.outlined.Schedule
import androidx.compose.material.icons.outlined.SoupKitchen
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.compositionLocalOf
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.produceState
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.dropShadow
import androidx.compose.ui.draw.innerShadow
import androidx.compose.ui.layout.layout
import androidx.compose.ui.unit.Constraints
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.interaction.collectIsPressedAsState
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.animation.core.FastOutSlowInEasing
import androidx.compose.ui.draw.drawWithContent
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.BlendMode
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.ColorFilter
import androidx.compose.ui.graphics.CompositingStrategy
import androidx.compose.ui.graphics.FilterQuality
import androidx.compose.ui.graphics.ImageBitmap
import androidx.compose.ui.graphics.RectangleShape
import androidx.compose.ui.graphics.Shadow
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.graphics.drawscope.rotate
import androidx.compose.ui.graphics.drawscope.translate
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.layout.onSizeChanged
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.IntOffset
import androidx.compose.ui.unit.IntSize
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.panko.app.R
import com.panko.core.CardColors
import com.panko.core.CardDesign
import com.panko.core.Cutout
import com.panko.core.TextUtils
import com.panko.data.db.RecipeEntity
import com.panko.data.db.totalMinutes
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.delay
import kotlinx.coroutines.withContext
import kotlin.math.max
import kotlin.math.roundToInt

// Designed cutout cards (docs/ARCHITECTURE.md §4.7; web parts/DesignCard.tsx, iOS Recipes/CardDesignCard.swift).

/** An image a card draws: a stored blob, or a file bundled with the app (the customiser's samples). Read off the main thread. */
class CardImage(val key: String, val read: () -> ByteArray?)

/** Cards drawn as small thumbnails (the customiser's design tiles) hide their caption. */
val LocalCardCaptionHidden = compositionLocalOf { false }

/** What a library grid shows: photo cards and no room; the aura card with its 34 dp rows (§4.6); or designed cards. */
sealed interface LibraryCardStyle {
    data object Photo : LibraryCardStyle
    data object Aura : LibraryCardStyle
    data class Designed(val design: CardDesign) : LibraryCardStyle
}

/** With Card photos on Photo (or the photo design) photo cards; else the design chosen in Settings → Recipe cards. */
@Composable
fun libraryCardStyle(): LibraryCardStyle {
    val container = rememberAppContainer()
    val prefs by container.cutouts.cardPrefs.collectAsState()
    val stored by container.cardDesigns.stored.collectAsState()
    if (prefs.cardPhotos != Cutout.CardPhotos.CUTOUT) return LibraryCardStyle.Photo
    val design = stored.design
    return when (design.kind) {
        CardDesign.Kind.PHOTO -> LibraryCardStyle.Photo
        CardDesign.Kind.AURA -> LibraryCardStyle.Aura
        CardDesign.Kind.DESIGNED -> LibraryCardStyle.Designed(design)
    }
}

/**
 * The room above a designed card for the dish that rises above it (`designOverflow` × the card's width): the card sits
 * at the bottom of a frame that much taller, so no list has to guess it and rows never overlap.
 */
@Composable
fun CardRoom(rise: Double, content: @Composable () -> Unit) {
    if (rise <= 0) {
        content()
        return
    }
    Column(Modifier.fillMaxWidth()) {
        Spacer(Modifier.fillMaxWidth().aspectRatio((1 / rise).toFloat()))
        content()
    }
}

/** The recipe's total time as every platform shows it: its synced `totalTime`, else prep + cook. */
@Composable
fun rememberCardMinutes(recipe: RecipeEntity): Int {
    val container = rememberAppContainer()
    val key = "${recipe.id}@${recipe.updatedAt}"
    val minutes by produceState(CardMinutes.cache.get(key) ?: recipe.totalMinutes(), key) {
        if (CardMinutes.cache.get(key) != null) return@produceState
        val total = withContext(Dispatchers.IO) {
            runCatching { container.database.syncDao().get("recipe", recipe.id)?.fields }.getOrNull()
                ?.let { CardMinutes.TOTAL.find(it)?.groupValues?.get(1) }
                ?.let { com.panko.sync.Durations.parseMinutes(it) }
                ?.takeIf { it > 0 }
        } ?: recipe.totalMinutes()
        CardMinutes.cache.put(key, total)
        value = total
    }
    return minutes
}

private object CardMinutes {
    val cache = android.util.LruCache<String, Int>(400)
    /** `"totalTime":{"v":"PT…"` in the record's canonical values (read without parsing the whole record). */
    val TOTAL = Regex(""""totalTime":\{"v":"([^"]+)"""")
}

/** The caption's text sizes, in sp × textScale. */
private const val TitleSize = 14f
private const val TitleLine = 18f
private const val MetaSize = 12f
private const val MetaLine = 16f

/**
 * A recipe card drawn from a [CardDesign]: the background (solid, gradient or the dish's aura, with a pattern that
 * fades out towards the title), the cut-out dish placed by the design's geometry (never clipped by the card, at the
 * sides or at the top) and the caption. Every size is a share of the card's width, so all cards scale alike. The
 * sticker outline and the soft shadow are made once per cutout, off the main thread, and cached: nothing is blurred
 * or filtered while scrolling.
 *
 * Without a ready cutout ([plate] null) the [tile] (the photo, or the placeholder art) sits as a rounded square in
 * exactly a square dish's box: the same size, centre and overflow, with the dish's shadow; [reveal] adds the accent arc
 * around it, [pendingBadge] the sparkle badge in the corner. With `cardStyle` key the card is the app's raised button,
 * card-sized and in its own colour: it sinks 1 dp when pressed and never scales.
 */
@OptIn(ExperimentalFoundationApi::class)
@Composable
fun DesignedRecipeCard(
    title: String,
    servings: Int,
    minutes: Int,
    plate: CardImage?,
    tint: String?,
    design: CardDesign,
    cookedAt: Long? = null,
    /** The app's theme (a design with its own scheme ignores it). */
    systemDark: Boolean = com.panko.ui.theme.PankoTints.isDark(),
    onClick: (() -> Unit)? = null,
    onLongClick: (() -> Unit)? = null,
    selected: Boolean? = null,
    tile: (@Composable () -> Unit)? = null,
    reveal: Boolean = false,
    pendingBadge: Boolean = false,
) {
    val dark = when (design.scheme) {
        CardDesign.Scheme.SYSTEM -> systemDark
        CardDesign.Scheme.LIGHT -> false
        CardDesign.Scheme.DARK -> true
    }
    val colors = remember(design, tint, dark) { CardColorsCache.colors(design, tint, dark) }
    val radius = when (design.corners) {
        CardDesign.Corners.NONE -> 0.dp
        CardDesign.Corners.SMALL -> 12.dp
        CardDesign.Corners.MEDIUM -> 20.dp
        CardDesign.Corners.LARGE -> 22.dp
    }
    val shape = if (radius == 0.dp) RectangleShape else RoundedCornerShape(radius)
    val captionHidden = LocalCardCaptionHidden.current
    val images = if (plate != null) rememberPlate(plate, design.outlineShare, design.outlineColor) else null
    var captionPx by remember { mutableStateOf<Int?>(null) }
    val appear = remember(plate?.key) { Animatable(if (plate == null || PlateCache.has(plate.key)) 1f else 0f) }
    LaunchedEffect(images != null) { if (images != null) appear.animateTo(1f, tween(450)) }
    val key = design.cardStyle == CardDesign.CardStyle.KEY
    val interaction = remember { MutableInteractionSource() }
    val pressed by interaction.collectIsPressedAsState()
    // the buttons' press (0.04 s) and release (0.18 s, ease-out)
    val press by animateFloatAsState(
        if (key && pressed) 1f else 0f,
        if (pressed) tween(40) else tween(180, easing = FastOutSlowInEasing),
        label = "press",
    )
    BoxWithConstraints(
        Modifier
            .fillMaxWidth()
            .aspectRatio(design.aspect.toFloat())
            .then(if (key) Modifier.graphicsLayer { translationY = press * 1.dp.toPx() }.keyRelief(shape, colors, dark, press) else Modifier)
            .then(
                if (onClick != null) Modifier.combinedClickable(
                    interactionSource = interaction,
                    // a key card is a button: its press is the relief's, with no ripple
                    indication = if (key) null else androidx.compose.foundation.LocalIndication.current,
                    onClick = onClick,
                    onLongClick = onLongClick,
                ) else Modifier,
            )
            .semantics(mergeDescendants = true) {},
    ) {
        val widthDp = maxWidth
        val density = LocalDensity.current
        // Background and pattern, clipped to the card's shape (a key card's lit lip and foot band over them).
        Box(
            Modifier.fillMaxSize().clip(shape).background(hex(colors.base))
                .then(if (key) Modifier.keyFace(shape, colors, dark, press) else Modifier),
        ) {
            CardDesignBackground(design, colors, if (design.background == CardDesign.Background.AURA) plate else null)
        }
        if (design.border) {
            Box(Modifier.matchParentSize().border(1.dp, if (dark) Color.White.copy(alpha = 0.12f) else Color.Black.copy(alpha = 0.08f), shape))
        }
        // No ready cutout: the tile in exactly a square dish's box.
        if (plate == null && tile != null) {
            DesignTile(design, radius * 0.8f, widthDp, reveal, { captionPx }, tile)
        }
        // The dish: drawn over the whole card and beyond it (never clipped by the card).
        val img = images
        if (img != null) {
            Canvas(Modifier.matchParentSize().graphicsLayer {
                alpha = appear.value
                scaleX = 0.9f + 0.1f * appear.value
                scaleY = scaleX
            }) {
                val w = size.width
                if (w <= 0f) return@Canvas
                val captionShare = (captionPx?.toDouble() ?: estimatedCaption(design, w, density)) / w * 100
                val f = design.plateFrame(img.aspect, captionShare)
                val unit = w / 100f
                val pw = (f.width * unit).toFloat()
                val ph = (f.height * unit).toFloat()
                translate((f.centerX * unit).toFloat(), (f.centerY * unit).toFloat()) {
                    rotate(design.rotation.toFloat(), pivot = Offset.Zero) {
                        design.plateShadow?.let { s ->
                            val dx = (s.x * unit).toFloat()
                            val dy = (s.y * unit).toFloat()
                            if (s.blur > 0) {
                                val sh = img.shadow
                                val sk = pw / sh.w
                                drawImage(
                                    sh.bitmap,
                                    dstOffset = IntOffset((-pw / 2 - sh.pad * sk + dx).roundToInt(), (-ph / 2 - sh.pad * sk + dy).roundToInt()),
                                    dstSize = IntSize(((sh.w + 2 * sh.pad) * sk).roundToInt(), ((sh.h + 2 * sh.pad) * sk).roundToInt()),
                                    alpha = s.opacity.toFloat(),
                                    filterQuality = FilterQuality.Low,
                                )
                            } else {
                                drawImage(
                                    img.bitmap,
                                    dstOffset = IntOffset((-pw / 2 + dx).roundToInt(), (-ph / 2 + dy).roundToInt()),
                                    dstSize = IntSize(pw.roundToInt(), ph.roundToInt()),
                                    alpha = s.opacity.toFloat(),
                                    colorFilter = ColorFilter.tint(Color.Black, BlendMode.SrcIn),
                                    filterQuality = FilterQuality.Low,
                                )
                            }
                        }
                        drawImage(
                            img.bitmap,
                            dstOffset = IntOffset((-pw / 2).roundToInt(), (-ph / 2).roundToInt()),
                            dstSize = IntSize(pw.roundToInt(), ph.roundToInt()),
                            filterQuality = FilterQuality.Medium,
                        )
                    }
                }
            }
        }
        // The caption keeps two lines for every title, so titles and meta line up across a row (and every card in a
        // row gets the same plate).
        Box(Modifier.align(Alignment.BottomStart).fillMaxWidth().graphicsLayer { alpha = if (captionHidden) 0f else 1f }
            .onSizeChanged { captionPx = it.height }) {
            DesignCaption(title, servings, minutes, cookedAt, design, colors, widthDp.value)
        }
        if (pendingBadge) CutoutPendingBadge(Modifier.align(Alignment.TopEnd).padding(8.dp))
        if (selected != null) SelectionMark(selected, Modifier.align(Alignment.TopEnd).padding(10.dp))
        if (selected == true) Box(Modifier.matchParentSize().border(3.dp, MaterialTheme.colorScheme.primary, shape))
    }
}

/**
 * The no-cutout square: exactly a square dish's box (the same size, centre, rotation and overflow above the card),
 * with the dish's shadow, the card's corner × 0.8 and a hairline; its content is the photo or the placeholder art.
 */
@Composable
private fun DesignTile(
    design: CardDesign,
    corner: androidx.compose.ui.unit.Dp,
    widthDp: androidx.compose.ui.unit.Dp,
    reveal: Boolean,
    caption: () -> Int?,
    content: @Composable () -> Unit,
) {
    val shape = if (corner == 0.dp) RectangleShape else RoundedCornerShape(corner)
    val unitDp = widthDp / 100
    val shadow = design.plateShadow
    Box(
        Modifier.fillMaxSize().layout { m, c ->
            val w = c.maxWidth.toFloat()
            val captionShare = (caption()?.toDouble() ?: estimatedCaption(design, w, this)) / w * 100
            val f = design.plateFrame(1.0, captionShare)
            val unit = w / 100
            val side = (f.width * unit).roundToInt().coerceAtLeast(0)
            val p = m.measure(Constraints.fixed(side, side))
            layout(c.maxWidth, c.maxHeight) {
                // centred on the plate's centre; rotated about it, like the dish
                p.placeWithLayer((f.centerX * unit - side / 2.0).roundToInt(), (f.centerY * unit - side / 2.0).roundToInt()) {
                    rotationZ = design.rotation.toFloat()
                }
            }
        },
    ) {
        Box(
            Modifier.fillMaxSize()
                .then(
                    if (shadow != null) Modifier.dropShadow(
                        shape,
                        androidx.compose.ui.graphics.shadow.Shadow(
                            radius = unitDp * shadow.blur.toFloat(),
                            color = Color.Black,
                            offset = androidx.compose.ui.unit.DpOffset(unitDp * shadow.x.toFloat(), unitDp * shadow.y.toFloat()),
                            alpha = shadow.opacity.toFloat(),
                        ),
                    ) else Modifier,
                )
                .clip(shape)
                .background(Color.Black.copy(alpha = 0.06f)),
        ) {
            content()
            Box(Modifier.matchParentSize().border(1.dp, Color.Black.copy(alpha = 0.08f), shape))
        }
        if (reveal) RevealArc(Modifier.matchParentSize().graphicsLayer { scaleX = 1.16f; scaleY = 1.16f })
    }
}

/**
 * A key card's outside (docs/ARCHITECTURE.md §4.7 "Key style"; web `.design-card[data-key]`): the shadow in the key's
 * colour (light) or the dark drop shadow (dark, no coloured glow), shrinking when pressed, and the 1 px rim on top.
 * [press] runs 0 → 1.
 */
internal fun Modifier.keyRelief(shape: androidx.compose.ui.graphics.Shape, c: CardColors, dark: Boolean, press: Float): Modifier {
    val glow = if (dark) Color.Black else hex(c.key)
    val rest = 1f - press
    fun sh(radius: Float, y: Float, spread: Float, alpha: Float, color: Color = glow) = androidx.compose.ui.graphics.shadow.Shadow(
        radius = radius.dp, color = color, spread = spread.dp, offset = androidx.compose.ui.unit.DpOffset(0.dp, y.dp), alpha = alpha,
    )
    val drops = if (dark) listOf(sh(2f, 1f, 0f, 0.3f * rest), sh(8f, 3f, -4f, 0.4f * rest), sh(2f, 1f, 0f, 0.3f * press))
    else listOf(sh(2f, 1f, 0f, 0.4f * rest), sh(16f, 8f, -6f, 0.65f * rest), sh(2f, 1f, 0f, 0.2f * press))
    var m = this
    for (d in drops) if (d.alpha > 0.001f) m = m.dropShadow(shape, d)
    return m.dropShadow(shape, sh(0f, 0f, 1f, 1f, hex(c.keyRim)))
}

/**
 * A key card's face, over the background and the pattern: the lit top lip and the darker foot band inside the bottom
 * edge; pressed, the band flips to the top.
 */
internal fun Modifier.keyFace(shape: androidx.compose.ui.graphics.Shape, c: CardColors, dark: Boolean, press: Float): Modifier {
    val rest = 1f - press
    fun sh(radius: Float, y: Float, spread: Float, color: Color, alpha: Float) = androidx.compose.ui.graphics.shadow.Shadow(
        radius = radius.dp, color = color, spread = spread.dp, offset = androidx.compose.ui.unit.DpOffset(0.dp, y.dp), alpha = alpha,
    )
    val lip = if (dark) 0.15f else 0.75f
    val glow = if (dark) 0.07f else 0.35f
    val layers = listOf(
        sh(0f, 1f, 0f, Color.White, lip * rest),
        sh(1f, 2f, -1f, Color.White, glow * rest),
        sh(0f, -2f, 0f, hex(c.keyFoot), rest),
        sh(0f, 2f, 0f, hex(c.keyBand), press),
    )
    var m = this
    for (l in layers) if (l.alpha > 0.001f) m = m.innerShadow(shape, l)
    return m
}

/** The caption's height (px) until it's laid out: two title lines, the meta line and the paddings. */
private fun estimatedCaption(d: CardDesign, width: Float, density: androidx.compose.ui.unit.Density): Double = with(density) {
    val s = d.textScale.toFloat()
    (2 * TitleLine * s).sp.toPx() + (MetaLine * s).sp.toPx() + width * ((CardDesign.CAPTION_BOTTOM + CardDesign.CAPTION_GAP) / 100).toFloat()
}.toDouble()

@Composable
private fun DesignCaption(
    title: String,
    servings: Int,
    minutes: Int,
    cookedAt: Long?,
    d: CardDesign,
    colors: CardColors,
    widthDp: Float,
) {
    val s = d.textScale.toFloat()
    val center = d.align == CardDesign.Align.CENTER
    val shadow = if (colors.shadowText) with(LocalDensity.current) {
        Shadow(Color.Black.copy(alpha = 0.3f), Offset(0f, 1.dp.toPx()), blurRadius = 8.dp.toPx())
    } else null
    val shownServings = if (d.showServings) servings else 0
    val total = if (d.showTime) TextUtils.formatMinutes(minutes) else ""
    val cooked = if (d.showCooked) cookedAt else null
    val metaColor = hex(colors.meta)
    val metaStyle = TextStyle(fontSize = (MetaSize * s).sp, lineHeight = (MetaLine * s).sp, fontWeight = FontWeight.SemiBold, color = metaColor, shadow = shadow)
    Column(
        Modifier.fillMaxWidth().padding(
            start = (widthDp * CardDesign.CAPTION_SIDE / 100).dp,
            end = (widthDp * CardDesign.CAPTION_SIDE / 100).dp,
            bottom = (widthDp * CardDesign.CAPTION_BOTTOM / 100).dp,
        ),
        verticalArrangement = Arrangement.spacedBy((widthDp * CardDesign.CAPTION_GAP / 100).dp),
        horizontalAlignment = if (center) Alignment.CenterHorizontally else Alignment.Start,
    ) {
        BottomTitle(
            title.ifBlank { stringResource(R.string.ui_untitled) },
            style = TextStyle(
                fontSize = (TitleSize * s).sp, lineHeight = (TitleLine * s).sp, fontWeight = FontWeight.Bold,
                color = hex(colors.title), shadow = shadow, textAlign = if (center) TextAlign.Center else TextAlign.Start,
            ),
            center = center,
        )
        if (shownServings > 0 || total.isNotEmpty()) {
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.CenterVertically) {
                if (shownServings > 0) MetaLabel(Icons.Filled.People, stringResource(R.string.term_servings), "$shownServings", metaStyle, s)
                if (total.isNotEmpty()) MetaLabel(Icons.Outlined.Schedule, stringResource(R.string.ui_time), total, metaStyle, s)
            }
        }
        if (cooked != null) {
            val whenText = DateUtils.getRelativeTimeSpanString(cooked, System.currentTimeMillis(), DateUtils.DAY_IN_MILLIS).toString()
            MetaLabel(Icons.Outlined.SoupKitchen, null, stringResource(R.string.settings_cards_cooked, whenText.replaceFirstChar { it.lowercase() }), metaStyle, s)
        }
    }
}

@Composable
internal fun MetaLabel(icon: androidx.compose.ui.graphics.vector.ImageVector, description: String?, text: String, style: TextStyle, scale: Float) {
    Row(verticalAlignment = Alignment.CenterVertically) {
        Icon(icon, contentDescription = description, tint = style.color, modifier = Modifier.size((14 * scale).dp))
        Spacer(Modifier.width(3.dp))
        Text(text, style = style, maxLines = 1, overflow = TextOverflow.Ellipsis)
    }
}

/** `#rrggbb` → Color. */
internal fun hex(s: String): Color = Color(0xFF000000 or (s.removePrefix("#").toLongOrNull(16) ?: 0x808080L))

/** `CardColors` is a few dozen OKLCH conversions: computed once per design, tint and scheme. */
internal object CardColorsCache {
    private val cache = android.util.LruCache<Triple<CardDesign, String?, Boolean>, CardColors>(400)
    fun colors(d: CardDesign, tint: String?, dark: Boolean): CardColors {
        val key = Triple(d, tint, dark)
        return cache.get(key) ?: CardColors.of(d, tint, dark).also { cache.put(key, it) }
    }
}

// ---------- Background and pattern ----------

/**
 * The design's background: its colours, the aura and the pattern fading out towards the title. [horizontal] (the meal
 * plan's rows, §4.8): the gradient runs across and the pattern fades out to the right. [periodWidth] (px): the width
 * the pattern's period is a share of (default the card's own; the plan uses a card about 200 dp wide).
 */
@Composable
internal fun CardDesignBackground(design: CardDesign, colors: CardColors, aura: CardImage?, horizontal: Boolean = false, periodWidth: Float? = null) {
    val top = hex(colors.top)
    val bottom = hex(colors.bottom)
    val end = colors.gradientEnd
    Box(
        Modifier.fillMaxSize().then(
            if (end != null) Modifier.background(
                if (horizontal) Brush.horizontalGradient(0f to top, end.toFloat() to bottom)
                else Brush.verticalGradient(0f to top, end.toFloat() to bottom),
            )
            else Modifier.background(top),
        ),
    ) {
        if (aura != null) CutoutAura("cutout-${aura.key}", aura.read)
        if (design.pattern != CardDesign.Pattern.NONE) {
            val checks = hex(colors.checks)
            val fade = (design.patternFade / 100).toFloat()
            Canvas(
                Modifier.fillMaxSize().graphicsLayer {
                    alpha = colors.patternOpacity.toFloat()
                    compositingStrategy = CompositingStrategy.Offscreen
                }.drawWithContent {
                    drawContent()
                    // opaque down to `fade − 40 %`, transparent at `fade`
                    drawRect(
                        if (horizontal) Brush.horizontalGradient(0f to Color.Black, 0.22f to Color.Black, 0.62f to Color.Transparent)
                        else Brush.verticalGradient(0f to Color.Black, max(0f, fade - 0.4f) to Color.Black, fade to Color.Transparent),
                        blendMode = BlendMode.DstIn,
                    )
                },
            ) {
                val p = max(2f, (periodWidth?.coerceAtMost(size.width) ?: size.width) * (design.patternScale / 100).toFloat())
                val half = p / 2
                when (design.pattern) {
                    CardDesign.Pattern.NONE -> {}
                    CardDesign.Pattern.TABLECLOTH -> {
                        // gingham: vertical and horizontal stripes half a period wide, multiplied where they cross
                        var x = 0f
                        while (x < size.width) { drawRect(checks, Offset(x, 0f), Size(half, size.height)); x += p }
                        var y = size.height
                        while (y > -p) { drawRect(checks, Offset(0f, y - half), Size(size.width, half), blendMode = BlendMode.Multiply); y -= p }
                    }
                    CardDesign.Pattern.STRIPES -> {
                        var x = 0f
                        while (x < size.width) { drawRect(checks, Offset(x, 0f), Size(half, size.height)); x += p }
                    }
                    CardDesign.Pattern.DOTS -> {
                        // a disc of 22 % of the cell's farthest-corner radius, centred in each cell (the web's radial gradient)
                        val r = p * 0.22f * 0.7071f
                        var y = 0f
                        while (y < size.height) {
                            var x = 0f
                            while (x < size.width) { drawCircle(checks, r, Offset(x + half, y + half)); x += p }
                            y += p
                        }
                    }
                    CardDesign.Pattern.GRID -> {
                        val line = size.width * 0.005f
                        var x = 0f
                        while (x < size.width) { drawRect(checks, Offset(x, 0f), Size(line, size.height)); x += p }
                        var y = p
                        while (y < size.height + p) { drawRect(checks, Offset(0f, y - line), Size(size.width, line)); y += p }
                    }
                }
            }
        }
    }
}

// ---------- Plate images (cutout, or cutout with its sticker outline), cached ----------

/** A plate ready to draw: the image (with its outline, if any), its soft shadow and its aspect. */
internal class PlateImages(val bitmap: ImageBitmap, val shadow: SoftShadow, val aspect: Double)

private object PlateCache {
    val cache = android.util.LruCache<String, PlateImages>(120)
    private val seen = java.util.Collections.synchronizedSet(HashSet<String>())
    fun has(key: String) = key in seen
    fun put(key: String, base: String, value: PlateImages) { cache.put(key, value); seen += base }
}

/** [maxPixel]: the long side the cutout is decoded at (600 for cards, more for the recipe page's cover). */
@Composable
internal fun rememberPlate(image: CardImage, share: Double, color: String, maxPixel: Int = 600): PlateImages? {
    val key = "${image.key}|${"%.4f".format(java.util.Locale.ROOT, share)}|$color" + if (maxPixel == 600) "" else "@$maxPixel"
    val plate by produceState(PlateCache.cache.get(key), key) {
        // The PNG may still be downloading after the record synced: look again until it's there.
        while (value == null) {
            value = withContext(Dispatchers.Default) {
                image.read()?.let { bytes -> makePlate(bytes, share, color, maxPixel) }
            }?.also { PlateCache.put(key, image.key, it) }
            if (value == null) delay(2_000)
        }
    }
    return plate
}

private fun makePlate(bytes: ByteArray, share: Double, color: String, maxPixel: Int = 600): PlateImages? {
    val bounds = android.graphics.BitmapFactory.Options().apply { inJustDecodeBounds = true }
    android.graphics.BitmapFactory.decodeByteArray(bytes, 0, bytes.size, bounds)
    var sample = 1
    while (max(bounds.outWidth, bounds.outHeight) / (sample * 2) >= maxPixel) sample *= 2
    val base = android.graphics.BitmapFactory.decodeByteArray(bytes, 0, bytes.size, android.graphics.BitmapFactory.Options().apply { inSampleSize = sample })
        ?: return null
    val full = if (share > 0) sticker(base, share, color) else base
    // CSS blur 3.2 % of the card ≈ σ 1.5 % of the plate: three box blurs of radius 1 at 64 px.
    val shadow = softShadow(full, long = 64, r = 1, pad = 4)
    return PlateImages(full.asImageBitmap(), shadow, full.width.toDouble() / max(1, full.height))
}

/**
 * The cutout with a solid outline following its silhouette: the silhouette in the outline colour stamped around a
 * circle of the outline's radius (a dilation), then the dish on top (web `makeSticker`).
 */
internal fun sticker(image: android.graphics.Bitmap, share: Double, color: String): android.graphics.Bitmap {
    val w = image.width
    val h = image.height
    val r = max(1, (w * share).roundToInt())
    val sil = android.graphics.Bitmap.createBitmap(w, h, android.graphics.Bitmap.Config.ARGB_8888)
    android.graphics.Canvas(sil).drawBitmap(image, 0f, 0f, android.graphics.Paint().apply {
        colorFilter = android.graphics.PorterDuffColorFilter(android.graphics.Color.parseColor(color), android.graphics.PorterDuff.Mode.SRC_IN)
    })
    val out = android.graphics.Bitmap.createBitmap(w + 2 * r, h + 2 * r, android.graphics.Bitmap.Config.ARGB_8888)
    val canvas = android.graphics.Canvas(out)
    val paint = android.graphics.Paint(android.graphics.Paint.FILTER_BITMAP_FLAG)
    val steps = 32
    for (i in 0 until steps) {
        val t = i.toDouble() / steps * 2 * Math.PI
        canvas.drawBitmap(sil, (r + kotlin.math.cos(t) * r).toFloat(), (r + kotlin.math.sin(t) * r).toFloat(), paint)
    }
    canvas.drawBitmap(sil, r.toFloat(), r.toFloat(), paint)
    canvas.drawBitmap(image, r.toFloat(), r.toFloat(), paint)
    sil.recycle()
    return out
}

// ---------- The customiser's samples ----------

/**
 * The preview's dishes, bundled in `res/raw` (the same files as the web's `public/card-samples`): never the user's
 * recipes. Cutouts of CC0 / public-domain photos; tints are the cutouts' own.
 */
enum class CardSample(
    val id: String,
    val title: Int,
    val tint: String,
    val servings: Int,
    val minutes: Int,
    val cookedDaysAgo: Int?,
    val photo: Int,
    val cutout: Int,
) {
    ROAST_CHICKEN("roast-chicken", R.string.settings_cards_sample_roast_chicken, "#7b592a", 4, 75, null, R.raw.card_sample_roast_chicken, R.raw.card_sample_roast_chicken_cutout),
    SHAKSHUKA("shakshuka", R.string.settings_cards_sample_shakshuka, "#6d4324", 2, 30, 3, R.raw.card_sample_shakshuka, R.raw.card_sample_shakshuka_cutout),
    RAMEN("ramen", R.string.settings_cards_sample_ramen, "#a8926b", 2, 40, null, R.raw.card_sample_ramen, R.raw.card_sample_ramen_cutout),
}

/** A sample in a design, as the library would draw it (with the room its dish rises into). */
@Composable
fun CardSampleView(sample: CardSample, design: CardDesign, systemDark: Boolean) {
    val res = LocalContext.current.applicationContext.resources
    val cutout = remember(sample) { CardImage("bundle-${sample.id}-cutout") { res.openRawResource(sample.cutout).use { it.readBytes() } } }
    val title = stringResource(sample.title)
    val cookedAt = remember(sample) { sample.cookedDaysAgo?.let { System.currentTimeMillis() - it * 86_400_000L } }
    when (design.kind) {
        CardDesign.Kind.PHOTO -> SamplePhotoCard(sample, title)
        CardDesign.Kind.AURA -> AuraCard(title, sample.servings, sample.minutes, sample.tint, cutout, null, null, null) { CutoutPlate(cutout) }
        CardDesign.Kind.DESIGNED -> CardRoom(design.overflowShare) {
            DesignedRecipeCard(title, sample.servings, sample.minutes, cutout, sample.tint, design, cookedAt = cookedAt, systemDark = systemDark)
        }
    }
}

/** The photo card of a sample (the library's photo card: progressive blur and white caption), square. */
@Composable
private fun SamplePhotoCard(sample: CardSample, title: String) {
    val res = LocalContext.current.applicationContext.resources
    val photo by produceState(SamplePhotos.cache[sample], sample) {
        if (value == null) value = withContext(Dispatchers.IO) {
            res.openRawResource(sample.photo).use { android.graphics.BitmapFactory.decodeStream(it) }?.asImageBitmap()
        }?.also { SamplePhotos.cache[sample] = it }
    }
    val captionHidden = LocalCardCaptionHidden.current
    Box(Modifier.fillMaxWidth().aspectRatio(1f).clip(RoundedCornerShape(22.dp)).background(Color(0xFF4D3A26))) {
        ProgressiveBlurMedia(Modifier.fillMaxSize()) { m ->
            photo?.let { Image(it, null, m, contentScale = ContentScale.Crop) }
        }
        PhotoCaption(Modifier.align(Alignment.BottomStart).graphicsLayer { alpha = if (captionHidden) 0f else 1f }) {
            Text(
                title,
                style = MaterialTheme.typography.titleSmall.copy(fontWeight = FontWeight.Bold, shadow = captionShadow()),
                color = Color.White,
                maxLines = 2,
                overflow = TextOverflow.Ellipsis,
            )
            PanelMeta(sample.servings, sample.minutes)
        }
    }
}

private object SamplePhotos {
    val cache = java.util.concurrent.ConcurrentHashMap<CardSample, ImageBitmap>()
}

/** The preview's own page behind the cards. */
fun cardSamplePage(dark: Boolean): Color = if (dark) Color(0xFF161415) else Color(0xFFF7F3EE)

/** Applies [hidden] to the cards inside (the design tiles hide their caption). */
@Composable
fun CardCaptionHidden(hidden: Boolean, content: @Composable () -> Unit) =
    CompositionLocalProvider(LocalCardCaptionHidden provides hidden, content = content)

/**
 * A card title that always takes two lines, so the meta rows line up across a row; a one-line title sits right on
 * the meta (the spare line goes above it).
 */
@Composable
fun BottomTitle(text: String, style: TextStyle, center: Boolean = false, color: Color = Color.Unspecified) {
    Box(contentAlignment = if (center) Alignment.BottomCenter else Alignment.BottomStart) {
        Text(" ", style = style.copy(color = Color.Transparent, shadow = null), minLines = 2, maxLines = 2)
        Text(text, style = style, color = color, maxLines = 2, overflow = TextOverflow.Ellipsis)
    }
}
