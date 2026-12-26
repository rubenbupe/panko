package com.panko.ui.recipes

import androidx.activity.compose.BackHandler
import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.slideInVertically
import androidx.compose.animation.slideOutVertically
import androidx.compose.foundation.ExperimentalFoundationApi
import androidx.compose.foundation.background
import androidx.compose.foundation.combinedClickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.FlowRow
import com.panko.ui.components.FolderTile
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.lazy.grid.GridCells
import androidx.compose.foundation.lazy.grid.GridItemSpan
import androidx.compose.foundation.lazy.grid.LazyGridScope
import androidx.compose.foundation.lazy.grid.LazyVerticalGrid
import androidx.compose.foundation.lazy.grid.rememberLazyGridState
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Add
import androidx.compose.material.icons.filled.Close
import androidx.compose.material.icons.outlined.CreateNewFolder
import androidx.compose.material.icons.outlined.Delete
import androidx.compose.material.icons.outlined.DriveFileRenameOutline
import androidx.compose.material.icons.outlined.Edit
import androidx.compose.material.icons.outlined.Folder
import androidx.compose.material.icons.outlined.FolderOpen
import androidx.compose.material.icons.outlined.Restaurant
import androidx.compose.material.icons.outlined.Settings
import androidx.compose.material.icons.outlined.Tune
import androidx.compose.material3.AssistChip
import androidx.compose.material3.AssistChipDefaults
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.ExperimentalMaterial3ExpressiveApi
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.LoadingIndicator
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Scaffold
import androidx.compose.material3.SnackbarHost
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.TopAppBar
import androidx.compose.material3.LargeFlexibleTopAppBar
import androidx.compose.material3.TopAppBarDefaults
import androidx.compose.ui.input.nestedscroll.nestedScroll
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.layout.layout
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.res.pluralStringResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.unit.dp
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.material3.LocalMinimumInteractiveComponentSize
import com.panko.app.R
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import com.panko.data.AppPreferences
import com.panko.data.LibraryLayout
import com.panko.data.LibrarySort
import com.panko.data.db.CollectionEntity
import com.panko.data.db.RecipeEntity
import com.panko.data.db.TagEntity
import com.panko.ui.components.ConfirmDeleteDialog
import com.panko.ui.components.EmptyState
import com.panko.ui.components.CutoutAiOfferNotice
import com.panko.ui.components.CutoutBatchDialog
import com.panko.ui.components.cutoutAiOfferCount
import com.panko.ui.components.NameDialog
import com.panko.ui.components.PankoMenu
import com.panko.ui.components.RecipeActionsHost
import com.panko.ui.components.RecipeImage
import com.panko.ui.components.TagChip
import com.panko.ui.components.TagEditorDialog
import com.panko.ui.components.rememberAppContainer
import com.panko.ui.components.rememberRecipeActions
import kotlinx.coroutines.flow.combine
import kotlinx.coroutines.launch

private data class LibraryData(
    val recipes: List<RecipeEntity>,
    val collections: List<CollectionEntity>,
    val tags: List<TagEntity>,
    val recent: List<RecipeEntity>,
)

/** Carousel folder: id null = "No folder". */
private data class FolderCard(val id: String?, val name: String, val recipes: List<RecipeEntity>)

/**
 * Root of the Recipes tab ("cookbook"): large top bar (options and Settings), folder grid, tags, recently viewed and every recipe as cards.
 * Searching lives in the Search tab. Extended "New" FAB.
 */
@OptIn(ExperimentalMaterial3Api::class, ExperimentalFoundationApi::class, ExperimentalMaterial3ExpressiveApi::class)
@Composable
fun CollectionsScreen(
    onOpenFilter: (RecipeFilter) -> Unit,
    onOpenRecipe: (String) -> Unit,
    onEditRecipe: (String) -> Unit,
    onOpenDiscover: () -> Unit = {},
    /** Settings gear in the top bar. */
    onOpenSettings: () -> Unit = {},
    onCook: ((String) -> Unit)? = null,
    onHistory: ((String) -> Unit)? = null,
) {
    val container = rememberAppContainer()
    val scope = rememberCoroutineScope()
    val snackbar = com.panko.ui.components.LocalAppSnackbar.current
    val prefs = container.preferences
    val layout by prefs.layout.collectAsStateWithLifecycle()
    val sort by prefs.sort.collectAsStateWithLifecycle()
    val data by remember {
        combine(
            container.recipes.observeRecipes(),
            container.recipes.observeCollections(),
            container.recipes.observeTags(),
            container.recipes.observeRecentlyViewed(12),
        ) { r, c, t, recent -> LibraryData(r, c, t, recent) }
    }.collectAsStateWithLifecycle(initialValue = null)
    val cookedIds by container.cookSession.recentlyCooked.collectAsStateWithLifecycle()
    val actions = rememberRecipeActions(snackbar, onEdit = onEditRecipe, onOpen = onOpenRecipe, onCook = onCook, onHistory = onHistory)
    val showUnsorted by prefs.showUnsorted.flow.collectAsStateWithLifecycle()

    val selection = remember { RecipeSelection() }
    var optionsOpen by remember { mutableStateOf(false) }
    var newFolder by remember { mutableStateOf(false) }
    var newTag by remember { mutableStateOf(false) }
    var renaming by remember { mutableStateOf<CollectionEntity?>(null) }
    var deletingFolder by remember { mutableStateOf<CollectionEntity?>(null) }
    var editingTag by remember { mutableStateOf<TagEntity?>(null) }
    var deletingTag by remember { mutableStateOf<TagEntity?>(null) }
    var cutoutBatch by remember { mutableStateOf<com.panko.ui.components.CutoutBatchRequest?>(null) }

    BackHandler(enabled = selection.active) { selection.end() }

    val gridState = rememberLazyGridState()
    val d = data
    val recipes = d?.recipes.orEmpty()
    val collections = d?.collections.orEmpty()
    val tags = d?.tags.orEmpty()
    val liveFolders = remember(collections) { collections.map { it.id }.toSet() }
    val tagNames = remember(tags) { tags.associate { it.id to it.name } }
    // No filters here: the folders and tags below are the way in (and the Search tab)
    val visible = remember(recipes, sort) { recipes.sortedFor(sort) }
    val noFolderLabel = stringResource(R.string.term_no_folder)
    val recentCookedLabel = stringResource(R.string.library_recent_cooked)
    val recentViewedLabel = stringResource(R.string.library_recent_viewed)
    val editTagLabel = stringResource(R.string.library_tag_edit)
    val deleteTagLabel = stringResource(R.string.library_tag_delete)
    val folders = remember(recipes, collections, showUnsorted, noFolderLabel) {
        val byFolder = HashMap<String, MutableList<RecipeEntity>>()
        recipes.forEach { r -> r.collectionIds.forEach { id -> if (id in liveFolders) byFolder.getOrPut(id) { mutableListOf() }.add(r) } }
        buildList {
            collections.forEach { c -> add(FolderCard(c.id, c.name, byFolder[c.id].orEmpty())) }
            if (showUnsorted) {
                val unsorted = recipes.filter { r -> r.collectionIds.none { it in liveFolders } }
                if (unsorted.isNotEmpty() || collections.isEmpty()) add(FolderCard(null, noFolderLabel, unsorted))
            }
        }
    }

    val scrollBehavior = TopAppBarDefaults.exitUntilCollapsedScrollBehavior()
    Scaffold(
        modifier = Modifier.nestedScroll(scrollBehavior.nestedScrollConnection),
        contentWindowInsets = WindowInsets(0, 0, 0, 0),
        snackbarHost = { SnackbarHost(snackbar) },
        floatingActionButton = {
            if (!selection.active) AddRecipeFab(
                expanded = !gridState.lastScrolledForward,
                label = stringResource(R.string.library_new_fab),
                onNewFolder = { newFolder = true },
                onNewTag = { newTag = true },
            )
        },
        topBar = {
            if (selection.active) {
                TopAppBar(
                    title = { Text(if (selection.ids.isEmpty()) stringResource(R.string.library_select_recipes) else pluralStringResource(R.plurals.library_selected_count, selection.ids.size, selection.ids.size)) },
                    navigationIcon = { IconButton(onClick = { selection.end() }) { Icon(Icons.Default.Close, stringResource(R.string.library_end_selection)) } },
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
                    title = { Text(stringResource(R.string.term_recipes)) },
                    actions = {
                        Box {
                            IconButton(onClick = { optionsOpen = true }) { Icon(Icons.Outlined.Tune, stringResource(R.string.library_sort_options)) }
                            LibraryOptionsMenu(
                                expanded = optionsOpen,
                                onDismiss = { optionsOpen = false },
                                sort = sort,
                                layout = layout,
                                onSort = { by ->
                                    val asc = if (sort.by == by) !sort.ascending else by == LibrarySort.NAME
                                    prefs.setSort(AppPreferences.Sort(by, asc))
                                },
                                onLayout = prefs::setLayout,
                                onSelect = { selection.active = true },
                                onDiscover = onOpenDiscover,
                                onRandom = if (recipes.isNotEmpty()) ({ onOpenRecipe(recipes.random().id) }) else null,
                            )
                        }
                        IconButton(onClick = onOpenSettings) { Icon(Icons.Outlined.Settings, stringResource(R.string.term_settings)) }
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
                    onDelete = { actions.delete(recipes.filter { it.id in selection.ids }) { selection.end() } },
                    onTransferred = { selection.end() },
                )
            }
        },
    ) { padding ->
        if (d == null) {
            Box(Modifier.fillMaxSize().padding(padding), contentAlignment = Alignment.Center) { LoadingIndicator() }
            return@Scaffold
        }
        val cutoutOffer = cutoutAiOfferCount()
        // Recipes always as cards on this screen (the List/Grid preference applies to filtered lists).
        val gridMode = true
        LazyVerticalGrid(
            state = gridState,
            columns = if (gridMode) GridCells.Adaptive(165.dp) else GridCells.Fixed(1),
            modifier = Modifier.fillMaxSize().padding(padding),
            contentPadding = PaddingValues(start = 16.dp, end = 16.dp, top = 8.dp, bottom = 112.dp),
            horizontalArrangement = Arrangement.spacedBy(12.dp),
            verticalArrangement = Arrangement.spacedBy(if (gridMode) 12.dp else 2.dp),
        ) {
            if (recipes.isEmpty()) {
                fullWidth(key = "empty") {
                    EmptyState(
                        icon = Icons.Outlined.Restaurant,
                        title = stringResource(R.string.library_empty_title),
                        message = stringResource(R.string.library_empty_message),
                        action = { TextButton(onClick = onOpenDiscover) { Text(stringResource(R.string.library_discover_recipes)) } },
                    )
                }
            }

            if (cutoutOffer > 0) fullWidth(key = "cutout-ai-offer") { CutoutAiOfferNotice(cutoutOffer, onOpen = { cutoutBatch = it }) }

            if (recipes.isNotEmpty()) {
                // Recently cooked (local history) or, if none, recently viewed: horizontal row of cards.
                val byId = recipes.associateBy { it.id }
                val cooked = cookedIds.mapNotNull { byId[it] }
                val recentTitle = if (cooked.isNotEmpty()) recentCookedLabel else recentViewedLabel
                val recentList = cooked.ifEmpty { d.recent }
                if (recentList.isNotEmpty()) {
                    fullWidth(key = "recent-title") { LibrarySectionTitle(recentTitle) }
                    fullWidth(key = "recent") { Box(Modifier.bleed()) { RecentRow(recentList, actions, onOpenRecipe) } }
                }
                fullWidth(key = "folders-title") {
                    LibrarySectionTitle(stringResource(R.string.term_folders), trailing = {
                        IconButton(onClick = { newFolder = true }) { Icon(Icons.Outlined.CreateNewFolder, stringResource(R.string.folders_new)) }
                    })
                }
                fullWidth(key = "folders") {
                    FolderGrid(
                        folders,
                        onOpen = { f -> onOpenFilter(f.id?.let { RecipeFilter.Folder(it) } ?: RecipeFilter.Unsorted) },
                        onRename = { f -> collections.firstOrNull { it.id == f.id }?.let { renaming = it } },
                        onDelete = { f -> collections.firstOrNull { it.id == f.id }?.let { deletingFolder = it } },
                        onNewFolder = { newFolder = true },
                    )
                }
                if (tags.isNotEmpty()) {
                    fullWidth(key = "tags-title") { LibrarySectionTitle(stringResource(R.string.term_tags)) }
                    fullWidth(key = "tags") {
                        FlowRow(
                            horizontalArrangement = Arrangement.spacedBy(8.dp),
                            verticalArrangement = Arrangement.spacedBy(8.dp),
                        ) {
                            tags.forEach { t ->
                                var menu by remember { mutableStateOf(false) }
                                Box {
                                    TagChip(t, onClick = { onOpenFilter(RecipeFilter.Tag(t.id)) }, onLongClick = { menu = true })
                                    PankoMenu(menu, { menu = false }) {
                                        group { item(editTagLabel, Icons.Outlined.Edit) { menu = false; editingTag = t } }
                                        group { destructiveItem(deleteTagLabel, Icons.Outlined.Delete) { menu = false; deletingTag = t } }
                                    }
                                }
                            }
                            // Same 32dp box as the tag chips; the default 48dp touch target pushed it down.
                            CompositionLocalProvider(LocalMinimumInteractiveComponentSize provides 0.dp) {
                                AssistChip(
                                    onClick = { newTag = true },
                                    label = { Text(stringResource(R.string.library_tag_new)) },
                                    leadingIcon = { Icon(Icons.Default.Add, null, Modifier.size(AssistChipDefaults.IconSize)) },
                                )
                            }
                        }
                    }
                }
            }

            if (recipes.isNotEmpty()) {
                fullWidth(key = "list-title") {
                    LibrarySectionTitle(
                        stringResource(R.string.library_all_count, visible.size),
                    )
                }
                recipeResults(visible, gridMode, selection, actions, onOpenRecipe, subtitle = { recipeSubtitle(it, tagNames) }, cutoutCards = true)
            }
        }
    }

    RecipeActionsHost(actions)
    if (newFolder) {
        NameDialog(stringResource(R.string.folders_new), "", stringResource(R.string.common_create), { newFolder = false }, { name ->
            newFolder = false
            scope.launch { container.recipes.createCollection(name) }
        })
    }
    renaming?.let { c ->
        NameDialog(stringResource(R.string.folders_rename), c.name, stringResource(R.string.common_save), { renaming = null }, { name ->
            renaming = null
            scope.launch { container.recipes.renameCollection(c.id, name) }
        })
    }
    deletingFolder?.let { c ->
        ConfirmDeleteDialog(
            stringResource(R.string.folders_delete_confirm_title, c.name),
            stringResource(R.string.folders_delete_confirm_message),
            onDismiss = { deletingFolder = null },
            onConfirm = {
                deletingFolder = null
                scope.launch { container.recipes.deleteCollection(c.id) }
            },
        )
    }
    if (newTag) {
        TagEditorDialog(stringResource(R.string.library_tag_new), confirmLabel = stringResource(R.string.common_create), onDismiss = { newTag = false }, onConfirm = { name, color ->
            newTag = false
            scope.launch { container.recipes.createTag(name, color) }
        })
    }
    editingTag?.let { t ->
        TagEditorDialog(stringResource(R.string.library_tag_edit), t.name, t.color, stringResource(R.string.common_save), { editingTag = null }, { name, color ->
            editingTag = null
            scope.launch { container.recipes.updateTag(t.id, name, color) }
        })
    }
    deletingTag?.let { t ->
        ConfirmDeleteDialog(
            stringResource(R.string.library_tag_delete_confirm_title, t.name),
            stringResource(R.string.library_tag_delete_confirm_message),
            onDismiss = { deletingTag = null },
            onConfirm = {
                deletingTag = null
                scope.launch { container.recipes.deleteTag(t.id) }
            },
        )
    }
    CutoutBatchDialog(cutoutBatch) { cutoutBatch = null }
}

private fun LazyGridScope.fullWidth(key: Any? = null, content: @Composable () -> Unit) {
    item(key = key, span = { GridItemSpan(maxLineSpan) }) { content() }
}

/** Also takes the grid's 16 dp horizontal padding (rows that scroll edge to edge). */
private fun Modifier.bleed(): Modifier = layout { m, c ->
    val extra = 32.dp.roundToPx()
    val p = m.measure(c.copy(minWidth = c.maxWidth + extra, maxWidth = c.maxWidth + extra))
    layout(c.maxWidth, p.height) { p.place(-extra / 2, 0) }
}

/**
 * Folders as a grid of tiles with a preview of their photos (FolderTile): 3 columns on phones, more on
 * wide screens. Long press: rename / delete.
 */
@OptIn(ExperimentalFoundationApi::class)
@Composable
private fun FolderGrid(
    folders: List<FolderCard>,
    onOpen: (FolderCard) -> Unit,
    onRename: (FolderCard) -> Unit,
    onDelete: (FolderCard) -> Unit,
    onNewFolder: () -> Unit,
) {
    if (folders.isEmpty()) {
        Surface(
            onClick = onNewFolder,
            shape = MaterialTheme.shapes.extraLarge,
            color = MaterialTheme.colorScheme.surfaceContainer,
            modifier = Modifier.fillMaxWidth().height(96.dp),
        ) {
            Row(Modifier.padding(horizontal = 24.dp), verticalAlignment = Alignment.CenterVertically) {
                Icon(Icons.Outlined.CreateNewFolder, null, tint = MaterialTheme.colorScheme.primary)
                Spacer(Modifier.size(16.dp))
                Column {
                    Text(stringResource(R.string.folders_empty_title), style = MaterialTheme.typography.titleMedium)
                    Text(
                        stringResource(R.string.folders_empty_message),
                        style = MaterialTheme.typography.bodyMedium,
                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                    )
                }
            }
        }
        return
    }
    val renameLabel = stringResource(R.string.common_rename)
    val deleteFolderLabel = stringResource(R.string.folders_delete)
    androidx.compose.foundation.layout.BoxWithConstraints(Modifier.fillMaxWidth()) {
        val columns = maxOf(3, (maxWidth / 120.dp).toInt())
        Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
            folders.chunked(columns).forEach { row ->
                Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    row.forEach { f ->
                        var menu by remember { mutableStateOf(false) }
                        Box(Modifier.weight(1f)) {
                            FolderTile(
                                name = f.name,
                                recipes = f.recipes,
                                onClick = { onOpen(f) },
                                grey = f.id == null,
                                onLongClick = if (f.id != null) ({ menu = true }) else null,
                            )
                            if (f.id != null) {
                                PankoMenu(menu, { menu = false }) {
                                    group { item(renameLabel, Icons.Outlined.DriveFileRenameOutline) { menu = false; onRename(f) } }
                                    group { destructiveItem(deleteFolderLabel, Icons.Outlined.Delete) { menu = false; onDelete(f) } }
                                }
                            }
                        }
                    }
                    repeat(columns - row.size) { Spacer(Modifier.weight(1f)) }
                }
            }
        }
    }
}
