package com.panko.ui.components

import androidx.compose.foundation.Canvas
import androidx.compose.foundation.ExperimentalFoundationApi
import androidx.compose.foundation.combinedClickable
import androidx.compose.material3.AssistChip
import androidx.compose.material3.AssistChipDefaults
import androidx.compose.material3.ProvideTextStyle
import androidx.compose.material.icons.automirrored.filled.Label
import androidx.compose.material.icons.outlined.Folder
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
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
import androidx.compose.material.icons.outlined.Restaurant
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButtonDefaults
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.ImageBitmap
import androidx.compose.ui.graphics.ImageShader
import androidx.compose.ui.graphics.ShaderBrush
import androidx.compose.ui.graphics.TileMode
import androidx.compose.ui.res.imageResource
import com.panko.app.R
import androidx.compose.ui.graphics.compositeOver
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import coil3.compose.AsyncImage
import com.panko.AppContainer
import com.panko.appContainer
import com.panko.data.db.RecipeEntity
import com.panko.data.db.TagEntity
import com.panko.ui.theme.PankoTints
import com.panko.ui.theme.TagColors
import com.panko.ui.theme.Tint

@Composable
fun rememberAppContainer(): AppContainer {
    val context = LocalContext.current
    return remember(context) { context.appContainer }
}

/** Ancho ≥ 600 dp (tablet / ventana grande). */
@Composable
fun isWideScreen(): Boolean = LocalConfiguration.current.screenWidthDp >= 600

/**
 * Recipe image (local file) or [RecipeArtwork] when it has none. The caller sets size and shape; [captionLift]
 * raises the artwork's letter on cards with a bottom caption.
 * `File.exists()` isn't checked during composition (main-thread I/O on every row while scrolling):
 * the accent wash is drawn behind and, if the file isn't there yet (pending sync), Coil fails silently.
 * Coil decodes at layout size (small thumbnails in lists) and caches by path + modification date.
 */
@Composable
fun RecipeImage(recipe: RecipeEntity, modifier: Modifier = Modifier, captionLift: Boolean = false) {
    if (recipe.imageHash == null) {
        RecipeArtwork(recipe.title, modifier, captionLift)
        return
    }
    val container = rememberAppContainer()
    val file = remember(recipe.id) { container.recipes.imageFileUnchecked(recipe.id) }
    AsyncImage(
        model = file,
        contentDescription = recipe.title,
        contentScale = ContentScale.Crop,
        modifier = modifier.background(MaterialTheme.colorScheme.primaryContainer),
    )
}

/** Filled icon button, neutral by default; [tint] allows another container/content pair from the scheme. */
@Composable
fun TintedIconButton(
    icon: ImageVector,
    contentDescription: String?,
    onClick: () -> Unit,
    modifier: Modifier = Modifier,
    tint: Tint = Tint(MaterialTheme.colorScheme.surfaceContainerHigh, MaterialTheme.colorScheme.onSurface),
    size: Dp = 40.dp,
    iconSize: Dp = 22.dp,
    enabled: Boolean = true,
) {
    androidx.compose.material3.FilledIconButton(
        onClick = onClick,
        enabled = enabled,
        modifier = modifier.size(size),
        colors = IconButtonDefaults.filledIconButtonColors(containerColor = tint.container, contentColor = tint.content),
    ) {
        Icon(icon, contentDescription = contentDescription, modifier = Modifier.size(iconSize))
    }
}

/** Tag marker: a filled label shape tinted with the tag's palette color. */
@Composable
fun TagIcon(colorKey: String, modifier: Modifier = Modifier, size: Dp = 18.dp) {
    Icon(
        Icons.AutoMirrored.Filled.Label,
        contentDescription = null,
        tint = TagColors.base(colorKey),
        modifier = modifier.size(size),
    )
}

/**
 * Neutral chip shared by folders and tags: the standard M3 [AssistChip] (default shape and outline,
 * neutral container, onSurface label); only the [leading] icon carries color. With [onLongClick]
 * it falls back to a Surface built from the same AssistChip tokens, since AssistChip has no long press.
 */
@OptIn(ExperimentalFoundationApi::class)
@Composable
fun LibraryChip(
    label: String,
    leading: @Composable () -> Unit,
    onClick: () -> Unit,
    modifier: Modifier = Modifier,
    onLongClick: (() -> Unit)? = null,
) {
    val text: @Composable () -> Unit = { Text(label, maxLines = 1, overflow = TextOverflow.Ellipsis) }
    if (onLongClick == null) {
        AssistChip(
            onClick = onClick,
            label = text,
            leadingIcon = leading,
            modifier = modifier,
            colors = AssistChipDefaults.assistChipColors(labelColor = MaterialTheme.colorScheme.onSurface),
        )
        return
    }
    Surface(
        shape = AssistChipDefaults.shape,
        color = Color.Transparent,
        contentColor = MaterialTheme.colorScheme.onSurface,
        border = AssistChipDefaults.assistChipBorder(enabled = true),
        modifier = modifier,
    ) {
        Row(
            Modifier
                .clip(AssistChipDefaults.shape)
                .combinedClickable(onClick = onClick, onLongClick = onLongClick)
                .height(AssistChipDefaults.Height)
                .padding(start = 8.dp, end = 16.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            leading()
            Spacer(Modifier.width(8.dp))
            ProvideTextStyle(MaterialTheme.typography.labelLarge) { text() }
        }
    }
}

/** Folder chip: [LibraryChip] led by the folder icon. */
@Composable
fun FolderChip(name: String, onClick: () -> Unit, modifier: Modifier = Modifier, onLongClick: (() -> Unit)? = null) {
    LibraryChip(
        name,
        leading = { Icon(Icons.Outlined.Folder, null, Modifier.size(AssistChipDefaults.IconSize), tint = MaterialTheme.colorScheme.onSurfaceVariant) },
        onClick = onClick,
        modifier = modifier,
        onLongClick = onLongClick,
    )
}

/** Tag chip: [LibraryChip] led by the tag's colored [TagIcon]. */
@Composable
fun TagChip(tag: TagEntity, onClick: () -> Unit, modifier: Modifier = Modifier, onLongClick: (() -> Unit)? = null) {
    LibraryChip(tag.name, leading = { TagIcon(tag.color, size = AssistChipDefaults.IconSize) }, onClick = onClick, modifier = modifier, onLongClick = onLongClick)
}

@Composable
fun ColorDot(color: Color, size: Dp = 12.dp, modifier: Modifier = Modifier) {
    Box(modifier.size(size).clip(CircleShape).background(color))
}

@Composable
fun EmptyState(
    icon: ImageVector,
    title: String,
    message: String,
    modifier: Modifier = Modifier,
    action: (@Composable () -> Unit)? = null,
) {
    Column(
        modifier = modifier.fillMaxWidth().padding(horizontal = 32.dp, vertical = 48.dp),
        horizontalAlignment = Alignment.CenterHorizontally,
        verticalArrangement = Arrangement.Center,
    ) {
        Icon(icon, contentDescription = null, tint = MaterialTheme.colorScheme.onSurfaceVariant, modifier = Modifier.size(48.dp))
        Spacer(Modifier.height(16.dp))
        Text(title, style = MaterialTheme.typography.titleMedium, textAlign = TextAlign.Center)
        Spacer(Modifier.height(6.dp))
        Text(
            message,
            style = MaterialTheme.typography.bodyMedium,
            color = MaterialTheme.colorScheme.onSurfaceVariant,
            textAlign = TextAlign.Center,
        )
        if (action != null) {
            Spacer(Modifier.height(24.dp))
            action()
        }
    }
}

/** Section header (M3 titleMedium). */
@Composable
fun SectionHeader(text: String, modifier: Modifier = Modifier, trailing: (@Composable () -> Unit)? = null) {
    Row(modifier.fillMaxWidth().padding(top = 22.dp, bottom = 10.dp), verticalAlignment = Alignment.CenterVertically) {
        Text(text, style = MaterialTheme.typography.titleMedium, modifier = Modifier.weight(1f))
        if (trailing != null) trailing()
    }
}

/** Large section title (M3 titleLarge): "Folders", "Tags". */
@Composable
fun LargeSectionTitle(text: String, modifier: Modifier = Modifier) {
    Text(
        text,
        style = MaterialTheme.typography.titleLarge,
        modifier = modifier.padding(top = 20.dp, bottom = 10.dp),
    )
}

@Composable
fun FullScreenMessage(text: String) {
    Box(Modifier.fillMaxSize(), contentAlignment = Alignment.Center) {
        Text(text, color = MaterialTheme.colorScheme.onSurfaceVariant)
    }
}

@Composable
fun HSpace(w: Dp) = Spacer(Modifier.width(w))

@Composable
fun VSpace(h: Dp) = Spacer(Modifier.height(h))

/**
 * Neutral style for secondary actions (surfaceContainerHigh + onSurface). The app never pairs a pale tint with
 * content in the same hue (M3 tonal buttons): primary actions are filled primary, the rest neutral.
 */
@androidx.compose.runtime.Composable
fun neutralButtonColors(): androidx.compose.material3.ButtonColors = androidx.compose.material3.ButtonDefaults.buttonColors(
    containerColor = androidx.compose.material3.MaterialTheme.colorScheme.surfaceContainerHigh,
    contentColor = androidx.compose.material3.MaterialTheme.colorScheme.onSurface,
)

/** Filled button in the accent: the pastel (`primaryContainer`) with dark ink — the primary action of a screen. */
@androidx.compose.runtime.Composable
fun accentButtonColors(): androidx.compose.material3.ButtonColors = androidx.compose.material3.ButtonDefaults.buttonColors(
    containerColor = androidx.compose.material3.MaterialTheme.colorScheme.primaryContainer,
    contentColor = androidx.compose.material3.MaterialTheme.colorScheme.onPrimaryContainer,
)

/** Icon-button counterpart of [neutralButtonColors]. */
@androidx.compose.runtime.Composable
fun neutralIconButtonColors(): androidx.compose.material3.IconButtonColors = androidx.compose.material3.IconButtonDefaults.filledIconButtonColors(
    containerColor = androidx.compose.material3.MaterialTheme.colorScheme.surfaceContainerHigh,
    contentColor = androidx.compose.material3.MaterialTheme.colorScheme.onSurface,
)

/** Toggle counterpart: neutral when off, filled primary when on. */
@androidx.compose.runtime.Composable
fun neutralIconToggleButtonColors(): androidx.compose.material3.IconToggleButtonColors = androidx.compose.material3.IconButtonDefaults.filledIconToggleButtonColors(
    containerColor = androidx.compose.material3.MaterialTheme.colorScheme.surfaceContainerHigh,
    contentColor = androidx.compose.material3.MaterialTheme.colorScheme.onSurface,
    checkedContainerColor = androidx.compose.material3.MaterialTheme.colorScheme.primaryContainer,
    checkedContentColor = androidx.compose.material3.MaterialTheme.colorScheme.onPrimaryContainer,
)
