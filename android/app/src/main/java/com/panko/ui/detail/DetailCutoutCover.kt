package com.panko.ui.detail

import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.runtime.Composable
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.setValue
import androidx.compose.runtime.remember
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Rect
import androidx.compose.ui.graphics.BlendMode
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.ColorFilter
import androidx.compose.ui.graphics.CompositingStrategy
import androidx.compose.ui.graphics.FilterQuality
import androidx.compose.ui.graphics.asAndroidBitmap
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.draw.drawWithContent
import androidx.compose.ui.layout.onGloballyPositioned
import androidx.compose.ui.layout.positionInRoot
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.IntOffset
import androidx.compose.ui.unit.IntSize
import androidx.compose.ui.unit.dp
import com.panko.core.CardDesign
import com.panko.core.Cutout
import com.panko.data.db.RecipeEntity
import com.panko.ui.components.CardColorsCache
import com.panko.ui.components.CardDesignBackground
import com.panko.ui.components.CardImage
import com.panko.ui.components.CutoutAura
import com.panko.ui.components.LibraryCardStyle
import com.panko.ui.components.PlateImages
import com.panko.ui.components.hex
import com.panko.ui.components.libraryCardStyle
import com.panko.ui.components.rememberPlate
import com.panko.ui.components.rememberAppContainer
import kotlin.math.max
import kotlin.math.min
import kotlin.math.roundToInt

/**
 * The recipe page's cover in Cut-out dish mode (docs/FEATURES.md, "Recipe page cover"): when the library shows cut-out
 * dishes and the recipe has a ready cutout of its current cover, the cover shows the library's card design (its colours,
 * pattern and light or dark look; never a key's relief, lip or band) across the photo area, fading out top to bottom
 * into the page, and the dish whole and centred on it. Only the background fades: the dish stays sharp and opaque.
 * Nothing here makes or regenerates a cutout.
 */
class DetailCutout(val hash: String, val tint: String?, val style: LibraryCardStyle)

/** The recipe's ready cutout and the library's style, or null when its cover is a photo. */
@Composable
fun rememberDetailCutout(recipe: RecipeEntity): DetailCutout? {
    val style = libraryCardStyle()
    if (style == LibraryCardStyle.Photo || recipe.imageHash == null) return null
    val container = rememberAppContainer()
    val inFlight by container.cutouts.inFlight.collectAsState()
    val queued by container.cutouts.queued.collectAsState()
    if (recipe.id in inFlight || recipe.id in queued) return null
    val state = remember(recipe.cutouts, recipe.imageHash) { Cutout.state(Cutout.parse(recipe.cutouts), recipe.imageHash) }
    val entry = (state as? Cutout.State.Ready)?.entry ?: return null
    val hash = entry.hash ?: return null
    return DetailCutout(hash, entry.tint, style)
}

/** Background opacity down the cover (location, opacity). */
private val Fade = arrayOf(0f to 1f, 0.19f to 1f, 0.33f to 0.93f, 0.55f to 0.6f, 0.76f to 0.2f, 0.96f to 0f, 1f to 0f)
/** The dish's box: shares of the width and of the height between the bars and the bottom. */
private const val BoxWidth = 0.92f
private const val BoxHeight = 0.88f
private const val BoxHeightCloseup = 0.94f
/** The pattern keeps the period it has on a library card this wide. */
private val PatternCardWidth = 180.dp

@Composable
fun DetailCutoutCover(
    cutout: DetailCutout,
    systemDark: Boolean,
    topInset: Dp,
    modifier: Modifier = Modifier,
    /** The photo viewer is open: its copy of the dish is the one on screen. */
    hidesDish: Boolean = false,
    /** The decoded dish (the photo viewer's first page). */
    onDish: (androidx.compose.ui.graphics.ImageBitmap) -> Unit = {},
    /** The dish image's frame in root coordinates (where the viewer flies from and back to). */
    onDishRect: (Rect) -> Unit = {},
) {
    val container = rememberAppContainer()
    val design = (cutout.style as? LibraryCardStyle.Designed)?.design
    val image = remember(cutout.hash) { CardImage("cutout-${cutout.hash}") { container.imageStore.readBlob(cutout.hash) } }
    val share = design?.outlineShare ?: 0.0
    val color = design?.outlineColor ?: "#ffffff"
    // the card's copy at once (no blank frame while the page grows from the card), then a sharper one
    val low = rememberPlate(image, share, color)
    val high = rememberPlate(image, share, color, maxPixel = 1400)
    val plate = high ?: low
    val currentOnDish by androidx.compose.runtime.rememberUpdatedState(onDish)
    androidx.compose.runtime.LaunchedEffect(plate) { plate?.let { currentOnDish(it.bitmap) } }
    val currentOnDishRect by androidx.compose.runtime.rememberUpdatedState(onDishRect)
    var origin by androidx.compose.runtime.remember { androidx.compose.runtime.mutableStateOf(androidx.compose.ui.geometry.Offset.Zero) }
    val dark = when (design?.scheme ?: CardDesign.Scheme.SYSTEM) {
        CardDesign.Scheme.SYSTEM -> systemDark
        CardDesign.Scheme.LIGHT -> false
        CardDesign.Scheme.DARK -> true
    }
    BoxWithConstraints(modifier.then(Modifier.onGloballyPositioned { origin = it.positionInRoot() })) {
        val periodPx = with(androidx.compose.ui.platform.LocalDensity.current) { PatternCardWidth.toPx() }
        // the background and its pattern, masked top to bottom; never the dish
        Box(
            Modifier.fillMaxSize()
                .graphicsLayer { compositingStrategy = CompositingStrategy.Offscreen }
                .drawWithContent {
                    drawContent()
                    drawRect(Brush.verticalGradient(*Fade.map { (at, a) -> at to Color.Black.copy(alpha = a) }.toTypedArray()), blendMode = BlendMode.DstIn)
                },
        ) {
            if (design != null) {
                val colors = remember(design, cutout.tint, dark) { CardColorsCache.colors(design, cutout.tint, dark) }
                Box(Modifier.fillMaxSize().background(hex(colors.base))) {
                    CardDesignBackground(design, colors, if (design.background == CardDesign.Background.AURA) image else null, periodWidth = periodPx)
                }
            } else {
                // the aura card: the cutout's tint darkened, under the blurred dish
                Box(Modifier.fillMaxSize().background(Color(android.graphics.Color.parseColor(cutout.tint?.let(Cutout::auraBase) ?: "#4d3a26")))) {
                    CutoutAura("cutout-${cutout.hash}", image.read)
                }
            }
        }
        if (plate != null) {
            val closeup = design?.framing == CardDesign.Framing.CLOSEUP
            val bounds = remember(plate) { OpaqueBounds.of(plate) }
            val top = with(androidx.compose.ui.platform.LocalDensity.current) { topInset.toPx() }
            val boxShare = if (closeup) BoxHeightCloseup else BoxHeight
            val area = androidx.compose.ui.geometry.Size(constraints.maxWidth.toFloat(), constraints.maxHeight.toFloat())
            val rect = dishRect(area, plate, bounds, top, boxShare)
            androidx.compose.runtime.SideEffect { currentOnDishRect(rect.translate(origin)) }
            if (!hidesDish) Canvas(Modifier.fillMaxSize()) { drawDish(plate, bounds, design, top, boxShare) }
        }
    }
}

/** Where the whole dish image (with its transparent margins) is drawn in a cover of [size]. */
private fun dishRect(size: androidx.compose.ui.geometry.Size, img: PlateImages, b: Rect, topInset: Float, boxShare: Float): Rect {
    val w = size.width
    val top = min(topInset, size.height * 0.4f)
    val room = max(1f, size.height - top)
    val aspect = img.aspect.toFloat()
    // the visible dish (the image without its transparent margins) fitted in the box
    val contentAspect = (b.width * aspect) / max(0.001f, b.height)
    val contentW = min(w * BoxWidth, room * boxShare * contentAspect)
    val pw = contentW / max(0.001f, b.width)
    val ph = pw / aspect
    val left = w / 2 - (b.left + b.width / 2) * pw
    val topY = top + room / 2 - (b.top + b.height / 2) * ph
    return Rect(left, topY, left + pw, topY + ph)
}

private fun androidx.compose.ui.graphics.drawscope.DrawScope.drawDish(
    img: PlateImages, b: Rect, design: CardDesign?, topInset: Float, boxShare: Float,
) {
    val r = dishRect(size, img, b, topInset, boxShare)
    val left = r.left
    val topY = r.top
    val pw = r.width
    val ph = r.height
    val unit = pw * b.width / 100f
    val shadow = design?.plateShadow ?: CardDesign.PlateShadow(0.0, 3.5, 3.5, 0.35).takeIf { design == null }
    shadow?.let { s ->
        val dx = (s.x * unit).toFloat()
        val dy = (s.y * unit).toFloat()
        if (s.blur > 0) {
            val sh = img.shadow
            val sk = pw / sh.w
            drawImage(
                sh.bitmap,
                dstOffset = IntOffset((left - sh.pad * sk + dx).roundToInt(), (topY - sh.pad * sk + dy).roundToInt()),
                dstSize = IntSize(((sh.w + 2 * sh.pad) * sk).roundToInt(), ((sh.h + 2 * sh.pad) * sk).roundToInt()),
                alpha = s.opacity.toFloat(),
                filterQuality = FilterQuality.Low,
            )
        } else {
            drawImage(
                img.bitmap,
                dstOffset = IntOffset((left + dx).roundToInt(), (topY + dy).roundToInt()),
                dstSize = IntSize(pw.roundToInt(), ph.roundToInt()),
                alpha = s.opacity.toFloat(),
                colorFilter = ColorFilter.tint(Color.Black, BlendMode.SrcIn),
                filterQuality = FilterQuality.Low,
            )
        }
    }
    drawImage(
        img.bitmap,
        dstOffset = IntOffset(left.roundToInt(), topY.roundToInt()),
        dstSize = IntSize(pw.roundToInt(), ph.roundToInt()),
        filterQuality = FilterQuality.High,
    )
}

/** The share (0…1) of a cutout image its opaque pixels take: measured once per plate on a small copy, and cached. */
private object OpaqueBounds {
    private val cache = java.util.WeakHashMap<PlateImages, Rect>()
    private val Full = Rect(0f, 0f, 1f, 1f)

    fun of(plate: PlateImages): Rect = synchronized(cache) { cache[plate] } ?: measure(plate).also { synchronized(cache) { cache[plate] = it } }

    private fun measure(plate: PlateImages): Rect {
        val src = plate.bitmap.asAndroidBitmap()
        val scale = 160f / max(src.width, src.height)
        val w = max(1, (src.width * scale).roundToInt())
        val h = max(1, (src.height * scale).roundToInt())
        val small = android.graphics.Bitmap.createScaledBitmap(src, w, h, true)
        val px = IntArray(w * h)
        small.getPixels(px, 0, w, 0, 0, w, h)
        if (small !== src) small.recycle()
        var minX = w; var minY = h; var maxX = -1; var maxY = -1
        for (y in 0 until h) for (x in 0 until w) {
            if ((px[y * w + x] ushr 24) > 24) {
                if (x < minX) minX = x
                if (x > maxX) maxX = x
                if (y < minY) minY = y
                if (y > maxY) maxY = y
            }
        }
        if (maxX < minX || maxY < minY) return Full
        return Rect(minX.toFloat() / w, minY.toFloat() / h, (maxX + 1).toFloat() / w, (maxY + 1).toFloat() / h)
    }
}
