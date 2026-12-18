package com.panko.ui.discover

import androidx.compose.ui.semantics.semantics
import androidx.compose.foundation.shape.RoundedCornerShape
import com.panko.app.R
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.res.pluralStringResource
import androidx.compose.foundation.ExperimentalFoundationApi
import androidx.compose.foundation.background
import androidx.compose.foundation.combinedClickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.grid.GridCells
import androidx.compose.foundation.lazy.grid.GridItemSpan
import androidx.compose.foundation.lazy.grid.LazyVerticalGrid
import androidx.compose.foundation.lazy.grid.items
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.ArrowBack
import androidx.compose.material.icons.filled.Add
import androidx.compose.material.icons.outlined.Refresh
import androidx.compose.material.icons.outlined.RssFeed
import androidx.compose.material.icons.outlined.Settings
import androidx.compose.material.icons.outlined.Visibility
import androidx.compose.material.icons.outlined.VisibilityOff
import androidx.compose.material.icons.outlined.ViewDay
import androidx.compose.material3.Icon
import androidx.compose.material3.ExperimentalMaterial3ExpressiveApi
import androidx.compose.material3.LargeFlexibleTopAppBar
import androidx.compose.material3.LoadingIndicator
import androidx.compose.material3.pulltorefresh.PullToRefreshDefaults
import androidx.compose.material3.pulltorefresh.rememberPullToRefreshState
import androidx.compose.material.icons.filled.MoreVert
import androidx.compose.material.icons.outlined.People
import androidx.compose.material.icons.outlined.Schedule
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.ui.graphics.vector.ImageVector
import com.panko.core.TextUtils
import com.panko.ui.theme.PankoTints
import androidx.compose.material3.IconButton
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Scaffold
import androidx.compose.material3.SnackbarHost
import androidx.compose.material3.SnackbarHostState
import androidx.compose.material3.SnackbarResult
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TopAppBarDefaults
import androidx.compose.material3.pulltorefresh.PullToRefreshBox
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.input.nestedscroll.nestedScroll
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import coil3.compose.AsyncImage
import com.panko.core.RelativeTime
import com.panko.core.DiscoverClassifier
import com.panko.data.DiscoverRecipe
import com.panko.ui.components.EmptyState
import com.panko.ui.components.PankoMenu
import com.panko.ui.components.PhotoCaption
import com.panko.ui.components.ProgressiveBlurMedia
import com.panko.ui.components.captionShadow
import androidx.compose.ui.graphics.Shadow
import com.panko.ui.components.RecipeArtwork
import com.panko.ui.components.rememberAppContainer
import com.panko.ui.theme.TagColors
import kotlinx.coroutines.launch

/** Discover: posts from your recipe blogs in an adaptive grid. */
@OptIn(ExperimentalMaterial3Api::class, ExperimentalMaterial3ExpressiveApi::class)
@Composable
fun DiscoverScreen(
    onOpenPost: (url: String, title: String) -> Unit,
    onManageFeeds: () -> Unit,
    onOpenRecipe: (String) -> Unit = {},
    onBack: (() -> Unit)? = null,
) {
    val container = rememberAppContainer()
    val context = androidx.compose.ui.platform.LocalResources.current
    val scope = rememberCoroutineScope()
    val snackbar = com.panko.ui.components.LocalAppSnackbar.current
    val feeds by remember { container.feeds.observeFeeds() }.collectAsStateWithLifecycle(initialValue = null)
    val recipes by container.discover.recipes.collectAsStateWithLifecycle()
    val pending by container.discover.pending.collectAsStateWithLifecycle()
    val refreshing by container.discover.refreshing.collectAsStateWithLifecycle()
    val refreshedAt by container.discover.refreshedAt.collectAsStateWithLifecycle()
    // Without an account: local hidden ids. With an account: synced feedItemState records (AR §10).
    val accountState by container.account.state.collectAsStateWithLifecycle()
    val signedIn = accountState.signedIn
    val localHidden by container.preferences.hiddenPosts.flow.collectAsStateWithLifecycle()
    val itemStates by remember { container.syncEngine.observeFeedItemStates() }.collectAsStateWithLifecycle(initialValue = emptyMap())
    val hidden: Set<String> = if (signedIn) itemStates.filterValues { it.hidden }.keys else localHidden

    fun setHidden(ids: Collection<String>, value: Boolean) {
        if (signedIn) {
            scope.launch { ids.forEach { container.syncEngine.setFeedItemState(it, hidden = value) } }
        } else if (value) {
            ids.forEach { container.preferences.hidePost(it) }
        } else {
            container.preferences.hiddenPosts.set(container.preferences.hiddenPosts.value - ids.toSet())
        }
    }
    val feedMode by container.preferences.discoverFeedMode.flow.collectAsStateWithLifecycle()
    var adding by remember { mutableStateOf(false) }
    var menu by remember { mutableStateOf(false) }

    fun hide(r: DiscoverRecipe) {
        setHidden(listOf(r.post.id), true)
        scope.launch {
            val res = snackbar.showSnackbar(context.getString(R.string.discover_recipe_hidden), actionLabel = context.getString(R.string.common_undo))
            if (res == SnackbarResult.ActionPerformed) setHidden(listOf(r.post.id), false)
        }
    }

    fun preview(r: DiscoverRecipe) {
        if (signedIn) scope.launch { container.syncEngine.setFeedItemState(r.post.id, read = true) }
        r.post.link?.let { onOpenPost(it, r.post.feedTitle) }
    }

    fun refresh() {
        val list = feeds ?: return
        scope.launch {
            val error = container.discover.refresh(list)
            if (error != null) snackbar.showSnackbar(error)
        }
    }

    // Cache on entry; refreshes if the feeds change or if the cache is older than 30 min.
    LaunchedEffect(feeds) {
        val list = feeds ?: return@LaunchedEffect
        container.discover.loadCache()
        container.discover.prune(list.map { it.id }.toSet())
        val cachedFeeds = container.discover.posts.value.map { it.feedId }.toSet()
        val stale = System.currentTimeMillis() - container.discover.refreshedAt.value > 30 * 60_000
        if (list.isNotEmpty() && (stale || list.any { it.id !in cachedFeeds })) {
            container.discover.refresh(list)?.let { snackbar.showSnackbar(it) }
        }
    }

    val visible = remember(feeds, recipes, hidden) {
        val liveIds = feeds.orEmpty().map { it.id }.toSet()
        recipes.filter { it.post.feedId in liveIds && it.post.id !in hidden }
    }
    val scrollBehavior = TopAppBarDefaults.exitUntilCollapsedScrollBehavior()
    val pullState = rememberPullToRefreshState()

    if (adding) {
        AddFeedDialog(
            existing = feeds.orEmpty(),
            onDismiss = { adding = false },
            onAdded = { name ->
                adding = false
                scope.launch { snackbar.showSnackbar(context.getString(R.string.discover_feed_added, name)) }
            },
        )
    }

    // Vertical feed (default) when there are recipes; otherwise the grid shows the empty states.
    if (feedMode && !feeds.isNullOrEmpty() && visible.isNotEmpty()) {
        DiscoverFeed(
            recipes = visible,
            searching = refreshing || pending > 0,
            pending = pending,
            hiddenCount = hidden.size,
            onRefresh = { refresh() },
            onPreview = { r -> preview(r) },
            onOpenSaved = onOpenRecipe,
            onHide = { hide(it) },
            onShowHidden = { setHidden(hidden, false) },
            onShowGrid = { container.preferences.discoverFeedMode.set(false) },
            onAddFeed = { adding = true },
            onManageFeeds = onManageFeeds,
            onBack = onBack,
        )
        return
    }

    Scaffold(
        modifier = Modifier.nestedScroll(scrollBehavior.nestedScrollConnection),
        contentWindowInsets = WindowInsets(0, 0, 0, 0),
        snackbarHost = { SnackbarHost(snackbar) },
        topBar = {
            LargeFlexibleTopAppBar(
                title = { Text(stringResource(R.string.term_discover)) },
                navigationIcon = {
                    if (onBack != null) IconButton(onClick = onBack) { Icon(Icons.AutoMirrored.Filled.ArrowBack, stringResource(R.string.common_back)) }
                },
                actions = {
                    IconButton(onClick = { container.preferences.discoverFeedMode.set(true) }) {
                        Icon(Icons.Outlined.ViewDay, stringResource(R.string.discover_view_feed))
                    }
                    IconButton(onClick = { adding = true }) { Icon(Icons.Filled.Add, stringResource(R.string.discover_add_feed)) }
                    val refreshLabel = stringResource(R.string.discover_refresh)
                    val manageLabel = stringResource(R.string.discover_manage_feeds)
                    val showHiddenLabel = pluralStringResource(R.plurals.discover_show_hidden, hidden.size, hidden.size)
                    Box {
                        IconButton(onClick = { menu = true }) { Icon(Icons.Filled.MoreVert, stringResource(R.string.discover_options)) }
                        PankoMenu(menu, { menu = false }) {
                            group {
                                item(manageLabel, Icons.Outlined.Settings) { menu = false; onManageFeeds() }
                                item(refreshLabel, Icons.Outlined.Refresh) { menu = false; refresh() }
                            }
                            if (hidden.isNotEmpty()) group {
                                item(showHiddenLabel, Icons.Outlined.Visibility) {
                                    menu = false
                                    setHidden(hidden, false)
                                }
                            }
                        }
                    }
                },
                scrollBehavior = scrollBehavior,
            )
        },
    ) { padding ->
        val list = feeds ?: return@Scaffold
        PullToRefreshBox(
            isRefreshing = refreshing,
            onRefresh = { refresh() },
            state = pullState,
            indicator = {
                PullToRefreshDefaults.LoadingIndicator(
                    state = pullState,
                    isRefreshing = refreshing,
                    modifier = Modifier.align(Alignment.TopCenter),
                )
            },
            modifier = Modifier.fillMaxSize().padding(padding),
        ) {
            LazyVerticalGrid(
                // One column on phones; adaptive grid on tablets.
                columns = GridCells.Adaptive(340.dp),
                contentPadding = PaddingValues(start = 16.dp, end = 16.dp, top = 4.dp, bottom = 32.dp),
                horizontalArrangement = Arrangement.spacedBy(12.dp),
                verticalArrangement = Arrangement.spacedBy(12.dp),
                modifier = Modifier.fillMaxSize(),
            ) {
                if (list.isEmpty()) {
                    item(span = { GridItemSpan(maxLineSpan) }) {
                        Column {
                            EmptyState(
                                icon = Icons.Outlined.RssFeed,
                                title = stringResource(R.string.discover_empty_title),
                                message = stringResource(R.string.discover_empty_message),
                            )
                        }
                    }
                    item(span = { GridItemSpan(maxLineSpan) }) {
                        SuggestionsCard(existing = list, onAdded = { name -> scope.launch { snackbar.showSnackbar(context.getString(R.string.discover_feed_added, name)) } }, onError = { scope.launch { snackbar.showSnackbar(it) } })
                    }
                } else if (visible.isEmpty()) {
                    val searching = refreshing || pending > 0
                    item(span = { GridItemSpan(maxLineSpan) }) {
                        EmptyState(
                            icon = Icons.Outlined.RssFeed,
                            title = if (searching) stringResource(R.string.discover_searching_title) else stringResource(R.string.discover_no_recipes_title),
                            message = if (searching) {
                                stringResource(R.string.discover_searching_message)
                            } else {
                                stringResource(R.string.discover_no_recipes_message)
                            },
                        )
                    }
                } else {
                    item(span = { GridItemSpan(maxLineSpan) }) {
                        Row(Modifier.heightIn(min = 32.dp).padding(horizontal = 4.dp), verticalAlignment = Alignment.CenterVertically) {
                            if (pending > 0) {
                                LoadingIndicator(Modifier.size(28.dp))
                                Spacer(Modifier.width(8.dp))
                            }
                            Text(
                                when {
                                    pending > 0 -> pluralStringResource(R.plurals.discover_searching_pending, pending, pending)
                                    refreshedAt > 0 -> stringResource(
                                        R.string.discover_updated_status,
                                        RelativeTime.format(refreshedAt, System.currentTimeMillis()),
                                        pluralStringResource(R.plurals.discover_feeds_count, list.size, list.size),
                                    )
                                    else -> ""
                                },
                                style = MaterialTheme.typography.bodySmall,
                                color = MaterialTheme.colorScheme.onSurfaceVariant,
                            )
                        }
                    }
                    items(visible, key = { it.post.feedId + "|" + it.post.id }, contentType = { "post" }) { r ->
                        DiscoverRecipeCard(
                            recipe = r,
                            onClick = { preview(r) },
                            onHide = { hide(r) },
                            modifier = Modifier.animateItem(),
                        )
                    }
                }
            }
        }
    }
}

/**
 * Discover card, in the same language as the library's recipe cards: full-width photo filling the
 * card and blurring progressively towards the bottom ([ProgressiveBlurMedia]), the site (favicon +
 * name) on a scrim badge at the top and the white title and servings · time · published at the
 * bottom ([PhotoCaption]). Long press → menu (Hide).
 */
@OptIn(ExperimentalFoundationApi::class)
@Composable
private fun DiscoverRecipeCard(recipe: DiscoverRecipe, onClick: () -> Unit, onHide: () -> Unit, modifier: Modifier = Modifier) {
    var menu by remember { mutableStateOf(false) }
    val post = recipe.post
    val shape = RoundedCornerShape(22.dp)
    Box(
        modifier
            .fillMaxWidth()
            .height(230.dp)
            .clip(shape)
            .combinedClickable(onClick = onClick, onLongClick = { menu = true }, onLongClickLabel = stringResource(R.string.common_more))
            .semantics(mergeDescendants = true) {},
    ) {
        val image = recipe.imageUrl
        // AsyncImage (not Subcompose: one subcomposition per card hurts scrolling); the
        // placeholder is drawn behind until the photo arrives.
        var loaded by remember(image) { mutableStateOf(false) }
        ProgressiveBlurMedia(Modifier.fillMaxSize()) { media ->
            if (image != null) {
                Box(media) {
                    if (!loaded) RecipeArtwork(recipe.title, Modifier.fillMaxSize(), captionLift = true)
                    AsyncImage(
                        model = image,
                        contentDescription = null,
                        contentScale = ContentScale.Crop,
                        onSuccess = { loaded = true },
                        modifier = Modifier.fillMaxSize(),
                    )
                }
            } else {
                RecipeArtwork(recipe.title, media, captionLift = true)
            }
        }
        // Site badge.
        Row(
            Modifier
                .align(Alignment.TopStart)
                .padding(10.dp)
                .clip(RoundedCornerShape(50))
                .background(Color.Black.copy(alpha = 0.45f))
                .padding(start = 4.dp, end = 10.dp, top = 4.dp, bottom = 4.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            FeedAvatar(post.feedTitle, 20.dp, iconUrl = recipe.info.iconUrl ?: DiscoverClassifier.faviconUrl(post.link))
            Spacer(Modifier.width(6.dp))
            Text(
                post.feedTitle,
                style = MaterialTheme.typography.labelLarge,
                color = Color.White,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis,
            )
        }
        PhotoCaption(Modifier.align(Alignment.BottomStart)) {
            val shadow = captionShadow()
            Text(
                recipe.title,
                style = MaterialTheme.typography.titleMedium.copy(fontWeight = FontWeight.Bold, shadow = shadow),
                color = Color.White,
                maxLines = 2,
                overflow = TextOverflow.Ellipsis,
            )
            val servings = recipe.info.servings
            val minutes = recipe.info.totalMinutes
            val ago = post.publishedAt?.let { RelativeTime.formatAgo(it, System.currentTimeMillis()) }
            if (servings > 0 || minutes > 0 || ago != null) {
                Row(horizontalArrangement = Arrangement.spacedBy(10.dp), verticalAlignment = Alignment.CenterVertically) {
                    if (servings > 0) PanelInfo(Icons.Outlined.People, "$servings", shadow)
                    if (minutes > 0) PanelInfo(Icons.Outlined.Schedule, TextUtils.formatMinutes(minutes), shadow)
                    if (ago != null) {
                        Text(
                            ago,
                            style = MaterialTheme.typography.labelMedium.copy(shadow = shadow),
                            color = Color.White.copy(alpha = 0.9f),
                            maxLines = 1,
                        )
                    }
                }
            }
        }
        val hideLabel = stringResource(R.string.discover_hide)
        PankoMenu(menu, { menu = false }) {
            item(hideLabel, Icons.Outlined.VisibilityOff) { menu = false; onHide() }
        }
    }
}

/** Small white icon + text inside the card's title panel. */
@Composable
private fun PanelInfo(icon: ImageVector, text: String, shadow: Shadow? = null) {
    Row(verticalAlignment = Alignment.CenterVertically) {
        Icon(icon, null, Modifier.size(14.dp), tint = Color.White.copy(alpha = 0.9f))
        Spacer(Modifier.width(4.dp))
        Text(text, style = MaterialTheme.typography.labelMedium.copy(shadow = shadow), color = Color.White.copy(alpha = 0.9f), maxLines = 1)
    }
}

/**
 * Blog icon: its favicon ([iconUrl], via Coil) or, while loading / if it has none, a circle with the
 * initial (stable color per name).
 */
@Composable
fun FeedAvatar(name: String, size: androidx.compose.ui.unit.Dp, iconUrl: String? = null) {
    val key = TagColors.keys[(name.hashCode() and 0x7fffffff) % TagColors.keys.size]
    val tint = TagColors.tint(key, PankoTints.isDark())
    val initial: @Composable () -> Unit = {
        Box(
            Modifier.size(size).clip(CircleShape).background(tint.container),
            contentAlignment = Alignment.Center,
        ) {
            Text(
                name.trim().firstOrNull()?.uppercase() ?: "?",
                color = tint.content,
                fontWeight = FontWeight.Medium,
                fontSize = (size.value * 0.5f).sp,
            )
        }
    }
    if (iconUrl == null) {
        initial()
        return
    }
    var loaded by remember(iconUrl) { mutableStateOf(false) }
    Box(Modifier.size(size)) {
        if (!loaded) initial()
        AsyncImage(
            model = iconUrl,
            contentDescription = null,
            contentScale = ContentScale.Fit,
            onSuccess = { loaded = true },
            modifier = Modifier.size(size).clip(CircleShape),
        )
    }
}
