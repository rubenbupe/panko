package com.panko.ui.recipes

import androidx.activity.compose.BackHandler
import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.slideInVertically
import androidx.compose.animation.slideOutVertically
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyRow
import androidx.compose.foundation.lazy.grid.GridCells
import androidx.compose.foundation.lazy.grid.GridItemSpan
import androidx.compose.foundation.lazy.grid.LazyVerticalGrid
import androidx.compose.foundation.lazy.grid.items
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.ArrowBack
import androidx.compose.material.icons.automirrored.outlined.List
import androidx.compose.material.icons.filled.ArrowDownward
import androidx.compose.material.icons.filled.ArrowUpward
import androidx.compose.material.icons.filled.Check
import androidx.compose.material.icons.filled.Close
import androidx.compose.material.icons.outlined.CheckCircle
import androidx.compose.material.icons.outlined.Delete
import androidx.compose.material.icons.outlined.DriveFileRenameOutline
import androidx.compose.material.icons.outlined.Edit
import androidx.compose.material.icons.outlined.FilterList
import androidx.compose.material.icons.outlined.GridView
import androidx.compose.material.icons.outlined.Label
import androidx.compose.material.icons.outlined.Restaurant
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.InputChip
import androidx.compose.material3.InputChipDefaults
import androidx.compose.material3.LargeFlexibleTopAppBar
import androidx.compose.material3.LoadingIndicator
import androidx.compose.material3.ExperimentalMaterial3ExpressiveApi
import androidx.compose.material3.HorizontalFloatingToolbar
import androidx.compose.material3.FloatingToolbarDefaults
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.Checkbox
import androidx.compose.material3.ListItem
import androidx.compose.material3.ListItemDefaults
import androidx.compose.foundation.selection.toggleable
import androidx.compose.foundation.lazy.grid.itemsIndexed
import com.panko.ui.components.segmentedShape
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.Scaffold
import androidx.compose.material3.SnackbarHost
import androidx.compose.material3.SnackbarHostState
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.TopAppBar
import androidx.compose.material3.TopAppBarDefaults
import androidx.compose.material3.rememberModalBottomSheetState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateListOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.layout.layout
import androidx.compose.ui.draw.clip
import androidx.compose.ui.input.nestedscroll.nestedScroll
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.res.pluralStringResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.unit.dp
import com.panko.app.R
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import com.panko.data.AppPreferences
import com.panko.data.LibraryLayout
import com.panko.data.LibrarySort
import com.panko.data.db.TagEntity
import com.panko.ui.components.TagIcon
import com.panko.ui.components.ConfirmDeleteDialog
import com.panko.ui.components.EmptyState
import com.panko.ui.components.PankoMenu
import com.panko.ui.components.NameDialog
import com.panko.ui.components.RecipeActionsHost
import com.panko.ui.components.RecipeContextMenu
import com.panko.ui.components.RecipeListRow
import com.panko.ui.components.RecipeOverlayCard
import com.panko.ui.components.TagEditorDialog
import com.panko.ui.components.rememberAppContainer
import com.panko.ui.components.rememberRecipeActions
import com.panko.ui.theme.TagColors
import kotlinx.coroutines.flow.combine
import kotlinx.coroutines.launch

/**
 * Folder / tag / "All recipes": quick filter chips, segmented list or grid with sorting and
 * multi-select. Searching (scoped to this folder/tag) lives in the Search tab.
 */
@OptIn(ExperimentalMaterial3Api::class, ExperimentalMaterial3ExpressiveApi::class)
@Composable
fun RecipeListScreen(
    filter: RecipeFilter,
    onBack: (() -> Unit)?,
    onOpenRecipe: (String) -> Unit,
    onEditRecipe: (String) -> Unit,
    onCook: ((String) -> Unit)? = null,
    onHistory: ((String) -> Unit)? = null,
) {
    val container = rememberAppContainer()
    val scope = rememberCoroutineScope()
    val snackbar = com.panko.ui.components.LocalAppSnackbar.current
    val prefs = container.preferences
    val layout by prefs.layout.collectAsStateWithLifecycle()
    val sort by prefs.sort.collectAsStateWithLifecycle()
    val showUnsorted by prefs.showUnsorted.flow.collectAsStateWithLifecycle()
    val data by remember {
        combine(container.recipes.observeRecipes(), container.recipes.observeCollections(), container.recipes.observeTags()) { r, c, t ->
            Triple(r, c, t)
        }
    }.collectAsStateWithLifecycle(initialValue = null)
    val actions = rememberRecipeActions(snackbar, onEdit = onEditRecipe, onOpen = onOpenRecipe, onCook = onCook, onHistory = onHistory)

    val quick = rememberQuickFilters()
    var showTagFilter by remember { mutableStateOf(false) }
    var optionsOpen by remember { mutableStateOf(false) }
    val selection = remember { RecipeSelection() }
    var renamingFolder by remember { mutableStateOf(false) }
    var deletingFolder by remember { mutableStateOf(false) }
    var editingTag by remember { mutableStateOf(false) }
    var deletingTag by remember { mutableStateOf(false) }

    BackHandler(enabled = selection.active) { selection.end() }

    val (recipes, collections, tags) = data ?: Triple(emptyList(), emptyList(), emptyList<TagEntity>())
    val liveFolders = remember(collections) { collections.map { it.id }.toSet() }
    val tagNames = remember(tags) { tags.associate { it.id to it.name } }
    val title = filter.title(collections, tags)
    val quickKey = listOf(quick.folder, quick.quick, quick.tags.toList())
    val visible = remember(recipes, filter, liveFolders, quickKey, sort) {
        recipes
            .filter { filter.matches(it, liveFolders) && quick.matches(it, liveFolders) }
            .sortedFor(sort)
    }

    val scrollBehavior = TopAppBarDefaults.exitUntilCollapsedScrollBehavior()
    val gridState = androidx.compose.foundation.lazy.grid.rememberLazyGridState()
    Scaffold(
        modifier = Modifier.nestedScroll(scrollBehavior.nestedScrollConnection),
        contentWindowInsets = WindowInsets(0, 0, 0, 0),
        snackbarHost = { SnackbarHost(snackbar) },
        floatingActionButton = {
            if (!selection.active && filter !is RecipeFilter.Tag) {
                AddRecipeFab(expanded = !gridState.lastScrolledForward)
            }
        },
        topBar = {
            if (selection.active) {
                TopAppBar(
                    title = { Text(if (selection.ids.isEmpty()) stringResource(R.string.library_select_recipes) else pluralStringResource(R.plurals.library_selected_count, selection.ids.size, selection.ids.size)) },
                    navigationIcon = {
                        IconButton(onClick = { selection.end() }) { Icon(Icons.Default.Close, stringResource(R.string.library_end_selection)) }
                    },
                    actions = {
                        val all = visible.isNotEmpty() && selection.ids.size == visible.size
                        TextButton(onClick = {
                            selection.ids.clear()
                            if (!all) selection.ids.addAll(visible.map { it.id })
                        }) { Text(if (all) stringResource(R.string.library_select_none) else stringResource(R.string.library_select_all)) }
                    },
                )
            } else {
                LargeFlexibleTopAppBar(
                    title = {
                        val tagColor = (filter as? RecipeFilter.Tag)?.let { f -> tags.firstOrNull { it.id == f.id }?.color }
                        Row(verticalAlignment = Alignment.CenterVertically) {
                            if (tagColor != null) {
                                TagIcon(tagColor, size = 28.dp)
                                Spacer(Modifier.width(10.dp))
                            }
                            Text(title, maxLines = 1, overflow = androidx.compose.ui.text.style.TextOverflow.Ellipsis)
                        }
                    },
                    subtitle = if (data != null) ({ Text(if (visible.isEmpty()) stringResource(R.string.recipes_none) else pluralStringResource(R.plurals.common_recipes_count, visible.size, visible.size)) }) else null,
                    navigationIcon = {
                        if (onBack != null) IconButton(onClick = onBack) { Icon(Icons.AutoMirrored.Filled.ArrowBack, stringResource(R.string.common_back)) }
                    },
                    actions = {
                        Box {
                            MoreDisc({ optionsOpen = true })
                            LibraryOptionsMenu(
                                expanded = optionsOpen,
                                onDismiss = { optionsOpen = false },
                                sort = sort,
                                layout = layout,
                                filter = filter,
                                onSort = { by ->
                                    val asc = if (sort.by == by) !sort.ascending else by == LibrarySort.NAME
                                    prefs.setSort(AppPreferences.Sort(by, asc))
                                },
                                onLayout = prefs::setLayout,
                                onSelect = { selection.active = true },
                                onFilterTags = if (tags.isNotEmpty()) ({ showTagFilter = true }) else null,
                                onRenameFolder = { renamingFolder = true },
                                onDeleteFolder = { deletingFolder = true },
                                onEditTag = { editingTag = true },
                                onDeleteTag = { deletingTag = true },
                                onRandom = if (visible.isNotEmpty()) ({ onOpenRecipe(visible.random().id) }) else null,
                            )
                        }
                    },
                    scrollBehavior = scrollBehavior,
                )
            }
        },
        bottomBar = {
            AnimatedVisibility(selection.active, enter = slideInVertically { it }, exit = slideOutVertically { it }) {
                SelectionBar(
                    selected = recipes.filter { it.id in selection.ids },
                    actions = actions,
                    onDelete = {
                        actions.delete(recipes.filter { it.id in selection.ids }) { selection.end() }
                    },
                    onTransferred = { selection.end() },
                )
            }
        },
    ) { padding ->
        if (data == null) {
            Box(Modifier.fillMaxSize().padding(padding), contentAlignment = Alignment.Center) { LoadingIndicator() }
            return@Scaffold
        }
        val gridMode = layout == LibraryLayout.GRID
        LazyVerticalGrid(
            state = gridState,
            // List: one segmented column (2 dp gaps); grid: adaptive cards.
            columns = if (gridMode) GridCells.Adaptive(165.dp) else GridCells.Fixed(1),
            modifier = Modifier.fillMaxSize().padding(padding),
            contentPadding = PaddingValues(start = 16.dp, end = 16.dp, bottom = 112.dp),
            horizontalArrangement = Arrangement.spacedBy(12.dp),
            verticalArrangement = Arrangement.spacedBy(if (gridMode) 12.dp else 2.dp),
        ) {
            item(span = { GridItemSpan(maxLineSpan) }) {
                Column {
                    QuickFilterChips(
                        quick, collections, tags, showUnsorted,
                        onOpenTagFilter = { showTagFilter = true },
                        // The chips take the full width (the grid padding is compensated).
                        modifier = Modifier.layout { m, c ->
                            val extra = 32.dp.roundToPx()
                            val p = m.measure(c.copy(maxWidth = c.maxWidth + extra, minWidth = c.maxWidth + extra))
                            layout(c.maxWidth, p.height) { p.place(-extra / 2, 0) }
                        },
                        showFolder = filter !is RecipeFilter.Folder && filter !is RecipeFilter.Unsorted,
                    )
                    Spacer(Modifier.height(if (gridMode) 12.dp else 14.dp))
                }
            }
            if (visible.isEmpty()) {
                item(span = { GridItemSpan(maxLineSpan) }) {
                    EmptyState(
                        icon = Icons.Outlined.Restaurant,
                        title = if (quick.active) stringResource(R.string.library_no_results) else stringResource(R.string.recipes_empty_here),
                        message = when {
                            quick.active -> stringResource(R.string.library_no_match_filters)
                            filter is RecipeFilter.Folder -> stringResource(R.string.recipes_empty_folder)
                            filter is RecipeFilter.Tag -> stringResource(R.string.recipes_empty_tag)
                            else -> stringResource(R.string.recipes_empty_all)
                        },
                        action = if (quick.active) ({ TextButton(onClick = { quick.clear() }) { Text(stringResource(R.string.filter_clear)) } }) else null,
                    )
                }
            }
            recipeResults(visible, gridMode, selection, actions, onOpenRecipe, subtitle = { recipeSubtitle(it, tagNames) }, cutoutCards = true)
        }
    }

    RecipeActionsHost(actions)

    if (showTagFilter) {
        TagFilterSheet(tags, quick.tags.toSet(), onDismiss = { showTagFilter = false }) { chosen ->
            quick.tags.clear()
            quick.tags.addAll(chosen)
        }
    }
    val folder = (filter as? RecipeFilter.Folder)?.let { f -> collections.firstOrNull { it.id == f.id } }
    if (renamingFolder && folder != null) {
        NameDialog(stringResource(R.string.folders_rename), folder.name, stringResource(R.string.common_save), { renamingFolder = false }, { name ->
            renamingFolder = false
            scope.launch { container.recipes.renameCollection(folder.id, name) }
        })
    }
    if (deletingFolder && folder != null) {
        ConfirmDeleteDialog(
            stringResource(R.string.folders_delete_confirm_title, folder.name),
            stringResource(R.string.folders_delete_confirm_message),
            onDismiss = { deletingFolder = false },
            onConfirm = {
                deletingFolder = false
                scope.launch { container.recipes.deleteCollection(folder.id) }
                onBack?.invoke()
            },
        )
    }
    val tag = (filter as? RecipeFilter.Tag)?.let { f -> tags.firstOrNull { it.id == f.id } }
    if (editingTag && tag != null) {
        TagEditorDialog(stringResource(R.string.library_tag_edit), tag.name, tag.color, stringResource(R.string.common_save), { editingTag = false }, { name, color ->
            editingTag = false
            scope.launch { container.recipes.updateTag(tag.id, name, color) }
        })
    }
    if (deletingTag && tag != null) {
        ConfirmDeleteDialog(
            stringResource(R.string.library_tag_delete_confirm_title, tag.name),
            stringResource(R.string.library_tag_delete_confirm_message),
            onDismiss = { deletingTag = false },
            onConfirm = {
                deletingTag = false
                scope.launch { container.recipes.deleteTag(tag.id) }
                onBack?.invoke()
            },
        )
    }
}
