package com.panko.ui.components

import com.panko.app.R
import androidx.compose.ui.res.stringResource
import androidx.activity.compose.BackHandler
import androidx.compose.animation.AnimatedContent
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.animation.togetherWith
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.grid.GridCells
import androidx.compose.foundation.lazy.grid.GridItemSpan
import androidx.compose.foundation.lazy.grid.LazyGridScope
import androidx.compose.foundation.lazy.grid.LazyVerticalGrid
import androidx.compose.foundation.lazy.grid.items
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.ArrowBack
import androidx.compose.material.icons.filled.Close
import androidx.compose.material.icons.outlined.Restaurant
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.Text
import androidx.compose.material3.rememberModalBottomSheetState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.clip
import androidx.compose.ui.input.pointer.PointerEventPass
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.semantics.disabled
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.stateDescription
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import com.panko.core.TextUtils
import com.panko.data.db.RecipeEntity
import com.panko.ui.recipes.LibrarySearchField
import com.panko.ui.recipes.LibrarySectionTitle
import com.panko.ui.recipes.RecipeFilter
import com.panko.ui.recipes.searchText

/**
 * Recipe picker (plan, change recipe, cook several):
 * - Top level: search + grid of folders (same tiles as the Recipes tab: "All recipes",
 *   each folder and "No folder" if the preference is on and it has recipes) + tags as chips. Typing in
 *   the search box shows matches from the whole cookbook directly.
 * - Tapping a folder or tag navigates to its recipes in a card grid, with its own search box.
 * Tapping a recipe picks it ([onPick]); those in [excludeIds] are dimmed and can't be picked.
 * [header] allows adding custom controls (e.g. the day section).
 */
@Composable
fun RecipePickerContent(
    title: String,
    onCancel: () -> Unit,
    onPick: (RecipeEntity) -> Unit,
    modifier: Modifier = Modifier,
    excludeIds: Set<String> = emptySet(),
    header: (@Composable () -> Unit)? = null,
) {
    val container = rememberAppContainer()
    val recipes by remember { container.recipes.observeRecipes() }.collectAsStateWithLifecycle(initialValue = null)
    val folders by remember { container.recipes.observeCollections() }.collectAsStateWithLifecycle(initialValue = emptyList())
    val tags by remember { container.recipes.observeTags() }.collectAsStateWithLifecycle(initialValue = emptyList())
    val showUnsorted by container.preferences.showUnsorted.flow.collectAsStateWithLifecycle()

    var query by rememberSaveable { mutableStateOf("") }
    var subQuery by rememberSaveable { mutableStateOf("") }
    var browseKey by rememberSaveable { mutableStateOf<String?>(null) }
    val browse = browseKey?.let { RecipeFilter.parse(it) }
    BackHandler(enabled = browse != null) { browseKey = null; subQuery = "" }

    val all = recipes.orEmpty()
    val live = remember(folders) { folders.map { it.id }.toSet() }
    val sorted = remember(all) { all.sortedBy { TextUtils.normalize(it.title) } }
    val index = remember(all) { all.associate { it.id to it.searchText() } }
    fun matching(list: List<RecipeEntity>, q: String): List<RecipeEntity> {
        val n = TextUtils.normalize(q)
        return if (n.isEmpty()) list else list.filter { index[it.id].orEmpty().contains(n) }
    }

    Column(modifier.fillMaxWidth()) {
        Row(Modifier.fillMaxWidth().padding(horizontal = 8.dp), verticalAlignment = Alignment.CenterVertically) {
            if (browse != null) {
                IconButton(onClick = { browseKey = null; subQuery = "" }) { Icon(Icons.AutoMirrored.Filled.ArrowBack, stringResource(R.string.common_back)) }
            } else {
                IconButton(onClick = onCancel) { Icon(Icons.Filled.Close, stringResource(R.string.common_cancel)) }
            }
            Text(
                browse?.title(folders, tags) ?: title,
                style = MaterialTheme.typography.titleLarge,
                modifier = Modifier.weight(1f).padding(start = 4.dp),
                maxLines = 1,
                overflow = TextOverflow.Ellipsis,
            )
        }
        if (browse == null) header?.invoke()

        AnimatedContent(
            targetState = browseKey,
            transitionSpec = { fadeIn() togetherWith fadeOut() },
            label = "picker-level",
            modifier = Modifier.weight(1f, fill = false),
        ) { key ->
            val level = key?.let { RecipeFilter.parse(it) }
            if (level == null) {
                Column {
                    LibrarySearchField(
                        query, { query = it }, stringResource(R.string.picker_search_all),
                        Modifier.padding(horizontal = 16.dp, vertical = 8.dp),
                    )
                    val allRecipesLabel = stringResource(R.string.term_all_recipes)
                    val noFolderLabel = stringResource(R.string.term_no_folder)
                    PickerGrid {
                        if (recipes != null && all.isEmpty()) {
                            full("empty") {
                                EmptyState(Icons.Outlined.Restaurant, stringResource(R.string.picker_empty_title), stringResource(R.string.picker_empty_message))
                            }
                        } else if (query.isNotBlank()) {
                            val hits = matching(sorted, query)
                            if (hits.isEmpty()) {
                                full("none") { EmptyState(Icons.Outlined.Restaurant, stringResource(R.string.picker_no_results), stringResource(R.string.picker_no_match, query)) }
                            }
                            pickerCards(hits, excludeIds, onPick)
                        } else if (recipes != null) {
                            val tiles = buildList {
                                add(PickerFolder(RecipeFilter.All, allRecipesLabel, all))
                                folders.forEach { f -> add(PickerFolder(RecipeFilter.Folder(f.id), f.name, all.filter { f.id in it.collectionIds })) }
                                if (showUnsorted) {
                                    val unsorted = all.filter { r -> r.collectionIds.none { it in live } }
                                    if (unsorted.isNotEmpty()) add(PickerFolder(RecipeFilter.Unsorted, noFolderLabel, unsorted, grey = true))
                                }
                            }
                            full("folders-title") { LibrarySectionTitle(stringResource(R.string.term_folders)) }
                            full("folders") { PickerFolderGrid(tiles) { browseKey = it.key } }
                            if (tags.isNotEmpty()) {
                                full("tags-title") { LibrarySectionTitle(stringResource(R.string.term_tags)) }
                                full("tags") { PickerTags(tags) { browseKey = RecipeFilter.Tag(it).key } }
                            }
                        }
                    }
                }
            } else {
                val inLevel = remember(sorted, level, live) { sorted.filter { level.matches(it, live) } }
                Column {
                    LibrarySearchField(
                        subQuery, { subQuery = it }, stringResource(R.string.picker_search_in, level.title(folders, tags)),
                        Modifier.padding(horizontal = 16.dp, vertical = 8.dp),
                    )
                    val hits = matching(inLevel, subQuery)
                    PickerGrid {
                        if (hits.isEmpty()) {
                            full("none") {
                                EmptyState(
                                    Icons.Outlined.Restaurant,
                                    if (inLevel.isEmpty()) stringResource(R.string.picker_level_empty_title) else stringResource(R.string.picker_no_results),
                                    if (inLevel.isEmpty()) stringResource(R.string.picker_level_empty_message) else stringResource(R.string.picker_no_match, subQuery),
                                )
                            }
                        }
                        pickerCards(hits, excludeIds, onPick)
                    }
                }
            }
        }
    }
}

private data class PickerFolder(val filter: RecipeFilter, val name: String, val recipes: List<RecipeEntity>, val grey: Boolean = false)

@Composable
private fun PickerGrid(content: LazyGridScope.() -> Unit) {
    LazyVerticalGrid(
        columns = GridCells.Adaptive(160.dp),
        modifier = Modifier.fillMaxWidth().imePadding(),
        contentPadding = PaddingValues(start = 16.dp, end = 16.dp, top = 4.dp, bottom = 24.dp),
        horizontalArrangement = Arrangement.spacedBy(12.dp),
        verticalArrangement = Arrangement.spacedBy(12.dp),
        content = content,
    )
}

private fun LazyGridScope.full(key: Any, content: @Composable () -> Unit) {
    item(key = key, span = { GridItemSpan(maxLineSpan) }) { content() }
}

/** Recipe cards; excluded ones dimmed and unresponsive to taps. */
private fun LazyGridScope.pickerCards(list: List<RecipeEntity>, excludeIds: Set<String>, onPick: (RecipeEntity) -> Unit) {
    items(list, key = { it.id }) { r ->
        val excluded = r.id in excludeIds
        val alreadyPicked = stringResource(R.string.picker_already_picked)
        Box(
            if (!excluded) Modifier else Modifier
                .alpha(0.38f)
                .semantics { disabled(); stateDescription = alreadyPicked }
                .pointerInput(Unit) {
                    awaitPointerEventScope {
                        while (true) awaitPointerEvent(PointerEventPass.Initial).changes.forEach { it.consume() }
                    }
                },
        ) {
            // The library's card (photo, aura or the chosen design), as in every recipe grid.
            val style = libraryCardStyle()
            if (style == LibraryCardStyle.Photo) {
                RecipeOverlayCard(r, onClick = { if (!excluded) onPick(r) }, height = 150.dp)
            } else {
                Box(Modifier.padding(top = if (style == LibraryCardStyle.Aura) CutoutOverflow else 0.dp)) {
                    LibraryGridCard(r, onClick = { if (!excluded) onPick(r) }, onLongClick = null, selected = null, sharedOrigin = null, style = style)
                }
            }
        }
    }
}

/** Same tile grid (FolderTile) as the Recipes tab: 3 columns on phones, more on wide screens. */
@Composable
private fun PickerFolderGrid(tiles: List<PickerFolder>, onOpen: (RecipeFilter) -> Unit) {
    BoxWithConstraints(Modifier.fillMaxWidth()) {
        val columns = maxOf(3, (maxWidth / 120.dp).toInt())
        Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
            tiles.chunked(columns).forEach { row ->
                Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    row.forEach { f ->
                        FolderTile(f.name, f.recipes, onClick = { onOpen(f.filter) }, modifier = Modifier.weight(1f), grey = f.grey)
                    }
                    repeat(columns - row.size) { Spacer(Modifier.weight(1f)) }
                }
            }
        }
    }
}

@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun PickerTags(tags: List<com.panko.data.db.TagEntity>, onOpen: (String) -> Unit) {
    FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
        tags.forEach { t ->
            TagChip(t, onClick = { onOpen(t.id) })
        }
    }
}

/** The picker as a near-full-screen modal sheet. */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun RecipePickerSheet(
    title: String,
    onDismiss: () -> Unit,
    onPick: (RecipeEntity) -> Unit,
    excludeIds: Set<String> = emptySet(),
    header: (@Composable () -> Unit)? = null,
) {
    ModalBottomSheet(
        onDismissRequest = onDismiss,
        sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true),
    ) {
        Box(Modifier.fillMaxHeight(0.92f)) {
            RecipePickerContent(title, onDismiss, onPick, Modifier.fillMaxSize(), excludeIds, header)
        }
    }
}
