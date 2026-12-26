package com.panko.ui.components

import androidx.compose.animation.core.LinearEasing
import androidx.compose.animation.core.RepeatMode
import androidx.compose.animation.core.animateFloat
import androidx.compose.animation.core.infiniteRepeatable
import androidx.compose.animation.core.rememberInfiniteTransition
import androidx.compose.animation.core.tween
import androidx.compose.foundation.ExperimentalFoundationApi
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.combinedClickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.AutoAwesome
import androidx.compose.material.icons.filled.People
import androidx.compose.material.icons.outlined.Schedule
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.produceState
import androidx.compose.runtime.remember
import androidx.compose.animation.core.Animatable
import androidx.compose.foundation.Canvas
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.dropShadow
import androidx.compose.ui.draw.shadow
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.FilterQuality
import androidx.compose.ui.graphics.TransformOrigin
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.unit.IntOffset
import androidx.compose.ui.unit.IntSize
import kotlin.math.roundToInt
import androidx.compose.ui.graphics.ImageBitmap
import androidx.compose.ui.graphics.Shadow
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.layout.layout
import androidx.compose.ui.unit.Constraints
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import com.panko.app.R
import com.panko.core.Cutout
import com.panko.core.TextUtils
import com.panko.data.db.RecipeEntity
import com.panko.data.db.totalMinutes
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext

/** How far the plate overflows the top of its card; grids leave this much room above each row. */
val CutoutOverflow: Dp = 34.dp

private val CutoutRadius = 22.dp

/** Gap between the plate's box and the title. */
private val CutoutGap = 6.dp

/**
 * A library grid card (docs/ARCHITECTURE.md §4.6, §4.7), in the grid's [style]. With Card photos on Photo, the photo
 * card. With Cut-out dish every card has the design, cutout or not (styles never mix in a list): a ready cutout is the
 * dish; without one the photo (or the placeholder art) sits as a rounded square where the dish would; a cutout on its
 * way adds the sparkle badge, and a single AI request of this device in flight the reveal arc.
 */
@Composable
fun LibraryGridCard(
    recipe: RecipeEntity,
    onClick: () -> Unit,
    onLongClick: (() -> Unit)?,
    selected: Boolean?,
    sharedOrigin: String?,
    style: LibraryCardStyle = libraryCardStyle(),
) {
    if (style == LibraryCardStyle.Photo) {
        RecipeOverlayCard(recipe, onClick = onClick, onLongClick = onLongClick, selected = selected, sharedOrigin = sharedOrigin)
        return
    }
    val container = rememberAppContainer()
    val inFlight by container.cutouts.inFlight.collectAsState()
    val busy = recipe.id in inFlight
    val state = remember(recipe.cutouts, recipe.imageHash) { Cutout.state(Cutout.parse(recipe.cutouts), recipe.imageHash) }
    val ready = (state as? Cutout.State.Ready)?.entry?.takeIf { !busy && it.hash != null }
    val pending = !busy && selected == null && state is Cutout.State.Pending
    when (style) {
        LibraryCardStyle.Aura -> CutoutRecipeCard(recipe, ready, reveal = busy, pending = pending, onClick, onLongClick, selected)
        is LibraryCardStyle.Designed -> CardRoom(style.design.overflowShare) {
            val hash = ready?.hash
            DesignedRecipeCard(
                recipe.title, recipe.servings, rememberCardMinutes(recipe),
                plate = hash?.let { h -> CardImage("cutout-$h") { container.imageStore.readBlob(h) } },
                tint = ready?.tint ?: remember(recipe.title) { com.panko.core.CardPalette.titleTint(recipe.title) },
                design = style.design,
                onClick = onClick, onLongClick = onLongClick, selected = selected,
                tile = if (hash == null) ({ RecipeImage(recipe, Modifier.fillMaxSize()) }) else null,
                reveal = busy,
                pendingBadge = pending,
            )
        }
        LibraryCardStyle.Photo -> {}
    }
}

/**
 * "Aura": the dish cut out and overflowing the top of a card whose background is the dish itself, blurred; white
 * title and meta below the plate. Same in light and dark mode. Without a ready cutout: the photo (or the placeholder
 * art) as a rounded square on the bottom of the plate's box, over the photo's aura; [reveal] adds the accent arc
 * around it while this device's AI request is in flight.
 */
@Composable
fun CutoutRecipeCard(
    recipe: RecipeEntity,
    entry: Cutout.Entry?,
    reveal: Boolean,
    pending: Boolean,
    onClick: () -> Unit,
    onLongClick: (() -> Unit)?,
    selected: Boolean?,
) {
    val container = rememberAppContainer()
    val hash = entry?.hash?.takeIf { !reveal }
    AuraCard(
        title = recipe.title,
        servings = recipe.servings,
        minutes = recipe.totalMinutes(),
        tint = entry?.tint,
        // The cutout, else the cover photo.
        aura = when {
            hash != null -> CardImage("cutout-$hash") { container.imageStore.readBlob(hash) }
            recipe.imageHash != null -> CardImage("photo-${recipe.id}-${recipe.imageHash}") { container.imageStore.read(recipe.id) }
            else -> null
        },
        onClick = onClick,
        onLongClick = onLongClick,
        selected = selected,
        pendingBadge = pending,
    ) {
        if (hash != null) CutoutPlate(CardImage("cutout-$hash") { container.imageStore.readBlob(hash) })
        else AuraTile(reveal) { RecipeImage(recipe, Modifier.fillMaxSize()) }
    }
}

/** The aura card's no-cutout square: centred on the bottom of the plate's box (at most 144 dp), like the web's. */
@Composable
internal fun AuraTile(reveal: Boolean, content: @Composable () -> Unit) {
    val shape = RoundedCornerShape(percent = 22)
    Box(
        Modifier.fillMaxSize().layout { m, c ->
            val side = minOf(c.maxWidth, c.maxHeight, 144.dp.roundToPx())
            val p = m.measure(Constraints.fixed(side, side))
            layout(c.maxWidth, c.maxHeight) { p.place((c.maxWidth - side) / 2, c.maxHeight - side) }
        },
    ) {
        Box(
            Modifier.fillMaxSize()
                .dropShadow(shape, androidx.compose.ui.graphics.shadow.Shadow(16.dp, Color.Black, offset = androidx.compose.ui.unit.DpOffset(0.dp, 8.dp), alpha = 0.3f))
                .clip(shape),
        ) { content() }
        if (reveal) RevealArc(Modifier.matchParentSize().graphicsLayer { scaleX = 1.16f; scaleY = 1.16f })
    }
}

/**
 * The aura card's frame (recipes and the customiser's samples): the blurred [aura] on the tint's base, [plate] in a
 * square box that starts [CutoutOverflow] above the card, and the photo card's caption in white (two lines kept for
 * every title, so titles and meta line up across a row).
 */
@OptIn(ExperimentalFoundationApi::class)
@Composable
internal fun AuraCard(
    title: String,
    servings: Int,
    minutes: Int,
    tint: String?,
    aura: CardImage?,
    onClick: (() -> Unit)?,
    onLongClick: (() -> Unit)?,
    selected: Boolean?,
    pendingBadge: Boolean = false,
    plate: @Composable () -> Unit,
) {
    val shape = RoundedCornerShape(CutoutRadius)
    // Under the aura and while it loads: the cutout's tint, darkened; a warm brown without one.
    val base = Color(android.graphics.Color.parseColor(tint?.let(Cutout::auraBase) ?: "#4d3a26"))
    val captionHidden = LocalCardCaptionHidden.current
    Box(
        Modifier
            .fillMaxWidth()
            // Square: the plate's square box fits just above the caption.
            .aspectRatio(1f)
            .then(if (onClick != null) Modifier.combinedClickable(onClick = onClick, onLongClick = onLongClick) else Modifier)
            .semantics(mergeDescendants = true) {},
    ) {
        Box(Modifier.fillMaxSize().clip(shape).background(base)) {
            if (aura != null) CutoutAura(aura.key, aura.read)
        }
        Column(Modifier.fillMaxSize()) {
            Box(
                Modifier
                    .weight(1f)
                    .fillMaxWidth()
                    // A square box inset like the title, at most as tall as the room from [CutoutOverflow] above the
                    // card down to the title, on the bottom of it; the plate sits on its bottom, so round dishes stick
                    // out of the card's top.
                    .layout { m, c ->
                        val top = CutoutOverflow.roundToPx()
                        val side = 12.dp.roundToPx()
                        val w = (c.maxWidth - 2 * side).coerceAtLeast(0)
                        val h = minOf(w, c.maxHeight + top)
                        val p = m.measure(Constraints.fixed(w, h))
                        layout(c.maxWidth, c.maxHeight) { p.place(side, c.maxHeight - h) }
                    },
                contentAlignment = Alignment.Center,
            ) {
                plate()
            }
            Spacer(Modifier.height(CutoutGap))
            // The photo card's caption: same content and type, in white on the aura.
            PhotoCaption(Modifier.graphicsLayer { alpha = if (captionHidden) 0f else 1f }) {
                Text(
                    title.ifBlank { stringResource(R.string.ui_untitled) },
                    style = MaterialTheme.typography.titleSmall.copy(fontWeight = FontWeight.Bold, shadow = captionShadow()),
                    color = Color.White,
                    maxLines = 2,
                    minLines = 2,
                    overflow = TextOverflow.Ellipsis,
                )
                PanelMeta(servings, minutes)
            }
        }
        if (pendingBadge) CutoutPendingBadge(Modifier.align(Alignment.TopEnd).padding(8.dp))
        if (selected != null) SelectionMark(selected, Modifier.align(Alignment.TopEnd).padding(10.dp))
        if (selected == true) Box(Modifier.matchParentSize().border(3.dp, MaterialTheme.colorScheme.primary, shape))
    }
}

/** Blurred auras already computed, by key (96 px squares, ≈ 37 KB each). */
private val auraCache = android.util.LruCache<String, ImageBitmap>(160)

/**
 * A cutout card's background (docs/ARCHITECTURE.md §4.6): the image covering a square [Cutout.AURA_OVERSCAN] larger
 * than the card on each side, blurred, saturated and darkened. Computed once per image off the main thread and
 * cached: nothing is blurred while scrolling.
 */
@Composable
internal fun CutoutAura(key: String, read: () -> ByteArray?) {
    val aura by produceState(auraCache.get(key), key) {
        // The image may still be downloading after the record synced: look again until it's there.
        while (value == null) {
            value = withContext(Dispatchers.Default) { read()?.let(::renderAura) }?.also { auraCache.put(key, it) }
            if (value == null) kotlinx.coroutines.delay(2_000)
        }
    }
    val bmp = aura ?: return
    Canvas(Modifier.fillMaxSize()) {
        val side = maxOf(size.width, size.height) * (1 + 2 * Cutout.AURA_OVERSCAN.toFloat())
        drawImage(
            bmp,
            dstOffset = IntOffset(((size.width - side) / 2).roundToInt(), ((size.height - side) / 2).roundToInt()),
            dstSize = IntSize(side.roundToInt(), side.roundToInt()),
            filterQuality = FilterQuality.Low,
        )
    }
}

private const val AuraSide = 96

/**
 * The image filling a [AuraSide] square (aspect fill), blurred (three box blurs ≈ a Gaussian with σ =
 * [Cutout.AURA_BLUR] × side, edges clamped) on premultiplied colour, then run through [Cutout.auraMatrix].
 */
private fun renderAura(bytes: ByteArray): ImageBitmap? {
    val bounds = android.graphics.BitmapFactory.Options().apply { inJustDecodeBounds = true }
    android.graphics.BitmapFactory.decodeByteArray(bytes, 0, bytes.size, bounds)
    var sample = 1
    while (minOf(bounds.outWidth, bounds.outHeight) / (sample * 2) >= AuraSide * 2) sample *= 2
    val full = android.graphics.BitmapFactory.decodeByteArray(bytes, 0, bytes.size, android.graphics.BitmapFactory.Options().apply { inSampleSize = sample })
        ?: return null
    val n = AuraSide
    val square = android.graphics.Bitmap.createBitmap(n, n, android.graphics.Bitmap.Config.ARGB_8888)
    val scale = n.toFloat() / minOf(full.width, full.height)
    val dw = full.width * scale
    val dh = full.height * scale
    android.graphics.Canvas(square).drawBitmap(
        full, null, android.graphics.RectF((n - dw) / 2, (n - dh) / 2, (n + dw) / 2, (n + dh) / 2),
        android.graphics.Paint(android.graphics.Paint.FILTER_BITMAP_FLAG),
    )
    full.recycle()
    val px = IntArray(n * n).also { square.getPixels(it, 0, n, 0, 0, n, n) }
    // premultiplied channels, 0–255
    val ch = Array(4) { FloatArray(n * n) }
    for (i in 0 until n * n) {
        val c = px[i]
        val a = (c ushr 24) / 255f
        ch[0][i] = ((c shr 16) and 0xff) * a
        ch[1][i] = ((c shr 8) and 0xff) * a
        ch[2][i] = (c and 0xff) * a
        ch[3][i] = (c ushr 24).toFloat()
    }
    val sigma = Cutout.AURA_BLUR * n
    val r = ((kotlin.math.sqrt(4 * sigma * sigma + 1) - 1) / 2).roundToInt().coerceAtLeast(1)
    for (c in ch) repeat(3) { boxBlur(c, n, r) }
    val m = Cutout.auraMatrix().map { it.toFloat() }
    val out = IntArray(n * n)
    for (i in 0 until n * n) {
        val a = ch[3][i]
        if (a <= 0.5f) continue
        val k = 255f / a
        val rr = ch[0][i] * k
        val gg = ch[1][i] * k
        val bb = ch[2][i] * k
        fun row(j: Int) = (m[j] * rr + m[j + 1] * gg + m[j + 2] * bb + m[j + 4] * 255).roundToInt().coerceIn(0, 255)
        out[i] = (a.roundToInt().coerceIn(0, 255) shl 24) or (row(0) shl 16) or (row(5) shl 8) or row(10)
    }
    square.recycle()
    return android.graphics.Bitmap.createBitmap(out, n, n, android.graphics.Bitmap.Config.ARGB_8888).asImageBitmap()
}

/** One horizontal and one vertical box blur of radius [r] over an [n]×[n] channel, edges clamped. */
private fun boxBlur(c: FloatArray, n: Int, r: Int) {
    val t = FloatArray(n * n)
    val k = 2 * r + 1
    for (y in 0 until n) for (x in 0 until n) {
        var s = 0f
        for (d in -r..r) s += c[y * n + (x + d).coerceIn(0, n - 1)]
        t[y * n + x] = s / k
    }
    for (y in 0 until n) for (x in 0 until n) {
        var s = 0f
        for (d in -r..r) s += t[(y + d).coerceIn(0, n - 1) * n + x]
        c[y * n + x] = s / k
    }
}

/**
 * The stored cutout PNG with a soft drop shadow, on the bottom of its box (just above the title); fades and
 * scales in when it arrives.
 */
@Composable
internal fun CutoutPlate(image: CardImage) {
    val hash = image.key
    val images by produceState<Pair<ImageBitmap, SoftShadow>?>(null, hash) {
        // The PNG may still be downloading after the record synced: look again until it's there.
        while (value == null) {
            value = withContext(Dispatchers.IO) {
                image.read()?.let { b ->
                    android.graphics.BitmapFactory.decodeByteArray(b, 0, b.size)?.let { full -> full.asImageBitmap() to softShadow(full) }
                }
            }
            if (value == null) kotlinx.coroutines.delay(2_000)
        }
    }
    val (bmp, shadow) = images ?: return
    val appear = remember(hash) { Animatable(0f) }
    LaunchedEffect(hash) { appear.animateTo(1f, tween(450)) }
    val drop = with(LocalDensity.current) { 8.dp.toPx() }
    val shadowAlpha = 0.35f
    Canvas(
        Modifier.fillMaxSize().graphicsLayer {
            alpha = appear.value
            scaleX = 0.9f + 0.1f * appear.value
            scaleY = scaleX
            transformOrigin = TransformOrigin(0.5f, 1f)
        },
    ) {
        val k = minOf(size.width / bmp.width, size.height / bmp.height)
        val w = bmp.width * k
        val h = bmp.height * k
        val left = (size.width - w) / 2
        val top = size.height - h // on the bottom of its box, just above the title
        // the shadow bitmap is the plate's silhouette with a margin of `pad` (at its own scale) on every side
        val sk = w / shadow.w
        drawImage(
            shadow.bitmap,
            dstOffset = IntOffset((left - shadow.pad * sk).roundToInt(), (top - shadow.pad * sk + drop).roundToInt()),
            dstSize = IntSize(((shadow.w + 2 * shadow.pad) * sk).roundToInt(), ((shadow.h + 2 * shadow.pad) * sk).roundToInt()),
            alpha = shadowAlpha,
            filterQuality = FilterQuality.High,
        )
        drawImage(
            bmp,
            dstOffset = IntOffset(left.roundToInt(), top.roundToInt()),
            dstSize = IntSize(w.roundToInt(), h.roundToInt()),
            filterQuality = FilterQuality.High,
        )
    }
}

/** A blurred black silhouette of a plate, `w`×`h` plus `pad` on every side. */
internal class SoftShadow(val bitmap: ImageBitmap, val w: Int, val h: Int, val pad: Int)

/**
 * The plate's shadow, computed once off the main thread (a blur per frame is too slow while scrolling): its alpha at
 * 64 px on the long side, with room around it, box-blurred three times (≈ a Gaussian), as black.
 */
internal fun softShadow(full: android.graphics.Bitmap, long: Int = 64, r: Int = 3, pad: Int = 8): SoftShadow {
    val w = maxOf(1, if (full.width >= full.height) long else long * full.width / full.height)
    val h = maxOf(1, if (full.width >= full.height) long * full.height / full.width else long)
    val small = android.graphics.Bitmap.createScaledBitmap(full, w, h, true)
    val px = IntArray(w * h).also { small.getPixels(it, 0, w, 0, 0, w, h) }
    if (small !== full) small.recycle()
    val bw = w + 2 * pad
    val bh = h + 2 * pad
    var a = IntArray(bw * bh)
    for (y in 0 until h) for (x in 0 until w) a[(y + pad) * bw + x + pad] = px[y * w + x] ushr 24
    repeat(3) {
        val t = IntArray(bw * bh)
        for (y in 0 until bh) for (x in 0 until bw) {
            var s = 0
            for (d in -r..r) s += a[y * bw + (x + d).coerceIn(0, bw - 1)]
            t[y * bw + x] = s / (2 * r + 1)
        }
        val u = IntArray(bw * bh)
        for (y in 0 until bh) for (x in 0 until bw) {
            var s = 0
            for (d in -r..r) s += t[(y + d).coerceIn(0, bh - 1) * bw + x]
            u[y * bw + x] = s / (2 * r + 1)
        }
        a = u
    }
    val out = IntArray(bw * bh) { a[it] shl 24 }
    return SoftShadow(android.graphics.Bitmap.createBitmap(out, bw, bh, android.graphics.Bitmap.Config.ARGB_8888).asImageBitmap(), w, h, pad)
}

/** The indeterminate accent arc around a square or a plate while this device's AI cutout is on its way. */
@Composable
internal fun RevealArc(modifier: Modifier = Modifier) {
    val label = stringResource(R.string.cutout_preparing)
    val spin by rememberInfiniteTransition(label = "reveal").animateFloat(
        0f, 360f, infiniteRepeatable(tween(1330, easing = LinearEasing), RepeatMode.Restart), label = "spin",
    )
    val track = Color.White.copy(alpha = 0.25f)
    val accent = MaterialTheme.colorScheme.primary
    Canvas(modifier.semantics { contentDescription = label }) {
        val w = 3.dp.toPx()
        drawArc(track, 0f, 360f, false, style = Stroke(w))
        drawArc(accent, spin, 112f, false, style = Stroke(w, cap = StrokeCap.Round))
    }
}

/** Small badge on a photo card whose cutout is on its way (a batch, or waiting to be finished). */
@Composable
fun CutoutPendingBadge(modifier: Modifier = Modifier) {
    val label = stringResource(R.string.cutout_pending)
    Box(
        modifier.size(28.dp).shadow(3.dp, CircleShape).clip(CircleShape).background(Color.White.copy(alpha = 0.92f))
            .semantics { contentDescription = label },
        contentAlignment = Alignment.Center,
    ) {
        Icon(Icons.Filled.AutoAwesome, null, tint = MaterialTheme.colorScheme.primary, modifier = Modifier.size(16.dp))
    }
}
