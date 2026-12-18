package com.panko.ui.components

import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.size
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.ArrowBack
import androidx.compose.material.icons.automirrored.filled.KeyboardArrowRight
import androidx.compose.material.icons.filled.Check
import androidx.compose.material3.DropdownMenuGroup
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.DropdownMenuPopup
import androidx.compose.material3.ExperimentalMaterial3ExpressiveApi
import androidx.compose.material3.Icon
import androidx.compose.material3.LocalContentColor
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.MenuDefaults
import androidx.compose.material3.SelectableDropdownMenuItem
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.res.stringResource
import com.panko.app.R
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.vector.ImageVector

/**
 * Color style of the M3 Expressive menus.
 * - [Vibrant]: accent tonal container (action menus: ⋮, context, share, add…).
 * - [Standard]: neutral surface (form-like value pickers, e.g. in Settings).
 */
enum class MenuStyle { Standard, Vibrant }

@DslMarker
annotation class PankoMenuDsl

/** Entry of a menu group. */
sealed interface PankoMenuEntry {
    class Action(
        val text: String,
        val icon: ImageVector?,
        val destructive: Boolean,
        val enabled: Boolean,
        val onClick: () -> Unit,
    ) : PankoMenuEntry

    class Selectable(
        val text: String,
        val selected: Boolean,
        val icon: ImageVector?,
        val selectedIcon: ImageVector?,
        val trailingIcon: ImageVector?,
        val trailingDescription: String?,
        val onClick: () -> Unit,
    ) : PankoMenuEntry

    class Custom(val content: @Composable ColumnScope.() -> Unit) : PankoMenuEntry

    /** Opens a nested level in place (M3 has no native cascading menus). */
    class Submenu(
        val text: String,
        val icon: ImageVector?,
        val enabled: Boolean,
        val content: PankoMenuScope.() -> Unit,
    ) : PankoMenuEntry
}

@PankoMenuDsl
open class PankoMenuGroupScope internal constructor() {
    internal val entries = mutableListOf<PankoMenuEntry>()

    /** Normal action: label + icon. */
    fun item(text: String, icon: ImageVector? = null, enabled: Boolean = true, onClick: () -> Unit) {
        entries += PankoMenuEntry.Action(text, icon, destructive = false, enabled = enabled, onClick = onClick)
    }

    /** Destructive action (Delete, Remove, Clear…): text and icon in `colorScheme.error`. */
    fun destructiveItem(text: String, icon: ImageVector, onClick: () -> Unit) {
        entries += PankoMenuEntry.Action(text, icon, destructive = true, enabled = true, onClick = onClick)
    }

    /**
     * Single-choice option (units, sort, view…): M3 Expressive selected state (filled container
     * and selection shape). [icon] is shown unselected; when selected [selectedIcon] is shown (✓ by default).
     */
    fun selectableItem(
        text: String,
        selected: Boolean,
        icon: ImageVector? = null,
        selectedIcon: ImageVector? = Icons.Filled.Check,
        trailingIcon: ImageVector? = null,
        trailingDescription: String? = null,
        onClick: () -> Unit,
    ) {
        entries += PankoMenuEntry.Selectable(text, selected, icon, selectedIcon, trailingIcon, trailingDescription, onClick)
    }

    /** Free content inside the group (e.g. a text size control). */
    fun custom(content: @Composable ColumnScope.() -> Unit) {
        entries += PankoMenuEntry.Custom(content)
    }

    /**
     * Submenu ("Folders ▸"): tapping it replaces the menu content with [content], headed by a back row
     * with its title. [text] identifies it, so it must be unique within the menu.
     */
    fun submenu(text: String, icon: ImageVector? = null, enabled: Boolean = true, content: PankoMenuScope.() -> Unit) {
        entries += PankoMenuEntry.Submenu(text, icon, enabled, content)
    }
}

internal class PankoMenuGroupSpec(val label: String?) : PankoMenuGroupScope()

/**
 * Menu scope: sections with [group] (separated by the expressive gap, not by dividers). Items added
 * outside a [group] go to an implicit group.
 */
@PankoMenuDsl
class PankoMenuScope internal constructor() : PankoMenuGroupScope() {
    internal val groups = mutableListOf<PankoMenuGroupSpec>()

    fun group(label: String? = null, content: PankoMenuGroupScope.() -> Unit) {
        flushImplicit()
        groups += PankoMenuGroupSpec(label).apply(content)
    }

    internal fun build(): List<PankoMenuGroupSpec> {
        flushImplicit()
        return groups.filter { it.entries.isNotEmpty() }
    }

    // Root-scope items accumulate in `entries` (inherited) and are flushed into an implicit group.
    private fun flushImplicit() {
        if (entries.isEmpty()) return
        groups += PankoMenuGroupSpec(null).also { it.entries += entries }
        entries.clear()
    }
}

/**
 * Panko's M3 Expressive dropdown menu: `DropdownMenuPopup` with rounded `DropdownMenuGroup`s (shape by
 * position), separated by `MenuDefaults.GroupSpacing`, items with positional shape and selected state.
 *
 * ```
 * PankoMenu(open, { open = false }) {
 *     group { item("Edit", Icons.Outlined.Edit) { … } }
 *     group { destructiveItem("Delete", Icons.Outlined.Delete) { … } }
 * }
 * ```
 *
 * The vibrant style uses M3's `tertiary*` roles; here they're mapped to the user's accent (primary/primaryContainer)
 * so the tonal container follows the chosen color and keeps the app's contrast in light and dark.
 */
@OptIn(ExperimentalMaterial3ExpressiveApi::class)
@Composable
fun PankoMenu(
    expanded: Boolean,
    onDismiss: () -> Unit,
    modifier: Modifier = Modifier,
    style: MenuStyle = MenuStyle.Vibrant,
    content: PankoMenuScope.() -> Unit,
) {
    val base = MaterialTheme.colorScheme
    val menuScheme = remember(base) {
        base.copy(
            tertiary = base.primary,
            onTertiary = base.onPrimary,
            tertiaryContainer = base.primaryContainer,
            onTertiaryContainer = base.onPrimaryContainer,
        )
    }
    // Open submenu (by title); back to the root every time the menu opens or closes.
    var openSubmenu by remember(expanded) { mutableStateOf<String?>(null) }
    val backLabel = stringResource(R.string.common_back)
    DropdownMenuPopup(expanded = expanded, onDismissRequest = onDismiss, modifier = modifier) {
        MaterialTheme(colorScheme = menuScheme, typography = MaterialTheme.typography, shapes = MaterialTheme.shapes) {
            val vibrant = style == MenuStyle.Vibrant
            val root = PankoMenuScope().apply(content).build()
            val submenu = openSubmenu?.let { key ->
                root.flatMap { it.entries }.filterIsInstance<PankoMenuEntry.Submenu>().firstOrNull { it.text == key }
            }
            val groups = if (submenu == null) {
                root
            } else {
                val back = PankoMenuGroupSpec(null).also {
                    it.entries += PankoMenuEntry.Action(submenu.text, Icons.AutoMirrored.Filled.ArrowBack, false, true) { openSubmenu = null }
                }
                listOf(back) + PankoMenuScope().apply(submenu.content).build()
            }
            groups.forEachIndexed { gi, group ->
                // A group of only destructive actions is solid error red with onError content: red text on the
                // (accent-tinted) menu surface didn't read well
                val danger = group.entries.isNotEmpty() && group.entries.all { it is PankoMenuEntry.Action && it.destructive }
                DropdownMenuGroup(
                    shapes = MenuDefaults.groupShape(gi, groups.size),
                    containerColor = when {
                        danger -> MaterialTheme.colorScheme.error
                        vibrant -> MenuDefaults.groupVibrantContainerColor
                        else -> MenuDefaults.groupStandardContainerColor
                    },
                ) {
                    group.label?.let { label -> MenuDefaults.DropdownMenuGroupLabel { Text(label) } }
                    val count = group.entries.size
                    group.entries.forEachIndexed { i, entry ->
                        val isBack = submenu != null && gi == 0
                        MenuEntry(entry, i, count, vibrant, onOpenSubmenu = { openSubmenu = it }, backDescription = if (isBack) backLabel else null, onDanger = danger)
                    }
                }
                if (gi < groups.lastIndex) Spacer(Modifier.height(MenuDefaults.GroupSpacing))
            }
        }
    }
}

@OptIn(ExperimentalMaterial3ExpressiveApi::class)
@Composable
private fun ColumnScope.MenuEntry(
    entry: PankoMenuEntry,
    index: Int,
    count: Int,
    vibrant: Boolean,
    onOpenSubmenu: (String) -> Unit,
    backDescription: String? = null,
    /** in a solid error group: onError content */
    onDanger: Boolean = false,
) {
    val shapes = MenuDefaults.itemShape(index, count)
    when (entry) {
        is PankoMenuEntry.Action -> {
            val error = MaterialTheme.colorScheme.error
            val onError = MaterialTheme.colorScheme.onError
            val colors = when {
                onDanger -> MenuDefaults.itemColors(textColor = onError, leadingIconColor = onError, trailingIconColor = onError)
                // mixed in with other actions on the accent surface: the regular content color (the icon says it)
                entry.destructive && vibrant -> MenuDefaults.itemVibrantColors()
                entry.destructive -> MenuDefaults.itemColors(textColor = error, leadingIconColor = error, trailingIconColor = error)
                vibrant -> MenuDefaults.itemVibrantColors()
                else -> MenuDefaults.itemColors()
            }
            DropdownMenuItem(
                onClick = entry.onClick,
                text = { Text(entry.text) },
                shape = shapes.shape,
                leadingIcon = entry.icon?.let { icon -> { Icon(icon, backDescription, Modifier.size(MenuDefaults.LeadingIconSize)) } },
                enabled = entry.enabled,
                colors = colors,
            )
        }
        is PankoMenuEntry.Submenu -> DropdownMenuItem(
            onClick = { onOpenSubmenu(entry.text) },
            text = { Text(entry.text) },
            shape = shapes.shape,
            leadingIcon = entry.icon?.let { icon -> { Icon(icon, null, Modifier.size(MenuDefaults.LeadingIconSize)) } },
            trailingContent = { Icon(Icons.AutoMirrored.Filled.KeyboardArrowRight, null, Modifier.size(MenuDefaults.TrailingIconSize)) },
            enabled = entry.enabled,
            colors = if (vibrant) MenuDefaults.itemVibrantColors() else MenuDefaults.itemColors(),
        )
        is PankoMenuEntry.Selectable -> SelectableDropdownMenuItem(
            selected = entry.selected,
            onClick = entry.onClick,
            text = { Text(entry.text) },
            shapes = shapes,
            leadingIcon = entry.icon?.let { icon -> { Icon(icon, null, Modifier.size(MenuDefaults.LeadingIconSize)) } },
            selectedLeadingIcon = entry.selectedIcon?.let { icon -> { Icon(icon, null, Modifier.size(MenuDefaults.LeadingIconSize)) } },
            trailingContent = entry.trailingIcon?.let { icon ->
                { Icon(icon, entry.trailingDescription, Modifier.size(MenuDefaults.TrailingIconSize)) }
            },
            colors = if (vibrant) MenuDefaults.selectableItemVibrantColors() else MenuDefaults.selectableItemColors(),
        )
        is PankoMenuEntry.Custom -> {
            val tint = if (vibrant) MaterialTheme.colorScheme.onTertiaryContainer else MaterialTheme.colorScheme.onSurface
            CompositionLocalProvider(LocalContentColor provides tint) { entry.content(this) }
        }
    }
}
