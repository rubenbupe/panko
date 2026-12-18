package com.panko.ui.search

import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.lazy.LazyRow
import androidx.compose.foundation.lazy.grid.GridCells
import androidx.compose.foundation.lazy.grid.GridItemSpan
import androidx.compose.foundation.lazy.grid.LazyGridScope
import androidx.compose.foundation.lazy.grid.LazyVerticalGrid
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Close
import androidx.compose.material.icons.outlined.Folder
import androidx.compose.material.icons.outlined.History
import androidx.compose.foundation.clickable
import androidx.compose.ui.draw.clip
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import androidx.compose.material.icons.outlined.FolderOff
import androidx.compose.material.icons.outlined.Restaurant
import androidx.compose.material.icons.outlined.Search
import androidx.compose.material3.ExperimentalMaterial3ExpressiveApi
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.InputChip
import androidx.compose.material3.InputChipDefaults
import androidx.compose.material3.LoadingIndicator
import androidx.compose.material3.LocalContentColor
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Scaffold
import androidx.compose.material3.SearchBarDefaults
import androidx.compose.material3.SnackbarHost
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.Stable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateListOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.input.key.Key
import androidx.compose.ui.input.key.KeyEventType
import androidx.compose.ui.input.key.key
import androidx.compose.ui.input.key.onPreviewKeyEvent
import androidx.compose.ui.input.key.type
import androidx.compose.ui.layout.layout
import androidx.compose.ui.platform.LocalFocusManager
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import com.panko.app.R
import com.panko.core.TextUtils
import com.panko.data.db.CollectionEntity
import com.panko.data.db.TagEntity
import com.panko.ui.components.EmptyState
import com.panko.ui.components.FolderChip
import com.panko.ui.components.RecipeActionsHost
import com.panko.ui.components.TagChip
import com.panko.ui.components.TagIcon
import com.panko.ui.components.rememberAppContainer
import com.panko.ui.components.rememberRecipeActions
import com.panko.ui.recipes.LibrarySectionTitle
import com.panko.ui.recipes.RecipeFilter
import com.panko.ui.recipes.RecipeSelection
import com.panko.ui.recipes.recipeResults
import com.panko.ui.recipes.recipeSubtitle
import com.panko.ui.recipes.searchText
import kotlinx.coroutines.flow.combine
import kotlinx.coroutines.flow.first

/**
 * State of the single, app-wide search (the Search tab). Entering the tab from the Recipes tab while a
 * folder or tag list is on screen starts the search with that folder/tag as a removable token; the
 * same scope again keeps what the user did with it, a different one replaces it. From other tabs the
 * search stays as it was. `panko://recipes/search?q=` fills in the text ([open]).
 */
@Stable
class SearchState {
    var text by mutableStateOf("")
    /** Folder / tag / "No folder" filters, combined with AND together with the text. */
    val tokens = mutableStateListOf<RecipeFilter>()
    /** Set to focus the field once the screen is on screen; the screen clears it. */
    var focusRequested by mutableStateOf(false)

    /** Folder or tag list currently shown in the Recipes tab (null on the library root / "All recipes"). */
    private var scope: RecipeFilter? = null
    /** Scope last put into the search automatically. */
    private var appliedScope: RecipeFilter? = null
    /** Set by [open] so entering the tab doesn't replace the search it was just given. */
    private var explicitOpen = false

    /** Called as the Recipes tab's screens become current (not when leaving them for another tab). */
    fun setScope(filter: RecipeFilter?) {
        scope = filter?.takeIf { it != RecipeFilter.All }
    }

    /**
     * Called when the Search tab becomes current. Returns true if the scope replaced the search (the
     * caller then shows the results rather than a pushed page).
     */
    fun didEnter(fromRecipes: Boolean): Boolean {
        focusRequested = true
        if (explicitOpen) { explicitOpen = false; return false }
        // Only the Recipes tab has a "current folder"; from other tabs the search stays as it was.
        if (!fromRecipes || scope == appliedScope) return false
        val s = scope
        if (s == null) {
            appliedScope?.let { tokens.remove(it) }
        } else {
            tokens.clear()
            tokens.add(s)
            text = ""
        }
        appliedScope = s
        return true
    }

    /**
     * Replaces the search with [text] (deep link / shortcut). [entering]: the caller is about to switch to
     * the Search tab from another one (so [didEnter] must keep this search).
     */
    fun open(text: String, entering: Boolean) {
        tokens.clear()
        this.text = text
        explicitOpen = entering
        focusRequested = true
    }

    /** Tapping the Search tab while it is current puts the cursor back in the field. */
    fun onTabTap(reselect: Boolean) {
        if (reselect) focusRequested = true
    }

    fun add(token: RecipeFilter) {
        if (token !in tokens) tokens.add(token)
        text = ""
    }
}

/** A past search (text and filter tokens), shown while the search is empty. */
data class RecentSearch(val text: String, val tokens: List<RecipeFilter>) {
    val id: String get() = tokens.joinToString(",") { it.key } + "|" + text
}

/** Recent searches kept in the device preferences (at most [MAX], most recent first, without duplicates). */
object RecentSearches {
    private const val MAX = 8

    fun decode(json: String): List<RecentSearch> = runCatching {
        kotlinx.serialization.json.Json.parseToJsonElement(json).jsonArray.mapNotNull { el ->
            val o = el.jsonObject
            val text = o["text"]?.jsonPrimitive?.content ?: return@mapNotNull null
            val tokens = o["tokens"]?.jsonArray.orEmpty().map { RecipeFilter.parse(it.jsonPrimitive.content) }.filter { it != RecipeFilter.All }
            RecentSearch(text, tokens)
        }
    }.getOrDefault(emptyList())

    fun encode(list: List<RecentSearch>): String = kotlinx.serialization.json.buildJsonArray {
        list.forEach { r ->
            add(kotlinx.serialization.json.buildJsonObject {
                put("text", kotlinx.serialization.json.JsonPrimitive(r.text))
                put("tokens", kotlinx.serialization.json.JsonArray(r.tokens.map { kotlinx.serialization.json.JsonPrimitive(it.key) }))
            })
        }
    }.toString()

    fun remember(prefs: com.panko.data.AppPreferences, text: String, tokens: List<RecipeFilter>) {
        val entry = RecentSearch(text.trim(), tokens)
        if (entry.text.isEmpty() && entry.tokens.isEmpty()) return
        val list = decode(prefs.recentSearches.value).filterNot { it.id == entry.id }
        prefs.recentSearches.set(encode((listOf(entry) + list).take(MAX)))
    }

    fun remove(prefs: com.panko.data.AppPreferences, entry: RecentSearch) {
        prefs.recentSearches.set(encode(decode(prefs.recentSearches.value).filterNot { it.id == entry.id }))
    }

    fun clear(prefs: com.panko.data.AppPreferences) = prefs.recentSearches.set("[]")
}

val LocalSearchState = staticCompositionLocalOf { SearchState() }

private data class SearchData(
    val recipes: List<com.panko.data.db.RecipeEntity>,
    val collections: List<CollectionEntity>,
    val tags: List<TagEntity>,
    val recent: List<com.panko.data.db.RecipeEntity>,
)

/**
 * Search tab: one field for the whole library (title and ingredients, the same matching as the
 * library lists) with folder/tag tokens as input chips. Empty search: recently viewed recipes.
 */
@OptIn(ExperimentalMaterial3ExpressiveApi::class)
@Composable
fun SearchScreen(
    onOpenRecipe: (String) -> Unit,
    onEditRecipe: (String) -> Unit,
    onCook: ((String) -> Unit)? = null,
    onHistory: ((String) -> Unit)? = null,
) {
    val state = LocalSearchState.current
    val container = rememberAppContainer()
    val snackbar = com.panko.ui.components.LocalAppSnackbar.current
    val data by remember {
        combine(
            container.recipes.observeRecipes(),
            container.recipes.observeCollections(),
            container.recipes.observeTags(),
            container.recipes.observeRecentlyViewed(12),
        ) { r, c, t, recent -> SearchData(r, c, t, recent) }
    }.collectAsStateWithLifecycle(initialValue = null)
    val prefs = container.preferences
    val recentJson by prefs.recentSearches.flow.collectAsStateWithLifecycle()
    val recentSearches = remember(recentJson) { RecentSearches.decode(recentJson) }
    val rememberSearch = { RecentSearches.remember(prefs, state.text, state.tokens.toList()) }
    // Opening a result remembers the search that found it (like iOS).
    val openResult: (String) -> Unit = { id -> rememberSearch(); onOpenRecipe(id) }
    val actions = rememberRecipeActions(snackbar, onEdit = onEditRecipe, onOpen = onOpenRecipe, onCook = onCook, onHistory = onHistory)
    val selection = remember { RecipeSelection() }

    val focus = remember { FocusRequester() }
    val keyboard = androidx.compose.ui.platform.LocalSoftwareKeyboardController.current
    val lifecycle = androidx.lifecycle.compose.LocalLifecycleOwner.current.lifecycle
    LaunchedEffect(state.focusRequested) {
        if (state.focusRequested) {
            // The field can only take focus once the tab transition is over (the destination is resumed
            // then); taking it earlier, the screen being left could still take the keyboard down.
            lifecycle.currentStateFlow.first { it.isAtLeast(androidx.lifecycle.Lifecycle.State.RESUMED) }
            kotlinx.coroutines.delay(50)
            runCatching { focus.requestFocus() }
            // the field may already have the focus with the keyboard dismissed
            keyboard?.show()
            state.focusRequested = false
        }
    }

    val d = data
    val recipes = d?.recipes.orEmpty()
    val collections = d?.collections.orEmpty()
    val tags = d?.tags.orEmpty()
    val liveFolders = remember(collections) { collections.map { it.id }.toSet() }
    val tagNames = remember(tags) { tags.associate { it.id to it.name } }

    // Tokens whose folder or tag no longer exists are dropped.
    LaunchedEffect(d) {
        if (d == null) return@LaunchedEffect
        state.tokens.removeAll { t ->
            (t is RecipeFilter.Folder && t.id !in liveFolders) || (t is RecipeFilter.Tag && tags.none { it.id == t.id })
        }
    }

    val normalized = remember(state.text) { TextUtils.normalize(state.text.trim()) }
    val searchIndex = remember(recipes) { recipes.associate { it.id to it.searchText() } }
    val tokens = state.tokens.toList()
    val results = remember(recipes, liveFolders, tokens, normalized) {
        recipes
            .filter { r -> tokens.all { it.matches(r, liveFolders) } }
            .filter { normalized.isEmpty() || searchIndex[it.id].orEmpty().contains(normalized) }
            .sortedBy { TextUtils.normalize(it.title) }
    }
    val emptySearch = normalized.isEmpty() && tokens.isEmpty()

    Scaffold(
        contentWindowInsets = WindowInsets(0, 0, 0, 0),
        snackbarHost = { SnackbarHost(snackbar) },
        topBar = {
            Box(Modifier.fillMaxWidth().statusBarsPadding().padding(start = 16.dp, end = 16.dp, top = 8.dp, bottom = 4.dp)) {
                TokenSearchField(state, collections, tags, Modifier.focusRequester(focus), onSearch = rememberSearch)
            }
        },
    ) { padding ->
        if (d == null) {
            Box(Modifier.fillMaxSize().padding(padding), contentAlignment = Alignment.Center) { LoadingIndicator() }
            return@Scaffold
        }
        LazyVerticalGrid(
            columns = GridCells.Fixed(1),
            modifier = Modifier.fillMaxSize().padding(padding),
            contentPadding = PaddingValues(start = 16.dp, end = 16.dp, top = 4.dp, bottom = 32.dp),
            verticalArrangement = Arrangement.spacedBy(2.dp),
        ) {
            if (emptySearch) {
                // Recent searches whose folders and tags still exist.
                val recent = recentSearches.filter { r ->
                    r.tokens.all { t -> (t !is RecipeFilter.Folder || t.id in liveFolders) && (t !is RecipeFilter.Tag || tags.any { it.id == t.id }) }
                }
                if (recent.isNotEmpty()) {
                    fullWidth("recent-searches-title") {
                        Row(verticalAlignment = Alignment.CenterVertically) {
                            Box(Modifier.weight(1f)) { LibrarySectionTitle(stringResource(R.string.search_recent_title)) }
                            androidx.compose.material3.TextButton(onClick = { RecentSearches.clear(prefs) }) {
                                Text(stringResource(R.string.search_recent_clear))
                            }
                        }
                    }
                    recent.forEachIndexed { i, entry ->
                        fullWidth("recent-search-" + entry.id) {
                            RecentSearchRow(
                                title = (entry.tokens.map { it.title(collections, tags) } + listOfNotNull(entry.text.takeIf { it.isNotEmpty() }?.let { "«$it»" })).joinToString(" · "),
                                shape = com.panko.ui.components.segmentedShape(i, recent.size),
                                onClick = {
                                    state.tokens.clear()
                                    state.tokens.addAll(entry.tokens)
                                    state.text = entry.text
                                },
                                onRemove = { RecentSearches.remove(prefs, entry) },
                            )
                        }
                    }
                }
                if (d.recent.isEmpty() && recent.isEmpty()) {
                    fullWidth("empty") {
                        EmptyState(
                            icon = Icons.Outlined.Search,
                            title = stringResource(R.string.search_empty_title),
                            message = stringResource(R.string.search_empty_message),
                        )
                    }
                } else if (d.recent.isNotEmpty()) {
                    fullWidth("recent-title") { LibrarySectionTitle(stringResource(R.string.library_recent_viewed)) }
                    recipeResults(d.recent, gridMode = false, selection, actions, onOpenRecipe, subtitle = { recipeSubtitle(it, tagNames) })
                }
                return@LazyVerticalGrid
            }

            // Folders and tags whose name matches the text: tap to add as a filter.
            if (normalized.isNotEmpty()) {
                val matchFolders = collections.filter { c ->
                    RecipeFilter.Folder(c.id) !in tokens && TextUtils.normalize(c.name).contains(normalized)
                }
                val matchTags = tags.filter { t ->
                    RecipeFilter.Tag(t.id) !in tokens && TextUtils.normalize(t.name).contains(normalized)
                }
                if (matchFolders.isNotEmpty() || matchTags.isNotEmpty()) fullWidth("shortcuts") {
                    LazyRow(
                        modifier = Modifier.bleed().padding(top = 8.dp),
                        contentPadding = PaddingValues(horizontal = 16.dp),
                        horizontalArrangement = Arrangement.spacedBy(8.dp),
                        verticalAlignment = Alignment.CenterVertically,
                    ) {
                        items(matchFolders, key = { "f" + it.id }) { c -> FolderChip(c.name, onClick = { state.add(RecipeFilter.Folder(c.id)) }) }
                        items(matchTags, key = { "t" + it.id }) { t -> TagChip(t, onClick = { state.add(RecipeFilter.Tag(t.id)) }) }
                    }
                }
            }

            fullWidth("results-title") { LibrarySectionTitle(stringResource(R.string.library_results_count, results.size)) }
            if (results.isEmpty()) {
                fullWidth("no-results") {
                    EmptyState(
                        icon = Icons.Outlined.Restaurant,
                        title = stringResource(R.string.library_no_results),
                        message = if (normalized.isNotEmpty()) stringResource(R.string.library_no_match_query, state.text.trim())
                        else stringResource(R.string.library_no_match_filters),
                    )
                }
            }
            recipeResults(results, gridMode = false, selection, actions, openResult, subtitle = { recipeSubtitle(it, tagNames) })
        }
    }
    RecipeActionsHost(actions)
}

/**
 * Search field styled like the M3 SearchBar input (56 dp pill, surfaceContainerHigh) that also holds the
 * filter tokens as input chips. ✕ on a chip (or Backspace in the empty field) removes it.
 */
@Composable
private fun TokenSearchField(
    state: SearchState,
    collections: List<CollectionEntity>,
    tags: List<TagEntity>,
    modifier: Modifier = Modifier,
    onSearch: () -> Unit = {},
) {
    val focusManager = LocalFocusManager.current
    val colors = MaterialTheme.colorScheme
    Surface(
        shape = SearchBarDefaults.inputFieldShape,
        color = colors.surfaceContainerHigh,
        modifier = Modifier.fillMaxWidth().heightIn(min = 56.dp),
    ) {
        Row(Modifier.padding(start = 16.dp, end = 4.dp), verticalAlignment = Alignment.CenterVertically) {
            Icon(Icons.Outlined.Search, contentDescription = null, tint = colors.onSurfaceVariant)
            Spacer(Modifier.width(12.dp))
            if (state.tokens.isNotEmpty()) {
                Row(
                    Modifier.widthIn(max = 220.dp).horizontalScroll(rememberScrollState()),
                    horizontalArrangement = Arrangement.spacedBy(6.dp),
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    state.tokens.toList().forEach { token -> TokenChip(token, collections, tags) { state.tokens.remove(token) } }
                }
                Spacer(Modifier.width(8.dp))
            }
            Box(Modifier.weight(1f).padding(vertical = 16.dp), contentAlignment = Alignment.CenterStart) {
                if (state.text.isEmpty()) {
                    Text(
                        stringResource(if (state.tokens.isEmpty()) R.string.library_search_placeholder else R.string.search_placeholder_scoped),
                        style = MaterialTheme.typography.bodyLarge,
                        color = colors.onSurfaceVariant,
                        maxLines = 1,
                        overflow = TextOverflow.Ellipsis,
                    )
                }
                BasicTextField(
                    value = state.text,
                    onValueChange = { state.text = it },
                    singleLine = true,
                    textStyle = MaterialTheme.typography.bodyLarge.copy(color = colors.onSurface),
                    cursorBrush = SolidColor(colors.primary),
                    keyboardOptions = KeyboardOptions(imeAction = ImeAction.Search),
                    keyboardActions = KeyboardActions(onSearch = { onSearch(); focusManager.clearFocus() }),
                    modifier = modifier
                        .fillMaxWidth()
                        .onPreviewKeyEvent { e ->
                            if (e.type == KeyEventType.KeyDown && e.key == Key.Backspace && state.text.isEmpty() && state.tokens.isNotEmpty()) {
                                state.tokens.removeAt(state.tokens.lastIndex)
                                true
                            } else false
                        },
                )
            }
            if (state.text.isNotEmpty()) {
                IconButton(onClick = { state.text = "" }) {
                    Icon(Icons.Default.Close, contentDescription = stringResource(R.string.library_clear_search), tint = colors.onSurfaceVariant)
                }
            } else {
                Spacer(Modifier.width(12.dp))
            }
        }
    }
}

@Composable
private fun TokenChip(token: RecipeFilter, collections: List<CollectionEntity>, tags: List<TagEntity>, onRemove: () -> Unit) {
    val name = token.title(collections, tags)
    val removeLabel = stringResource(R.string.search_remove_filter, name)
    InputChip(
        selected = false,
        onClick = onRemove,
        label = { Text(name, maxLines = 1, overflow = TextOverflow.Ellipsis, modifier = Modifier.widthIn(max = 140.dp)) },
        leadingIcon = {
            when (token) {
                is RecipeFilter.Tag -> TagIcon(tags.firstOrNull { it.id == token.id }?.color.orEmpty(), size = InputChipDefaults.IconSize)
                RecipeFilter.Unsorted -> Icon(Icons.Outlined.FolderOff, null, Modifier.size(InputChipDefaults.IconSize), tint = LocalContentColor.current)
                else -> Icon(Icons.Outlined.Folder, null, Modifier.size(InputChipDefaults.IconSize), tint = LocalContentColor.current)
            }
        },
        trailingIcon = { Icon(Icons.Default.Close, null, Modifier.size(InputChipDefaults.IconSize)) },
        modifier = Modifier.semantics { contentDescription = removeLabel },
    )
}

/** A recent search: clock icon, its tokens and text; ✕ removes it from the list. */
@Composable
private fun RecentSearchRow(title: String, shape: androidx.compose.ui.graphics.Shape, onClick: () -> Unit, onRemove: () -> Unit) {
    androidx.compose.material3.ListItem(
        headlineContent = { Text(title, maxLines = 1, overflow = TextOverflow.Ellipsis) },
        leadingContent = { Icon(Icons.Outlined.History, null, tint = MaterialTheme.colorScheme.onSurfaceVariant) },
        trailingContent = {
            IconButton(onClick = onRemove) {
                Icon(Icons.Default.Close, stringResource(R.string.search_recent_remove), tint = MaterialTheme.colorScheme.onSurfaceVariant)
            }
        },
        colors = androidx.compose.material3.ListItemDefaults.colors(containerColor = MaterialTheme.colorScheme.surfaceContainerHigh),
        modifier = Modifier.fillMaxWidth().clip(shape).clickable(onClick = onClick),
    )
}

private fun LazyGridScope.fullWidth(key: Any, content: @Composable () -> Unit) {
    item(key = key, span = { GridItemSpan(maxLineSpan) }) { content() }
}

/** Also takes the grid's 16 dp horizontal padding (rows that scroll edge to edge). */
private fun Modifier.bleed(): Modifier = layout { m, c ->
    val extra = 32.dp.roundToPx()
    val p = m.measure(c.copy(minWidth = c.maxWidth + extra, maxWidth = c.maxWidth + extra))
    layout(c.maxWidth, p.height) { p.place(-extra / 2, 0) }
}
