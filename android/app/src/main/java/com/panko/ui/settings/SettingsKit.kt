package com.panko.ui.settings

import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.selection.toggleable
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.ArrowBack
import androidx.compose.material.icons.automirrored.filled.KeyboardArrowRight
import androidx.compose.material.icons.filled.ArrowDropDown
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.ExperimentalMaterial3ExpressiveApi
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.LargeFlexibleTopAppBar
import androidx.compose.material3.ListItem
import androidx.compose.material3.ListItemDefaults
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Scaffold
import androidx.compose.material3.SegmentedButton
import androidx.compose.material3.SegmentedButtonDefaults
import androidx.compose.material3.SingleChoiceSegmentedButtonRow
import androidx.compose.material3.SnackbarHost
import androidx.compose.material3.SnackbarHostState
import androidx.compose.material3.Surface
import androidx.compose.material3.Switch
import androidx.compose.material3.Text
import androidx.compose.material3.TopAppBarDefaults
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Rect
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.PathOperation
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.input.nestedscroll.nestedScroll
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import com.panko.ui.components.MenuStyle
import com.panko.ui.components.PankoMenu

/** M3 settings page: collapsing LargeFlexibleTopAppBar, centered (max 720 dp) scrollable content. */
@OptIn(ExperimentalMaterial3Api::class, ExperimentalMaterial3ExpressiveApi::class)
@Composable
fun SettingsScaffold(
    title: String,
    onBack: (() -> Unit)?,
    snackbar: SnackbarHostState? = null,
    content: @Composable ColumnScope.() -> Unit,
) {
    val scrollBehavior = TopAppBarDefaults.exitUntilCollapsedScrollBehavior()
    Scaffold(
        modifier = Modifier.nestedScroll(scrollBehavior.nestedScrollConnection),
        contentWindowInsets = WindowInsets(0, 0, 0, 0),
        snackbarHost = { if (snackbar != null) SnackbarHost(snackbar) },
        topBar = {
            LargeFlexibleTopAppBar(
                title = { Text(title) },
                navigationIcon = {
                    if (onBack != null) IconButton(onClick = onBack) { Icon(Icons.AutoMirrored.Filled.ArrowBack, androidx.compose.ui.res.stringResource(com.panko.app.R.string.common_back)) }
                },
                scrollBehavior = scrollBehavior,
            )
        },
    ) { padding ->
        Box(Modifier.fillMaxSize().padding(padding).imePadding(), contentAlignment = Alignment.TopCenter) {
            Column(
                Modifier.widthIn(max = 720.dp).fillMaxWidth().verticalScroll(rememberScrollState())
                    .padding(start = 16.dp, end = 16.dp, bottom = 32.dp),
                content = content,
            )
        }
    }
}

/**
 * Settings group as an M3 Expressive segmented list: tonal container (surfaceContainer) with large corners;
 * [SettingsDivider] separates rows with the segmented gap (2 dp of background and small inner corners).
 * Optional header in primary (labelLarge) and explanatory footer.
 */
@Composable
fun SettingsGroup(
    title: String? = null,
    footer: String? = null,
    /** A small action at the end of the header (e.g. Restore). */
    action: (@Composable () -> Unit)? = null,
    content: @Composable ColumnScope.() -> Unit,
) {
    if (title != null && action != null) {
        Row(Modifier.fillMaxWidth().padding(start = 16.dp, top = 12.dp), verticalAlignment = Alignment.CenterVertically) {
            Text(
                title,
                style = MaterialTheme.typography.labelLarge,
                color = MaterialTheme.colorScheme.primary,
                modifier = Modifier.weight(1f),
            )
            action()
        }
    } else if (title != null) {
        Text(
            title,
            style = MaterialTheme.typography.labelLarge,
            color = MaterialTheme.colorScheme.primary,
            modifier = Modifier.padding(start = 16.dp, top = 24.dp, bottom = 8.dp),
        )
    } else {
        Spacer(Modifier.size(16.dp))
    }
    Surface(
        color = MaterialTheme.colorScheme.surfaceContainer,
        shape = MaterialTheme.shapes.large,
        modifier = Modifier.fillMaxWidth(),
    ) {
        Column(content = content)
    }
    if (footer != null) {
        Text(
            footer,
            style = MaterialTheme.typography.bodySmall,
            color = MaterialTheme.colorScheme.onSurfaceVariant,
            modifier = Modifier.padding(start = 16.dp, end = 16.dp, top = 8.dp),
        )
    }
}

/**
 * Gap between rows of a group (segmented list): a 2 dp strip of the background color with rounded inner
 * corners (4 dp) on the rows above and below, like Android 16 Settings segments.
 */
@Suppress("UNUSED_PARAMETER")
@Composable
fun SettingsDivider(inset: Boolean = true) {
    val bg = MaterialTheme.colorScheme.background
    Box(
        Modifier.fillMaxWidth().height(2.dp).drawBehind {
            val r = 4.dp.toPx()
            drawRect(bg)
            fun fillet(x: Float, y: Float, cx: Float, cy: Float) {
                val path = Path().apply {
                    addRect(Rect(minOf(x, cx), minOf(y, cy), maxOf(x, cx), maxOf(y, cy)))
                }
                val circle = Path().apply { addOval(Rect(Offset(cx, cy), r)) }
                drawPath(Path.combine(PathOperation.Difference, path, circle), bg)
            }
            // Bottom corners of the row above and top corners of the row below.
            fillet(0f, 0f, r, -r)
            fillet(size.width, 0f, size.width - r, -r)
            fillet(0f, size.height, r, size.height + r)
            fillet(size.width, size.height, size.width - r, size.height + r)
        },
    )
}

/** Setting icon in a neutral circle (never a pale tint with a same-hue icon). */
@Composable
fun IconTile(icon: ImageVector) {
    Box(
        Modifier.size(40.dp).background(MaterialTheme.colorScheme.surfaceContainerHighest, CircleShape),
        contentAlignment = Alignment.Center,
    ) {
        Icon(icon, null, tint = MaterialTheme.colorScheme.onSurface, modifier = Modifier.size(22.dp))
    }
}

private val rowColors @Composable get() = ListItemDefaults.colors(containerColor = Color.Transparent)

/** Row that navigates or runs an action (M3 ListItem). [value] is the current value, as supporting text. */
@Composable
fun SettingsNavRow(
    title: String,
    icon: ImageVector? = null,
    value: String? = null,
    subtitle: String? = null,
    trailing: (@Composable () -> Unit)? = null,
    enabled: Boolean = true,
    showChevron: Boolean = false,
    onClick: () -> Unit,
) {
    val support = listOfNotNull(value, subtitle).takeIf { it.isNotEmpty() }
    ListItem(
        headlineContent = { Text(title) },
        supportingContent = support?.let { lines ->
            {
                Column {
                    lines.forEach { Text(it, maxLines = 3, overflow = TextOverflow.Ellipsis) }
                }
            }
        },
        leadingContent = icon?.let { { IconTile(it) } },
        trailingContent = if (trailing != null || showChevron) {
            {
                Row(verticalAlignment = Alignment.CenterVertically) {
                    trailing?.invoke()
                    if (showChevron) Icon(Icons.AutoMirrored.Filled.KeyboardArrowRight, null)
                }
            }
        } else null,
        colors = rowColors,
        modifier = Modifier.fillMaxWidth().clickable(enabled = enabled, onClick = onClick)
            .then(if (enabled) Modifier else Modifier.alpha(0.6f)),
    )
}

/** Row with an M3 switch (the whole row toggles). */
@Composable
fun SettingsSwitchRow(title: String, checked: Boolean, onChange: (Boolean) -> Unit, subtitle: String? = null, icon: ImageVector? = null) {
    ListItem(
        headlineContent = { Text(title) },
        supportingContent = subtitle?.let { { Text(it) } },
        leadingContent = icon?.let { { IconTile(it) } },
        trailingContent = { Switch(checked = checked, onCheckedChange = null) },
        colors = rowColors,
        modifier = Modifier.fillMaxWidth().toggleable(value = checked, role = Role.Switch, onValueChange = onChange),
    )
}

/** Row with a value chosen from a dropdown menu (current value as supporting text). */
@Composable
fun <T> SettingsChoiceRow(
    title: String,
    selected: T,
    options: List<Pair<T, String>>,
    onSelect: (T) -> Unit,
    subtitle: String? = null,
    icon: ImageVector? = null,
) {
    var open by remember { mutableStateOf(false) }
    Box {
        SettingsNavRow(
            title = title,
            icon = icon,
            subtitle = subtitle,
            value = options.firstOrNull { it.first == selected }?.second,
            trailing = { Icon(Icons.Filled.ArrowDropDown, null) },
            onClick = { open = true },
        )
        Box(Modifier.align(Alignment.TopEnd).padding(end = 16.dp)) {
            PankoMenu(open, { open = false }, style = MenuStyle.Standard) {
                options.forEach { (value, label) ->
                    selectableItem(label, selected = value == selected) { open = false; onSelect(value) }
                }
            }
        }
    }
}

/**
 * Row with an M3 segmented picker (SingleChoiceSegmentedButtonRow) under the title: for a few mutually
 * exclusive options worth seeing at once (e.g. Theme: System / Light / Dark).
 */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun <T> SettingsSegmentedRow(
    title: String,
    selected: T,
    options: List<Pair<T, String>>,
    onSelect: (T) -> Unit,
    icon: ImageVector? = null,
) {
    Column(Modifier.fillMaxWidth().padding(bottom = 16.dp)) {
        ListItem(headlineContent = { Text(title) }, leadingContent = icon?.let { { IconTile(it) } }, colors = rowColors)
        SingleChoiceSegmentedButtonRow(Modifier.fillMaxWidth().padding(horizontal = 16.dp)) {
            options.forEachIndexed { i, (value, label) ->
                SegmentedButton(
                    selected = value == selected,
                    onClick = { onSelect(value) },
                    shape = SegmentedButtonDefaults.itemShape(i, options.size),
                ) { Text(label, maxLines = 1) }
            }
        }
    }
}

/** Free content block inside a group (forms, status…), with the rows' padding. */
@Composable
fun SettingsBlock(content: @Composable ColumnScope.() -> Unit) {
    Column(Modifier.fillMaxWidth().padding(16.dp), verticalArrangement = Arrangement.spacedBy(12.dp), content = content)
}
