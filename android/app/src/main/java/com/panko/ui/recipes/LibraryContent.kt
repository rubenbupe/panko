package com.panko.ui.recipes

import androidx.compose.material.icons.outlined.FileCopy
import androidx.compose.material.icons.automirrored.outlined.DriveFileMove

import androidx.compose.material.icons.outlined.CalendarMonth
import androidx.compose.material.icons.outlined.Casino
import androidx.compose.material.icons.outlined.AddShoppingCart
import androidx.compose.material.icons.outlined.PictureAsPdf
import androidx.compose.material.icons.outlined.FileDownload
import androidx.compose.material.icons.filled.MoreVert
import androidx.compose.ui.graphics.toArgb
import androidx.compose.material3.IconButton
import androidx.compose.foundation.ExperimentalFoundationApi
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyRow
import androidx.compose.foundation.lazy.grid.GridItemSpan
import androidx.compose.foundation.lazy.grid.LazyGridScope
import androidx.compose.foundation.lazy.grid.itemsIndexed
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.selection.toggleable
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.outlined.List
import androidx.compose.material.icons.automirrored.outlined.Sort
import androidx.compose.material.icons.filled.ArrowDownward
import androidx.compose.material.icons.filled.ArrowDropDown
import androidx.compose.material.icons.filled.ArrowUpward
import androidx.compose.material.icons.filled.Check
import androidx.compose.material.icons.outlined.Sell
import androidx.compose.material.icons.outlined.CheckCircle
import androidx.compose.material.icons.outlined.CreateNewFolder
import androidx.compose.material.icons.outlined.Delete
import androidx.compose.material.icons.outlined.DriveFileRenameOutline
import androidx.compose.material.icons.outlined.Edit
import androidx.compose.material.icons.outlined.Explore
import androidx.compose.material.icons.outlined.Folder
import androidx.compose.material.icons.outlined.FolderOpen
import androidx.compose.material.icons.outlined.GridView
import androidx.compose.material.icons.outlined.Label
import androidx.compose.material.icons.outlined.NewLabel
import androidx.compose.material.icons.outlined.Schedule
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.Checkbox
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.ExperimentalMaterial3ExpressiveApi
import androidx.compose.material3.FilterChip
import androidx.compose.material3.FilterChipDefaults
import androidx.compose.material3.FloatingToolbarDefaults
import androidx.compose.material3.HorizontalFloatingToolbar
import androidx.compose.material3.Icon
import androidx.compose.material3.ListItem
import androidx.compose.material3.ListItemDefaults
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.rememberModalBottomSheetState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.Stable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateListOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.listSaver
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.layout.layout
import androidx.compose.ui.draw.clip
import androidx.compose.ui.res.pluralStringResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.unit.dp
import androidx.compose.runtime.collectAsState
import com.panko.app.R
import com.panko.data.AppPreferences
import com.panko.data.LibraryLayout
import com.panko.data.LibrarySort
import com.panko.data.db.CollectionEntity
import com.panko.data.db.RecipeEntity
import com.panko.data.db.TagEntity
import com.panko.data.db.totalMinutes
import com.panko.ui.components.TagIcon
import com.panko.ui.components.PankoMenu
import com.panko.ui.components.RecipeActionsState
import com.panko.ui.components.RecipeContextMenu
import com.panko.ui.components.RecipeListRow
import com.panko.ui.components.RecipeOverlayCard
import com.panko.ui.components.recipeMetaLine
import com.panko.ui.components.segmentedShape
import com.panko.ui.theme.TagColors

// Pieces shared by the Recipes root (CollectionsScreen) and the filtered lists (RecipeListScreen):
// quick filter chips, results (segmented list or grid), options menu, selection bar and
// tag filter sheet.

/** Limit of the quick time filter ("< 30 min"). */
const val QuickMinutes = 30

/** Quick filters (chips) applied on top of the screen's [RecipeFilter]. UI only, not persisted. */
@Stable
class QuickFilters(
    folder: String? = null,
    quick: Boolean = false,
) {
    /** Folder id, [UNSORTED] or null (all). */
    var folder by mutableStateOf(folder)
    var quick by mutableStateOf(quick)
    val tags = mutableStateListOf<String>()

    val active: Boolean get() = folder != null || quick || tags.isNotEmpty()

    fun clear() {
        folder = null; quick = false; tags.clear()
    }

    fun matches(r: RecipeEntity, liveFolderIds: Set<String>): Boolean =
        (folder == null || if (folder == UNSORTED) r.collectionIds.none { it in liveFolderIds } else folder in r.collectionIds) &&
            (!quick || r.totalMinutes() in 1..QuickMinutes) &&
            tags.all { it in r.tagIds }

    companion object {
        const val UNSORTED = "\u0000unsorted"
    }
}

private val QuickFiltersSaver = listSaver<QuickFilters, Any?>(
    save = { listOf(it.folder, it.quick, ArrayList(it.tags)) },
    restore = { v ->
        @Suppress("UNCHECKED_CAST")
        QuickFilters(v[0] as String?, v[1] as Boolean).apply { tags.addAll(v[2] as List<String>) }
    },
)

@Composable
fun rememberQuickFilters(): QuickFilters = rememberSaveable(saver = QuickFiltersSaver) { QuickFilters() }

/**
 * Row of M3 filter chips (FilterChip): Folder ▾ / Tag ▾ / "< 30 min".
 * [showFolder] allows hiding the chip the screen already fixes (e.g. inside a folder).
 */
@Composable
fun QuickFilterChips(
    filters: QuickFilters,
    collections: List<CollectionEntity>,
    tags: List<TagEntity>,
    showUnsorted: Boolean,
    onOpenTagFilter: () -> Unit,
    modifier: Modifier = Modifier,
    showFolder: Boolean = true,
) {
    var folderMenu by remember { mutableStateOf(false) }
    LazyRow(
        modifier = modifier.fillMaxWidth(),
        contentPadding = PaddingValues(horizontal = 16.dp),
        horizontalArrangement = Arrangement.spacedBy(8.dp),
    ) {
        if (showFolder && (collections.isNotEmpty() || showUnsorted)) item(key = "folder") {
            Box {
                val name = when (val f = filters.folder) {
                    null -> stringResource(R.string.filter_folder)
                    QuickFilters.UNSORTED -> stringResource(R.string.term_no_folder)
                    else -> collections.firstOrNull { it.id == f }?.name ?: stringResource(R.string.filter_folder)
                }
                val folderLabel = stringResource(R.string.filter_folder)
                val allLabel = stringResource(R.string.filter_all)
                val noFolderLabel = stringResource(R.string.term_no_folder)
                FilterChip(
                    selected = filters.folder != null,
                    onClick = { folderMenu = true },
                    label = { Text(name, maxLines = 1) },
                    leadingIcon = if (filters.folder != null) ({ Icon(Icons.Filled.Check, null, Modifier.size(FilterChipDefaults.IconSize)) }) else null,
                    trailingIcon = { Icon(Icons.Filled.ArrowDropDown, null, Modifier.size(FilterChipDefaults.IconSize)) },
                )
                PankoMenu(folderMenu, { folderMenu = false }) {
                    group(label = folderLabel) {
                        selectableItem(allLabel, selected = filters.folder == null) { filters.folder = null; folderMenu = false }
                        collections.forEach { c ->
                            selectableItem(c.name, selected = filters.folder == c.id, icon = Icons.Outlined.Folder) {
                                filters.folder = c.id; folderMenu = false
                            }
                        }
                        if (showUnsorted) {
                            selectableItem(noFolderLabel, selected = filters.folder == QuickFilters.UNSORTED, icon = Icons.Outlined.FolderOpen) {
                                filters.folder = QuickFilters.UNSORTED; folderMenu = false
                            }
                        }
                    }
                }
            }
        }
        if (tags.isNotEmpty()) item(key = "tags") {
            val chosen = filters.tags
            val label = when (chosen.size) {
                0 -> stringResource(R.string.filter_tag)
                1 -> tags.firstOrNull { it.id == chosen[0] }?.name ?: stringResource(R.string.filter_tag)
                else -> pluralStringResource(R.plurals.filter_tags_count, chosen.size, chosen.size)
            }
            FilterChip(
                selected = chosen.isNotEmpty(),
                onClick = onOpenTagFilter,
                label = { Text(label, maxLines = 1) },
                leadingIcon = if (chosen.isNotEmpty()) ({ Icon(Icons.Filled.Check, null, Modifier.size(FilterChipDefaults.IconSize)) }) else null,
                trailingIcon = { Icon(Icons.Filled.ArrowDropDown, null, Modifier.size(FilterChipDefaults.IconSize)) },
            )
        }
        item(key = "quick") {
            FilterChip(
                selected = filters.quick,
                onClick = { filters.quick = !filters.quick },
                label = { Text(stringResource(R.string.filter_quick, QuickMinutes)) },
                leadingIcon = {
                    Icon(if (filters.quick) Icons.Filled.Check else Icons.Outlined.Schedule, null, Modifier.size(FilterChipDefaults.IconSize))
                },
            )
        }
    }
}

/** Section title at M3 titleLarge size ("Folders", "All · 214"). */
@Composable
fun LibrarySectionTitle(text: String, modifier: Modifier = Modifier, trailing: (@Composable () -> Unit)? = null) {
    Row(
        modifier.fillMaxWidth().heightIn(min = 48.dp).padding(start = 8.dp, top = 12.dp, bottom = 4.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Text(text, style = MaterialTheme.typography.titleLarge, modifier = Modifier.weight(1f))
        trailing?.invoke()
    }
}

/** Shared multi-select. */
@Stable
class RecipeSelection {
    var active by mutableStateOf(false)
    val ids = mutableStateListOf<String>()

    fun toggle(id: String) {
        if (id in ids) ids.remove(id) else ids.add(id)
    }

    fun end() {
        active = false; ids.clear()
    }
}

/**
 * Results: segmented list (2 dp gaps, ListItem with thumbnail) or card grid depending on [gridMode].
 * Long press = context menu (or select in selection mode).
 */
@OptIn(ExperimentalFoundationApi::class)
fun LazyGridScope.recipeResults(
    recipes: List<RecipeEntity>,
    gridMode: Boolean,
    selection: RecipeSelection,
    actions: RecipeActionsState,
    onOpenRecipe: (String) -> Unit,
    subtitle: (RecipeEntity) -> String? = { null },
    /** The library grid: cutout cards when the account chose them (docs/ARCHITECTURE.md §4.6). */
    cutoutCards: Boolean = false,
) {
    itemsIndexed(
        recipes,
        key = { _, r -> r.id },
        span = { _, _ -> if (gridMode) GridItemSpan(1) else GridItemSpan(maxLineSpan) },
        contentType = { _, _ -> if (gridMode) "card" else "row" },
    ) { index, r ->
        var menu by remember { mutableStateOf(false) }
        val sel = if (selection.active) r.id in selection.ids else null
        val click: () -> Unit = { if (selection.active) selection.toggle(r.id) else onOpenRecipe(r.id) }
        val longClick: () -> Unit = { if (selection.active) selection.toggle(r.id) else menu = true }
        // Cutout cards (docs/ARCHITECTURE.md §4.6, §4.7): the aura card's fixed room above each card for the plate
        // that overflows it; designed cards bring their own (designOverflow × the card's width).
        val style = if (gridMode && cutoutCards) com.panko.ui.components.libraryCardStyle() else com.panko.ui.components.LibraryCardStyle.Photo
        val cutoutRoom = if (style == com.panko.ui.components.LibraryCardStyle.Aura) com.panko.ui.components.CutoutOverflow else 0.dp
        Box(Modifier.animateItem().padding(top = cutoutRoom)) {
            if (gridMode) {
                if (cutoutCards) com.panko.ui.components.LibraryGridCard(r, click, longClick, sel, sharedOrigin = "results", style = style)
                else RecipeOverlayCard(r, onClick = click, onLongClick = longClick, selected = sel, sharedOrigin = "results")
            } else {
                RecipeListRow(
                    r, onClick = click, onLongClick = longClick, selected = sel, sharedOrigin = "results",
                    shape = segmentedShape(index, recipes.size),
                    subtitle = subtitle(r),
                )
            }
            RecipeContextMenu(menu, r, actions) { menu = false }
        }
    }
}

/** Row subtitle: "35 min · <first tag>" (or servings). */
fun recipeSubtitle(r: RecipeEntity, tagNames: Map<String, String>): String =
    recipeMetaLine(r, r.tagIds.firstNotNullOfOrNull { tagNames[it] })

/**
 * Library options menu: Grid · List · Select | Sort ▸ · Filter by tags (sheet) | the folder or
 * tag's own actions (rename/delete, edit/delete) at the end.
 */
@Composable
fun LibraryOptionsMenu(
    expanded: Boolean,
    onDismiss: () -> Unit,
    sort: AppPreferences.Sort,
    layout: LibraryLayout,
    onSort: (LibrarySort) -> Unit,
    onLayout: (LibraryLayout) -> Unit,
    onSelect: () -> Unit,
    filter: RecipeFilter = RecipeFilter.All,
    /** Opens the tag filter sheet; null = no tags to filter by. */
    onFilterTags: (() -> Unit)? = null,
    onRenameFolder: () -> Unit = {},
    onDeleteFolder: () -> Unit = {},
    onEditTag: () -> Unit = {},
    onDeleteTag: () -> Unit = {},
    onDiscover: (() -> Unit)? = null,
    /** Opens a random recipe of the current scope; null = no recipes (the item shows disabled). */
    onRandom: (() -> Unit)? = null,
) {
    val randomLabel = stringResource(R.string.library_random_recipe)
    val sortLabel = stringResource(R.string.library_sort)
    val sortNameLabel = stringResource(R.string.library_sort_name)
    val sortDateLabel = stringResource(R.string.library_sort_date)
    val ascendingLabel = stringResource(R.string.library_sort_ascending)
    val descendingLabel = stringResource(R.string.library_sort_descending)
    val gridLabel = stringResource(R.string.library_layout_grid)
    val listLabel = stringResource(R.string.library_layout_list)
    val selectLabel = stringResource(R.string.library_select)
    val filterTagsLabel = stringResource(R.string.filter_by_tags_title)
    val discoverLabel = stringResource(R.string.library_discover_recipes)
    val renameFolderLabel = stringResource(R.string.folders_rename)
    val deleteFolderLabel = stringResource(R.string.folders_delete)
    val editTagLabel = stringResource(R.string.library_tag_edit)
    val deleteTagLabel = stringResource(R.string.library_tag_delete)
    PankoMenu(expanded, onDismiss) {
        group {
            selectableItem(gridLabel, selected = layout == LibraryLayout.GRID, icon = Icons.Outlined.GridView) {
                onLayout(LibraryLayout.GRID); onDismiss()
            }
            selectableItem(listLabel, selected = layout == LibraryLayout.LIST, icon = Icons.AutoMirrored.Outlined.List) {
                onLayout(LibraryLayout.LIST); onDismiss()
            }
            item(selectLabel, Icons.Outlined.CheckCircle) { onDismiss(); onSelect() }
            item(randomLabel, Icons.Outlined.Casino, enabled = onRandom != null) { onDismiss(); onRandom?.invoke() }
        }
        group {
            submenu(sortLabel, Icons.AutoMirrored.Outlined.Sort) {
                group {
                    listOf(LibrarySort.NAME to sortNameLabel, LibrarySort.DATE to sortDateLabel).forEach { (by, label) ->
                        val active = sort.by == by
                        selectableItem(
                            label,
                            selected = active,
                            trailingIcon = if (!active) null else if (sort.ascending) Icons.Filled.ArrowUpward else Icons.Filled.ArrowDownward,
                            trailingDescription = if (sort.ascending) ascendingLabel else descendingLabel,
                        ) { onSort(by) }
                    }
                }
            }
            onFilterTags?.let { f -> item(filterTagsLabel, Icons.Outlined.Label) { onDismiss(); f() } }
            onDiscover?.let { f -> item(discoverLabel, Icons.Outlined.Explore) { onDismiss(); f() } }
        }
        when (filter) {
            is RecipeFilter.Folder -> group {
                item(renameFolderLabel, Icons.Outlined.DriveFileRenameOutline) { onDismiss(); onRenameFolder() }
                destructiveItem(deleteFolderLabel, Icons.Outlined.Delete) { onDismiss(); onDeleteFolder() }
            }
            is RecipeFilter.Tag -> group {
                item(editTagLabel, Icons.Outlined.Edit) { onDismiss(); onEditTag() }
                destructiveItem(deleteTagLabel, Icons.Outlined.Delete) { onDismiss(); onDeleteTag() }
            }
            else -> Unit
        }
    }
}

/** Multi-select actions in an M3 Expressive floating toolbar (vibrant). */
@OptIn(ExperimentalMaterial3ExpressiveApi::class)
@Composable
fun SelectionBar(selected: List<RecipeEntity>, actions: RecipeActionsState, onDelete: () -> Unit, onTransferred: () -> Unit = {}) {
    val count = selected.size
    val context = androidx.compose.ui.platform.LocalContext.current
    val accentArgb = MaterialTheme.colorScheme.primaryContainer.toArgb()
    val ingredientFormat = com.panko.ui.detail.LocalIngredientFormat.current
    var more by remember { mutableStateOf(false) }
    val toPlan = stringResource(R.string.bulk_add_to_plan)
    val toShopping = stringResource(R.string.bulk_add_to_shopping)
    val pdf = stringResource(R.string.detail_export_pdf)
    val panko = stringResource(R.string.bulk_export_panko)
    val moveTo = stringResource(R.string.actions_move_to)
    val copyTo = stringResource(R.string.actions_copy_to)
    val canTransfer = com.panko.ui.components.rememberTransferTargets(selected).isNotEmpty()
    Box(Modifier.fillMaxWidth().navigationBarsPadding().padding(bottom = 16.dp), contentAlignment = Alignment.Center) {
        HorizontalFloatingToolbar(
            expanded = true,
            colors = FloatingToolbarDefaults.standardFloatingToolbarColors(),
        ) {
            TextButton(onClick = { actions.organize(selected) }, enabled = count > 0) {
                Icon(Icons.Outlined.Sell, null, Modifier.size(ButtonDefaults.IconSize))
                Spacer(Modifier.width(ButtonDefaults.IconSpacing))
                Text(stringResource(R.string.library_folders_and_tags), maxLines = 1)
            }
            Box {
                IconButton(onClick = { more = true }, enabled = count > 0) {
                    Icon(Icons.Default.MoreVert, stringResource(R.string.bulk_more_actions))
                }
                com.panko.ui.components.PankoMenu(more, { more = false }) {
                    group {
                        item(toPlan, Icons.Outlined.CalendarMonth) { more = false; actions.addManyToPlan(selected) }
                        item(toShopping, Icons.Outlined.AddShoppingCart) { more = false; actions.addManyToShopping(selected) }
                    }
                    group {
                        item(pdf, Icons.Outlined.PictureAsPdf) { more = false; actions.exportPdf(context, selected, accentArgb, ingredientFormat) }
                        item(panko, Icons.Outlined.FileDownload) { more = false; actions.exportPanko(selected) }
                    }
                    if (canTransfer) group {
                        item(moveTo, Icons.AutoMirrored.Outlined.DriveFileMove) { more = false; actions.transfer(com.panko.sync.TransferMode.MOVE, selected, onTransferred) }
                        item(copyTo, Icons.Outlined.FileCopy) { more = false; actions.transfer(com.panko.sync.TransferMode.COPY, selected, onTransferred) }
                    }
                }
            }
            Spacer(Modifier.width(4.dp))
            Button(
                onClick = onDelete,
                enabled = count > 0,
                colors = ButtonDefaults.buttonColors(
                    containerColor = MaterialTheme.colorScheme.error,
                    contentColor = MaterialTheme.colorScheme.onError,
                ),
            ) {
                Icon(Icons.Outlined.Delete, null, Modifier.size(ButtonDefaults.IconSize))
                Spacer(Modifier.width(ButtonDefaults.IconSpacing))
                Text(stringResource(R.string.common_delete))
            }
        }
    }
}

/** Tag filter sheet (several at once: the recipe must have all of them). */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun TagFilterSheet(tags: List<TagEntity>, initial: Set<String>, onDismiss: () -> Unit, onApply: (Set<String>) -> Unit) {
    val chosen = remember { mutableStateListOf<String>().apply { addAll(initial) } }
    ModalBottomSheet(onDismissRequest = { onApply(chosen.toSet()); onDismiss() }, sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true)) {
        Column(Modifier.padding(horizontal = 8.dp).navigationBarsPadding().verticalScroll(rememberScrollState())) {
            Row(Modifier.fillMaxWidth().padding(start = 16.dp, end = 8.dp, bottom = 8.dp), verticalAlignment = Alignment.CenterVertically) {
                Text(stringResource(R.string.filter_by_tags_title), style = MaterialTheme.typography.titleLarge, modifier = Modifier.weight(1f))
                TextButton(onClick = { chosen.clear() }, enabled = chosen.isNotEmpty()) { Text(stringResource(R.string.filter_clear_all)) }
            }
            Column(Modifier.padding(horizontal = 8.dp), verticalArrangement = Arrangement.spacedBy(2.dp)) {
                tags.forEachIndexed { i, t ->
                    val on = t.id in chosen
                    ListItem(
                        headlineContent = { Text(t.name) },
                        leadingContent = { TagIcon(t.color, size = 20.dp) },
                        trailingContent = { Checkbox(checked = on, onCheckedChange = null) },
                        colors = ListItemDefaults.colors(containerColor = MaterialTheme.colorScheme.surfaceContainerHigh),
                        modifier = Modifier
                            .clip(segmentedShape(i, tags.size))
                            .toggleable(value = on, role = androidx.compose.ui.semantics.Role.Checkbox) {
                                if (on) chosen.remove(t.id) else chosen.add(t.id)
                            },
                    )
                }
            }
            Spacer(Modifier.height(8.dp))
            Button(colors = com.panko.ui.components.accentButtonColors(), onClick = { onApply(chosen.toSet()); onDismiss() }, modifier = Modifier.fillMaxWidth().padding(horizontal = 8.dp).height(ButtonDefaults.MediumContainerHeight)) {
                Text(stringResource(R.string.filter_apply))
            }
            Spacer(Modifier.height(16.dp))
        }
    }
}

/** Room above and below the recent row's cards for the plates' and key cards' shadows (taken back outside). */
private val RecentShadowRoom = 10.dp

/**
 * "Recently cooked" / "Recently viewed" row: the library grid's cards (photo, aura or the chosen design, §4.6/§4.7) in
 * a horizontal scroller. The aura card gets the grid's [com.panko.ui.components.CutoutOverflow] above it, designed
 * cards bring their own (`CardRoom`); the scroller clips its cross axis, so the row also pads [RecentShadowRoom] above
 * and below for the shadows and takes it back from its own height so the section keeps its spacing.
 */
@Composable
fun RecentRow(recent: List<RecipeEntity>, actions: RecipeActionsState, onOpenRecipe: (String) -> Unit) {
    val style = com.panko.ui.components.libraryCardStyle()
    val photo = style == com.panko.ui.components.LibraryCardStyle.Photo
    val cutoutRoom = if (style == com.panko.ui.components.LibraryCardStyle.Aura) com.panko.ui.components.CutoutOverflow else 0.dp
    val shadowRoom = if (photo) 0.dp else RecentShadowRoom
    LazyRow(
        modifier = Modifier.layout { m, c ->
            // Draw the shadow room outside the row's own height (overlapping the spacing around it).
            val room = shadowRoom.roundToPx()
            val p = m.measure(c)
            layout(p.width, (p.height - 2 * room).coerceAtLeast(0)) { p.place(0, -room) }
        },
        contentPadding = PaddingValues(horizontal = 16.dp, vertical = shadowRoom),
        horizontalArrangement = Arrangement.spacedBy(if (photo) 8.dp else 12.dp),
        verticalAlignment = Alignment.Bottom,
    ) {
        items(recent, key = { it.id }) { r ->
            var menu by remember { mutableStateOf(false) }
            Box(Modifier.width(if (photo) 156.dp else 168.dp).padding(top = cutoutRoom)) {
                com.panko.ui.components.LibraryGridCard(
                    r, onClick = { onOpenRecipe(r.id) }, onLongClick = { menu = true }, selected = null,
                    sharedOrigin = "recent", style = style,
                )
                RecipeContextMenu(menu, r, actions) { menu = false }
            }
        }
    }
}
