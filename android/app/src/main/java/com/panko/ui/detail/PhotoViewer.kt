package com.panko.ui.detail

import android.app.Activity
import android.content.Context
import android.content.ContextWrapper
import androidx.activity.compose.BackHandler
import androidx.compose.animation.core.Animatable
import androidx.compose.animation.core.AnimationSpec
import androidx.compose.animation.core.VectorConverter
import androidx.compose.animation.core.animate
import androidx.compose.animation.core.spring
import androidx.compose.animation.core.tween
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.gestures.awaitEachGesture
import androidx.compose.foundation.gestures.awaitFirstDown
import androidx.compose.foundation.gestures.calculateCentroid
import androidx.compose.foundation.gestures.calculatePan
import androidx.compose.foundation.gestures.calculateZoom
import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.pager.HorizontalPager
import androidx.compose.foundation.pager.rememberPagerState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Close
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.IconButtonDefaults
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.SideEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.derivedStateOf
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.setValue
import androidx.compose.runtime.snapshotFlow
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Rect
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.geometry.lerp
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.RectangleShape
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.input.pointer.PointerEventPass
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.input.pointer.positionChange
import androidx.compose.ui.input.pointer.util.VelocityTracker
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.layout.layout
import androidx.compose.ui.layout.onGloballyPositioned
import androidx.compose.ui.layout.positionInRoot
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.LocalView
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.unit.Constraints
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.IntSize
import androidx.compose.ui.unit.dp
import androidx.compose.ui.util.lerp
import androidx.core.view.WindowCompat
import coil3.compose.AsyncImagePainter
import coil3.compose.rememberAsyncImagePainter
import coil3.request.ImageRequest
import com.panko.app.R
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.launch
import kotlinx.coroutines.withTimeoutOrNull
import java.io.File
import kotlin.math.abs
import kotlin.math.max
import kotlin.math.min

/**
 * Full-screen photo viewer drawn as an overlay over the recipe detail. The tapped photo flies from the
 * cover ([sourceRect], root coordinates) to its aspect-fit place while a black backdrop fades in, and
 * flies back when closing (back, ✕, or dragging it vertically). Pages through every photo, with pinch
 * and double-tap zoom. [onPage] keeps the cover in sync; [onFlightStart] tells when to hide the cover
 * (the viewer draws the photo from then on); [onClosed] always fires once the flight back
 * ends (from a `finally`, so the detail never stays blocked).
 */
@Composable
fun PhotoViewer(
    photos: List<File>,
    startPage: Int,
    /** Cut-out dish mode: the cover's dish as the first page (page n + 1 is then photo n). */
    cutout: androidx.compose.ui.graphics.ImageBitmap? = null,
    /** Where a page flies from and back to (root coordinates), or null to fade. */
    sourceRect: (Int) -> Rect?,
    sourceCorner: Dp,
    onPage: (Int) -> Unit,
    onFlightStart: () -> Unit,
    onClosed: () -> Unit,
) {
    val density = LocalDensity.current
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    val reduceMotion = remember(context) {
        android.provider.Settings.Global.getFloat(context.contentResolver, android.provider.Settings.Global.ANIMATOR_DURATION_SCALE, 1f) == 0f
    }
    val currentOnClosed by rememberUpdatedState(onClosed)
    val currentOnPage by rememberUpdatedState(onPage)

    val pageCount = photos.size + if (cutout != null) 1 else 0
    val pager = rememberPagerState(initialPage = startPage.coerceIn(0, (pageCount - 1).coerceAtLeast(0))) { pageCount }
    // 0 = photo sitting on the cover, 1 = landed full screen.
    val progress = remember { Animatable(0f) }
    val drag = remember { Animatable(Offset.Zero, Offset.VectorConverter) }
    var leaving by remember { mutableStateOf(false) }
    var shown by remember { mutableStateOf(false) }
    // Zoom of the current page (reset when the page changes).
    var zoom by remember { mutableFloatStateOf(1f) }
    var pan by remember { mutableStateOf(Offset.Zero) }
    var overlayOrigin by remember { mutableStateOf(Offset.Zero) }
    var overlaySize by remember { mutableStateOf(IntSize.Zero) }
    // Intrinsic size of each page's photo once decoded (for the crop → fit flight).
    val imageSizes = remember { mutableStateOf(mapOf<Int, Size>()) }

    val fadeDistance = with(density) { 400.dp.toPx() }
    val cornerPx = with(density) { sourceCorner.toPx() }
    val flySpec: AnimationSpec<Float> = if (reduceMotion) tween(200) else spring(dampingRatio = 0.86f, stiffness = 380f)
    // back to the cover: quicker than the way out
    val returnSpec: AnimationSpec<Float> = if (reduceMotion) tween(200) else spring(dampingRatio = 0.9f, stiffness = 700f)
    val dragSpec: AnimationSpec<Offset> = if (reduceMotion) tween(200) else spring(dampingRatio = 0.86f, stiffness = 380f)

    /** Source rect in overlay coordinates, or null to just fade (no cover, reduce motion). */
    fun source(): Rect? = if (reduceMotion) null else sourceRect(pager.currentPage)?.takeIf { it.width > 0f && it.height > 0f }?.translate(-overlayOrigin)

    fun leave() {
        if (leaving) return
        leaving = true
        shown = false
        scope.launch {
            try {
                launch { drag.animateTo(Offset.Zero, dragSpec) }
                if (zoom != 1f || pan != Offset.Zero) launch {
                    val z0 = zoom; val p0 = pan
                    animate(0f, 1f, animationSpec = tween(220)) { t, _ -> zoom = lerp(z0, 1f, t); pan = androidx.compose.ui.geometry.lerp(p0, Offset.Zero, t) }
                }
                progress.animateTo(0f, returnSpec)
            } finally {
                currentOnClosed()
            }
        }
    }

    BackHandler(onBack = ::leave)

    LaunchedEffect(Unit) {
        // Give the current photo a moment to decode so the flight starts with the image, not empty.
        withTimeoutOrNull(250) { snapshotFlow { imageSizes.value[pager.currentPage] }.first { it != null } }
        if (leaving) return@LaunchedEffect
        // From here the viewer draws the photo, so the cover underneath can hide.
        onFlightStart()
        progress.animateTo(1f, flySpec)
        if (!leaving) shown = true
    }
    LaunchedEffect(pager) {
        snapshotFlow { pager.currentPage }.collect { page ->
            zoom = 1f; pan = Offset.Zero
            currentOnPage(page)
        }
    }

    DarkSystemBars()
    val canPage by remember { derivedStateOf { shown && zoom <= 1f } }

    val dragFade = { max(0f, 1f - abs(drag.value.y) / fadeDistance) }

    Box(
        Modifier
            .fillMaxSize()
            .onGloballyPositioned { overlayOrigin = it.positionInRoot(); overlaySize = it.size }
            .graphicsLayer { if (source() == null) alpha = progress.value }
            // Catches every touch so nothing reaches the detail underneath.
            .pointerInput(Unit) { awaitEachGesture { awaitFirstDown(requireUnconsumed = false) } },
    ) {
        Box(
            Modifier.fillMaxSize().graphicsLayer {
                alpha = if (source() == null) 1f else progress.value * dragFade()
            }.background(Color.Black),
        )

        HorizontalPager(
            state = pager,
            userScrollEnabled = canPage,
            beyondViewportPageCount = 1,
            key = { it },
            modifier = Modifier
                .fillMaxSize()
                .pointerInput(Unit) {
                    detectTapGestures(
                        onDoubleTap = { tap ->
                            if (!shown) return@detectTapGestures
                            val center = Offset(size.width / 2f, size.height / 2f)
                            val z0 = zoom; val p0 = pan
                            val z1 = if (z0 > 1.01f) 1f else 2.5f
                            val c = tap - center
                            val p1 = clampPan(if (z1 == 1f) Offset.Zero else c - (c - p0) * (z1 / z0), z1, imageSizes.value[pager.currentPage], overlaySize)
                            scope.launch {
                                animate(0f, 1f, animationSpec = tween(260)) { t, _ ->
                                    zoom = lerp(z0, z1, t); pan = androidx.compose.ui.geometry.lerp(p0, p1, t)
                                }
                            }
                        },
                    )
                }
                .pointerInput(Unit) {
                    awaitEachGesture {
                        // Mode: 0 undecided, 1 vertical dismiss drag, 2 pinch/pan, 3 leave it to the pager.
                        var mode = 0
                        var travel = Offset.Zero
                        val tracker = VelocityTracker()
                        val down = awaitFirstDown(requireUnconsumed = false, pass = PointerEventPass.Initial)
                        tracker.addPosition(down.uptimeMillis, down.position)
                        while (true) {
                            val event = awaitPointerEvent(PointerEventPass.Initial)
                            val pressed = event.changes.filter { it.pressed }
                            if (pressed.isEmpty()) break
                            if (!shown) continue
                            if (pressed.size >= 2 && mode == 0) mode = 2
                            when (mode) {
                                0 -> {
                                    val change = pressed.first()
                                    travel += change.positionChange()
                                    if (travel.getDistance() > viewConfiguration.touchSlop) {
                                        mode = when {
                                            zoom > 1.01f -> 2
                                            abs(travel.y) > abs(travel.x) -> 1
                                            else -> 3
                                        }
                                        if (mode != 3) change.consume()
                                    }
                                }
                                1 -> {
                                    val change = pressed.first()
                                    tracker.addPosition(change.uptimeMillis, change.position)
                                    val delta = change.positionChange()
                                    change.consume()
                                    scope.launch { drag.snapTo(drag.value + delta) }
                                }
                                2 -> {
                                    val factor = event.calculateZoom()
                                    val movedBy = event.calculatePan()
                                    val center = Offset(size.width / 2f, size.height / 2f)
                                    val c = event.calculateCentroid(useCurrent = true) - center
                                    val z1 = (zoom * factor).coerceIn(1f, 5f)
                                    val applied = z1 / zoom
                                    zoom = z1
                                    pan = clampPan(c - (c - pan) * applied + movedBy, z1, imageSizes.value[pager.currentPage], overlaySize)
                                    event.changes.forEach { if (it.positionChange() != Offset.Zero) it.consume() }
                                }
                            }
                        }
                        if (mode == 1 && shown) {
                            val velocity = tracker.calculateVelocity().y
                            if (abs(drag.value.y) > 110.dp.toPx() || abs(velocity) > 1500.dp.toPx()) {
                                leave()
                            } else {
                                scope.launch { drag.animateTo(Offset.Zero, dragSpec) }
                            }
                        }
                        if (mode == 2 && zoom < 1.02f) { zoom = 1f; pan = Offset.Zero }
                    }
                },
        ) { page ->
            val isCurrent = page == pager.currentPage
            val isDish = cutout != null && page == 0
            ViewerPage(
                file = if (isDish) null else photos[if (cutout != null) page - 1 else page],
                bitmap = if (isDish) cutout else null,
                onSize = { s -> if (imageSizes.value[page] != s) imageSizes.value = imageSizes.value + (page to s) },
                frame = {
                    val size = Size(overlaySize.width.toFloat(), overlaySize.height.toFloat())
                    val screen = Rect(Offset.Zero, size)
                    val src = if (isCurrent) source() else null
                    val img = imageSizes.value[page]
                    val fit = img?.let { fitRect(it, screen) } ?: screen
                    if (src == null || !isCurrent) {
                        PageFrame(screen, fit, 0f)
                    } else {
                        val p = progress.value
                        val crop = img?.let { cropRect(it, src) } ?: src
                        // the dish has no rounded cover edge of its own
                        PageFrame(lerp(src, screen, p), lerp(crop, fit, p), if (isDish) 0f else cornerPx * (1f - p))
                    }
                },
                transform = {
                    if (!isCurrent) PageTransform(Offset.Zero, 1f, 1f, Offset.Zero)
                    else {
                        val fade = dragFade()
                        PageTransform(drag.value, 1f - (1f - fade) * 0.25f, zoom, pan)
                    }
                },
            )
        }

        // Page dots and ✕ fade with the backdrop.
        val chromeAlpha = { if (shown) dragFade() else 0f }
        if (pageCount > 1) {
            Row(
                Modifier.align(Alignment.BottomCenter).navigationBarsPadding().padding(bottom = 20.dp)
                    .graphicsLayer { alpha = chromeAlpha() },
                horizontalArrangement = Arrangement.spacedBy(8.dp),
            ) {
                repeat(pageCount) { i ->
                    Box(
                        Modifier.size(7.dp).background(
                            if (i == pager.currentPage) Color.White else Color.White.copy(alpha = 0.4f),
                            CircleShape,
                        ),
                    )
                }
            }
        }
        IconButton(
            onClick = ::leave,
            colors = IconButtonDefaults.iconButtonColors(containerColor = Color.Black.copy(alpha = 0.5f), contentColor = Color.White),
            modifier = Modifier.statusBarsPadding().padding(start = 12.dp, top = 8.dp).size(48.dp)
                .graphicsLayer { alpha = chromeAlpha() },
        ) { Icon(Icons.Filled.Close, stringResource(R.string.common_close)) }
    }
}

/** Memory cache key of the detail cover's photo, reused as the viewer's placeholder. */
internal fun coverCacheKey(file: File): String = "cover:${file.path}"

private class PageFrame(val clip: Rect, val image: Rect, val bottomCorner: Float)
private class PageTransform(val drag: Offset, val dragScale: Float, val zoom: Float, val pan: Offset)

/**
 * One page: a clip box at [PageFrame.clip] holding the photo drawn at [PageFrame.image] (FillBounds).
 * Both are read in layout/draw so the flight doesn't recompose every frame.
 */
@Composable
private fun ViewerPage(
    file: File?,
    bitmap: androidx.compose.ui.graphics.ImageBitmap?,
    onSize: (Size) -> Unit,
    frame: () -> PageFrame,
    transform: () -> PageTransform,
) {
    val context = LocalContext.current
    val maxPx = remember(context) {
        val m = context.resources.displayMetrics
        (max(m.widthPixels, m.heightPixels) * 2).coerceAtMost(4096)
    }
    // The cover's bitmap (already in memory) shows at once while the full-size one decodes.
    val request = remember(file, maxPx) {
        ImageRequest.Builder(context).data(file).size(maxPx).apply { file?.let { placeholderMemoryCacheKey(coverCacheKey(it)) } }.build()
    }
    val photoPainter = rememberAsyncImagePainter(request)
    val painter = if (bitmap != null) remember(bitmap) { androidx.compose.ui.graphics.painter.BitmapPainter(bitmap) } else photoPainter
    val state by photoPainter.state.collectAsState()
    LaunchedEffect(bitmap) { if (bitmap != null) onSize(Size(bitmap.width.toFloat(), bitmap.height.toFloat())) }
    LaunchedEffect(state) {
        if (bitmap != null) return@LaunchedEffect
        val s = state
        // Only the aspect ratio matters (the placeholder is a scaled-down copy of the same photo).
        val intrinsic = when (s) {
            is AsyncImagePainter.State.Success -> s.painter.intrinsicSize
            is AsyncImagePainter.State.Loading -> s.painter?.intrinsicSize
            else -> null
        }
        if (intrinsic != null && intrinsic.width > 0f && intrinsic.height > 0f) onSize(intrinsic)
    }
    Box(
        Modifier
            .fillMaxSize()
            .placeAt { frame().clip }
            .graphicsLayer {
                val t = transform()
                val f = frame()
                translationX = t.drag.x
                translationY = t.drag.y
                scaleX = t.dragScale
                scaleY = t.dragScale
                clip = true
                shape = if (f.bottomCorner > 0.5f) RoundedCornerShape(bottomStart = f.bottomCorner, bottomEnd = f.bottomCorner) else RectangleShape
            },
    ) {
        Image(
            painter = painter,
            contentDescription = null,
            contentScale = ContentScale.FillBounds,
            modifier = Modifier
                .placeAt { val f = frame(); f.image.translate(-f.clip.topLeft) }
                .graphicsLayer {
                    val t = transform()
                    scaleX = t.zoom
                    scaleY = t.zoom
                    translationX = t.pan.x
                    translationY = t.pan.y
                },
        )
    }
}

/**
 * Sizes the element to [rect] and places it at its offset (parent coordinates) while reporting the
 * parent's full size. Read during layout, so the flight only re-lays out instead of recomposing.
 */
private fun Modifier.placeAt(rect: () -> Rect): Modifier = layout { measurable, constraints ->
    val r = rect()
    val placeable = measurable.measure(Constraints.fixed(r.width.toInt().coerceAtLeast(0), r.height.toInt().coerceAtLeast(0)))
    layout(constraints.maxWidth, constraints.maxHeight) { placeable.place(r.left.toInt(), r.top.toInt()) }
}

private fun fitRect(image: Size, into: Rect): Rect {
    val s = min(into.width / image.width, into.height / image.height)
    val size = Size(image.width * s, image.height * s)
    return Rect(Offset(into.center.x - size.width / 2f, into.center.y - size.height / 2f), size)
}

private fun cropRect(image: Size, into: Rect): Rect {
    val s = max(into.width / image.width, into.height / image.height)
    val size = Size(image.width * s, image.height * s)
    return Rect(Offset(into.center.x - size.width / 2f, into.center.y - size.height / 2f), size)
}

/** Keeps a zoomed photo covering the screen where it's bigger than it (no empty gaps when panning). */
private fun clampPan(pan: Offset, zoom: Float, image: Size?, screen: IntSize): Offset {
    if (image == null || screen.width == 0) return Offset.Zero
    val fit = fitRect(image, Rect(Offset.Zero, Size(screen.width.toFloat(), screen.height.toFloat())))
    val maxX = max(0f, (fit.width * zoom - screen.width) / 2f)
    val maxY = max(0f, (fit.height * zoom - screen.height) / 2f)
    return Offset(pan.x.coerceIn(-maxX, maxX), pan.y.coerceIn(-maxY, maxY))
}

/** Light status/navigation bar icons over the black viewer; restores the theme's on dispose. */
@Composable
private fun DarkSystemBars() {
    val view = LocalView.current
    val dark = com.panko.ui.theme.isAppInDarkTheme()
    val window = remember(view) { view.context.findActivity()?.window }
    SideEffect {
        window?.let {
            WindowCompat.getInsetsController(it, view).apply {
                isAppearanceLightStatusBars = false
                isAppearanceLightNavigationBars = false
            }
        }
    }
    DisposableEffect(window, dark) {
        onDispose {
            window?.let {
                WindowCompat.getInsetsController(it, view).apply {
                    isAppearanceLightStatusBars = !dark
                    isAppearanceLightNavigationBars = !dark
                }
            }
        }
    }
}

private tailrec fun Context.findActivity(): Activity? = when (this) {
    is Activity -> this
    is ContextWrapper -> baseContext.findActivity()
    else -> null
}
