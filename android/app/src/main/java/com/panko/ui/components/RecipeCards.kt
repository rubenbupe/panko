package com.panko.ui.components

import com.panko.app.R
import android.os.Build
import androidx.compose.material.icons.filled.People
import androidx.compose.ui.draw.BlurredEdgeTreatment
import androidx.compose.ui.draw.blur
import androidx.compose.ui.draw.drawWithContent
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.BlendMode
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.CompositingStrategy
import androidx.compose.ui.graphics.drawscope.clipRect
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.res.stringResource
import com.panko.i18n.AppLocale
import androidx.compose.foundation.ExperimentalFoundationApi
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.combinedClickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Check
import androidx.compose.material.icons.outlined.People
import androidx.compose.material.icons.outlined.Schedule
import androidx.compose.material3.Card
import androidx.compose.material3.CardDefaults
import androidx.compose.material3.Checkbox
import androidx.compose.material3.Icon
import androidx.compose.material3.ListItem
import androidx.compose.material3.ListItemDefaults
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Shadow
import androidx.compose.ui.graphics.Shape
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.panko.core.TextUtils
import com.panko.data.db.RecipeEntity
import com.panko.data.db.totalMinutes

/** Servings + total time as chips (empty → not shown). */
@Composable
fun MetaPill(recipe: RecipeEntity, modifier: Modifier = Modifier, onPhoto: Boolean = true) =
    MetaPill(recipe.servings, recipe.totalMinutes(), modifier, onPhoto)

/**
 * Servings + minutes as small chips (also for recipes not saved yet, e.g. Discover).
 * [onPhoto]: on a photo, chips with a dark scrim and white text; off a photo, M3 tonal chips.
 */
@Composable
fun MetaPill(servings: Int, totalMinutes: Int, modifier: Modifier = Modifier, onPhoto: Boolean = true) {
    val total = TextUtils.formatMinutes(totalMinutes)
    if (servings <= 0 && total.isEmpty()) return
    Row(modifier, horizontalArrangement = Arrangement.spacedBy(6.dp), verticalAlignment = Alignment.CenterVertically) {
        if (servings > 0) MetaChip(Icons.Outlined.People, stringResource(R.string.term_servings), "$servings", onPhoto)
        if (total.isNotEmpty()) MetaChip(Icons.Outlined.Schedule, stringResource(R.string.ui_time), total, onPhoto)
    }
}

/** Metadata chip (icon + text) with the M3 chip shape (shapes.small). */
@Composable
fun MetaChip(icon: androidx.compose.ui.graphics.vector.ImageVector, description: String?, text: String, onPhoto: Boolean = false) {
    val bg = if (onPhoto) Color.Black.copy(alpha = 0.55f) else MaterialTheme.colorScheme.surfaceContainerHigh
    val fg = if (onPhoto) Color.White else MaterialTheme.colorScheme.onSurfaceVariant
    Surface(shape = MaterialTheme.shapes.small, color = bg, contentColor = fg) {
        Row(Modifier.padding(horizontal = 8.dp, vertical = 4.dp), verticalAlignment = Alignment.CenterVertically) {
            Icon(icon, contentDescription = description, modifier = Modifier.size(16.dp))
            Spacer(Modifier.width(4.dp))
            Text(text, style = MaterialTheme.typography.labelLarge, maxLines = 1)
        }
    }
}

/** White title over a photo (Discover). */
val overlayTitleStyle = TextStyle(
    color = Color.White,
    fontWeight = FontWeight.Medium,
    fontSize = 16.sp,
    lineHeight = 22.sp,
    shadow = Shadow(Color.Black.copy(alpha = 0.45f), blurRadius = 8f),
)

/**
 * Recipe grid card (same design as iOS and the web's .photo-card): the photo (or
 * [RecipeArtwork]) fills the card and gets progressively blurrier towards the bottom edge
 * ([ProgressiveBlurMedia]), where the white title and servings · time sit with no panel.
 * [selected] != null = selection mode (check mark top-end; accent border when selected).
 */
@OptIn(ExperimentalFoundationApi::class)
@Composable
fun RecipeOverlayCard(
    recipe: RecipeEntity,
    onClick: () -> Unit,
    modifier: Modifier = Modifier,
    onLongClick: (() -> Unit)? = null,
    selected: Boolean? = null,
    height: Dp = 190.dp,
    titleStyle: TextStyle? = null,
    sharedOrigin: String? = null,
) {
    val shape = RoundedCornerShape(CardRadius)
    val open = sharedClick(recipe.id, sharedOrigin, selected, onClick)
    Box(
        modifier
            .recipeSharedBounds(recipe.id, sharedOrigin, shape)
            .fillMaxWidth()
            .height(height)
            .clip(shape)
            .combinedClickable(onClick = open, onLongClick = onLongClick)
            .semantics(mergeDescendants = true) {},
    ) {
        ProgressiveBlurMedia(Modifier.fillMaxSize()) { RecipeImage(recipe, it, captionLift = true) }
        PhotoCaption(Modifier.align(Alignment.BottomStart)) {
            Text(
                recipe.title.ifBlank { stringResource(R.string.ui_untitled) },
                style = (titleStyle ?: MaterialTheme.typography.titleSmall).copy(fontWeight = FontWeight.Bold, shadow = captionShadow()),
                color = Color.White,
                maxLines = 2,
                overflow = TextOverflow.Ellipsis,
            )
            PanelMeta(recipe.servings, recipe.totalMinutes())
        }
        if (selected != null) SelectionMark(selected, Modifier.align(Alignment.TopEnd).padding(10.dp))
        if (selected == true) {
            Box(Modifier.matchParentSize().border(3.dp, MaterialTheme.colorScheme.primary, shape))
        }
    }
}

private val CardRadius = 22.dp

/** Height of the blurred zone at the bottom of a photo card (the web's --photo-blur-h, 7.5rem). */
private val PhotoBlurZone = 120.dp

/** On short cards the zone shrinks to this fraction of the height (120 of the default 190). */
private const val PhotoBlurMaxFraction = 0.63f

/** The four stacked blurs and the band of the zone each one covers (fraction of the zone → mask alpha). */
private class BlurBand(val radius: Dp, vararg val stops: Pair<Float, Color>)

private val BlurBands = listOf(
    BlurBand(2.dp, 0f to Color.Transparent, 0.2f to Color.Black, 0.4f to Color.Black, 0.6f to Color.Transparent),
    BlurBand(5.dp, 0.2f to Color.Transparent, 0.4f to Color.Black, 0.6f to Color.Black, 0.8f to Color.Transparent),
    BlurBand(11.dp, 0.4f to Color.Transparent, 0.6f to Color.Black, 0.8f to Color.Black, 1f to Color.Transparent),
    BlurBand(24.dp, 0.6f to Color.Transparent, 0.8f to Color.Black),
)

/**
 * A card's photo with a progressive blur over its bottom [zone], like the web's .photo-caption:
 * [media] drawn sharp, then four more copies blurred at 2, 5, 11 and 24 dp, each masked (DstIn in
 * its own offscreen layer) to an overlapping band of the zone, so the photo goes from sharp to
 * 24 dp blur towards the bottom edge with no visible step; a dark wash on top keeps white text
 * legible. `Modifier.blur` needs API 31+: below that only the wash is drawn, a little stronger.
 * [media] receives the modifier to apply to each copy (fill the box).
 */
@Composable
fun ProgressiveBlurMedia(
    modifier: Modifier = Modifier,
    zone: Dp = PhotoBlurZone,
    media: @Composable (Modifier) -> Unit,
) {
    val blurSupported = Build.VERSION.SDK_INT >= Build.VERSION_CODES.S
    Box(modifier) {
        media(Modifier.fillMaxSize())
        if (blurSupported) {
            for (band in BlurBands) {
                Box(
                    Modifier
                        .fillMaxSize()
                        .clearAndSetSemantics {}
                        .graphicsLayer { compositingStrategy = CompositingStrategy.Offscreen }
                        .drawWithContent {
                            val h = size.height
                            val z = minOf(zone.toPx(), h * PhotoBlurMaxFraction)
                            // Only the zone is ever visible: skip drawing the blurred copy above it.
                            clipRect(top = h - z) { this@drawWithContent.drawContent() }
                            drawRect(
                                Brush.verticalGradient(*band.stops, startY = h - z, endY = h),
                                blendMode = BlendMode.DstIn,
                            )
                        },
                ) {
                    media(Modifier.fillMaxSize().blur(band.radius, BlurredEdgeTreatment.Rectangle))
                }
            }
        }
        val bottom = if (blurSupported) 0.42f else 0.5f
        val middle = if (blurSupported) 0.18f else 0.22f
        Box(
            Modifier.fillMaxSize().drawBehind {
                val h = size.height
                val z = minOf(zone.toPx(), h * PhotoBlurMaxFraction)
                drawRect(
                    Brush.verticalGradient(
                        0f to Color.Transparent,
                        0.45f to Color.Black.copy(alpha = middle),
                        1f to Color.Black.copy(alpha = bottom),
                        startY = h - z,
                        endY = h,
                    ),
                    topLeft = Offset(0f, h - z),
                )
            },
        )
    }
}

/** White caption at the bottom of a photo card (over [ProgressiveBlurMedia]), with the web's spacing. */
@Composable
fun PhotoCaption(modifier: Modifier = Modifier, content: @Composable ColumnScope.() -> Unit) {
    Column(
        modifier.fillMaxWidth().padding(start = 12.dp, end = 12.dp, bottom = 11.dp),
        verticalArrangement = Arrangement.spacedBy(3.dp),
        content = content,
    )
}

/** Faint shadow under caption text (black 25 %, 8 dp blur), as on the web and iOS. */
@Composable
fun captionShadow(): Shadow = with(LocalDensity.current) {
    Shadow(Color.Black.copy(alpha = 0.25f), Offset(0f, 1.dp.toPx()), blurRadius = 8.dp.toPx())
}

/** Servings and time inside the card's panel: small white icons + text (nothing when both are empty). */
@Composable
internal fun PanelMeta(servings: Int, totalMinutes: Int) {
    val total = TextUtils.formatMinutes(totalMinutes)
    if (servings <= 0 && total.isEmpty()) return
    val style = MaterialTheme.typography.labelMedium.copy(fontWeight = FontWeight.SemiBold, shadow = captionShadow())
    val tint = Color.White.copy(alpha = 0.9f)
    Row(horizontalArrangement = Arrangement.spacedBy(10.dp), verticalAlignment = Alignment.CenterVertically) {
        if (servings > 0) PanelLabel(Icons.Filled.People, stringResource(R.string.term_servings), "$servings", style, tint)
        if (total.isNotEmpty()) PanelLabel(Icons.Outlined.Schedule, stringResource(R.string.ui_time), total, style, tint)
    }
}

@Composable
private fun PanelLabel(
    icon: androidx.compose.ui.graphics.vector.ImageVector,
    description: String,
    text: String,
    style: TextStyle,
    tint: Color,
) {
    Row(verticalAlignment = Alignment.CenterVertically) {
        Icon(icon, contentDescription = description, tint = tint, modifier = Modifier.size(14.dp))
        Spacer(Modifier.width(3.dp))
        Text(text, style = style, color = tint, maxLines = 1)
    }
}

/** Circular selection mark over a photo (Photos style): filled with primary when selected. */
@Composable
fun SelectionMark(selected: Boolean, modifier: Modifier = Modifier) {
    Box(
        modifier
            .size(26.dp)
            .clip(CircleShape)
            .background(if (selected) MaterialTheme.colorScheme.primaryContainer else Color.Black.copy(alpha = 0.3f))
            .border(2.dp, if (selected) MaterialTheme.colorScheme.primaryContainer else Color.White, CircleShape),
        contentAlignment = Alignment.Center,
    ) {
        if (selected) Icon(Icons.Filled.Check, null, tint = MaterialTheme.colorScheme.onPrimaryContainer, modifier = Modifier.size(16.dp))
    }
}

/**
 * Shape of an item in an M3 Expressive segmented list: large corners at the group ends and
 * small ones between items (separated by 2 dp gaps instead of dividers).
 */
@Composable
fun segmentedShape(index: Int, count: Int): Shape {
    val big = 20.dp
    val small = 4.dp
    return when {
        count <= 1 -> RoundedCornerShape(big)
        index == 0 -> RoundedCornerShape(topStart = big, topEnd = big, bottomStart = small, bottomEnd = small)
        index == count - 1 -> RoundedCornerShape(topStart = small, topEnd = small, bottomStart = big, bottomEnd = big)
        else -> RoundedCornerShape(small)
    }
}

/** "35 min · 4 servings" (or whatever is available). */
fun recipeMetaLine(recipe: RecipeEntity, extra: String? = null): String = listOfNotNull(
    TextUtils.formatMinutes(recipe.totalMinutes()).takeIf { it.isNotEmpty() },
    extra?.takeIf { it.isNotBlank() } ?: recipe.servings.takeIf { it > 0 }?.let { AppLocale.plural(R.plurals.discover_servings, it, it) },
).joinToString(" · ")

/**
 * M3 list row (ListItem) in a tonal container: 64 dp thumbnail, title and a metadata line
 * ("35 min · Vegetarian"). [shape] = position in the segmented list ([segmentedShape]).
 * [subtitle] replaces the default metadata line. In selection mode it shows a checkbox.
 */
@OptIn(ExperimentalFoundationApi::class)
@Composable
fun RecipeListRow(
    recipe: RecipeEntity,
    onClick: () -> Unit,
    modifier: Modifier = Modifier,
    onLongClick: (() -> Unit)? = null,
    selected: Boolean? = null,
    shape: Shape = MaterialTheme.shapes.large,
    subtitle: String? = null,
    sharedOrigin: String? = null,
) {
    val meta = subtitle ?: recipeMetaLine(recipe)
    val open = sharedClick(recipe.id, sharedOrigin, selected, onClick)
    ListItem(
        headlineContent = {
            Text(
                recipe.title.ifBlank { stringResource(R.string.ui_untitled) },
                style = MaterialTheme.typography.titleMedium,
                maxLines = 2,
                overflow = TextOverflow.Ellipsis,
            )
        },
        supportingContent = if (meta.isEmpty()) null else ({ Text(meta, maxLines = 1, overflow = TextOverflow.Ellipsis) }),
        leadingContent = {
            RecipeImage(recipe, Modifier.size(64.dp).clip(MaterialTheme.shapes.large))
        },
        trailingContent = when {
            selected != null -> ({ Checkbox(checked = selected, onCheckedChange = { onClick() }) })
            else -> null
        },
        colors = ListItemDefaults.colors(
            containerColor = if (selected == true) MaterialTheme.colorScheme.secondaryContainer else MaterialTheme.colorScheme.surfaceContainer,
        ),
        modifier = modifier
            .recipeSharedBounds(recipe.id, sharedOrigin, shape)
            .fillMaxWidth()
            .clip(shape)
            .combinedClickable(onClick = open, onLongClick = onLongClick),
    )
}

/** Wraps a card's click: outside selection mode, records the origin for the detail transition. */
private fun sharedClick(id: String, origin: String?, selected: Boolean?, onClick: () -> Unit): () -> Unit =
    if (origin == null || selected != null) onClick else ({
        RecipeSharedTransition.pending = id to origin
        onClick()
    })

/** Folder tile: tonal Card with the folder illustration ([FolderArt]) + name + "N recipes". */
@OptIn(ExperimentalFoundationApi::class)
@Composable
fun FolderTile(
    name: String,
    recipes: List<RecipeEntity>,
    onClick: () -> Unit,
    modifier: Modifier = Modifier,
    grey: Boolean = false,
    onLongClick: (() -> Unit)? = null,
    selected: Boolean = false,
) {
    val shape = MaterialTheme.shapes.large
    Card(
        shape = shape,
        colors = CardDefaults.cardColors(
            containerColor = if (selected) MaterialTheme.colorScheme.secondaryContainer else MaterialTheme.colorScheme.surfaceContainer,
        ),
        modifier = modifier
            .fillMaxWidth()
            .clip(shape)
            .combinedClickable(onClick = onClick, onLongClick = onLongClick),
    ) {
        Box(Modifier.fillMaxWidth().padding(horizontal = 8.dp, vertical = 12.dp), contentAlignment = Alignment.Center) {
            FolderArt(recipes, grey = grey)
            if (selected) {
                SelectionMark(true, Modifier.align(Alignment.TopEnd).padding(6.dp))
            }
        }
        Column(Modifier.padding(start = 12.dp, end = 12.dp, bottom = 12.dp)) {
            Text(name, style = MaterialTheme.typography.titleSmall, maxLines = 1, overflow = TextOverflow.Ellipsis)
            Text(
                recipeCount(recipes.size),
                style = MaterialTheme.typography.bodySmall,
                color = MaterialTheme.colorScheme.onSurfaceVariant,
                maxLines = 1,
            )
        }
    }
}

fun recipeCount(n: Int): String = when (n) {
    0 -> AppLocale.str(R.string.ui_folder_empty)
    else -> AppLocale.plural(R.plurals.common_recipes_count, n, n)
}

/** Standard horizontal content padding. */
val ContentPadding: Dp = 16.dp

@Composable
fun VerticalSpacer(h: Dp) = Spacer(Modifier.height(h))
