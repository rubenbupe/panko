package com.panko.ui.components

import android.os.Build
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxScope
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.MaterialTheme
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.produceState
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.BlurredEdgeTreatment
import androidx.compose.ui.draw.blur
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.shadow
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.RoundRect
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.FilterQuality
import androidx.compose.ui.graphics.ImageBitmap
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.graphics.Outline
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.PathOperation
import androidx.compose.ui.graphics.Shape
import androidx.compose.ui.graphics.TransformOrigin
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.unit.Density
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.IntOffset
import androidx.compose.ui.unit.IntSize
import androidx.compose.ui.unit.LayoutDirection
import androidx.compose.ui.unit.dp
import androidx.compose.ui.zIndex
import android.graphics.BitmapFactory
import android.util.LruCache
import com.panko.core.Cutout
import com.panko.data.db.RecipeEntity
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.delay
import kotlinx.coroutines.withContext
import kotlin.math.abs
import kotlin.math.roundToInt

/** Cards drawn at most: three fanned on top plus a pile underneath (never more than the folder holds). */
const val FolderMaxCards = 7

/** Cut-out dishes drawn at most (Cut-out dish mode). */
const val FolderMaxDishes = 3

private val FolderArtWidth = 96.dp
private val FolderArtHeight = 74.dp
private val FolderPocketHeight = 42.dp
private val FolderPhotoSize = 42.dp
private val FolderPhotoShape = RoundedCornerShape(6.dp)
private val PileTilt = floatArrayOf(-5f, 6f, -2f, 3f)
private val PileShift = floatArrayOf(-9f, 10f, 3f, -4f)

/** A dish's square box, its top [FolderDishTop] below the art's top; the pocket hides its lower part. */
private val FolderDishSize = 56.dp
private const val FolderDishTop = 4f
private const val FolderDishPixels = 200

/** Where a dish goes: x offset and tilt, and its box side (dp). */
private class FolderDishSpot(val x: Float, val tilt: Float, val side: Float)

/** One in the middle; two side by side; three with the first in the middle and two smaller ones to its sides. */
private fun folderDishSpots(n: Int): List<FolderDishSpot> = when (n) {
    1 -> listOf(FolderDishSpot(0f, 0f, FolderDishSize.value))
    2 -> listOf(FolderDishSpot(-12f, -6f, 48f), FolderDishSpot(12f, 6f, 48f))
    else -> listOf(FolderDishSpot(0f, 0f, FolderDishSize.value), FolderDishSpot(-18f, -9f, 44f), FolderDishSpot(18f, 9f, 44f))
}

/** The sticker outline's share of the dish's width (web `FOLDER_STICKER_SHARE`). */
private const val FolderStickerShare = 0.045

/**
 * Folder illustration (same as iOS): the folder back in the accent color ([grey] = the "No folder" tile),
 * up to three recipe photos fanned out of it with a pile underneath, behind a front pocket that blurs
 * what's behind it. Recipes with a photo come first; empty folders show just the folder. In Cut-out dish mode (the
 * library grid's [libraryCardStyle] isn't Photo) a folder with ready cutouts shows up to three of its dishes instead, as
 * stickers (white outline) standing behind the front pocket, fanned; never mixed with photos.
 */
@Composable
fun FolderArt(recipes: List<RecipeEntity>, modifier: Modifier = Modifier, grey: Boolean = false) {
    val color = if (grey) Color.Gray else MaterialTheme.colorScheme.primaryContainer
    val cutouts = libraryCardStyle() != LibraryCardStyle.Photo
    val dishHashes = remember(recipes, cutouts) {
        if (!cutouts) emptyList() else recipes.asSequence().mapNotNull(::readyCutoutHash).take(FolderMaxDishes).toList()
    }
    val previews = remember(recipes, dishHashes) {
        if (dishHashes.isNotEmpty()) return@remember emptyList()
        val (withPhoto, withoutPhoto) = recipes.partition { it.imageHash != null }
        (withPhoto + withoutPhoto).take(FolderMaxCards)
    }
    val dishes = rememberFolderDishes(dishHashes)
    val blurSupported = Build.VERSION.SDK_INT >= Build.VERSION_CODES.S
    val pocketShape = remember { FolderPocketShape(FolderPocketHeight) }

    Box(
        modifier
            .size(FolderArtWidth, FolderArtHeight)
            .shadow(2.dp, FolderBackShape(), clip = false),
    ) {
        FolderInside(previews, dishes, color, Modifier.matchParentSize())

        // Edge shadow cast on the photos by the pocket.
        Box(
            Modifier
                .matchParentSize()
                .offset(y = (-1).dp)
                .then(if (blurSupported) Modifier.blur(2.dp, BlurredEdgeTreatment.Unbounded) else Modifier)
                .background(Color.Black.copy(alpha = if (blurSupported) 0.25f else 0.12f), pocketShape),
        )

        // Front pocket: a blurred copy of what's behind it (back + photos), tinted with the folder color.
        // Without RenderEffect (API < 31) it's a solid folder-color pocket.
        Box(Modifier.matchParentSize().clip(pocketShape).background(color)) {
            if (blurSupported) {
                FolderInside(previews, dishes, color, Modifier.matchParentSize().blur(5.dp, BlurredEdgeTreatment.Rectangle))
            }
            Box(Modifier.matchParentSize().background(color.copy(alpha = 0.30f)))
            // White highlight at the top of the pocket.
            Box(
                Modifier
                    .align(Alignment.BottomCenter)
                    .fillMaxWidth()
                    .height(FolderPocketHeight)
                    .background(Brush.verticalGradient(listOf(Color.White.copy(alpha = 0.22f), Color.White.copy(alpha = 0f)))),
            )
        }
    }
}

/**
 * Folder back with the recipe photos: a pile low in the folder, mostly hidden by the pocket, and up to
 * three fanned on top (what the front pocket blurs).
 */
@Composable
private fun FolderInside(cards: List<RecipeEntity>, dishes: List<FolderDish>, color: Color, modifier: Modifier) {
    val fan = cards.take(3)
    val pile = cards.drop(3)
    val backShape = remember { FolderBackShape() }
    Box(modifier) {
        Box(
            Modifier
                .matchParentSize()
                .background(color, backShape)
                .background(
                    Brush.verticalGradient(listOf(Color.Black.copy(alpha = 0.10f), Color.Black.copy(alpha = 0.28f))),
                    backShape,
                ),
        )

        // Pile: slightly rotated and shifted, so the edges show between and around the fanned photos.
        pile.withIndex().reversed().forEach { (index, recipe) ->
            FolderPhoto(
                recipe,
                xDp = PileShift[index % PileShift.size],
                yDp = -14f + index * 2f,
                rotation = PileTilt[index % PileTilt.size],
            )
        }

        // Dishes: the first in the middle, on top; the others to its sides, smaller, lower and tilted outwards, sized so
        // even a wide dish stays inside the folder (same spots as iOS and web).
        val spots = folderDishSpots(dishes.size)
        dishes.forEachIndexed { index, dish ->
            val spot = spots[index]
            FolderDishView(dish, xDp = spot.x, yDp = if (spot.x == 0f) -3f else 0f, rotation = spot.tilt, sideDp = spot.side, modifier = Modifier.zIndex(if (spot.x == 0f) 1f else 0f))
        }

        fan.forEachIndexed { index, recipe ->
            val step = index - (fan.size - 1) / 2f
            FolderPhoto(
                recipe,
                xDp = step * 20f,
                yDp = -22f + abs(step) * 3f,
                rotation = step * 11f,
                modifier = Modifier.zIndex(if (step == 0f) 1f else 0f),
            )
        }
    }
}

/** Square recipe photo (placeholder without one) with a white border, bottom-anchored in the folder. */
@Composable
private fun BoxScope.FolderPhoto(
    recipe: RecipeEntity,
    xDp: Float,
    yDp: Float,
    rotation: Float,
    modifier: Modifier = Modifier,
) {
    RecipeImage(
        recipe,
        modifier
            .align(Alignment.BottomCenter)
            .offset(x = xDp.dp, y = yDp.dp)
            .graphicsLayer {
                rotationZ = rotation
                transformOrigin = TransformOrigin(0.5f, 1f)
            }
            .size(FolderPhotoSize)
            .shadow(1.5.dp, FolderPhotoShape)
            .clip(FolderPhotoShape)
            .border(1.5.dp, Color.White, FolderPhotoShape),
    )
}

/** The ready cutout of the recipe's current cover, if any (only parsed when the field holds a ready entry). */
private fun readyCutoutHash(recipe: RecipeEntity): String? {
    if (recipe.imageHash == null || !recipe.cutouts.contains("\"ready\"")) return null
    return (Cutout.state(Cutout.parse(recipe.cutouts), recipe.imageHash) as? Cutout.State.Ready)?.entry?.hash
}

/** A cutout PNG, downsampled for the folder, as a sticker, with its soft shadow (made once, off the main thread). */
internal class FolderDish(val bitmap: ImageBitmap, val shadow: SoftShadow)

private val folderDishCache = LruCache<String, FolderDish>(40)

/**
 * The folder's dishes, decoded off the main thread and cached across tiles and scrolling; a PNG still downloading
 * after the record synced is looked for again until it's there (like the cutout cards' plate).
 */
@Composable
private fun rememberFolderDishes(hashes: List<String>): List<FolderDish> {
    if (hashes.isEmpty()) return emptyList()
    val container = rememberAppContainer()
    val dishes by produceState(hashes.mapNotNull { folderDishCache.get(it) }, hashes) {
        while (true) {
            val loaded = withContext(Dispatchers.IO) {
                hashes.map { hash ->
                    folderDishCache.get(hash) ?: container.imageStore.readBlob(hash)?.let { bytes -> decodeDish(bytes) }?.also { folderDishCache.put(hash, it) }
                }
            }
            value = loaded.filterNotNull()
            if (loaded.all { it != null }) break
            delay(2_000)
        }
    }
    return dishes
}

private fun decodeDish(bytes: ByteArray): FolderDish? {
    val bounds = BitmapFactory.Options().apply { inJustDecodeBounds = true }
    BitmapFactory.decodeByteArray(bytes, 0, bytes.size, bounds)
    var sample = 1
    while (maxOf(bounds.outWidth, bounds.outHeight) / (sample * 2) >= FolderDishPixels) sample *= 2
    val cut = BitmapFactory.decodeByteArray(bytes, 0, bytes.size, BitmapFactory.Options().apply { inSampleSize = sample }) ?: return null
    val bmp = sticker(cut, FolderStickerShare, "#FFFFFF").also { cut.recycle() }
    return FolderDish(bmp.asImageBitmap(), softShadow(bmp, long = 48, r = 1, pad = 4))
}

/**
 * A dish fitted in its box and hung from the box's top (every dish rises to the same height, whatever its shape),
 * tilted about the box's bottom, over a small drop shadow.
 */
@Composable
private fun BoxScope.FolderDishView(dish: FolderDish, xDp: Float, yDp: Float, rotation: Float, sideDp: Float, modifier: Modifier = Modifier) {
    val drop = with(LocalDensity.current) { 1.dp.toPx() }
    Canvas(
        modifier
            .align(Alignment.TopCenter)
            // every box shares the middle dish's bottom, so the smaller side dishes sit a little lower
            .offset(x = xDp.dp, y = (FolderDishTop + FolderDishSize.value - sideDp + yDp).dp)
            .graphicsLayer {
                rotationZ = rotation
                transformOrigin = TransformOrigin(0.5f, 1f)
            }
            .size(sideDp.dp),
    ) {
        val bmp = dish.bitmap
        val shadow = dish.shadow
        val k = minOf(size.width / bmp.width, size.height / bmp.height)
        val w = bmp.width * k
        val h = bmp.height * k
        val left = (size.width - w) / 2
        val sk = w / shadow.w
        drawImage(
            shadow.bitmap,
            dstOffset = IntOffset((left - shadow.pad * sk).roundToInt(), (-shadow.pad * sk + drop).roundToInt()),
            dstSize = IntSize(((shadow.w + 2 * shadow.pad) * sk).roundToInt(), ((shadow.h + 2 * shadow.pad) * sk).roundToInt()),
            alpha = 0.3f,
            filterQuality = FilterQuality.High,
        )
        drawImage(bmp, dstOffset = IntOffset(left.roundToInt(), 0), dstSize = IntSize(w.roundToInt(), h.roundToInt()), filterQuality = FilterQuality.High)
    }
}

/** Folder back: tab on the left that slopes down with a smooth curve to the top edge. */
class FolderBackShape(
    private val tabWidth: Float = 0.38f,
    private val tabHeight: Dp = 9.dp,
    private val radius: Dp = 9.dp,
) : Shape {
    override fun createOutline(size: Size, layoutDirection: LayoutDirection, density: Density): Outline {
        with(density) {
            val w = size.width
            val h = size.height
            val t = tabHeight.toPx()
            val r = radius.toPx()
            val tw = w * tabWidth
            val slope = 7.dp.toPx()
            val tabRadius = 6.dp.toPx()
            // Body: soft-cornered rectangle below the tab.
            val body = Path().apply {
                addRoundRect(RoundRect(0f, t, w, h, CornerRadius(r, r)))
            }
            // Tab: covers the body's top-left corner and rises with a smooth slope.
            val tab = Path().apply {
                moveTo(0f, t + r * 2)
                lineTo(0f, tabRadius)
                quadraticTo(0f, 0f, tabRadius, 0f)
                lineTo(tw - slope, 0f)
                cubicTo(tw, 0f, tw, t, tw + slope, t)
                lineTo(tw + slope, t + r * 2)
                close()
            }
            return Outline.Generic(Path.combine(PathOperation.Union, body, tab))
        }
    }
}

/**
 * Front pocket: slightly narrower at the top than the bottom (perspective) and with rounded corners.
 * Drawn as a band of [height] at the bottom of the bounds.
 */
class FolderPocketShape(private val height: Dp) : Shape {
    override fun createOutline(size: Size, layoutDirection: LayoutDirection, density: Density): Outline {
        with(density) {
            val w = size.width
            val h = height.toPx().coerceAtMost(size.height)
            val inset = 1.5.dp.toPx()
            val rt = 7.dp.toPx()
            val rb = 9.dp.toPx()
            val p = Path().apply {
                moveTo(inset + rt, 0f)
                lineTo(w - inset - rt, 0f)
                quadraticTo(w - inset, 0f, w - inset * 0.4f, rt)
                lineTo(w, h - rb)
                quadraticTo(w, h, w - rb, h)
                lineTo(rb, h)
                quadraticTo(0f, h, 0f, h - rb)
                lineTo(inset * 0.4f, rt)
                quadraticTo(inset, 0f, inset + rt, 0f)
                close()
                translate(Offset(0f, size.height - h))
            }
            return Outline.Generic(p)
        }
    }
}
