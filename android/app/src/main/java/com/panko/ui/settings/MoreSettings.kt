@file:OptIn(androidx.compose.material3.ExperimentalMaterial3ExpressiveApi::class)

package com.panko.ui.settings

import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.gestures.detectDragGestures
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.requiredSize
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.selection.selectable
import androidx.compose.foundation.border
import androidx.compose.foundation.selection.toggleable
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.CalendarMonth
import androidx.compose.material.icons.filled.DragHandle
import androidx.compose.material.icons.outlined.Add
import androidx.compose.material.icons.outlined.Delete
import androidx.compose.material.icons.filled.Explore
import androidx.compose.material.icons.filled.MenuBook
import androidx.compose.material.icons.filled.Search
import androidx.compose.material.icons.filled.Settings
import androidx.compose.material.icons.filled.ShoppingCart
import androidx.compose.material.icons.outlined.FormatSize
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Checkbox
import androidx.compose.material3.Icon
import androidx.compose.material3.ListItem
import androidx.compose.material3.ListItemDefaults
import androidx.compose.material3.MaterialShapes
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Slider
import androidx.compose.material3.Surface
import androidx.compose.material3.Switch
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.toShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.layout.onSizeChanged
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.semantics.CustomAccessibilityAction
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.customActions
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.compose.ui.zIndex
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import com.panko.AppIcon
import com.panko.app.R
import com.panko.i18n.AppLocale
import androidx.compose.ui.res.stringResource
import com.panko.core.TabLayout
import com.panko.core.UnitSystem
import com.panko.data.db.Meals
import com.panko.ui.components.rememberAppContainer
import com.panko.ui.detail.IngredientText
import kotlin.math.roundToInt
import kotlinx.coroutines.launch

/** Display name of a tab ([TabLayout]). */
fun tabLabel(key: String): String = when (key) {
    TabLayout.RECIPES -> AppLocale.str(R.string.term_recipes)
    TabLayout.PLAN -> AppLocale.str(R.string.term_plan)
    TabLayout.SHOPPING -> AppLocale.str(R.string.term_shopping)
    TabLayout.DISCOVER -> AppLocale.str(R.string.term_discover)
    TabLayout.SEARCH -> AppLocale.str(R.string.common_search)
    else -> key
}

private fun tabIcon(key: String): ImageVector = when (key) {
    TabLayout.PLAN -> Icons.Filled.CalendarMonth
    TabLayout.SHOPPING -> Icons.Filled.ShoppingCart
    TabLayout.DISCOVER -> Icons.Filled.Explore
    TabLayout.SEARCH -> Icons.Filled.Search
    else -> Icons.Filled.MenuBook
}

private val rowColors @Composable get() = ListItemDefaults.colors(containerColor = Color.Transparent)

// ---------- Tabs ----------

/**
 * Settings → Tabs: drag the handle to reorder (or the Move up/Move down accessibility actions) and the switch
 * to show or hide. Recipes can't be hidden (Settings isn't a tab: it opens from the Recipes top bar).
 */
@Composable
fun TabsSettingsScreen(onBack: () -> Unit) {
    val p = rememberAppContainer().preferences
    var order by remember { mutableStateOf(TabLayout.parse(p.tabLayout.value)) }
    var dragKey by remember { mutableStateOf<String?>(null) }
    var dragOffset by remember { mutableFloatStateOf(0f) }
    var rowHeight by remember { mutableFloatStateOf(0f) }
    val gapPx = with(LocalDensity.current) { 2.dp.toPx() }

    fun save(list: List<TabLayout.Entry>) {
        order = list
        p.tabLayout.set(TabLayout.serialize(list))
    }

    fun move(from: Int, to: Int) {
        if (from == to || to !in order.indices) return
        val list = order.toMutableList()
        list.add(to, list.removeAt(from))
        order = list
    }

    val moveUpLabel = stringResource(R.string.settings_move_up)
    val moveDownLabel = stringResource(R.string.settings_move_down)
    SettingsScaffold(stringResource(R.string.settings_tabs), onBack) {
        SettingsGroup {
            order.forEachIndexed { index, entry -> androidx.compose.runtime.key(entry.key) {
                if (index > 0) SettingsDivider()
                val dragging = dragKey == entry.key
                val locked = entry.key == TabLayout.RECIPES
                Surface(
                    color = if (dragging) MaterialTheme.colorScheme.surfaceContainerHighest else Color.Transparent,
                    shadowElevation = if (dragging) 6.dp else 0.dp,
                    shape = MaterialTheme.shapes.large,
                    modifier = Modifier
                        .zIndex(if (dragging) 1f else 0f)
                        .graphicsLayer { translationY = if (dragging) dragOffset else 0f }
                        .onSizeChanged { rowHeight = it.height.toFloat() }
                        .semantics {
                            customActions = listOfNotNull(
                                if (index > 0) CustomAccessibilityAction(moveUpLabel) { move(index, index - 1); save(order); true } else null,
                                if (index < order.lastIndex) CustomAccessibilityAction(moveDownLabel) { move(index, index + 1); save(order); true } else null,
                            )
                        },
                ) {
                    ListItem(
                        headlineContent = { Text(tabLabel(entry.key)) },
                        supportingContent = if (locked) ({ Text(stringResource(R.string.settings_always_visible)) }) else null,
                        leadingContent = {
                            Row(verticalAlignment = Alignment.CenterVertically) {
                                Icon(
                                    Icons.Filled.DragHandle,
                                    contentDescription = stringResource(R.string.settings_drag_to_reorder, tabLabel(entry.key)),
                                    tint = MaterialTheme.colorScheme.onSurfaceVariant,
                                    modifier = Modifier
                                        .size(40.dp)
                                        .pointerInput(entry.key) {
                                            detectDragGestures(
                                                onDragStart = { dragKey = entry.key; dragOffset = 0f },
                                                onDragEnd = { dragKey = null; dragOffset = 0f; save(order) },
                                                onDragCancel = { dragKey = null; dragOffset = 0f; save(order) },
                                                onDrag = { change, amount ->
                                                    change.consume()
                                                    dragOffset += amount.y
                                                    val step = rowHeight + gapPx
                                                    val i = order.indexOfFirst { it.key == dragKey }
                                                    if (i < 0 || step <= 0f) return@detectDragGestures
                                                    if (dragOffset > step / 2 && i < order.lastIndex) {
                                                        move(i, i + 1); dragOffset -= step
                                                    } else if (dragOffset < -step / 2 && i > 0) {
                                                        move(i, i - 1); dragOffset += step
                                                    }
                                                },
                                            )
                                        }
                                        .padding(8.dp),
                                )
                                Spacer(Modifier.width(4.dp))
                                IconTile(tabIcon(entry.key))
                            }
                        },
                        // Recipes can't be hidden: no switch (a disabled one looked like it was off).
                        trailingContent = if (locked) null else ({ Switch(checked = entry.visible, onCheckedChange = null) }),
                        colors = rowColors,
                        modifier = Modifier.toggleable(
                            value = entry.visible,
                            enabled = !locked,
                            role = Role.Switch,
                            onValueChange = { v -> save(order.map { if (it.key == entry.key) it.copy(visible = v) else it }) },
                        ),
                    )
                }
            } }
        }
        SettingsGroup {
            SettingsNavRow(stringResource(R.string.settings_reset_tabs), enabled = order != TabLayout.parse("")) { save(TabLayout.parse("")) }
        }
    }
}

// ---------- App icon ----------

/**
 * Settings → App icon: by default "Same as the app color" (appIcon preference = "auto"). Turning it off
 * pins the current accent's icon (no visible change) and any of the 10 can be chosen.
 */
@Composable
fun AppIconScreen(onBack: () -> Unit) {
    val prefs = rememberAppContainer().preferences
    val accentKey by prefs.accent.collectAsStateWithLifecycle()
    val choice by prefs.appIcon.flow.collectAsStateWithLifecycle()
    val auto = choice == com.panko.data.AppPreferences.APP_ICON_AUTO
    val current = AppIcon.effective(accentKey, choice)
    SettingsScaffold(stringResource(R.string.settings_app_icon), onBack) {
        SettingsGroup {
            SettingsSwitchRow(
                stringResource(R.string.appicon_match_accent),
                checked = auto,
                onChange = { on ->
                    prefs.appIcon.set(if (on) com.panko.data.AppPreferences.APP_ICON_AUTO else AppIcon.forAccent(accentKey).accent.key)
                },
            )
        }
        if (!auto) {
            SettingsGroup {
                androidx.compose.foundation.layout.BoxWithConstraints(Modifier.fillMaxWidth().padding(8.dp)) {
                    val columns = (maxWidth / 88.dp).toInt().coerceIn(3, 6)
                    Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                        AppIcon.entries.chunked(columns).forEach { row ->
                            Row(Modifier.fillMaxWidth()) {
                                row.forEach { icon ->
                                    AppIconOption(icon, selected = icon == current, modifier = Modifier.weight(1f)) {
                                        prefs.appIcon.set(icon.accent.key)
                                    }
                                }
                                repeat(columns - row.size) { Spacer(Modifier.weight(1f)) }
                            }
                        }
                    }
                }
            }
        }
    }
}

@Composable
private fun AppIconOption(icon: AppIcon, selected: Boolean, modifier: Modifier = Modifier, onClick: () -> Unit) {
    Column(
        modifier.clip(MaterialTheme.shapes.large)
            .selectable(selected = selected, role = Role.RadioButton, onClick = onClick)
            .padding(vertical = 8.dp),
        horizontalAlignment = Alignment.CenterHorizontally,
    ) {
        Box(
            Modifier.size(68.dp)
                .then(
                    if (selected) Modifier.border(3.dp, MaterialTheme.colorScheme.primary, androidx.compose.foundation.shape.CircleShape)
                    else Modifier
                ),
            contentAlignment = Alignment.Center,
        ) {
            AppIconPreview(icon, size = 54.dp)
        }
        Spacer(Modifier.height(6.dp))
        Text(
            stringResource(icon.accent.labelRes),
            style = MaterialTheme.typography.labelLarge,
            textAlign = TextAlign.Center,
            maxLines = 2,
            modifier = Modifier.fillMaxWidth().padding(horizontal = 2.dp),
        )
    }
}


/**
 * Preview of an accent's app icon: background (light gradient, or near-black in system dark mode,
 * just as the launcher resolves it) + artwork + sparkles
 * (tinted with the accent in dark), with the launcher's shape. The layers measure 108/72 of the visible icon.
 */
@Composable
fun AppIconPreview(icon: AppIcon, size: androidx.compose.ui.unit.Dp = 72.dp) {
    Box(Modifier.size(size).clip(MaterialShapes.Cookie9Sided.toShape()), contentAlignment = Alignment.Center) {
        Image(painterResource(icon.background), contentDescription = null, modifier = Modifier.requiredSize(size * 1.5f))
        Image(painterResource(R.drawable.ic_launcher_foreground), contentDescription = null, modifier = Modifier.requiredSize(size * 1.5f))
        Image(painterResource(icon.sparkles), contentDescription = null, modifier = Modifier.requiredSize(size * 1.5f))
    }
}

// ---------- Pieces of Settings → General ----------

/** Ingredient format preview (reads the current format from the root). */
@Composable
fun IngredientFormatPreview() {
    SettingsBlock {
        Text(stringResource(R.string.settings_preview), style = MaterialTheme.typography.labelLarge, color = MaterialTheme.colorScheme.onSurfaceVariant)
        listOf(
            stringResource(R.string.settings_preview_ingredient_1),
            stringResource(R.string.settings_preview_ingredient_2),
            stringResource(R.string.settings_preview_ingredient_3),
        ).forEach {
            IngredientText(it, 1.0, UnitSystem.ORIGINAL, metricHint = false)
        }
    }
}

/** Text size cook mode opens with (the same scale as A− / A+ inside cook mode). */
@Composable
fun CookTextSizeRow(scale: Float, onChange: (Float) -> Unit) {
    Column(Modifier.fillMaxWidth().padding(bottom = 12.dp)) {
        ListItem(
            headlineContent = { Text(stringResource(R.string.settings_cook_text_size)) },
            leadingContent = { IconTile(Icons.Outlined.FormatSize) },
            trailingContent = { Text(stringResource(R.string.settings_cook_text_percent, (scale * 100).roundToInt()), style = MaterialTheme.typography.titleMedium) },
            colors = rowColors,
        )
        Text(
            stringResource(R.string.settings_cook_text_sample),
            fontSize = 20.sp * scale,
            lineHeight = 28.sp * scale,
            maxLines = 1,
            textAlign = TextAlign.Center,
            modifier = Modifier.fillMaxWidth().padding(horizontal = 16.dp),
        )
        Slider(
            value = scale,
            onValueChange = { onChange((it * 10).roundToInt() / 10f) },
            valueRange = 0.8f..1.8f,
            steps = 9,
            modifier = Modifier.padding(horizontal = 16.dp),
        )
    }
}

/**
 * Settings → Plan → Sections (docs/ARCHITECTURE.md §4.5): the space's meal sections, shared by everyone in the recipe
 * book. Tap to rename, drag the handle (or the Move up/Move down accessibility actions) to reorder, the bin to delete
 * (with confirmation; its entries move to "No section"), and "Add" at the end.
 */
@Composable
fun MealSectionsScreen(onBack: () -> Unit) {
    val container = rememberAppContainer()
    val repo = container.mealSections
    val scope = androidx.compose.runtime.rememberCoroutineScope()
    val saved by repo.sections.collectAsStateWithLifecycle()
    // Local order while dragging; written (only the moved positions) when the drag ends.
    var order by remember(saved) { mutableStateOf(saved) }
    var dragId by remember { mutableStateOf<String?>(null) }
    var dragFrom by remember { mutableStateOf(-1) }
    var dragOffset by remember { mutableFloatStateOf(0f) }
    var rowHeight by remember { mutableFloatStateOf(0f) }
    var renaming by remember { mutableStateOf<com.panko.sync.MealSection?>(null) }
    var deleting by remember { mutableStateOf<com.panko.sync.MealSection?>(null) }
    var adding by remember { mutableStateOf(false) }
    val gapPx = with(LocalDensity.current) { 2.dp.toPx() }

    fun localMove(from: Int, to: Int) {
        if (from == to || to !in order.indices) return
        val list = order.toMutableList()
        list.add(to, list.removeAt(from))
        order = list
    }
    fun commit(from: Int, to: Int) {
        if (from < 0 || from == to) return
        scope.launch { repo.move(from, to) }
    }

    val moveUpLabel = stringResource(R.string.settings_move_up)
    val moveDownLabel = stringResource(R.string.settings_move_down)
    SettingsScaffold(stringResource(R.string.settings_meal_sections), onBack) {
        SettingsGroup(footer = stringResource(R.string.settings_meal_sections_description)) {
            order.forEachIndexed { index, section -> androidx.compose.runtime.key(section.id) {
                if (index > 0) SettingsDivider()
                val dragging = dragId == section.id
                val name = Meals.name(section)
                Surface(
                    color = if (dragging) MaterialTheme.colorScheme.surfaceContainerHighest else Color.Transparent,
                    shadowElevation = if (dragging) 6.dp else 0.dp,
                    shape = MaterialTheme.shapes.large,
                    modifier = Modifier
                        .zIndex(if (dragging) 1f else 0f)
                        .graphicsLayer { translationY = if (dragging) dragOffset else 0f }
                        .onSizeChanged { rowHeight = it.height.toFloat() }
                        .semantics {
                            customActions = listOfNotNull(
                                if (index > 0) CustomAccessibilityAction(moveUpLabel) { commit(index, index - 1); true } else null,
                                if (index < order.lastIndex) CustomAccessibilityAction(moveDownLabel) { commit(index, index + 1); true } else null,
                            )
                        },
                ) {
                    ListItem(
                        headlineContent = { Text(name) },
                        leadingContent = {
                            Icon(
                                Icons.Filled.DragHandle,
                                contentDescription = stringResource(R.string.settings_drag_to_reorder, name),
                                tint = MaterialTheme.colorScheme.onSurfaceVariant,
                                modifier = Modifier
                                    .size(40.dp)
                                    .pointerInput(section.id) {
                                        detectDragGestures(
                                            onDragStart = { dragId = section.id; dragFrom = order.indexOfFirst { it.id == section.id }; dragOffset = 0f },
                                            onDragEnd = {
                                                val to = order.indexOfFirst { it.id == dragId }
                                                commit(dragFrom, to)
                                                dragId = null; dragOffset = 0f
                                            },
                                            onDragCancel = { order = saved; dragId = null; dragOffset = 0f },
                                            onDrag = { change, amount ->
                                                change.consume()
                                                dragOffset += amount.y
                                                val step = rowHeight + gapPx
                                                val i = order.indexOfFirst { it.id == dragId }
                                                if (i < 0 || step <= 0f) return@detectDragGestures
                                                if (dragOffset > step / 2 && i < order.lastIndex) {
                                                    localMove(i, i + 1); dragOffset -= step
                                                } else if (dragOffset < -step / 2 && i > 0) {
                                                    localMove(i, i - 1); dragOffset += step
                                                }
                                            },
                                        )
                                    }
                                    .padding(8.dp),
                            )
                        },
                        trailingContent = {
                            androidx.compose.material3.IconButton(onClick = { deleting = section }) {
                                Icon(
                                    Icons.Outlined.Delete,
                                    contentDescription = stringResource(R.string.settings_meal_section_delete, name),
                                )
                            }
                        },
                        colors = rowColors,
                        modifier = Modifier.clickable { renaming = section },
                    )
                }
            } }
        }
        SettingsGroup {
            SettingsNavRow(stringResource(R.string.settings_meal_section_add), Icons.Outlined.Add) { adding = true }
        }
    }
    renaming?.let { section ->
        com.panko.ui.components.NameDialog(
            title = stringResource(R.string.settings_meal_section_rename),
            initial = Meals.name(section),
            confirmLabel = stringResource(R.string.common_save),
            onDismiss = { renaming = null },
            onConfirm = { name ->
                renaming = null
                scope.launch { repo.rename(section, name) }
            },
        )
    }
    if (adding) {
        com.panko.ui.components.NameDialog(
            title = stringResource(R.string.settings_meal_section_new),
            initial = "",
            confirmLabel = stringResource(R.string.common_add),
            onDismiss = { adding = false },
            onConfirm = { name ->
                adding = false
                scope.launch { repo.add(name) }
            },
        )
    }
    deleting?.let { section ->
        com.panko.ui.components.ConfirmDeleteDialog(
            title = stringResource(R.string.settings_meal_section_delete_title, Meals.name(section)),
            message = stringResource(R.string.settings_meal_section_delete_body),
            onDismiss = { deleting = null },
            onConfirm = {
                deleting = null
                scope.launch { repo.delete(section) }
            },
        )
    }
}
