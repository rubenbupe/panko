package com.panko.ui.discover

import com.panko.app.R
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.res.pluralStringResource
import android.app.Activity
import android.content.Context
import android.content.ContextWrapper
import android.content.Intent
import androidx.compose.animation.AnimatedContent
import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.animation.scaleIn
import androidx.compose.animation.scaleOut
import androidx.compose.animation.togetherWith
import androidx.compose.foundation.ExperimentalFoundationApi
import androidx.compose.foundation.background
import androidx.compose.foundation.combinedClickable
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.interaction.collectIsPressedAsState
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBars
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.layout.windowInsetsTopHeight
import androidx.compose.foundation.pager.VerticalPager
import androidx.compose.foundation.pager.rememberPagerState
import androidx.compose.foundation.selection.selectable
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.ArrowBack
import androidx.compose.material.icons.filled.Add
import androidx.compose.material.icons.filled.CheckCircle
import androidx.compose.material.icons.filled.MoreVert
import androidx.compose.material.icons.outlined.AddCircleOutline
import androidx.compose.material.icons.outlined.CheckCircle
import androidx.compose.material.icons.outlined.EditNote
import androidx.compose.material.icons.outlined.GridView
import androidx.compose.material.icons.outlined.People
import androidx.compose.material.icons.outlined.Public
import androidx.compose.material.icons.outlined.Refresh
import androidx.compose.material.icons.outlined.Schedule
import androidx.compose.material.icons.outlined.Settings
import androidx.compose.material.icons.outlined.Share
import androidx.compose.material.icons.outlined.Visibility
import androidx.compose.material.icons.outlined.VisibilityOff
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.ExperimentalMaterial3ExpressiveApi
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.LoadingIndicator
import androidx.compose.material3.LocalContentColor
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.SnackbarHost
import androidx.compose.material3.SnackbarResult
import androidx.compose.material3.Text
import androidx.compose.material3.TopAppBar
import androidx.compose.material3.TopAppBarDefaults
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.SideEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateMapOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.blur
import androidx.compose.ui.draw.clipToBounds
import androidx.compose.ui.draw.scale
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Shadow
import androidx.compose.ui.graphics.toArgb
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalResources
import androidx.compose.ui.platform.LocalView
import androidx.compose.ui.semantics.CustomAccessibilityAction
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.customActions
import androidx.compose.ui.semantics.onClick
import androidx.compose.ui.semantics.onLongClick
import androidx.compose.ui.semantics.role
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.core.view.WindowCompat
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import coil3.SingletonImageLoader
import coil3.compose.AsyncImage
import coil3.request.ImageRequest
import com.panko.core.DiscoverClassifier
import com.panko.core.ImportedRecipe
import com.panko.core.RecipeImporter
import com.panko.core.TextUtils
import com.panko.data.DiscoverRecipe
import com.panko.data.RecipeImportService
import com.panko.ui.components.LocalAppSnackbar
import com.panko.ui.components.PankoMenu
import com.panko.ui.components.RecipeArtwork
import com.panko.ui.components.SaveToFoldersSheet
import com.panko.ui.components.rememberAppContainer
import com.panko.ui.importer.LocalImportController
import com.panko.ui.theme.isAppInDarkTheme
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Deferred
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.async
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import kotlinx.coroutines.withTimeoutOrNull

/** Following pages whose photo is preloaded. */
private const val IMAGE_PREFETCH = 3

/** Following pages whose full recipe (excerpt and data to save) is preloaded. */
private const val DETAIL_PREFETCH = 1

private const val END_PAGE_KEY = "__end__"

/**
 * Discover in feed mode (like iOS): one full-bleed recipe per page, with Reels-style vertical
 * paging. Tapping the photo opens the preview (browser with "Save recipe"); on the right, Save,
 * Recipe (import editor), Share and Web. Long press → Hide.
 */
@OptIn(ExperimentalMaterial3Api::class, ExperimentalMaterial3ExpressiveApi::class)
@Composable
fun DiscoverFeed(
    recipes: List<DiscoverRecipe>,
    searching: Boolean,
    pending: Int,
    hiddenCount: Int,
    onRefresh: () -> Unit,
    onPreview: (DiscoverRecipe) -> Unit,
    onOpenSaved: (String) -> Unit,
    onHide: (DiscoverRecipe) -> Unit,
    onShowHidden: () -> Unit,
    onShowGrid: () -> Unit,
    onAddFeed: () -> Unit,
    onManageFeeds: () -> Unit,
    onBack: (() -> Unit)?,
) {
    val container = rememberAppContainer()
    val context = LocalContext.current
    val contextRes = LocalResources.current
    val scope = rememberCoroutineScope()
    val snackbar = LocalAppSnackbar.current
    val importController = LocalImportController.current
    val library by remember { container.recipes.observeRecipes() }.collectAsStateWithLifecycle(initialValue = emptyList())
    val collections by remember { container.recipes.observeCollections() }.collectAsStateWithLifecycle(initialValue = emptyList())
    val tags by remember { container.recipes.observeTags() }.collectAsStateWithLifecycle(initialValue = emptyList())
    val savedByKey = remember(library) {
        library.mapNotNull { r -> DiscoverClassifier.urlKey(r.sourceUrl)?.let { it to r.id } }.toMap()
    }
    val justSaved = remember { mutableStateMapOf<String, String>() }
    val saving = remember { mutableStateMapOf<String, Boolean>() }
    var picking by remember { mutableStateOf<DiscoverRecipe?>(null) }
    var menu by remember { mutableStateOf(false) }
    val details = FeedRecipeDetails

    fun savedId(r: DiscoverRecipe): String? {
        val key = DiscoverClassifier.urlKey(r.post.link)
        return justSaved[r.post.link]?.takeIf { id -> library.any { it.id == id } } ?: key?.let { savedByKey[it] }
    }

    val signedIn = container.account.state.collectAsStateWithLifecycle().value.signedIn

    fun save(r: DiscoverRecipe) {
        savedId(r)?.let { return onOpenSaved(it) }
        val link = r.post.link ?: return
        if (saving[link] == true) return
        // With an account the server imports it (no need to preload it here): straight to choosing folders.
        if (signedIn) {
            picking = r
            return
        }
        saving[link] = true
        scope.launch {
            val loaded = details.recipe(container.importer, link)
            saving.remove(link)
            if (loaded == null) {
                snackbar.showSnackbar(contextRes.getString(R.string.discover_recipe_not_found))
            } else {
                picking = r
            }
        }
    }

    fun finishSave(r: DiscoverRecipe, folders: List<String>, tagIds: List<String>) {
        val link = r.post.link ?: return
        if (signedIn) {
            // "Save to recipes" (AR §6.9): import job on the server, which saves the recipe in the space and
            // marks the entry as saved; the recipe arrives via sync. Tags are applied when it arrives.
            saving[link] = true
            picking = null
            scope.launch {
                try {
                    val id = container.aiImport.importFeedItem(r.post.id, folders)
                    container.syncEngine.syncAll()
                    if (tagIds.isNotEmpty()) container.recipes.setTags(id, tagIds)
                    justSaved[link] = id
                    snackbar.showSnackbar(contextRes.getString(R.string.discover_recipe_saved))
                } catch (e: kotlinx.coroutines.CancellationException) {
                    throw e
                } catch (e: Exception) {
                    snackbar.showSnackbar(e.message?.let { contextRes.getString(R.string.discover_save_failed_reason, it) } ?: contextRes.getString(R.string.discover_save_failed))
                } finally {
                    saving.remove(link)
                }
            }
            return
        }
        val loaded = details.loaded(link) ?: return
        saving[link] = true
        picking = null
        scope.launch {
            try {
                val draft = container.importer.draftFrom(loaded.recipe, loaded.finalUrl, link)
                justSaved[link] = container.recipes.saveDraft(draft, folders, tagIds)
                snackbar.showSnackbar(contextRes.getString(R.string.discover_recipe_saved))
            } catch (e: kotlinx.coroutines.CancellationException) {
                throw e
            } catch (e: Exception) {
                snackbar.showSnackbar(contextRes.getString(R.string.discover_save_failed))
            } finally {
                saving.remove(link)
            }
        }
    }

    fun share(r: DiscoverRecipe) {
        val link = r.post.link ?: return
        val send = Intent(Intent.ACTION_SEND).apply {
            type = "text/plain"
            putExtra(Intent.EXTRA_SUBJECT, r.title)
            putExtra(Intent.EXTRA_TEXT, "${r.title}\n$link")
        }
        context.startActivity(Intent.createChooser(send, contextRes.getString(R.string.discover_share_recipe)))
    }

    val surfaceArgb = MaterialTheme.colorScheme.surface.toArgb()
    fun openWeb(r: DiscoverRecipe) {
        r.post.link?.let { com.panko.core.InAppBrowser.open(context, it, surfaceArgb) }
    }

    fun editRecipe(r: DiscoverRecipe) {
        // Already saved: yours is opened (as "Saved"), so it isn't duplicated.
        savedId(r)?.let { return onOpenSaved(it) }
        r.post.link?.let { importController.fromLink(it, autoStart = true) }
    }

    LightStatusBarIcons()

    val pagerState = rememberPagerState { recipes.size + 1 }
    val current = pagerState.currentPage

    // Preload: photos of the next 3 pages and the full recipe of the current and next one.
    LaunchedEffect(current, recipes) {
        if (recipes.isEmpty()) return@LaunchedEffect
        val loader = SingletonImageLoader.get(context)
        val from = current.coerceAtMost(recipes.size)
        // Disk only and downscaled to the screen: without a size, Coil would decode the original photo (4000 px).
        val metrics = context.resources.displayMetrics
        recipes.subList(from, (current + 1 + IMAGE_PREFETCH).coerceAtMost(recipes.size)).forEach { r ->
            r.imageUrl?.let {
                loader.enqueue(
                    ImageRequest.Builder(context).data(it)
                        .size(metrics.widthPixels, metrics.heightPixels)
                        .memoryCachePolicy(coil3.request.CachePolicy.DISABLED)
                        .build(),
                )
            }
        }
        recipes.subList(from, (current + 1 + DETAIL_PREFETCH).coerceAtMost(recipes.size)).forEach { r ->
            r.post.link?.let { details.load(container.importer, it) }
        }
        // Near the end: posts left unchecked are retried.
        if (current >= recipes.size - 3) container.discover.classifyPending()
    }

    Box(Modifier.fillMaxSize().background(Color.Black)) {
        VerticalPager(
            state = pagerState,
            key = { if (it < recipes.size) recipes[it].post.feedId + "|" + recipes[it].post.id else END_PAGE_KEY },
            beyondViewportPageCount = 1,
            modifier = Modifier.fillMaxSize(),
        ) { page ->
            if (page < recipes.size) {
                val r = recipes[page]
                val link = r.post.link
                FeedPage(
                    recipe = r,
                    excerpt = link?.let { details.excerpt(it) },
                    saved = savedId(r) != null,
                    busy = link != null && saving[link] == true,
                    onPreview = { onPreview(r) },
                    onSave = { save(r) },
                    onEdit = { editRecipe(r) },
                    onShare = { share(r) },
                    onOpenWeb = { openWeb(r) },
                    onHide = { onHide(r) },
                )
            } else {
                EndPage(searching = searching, pending = pending, onRefresh = onRefresh)
            }
        }

        // Transparent top bar with white icons (each page's gradient gives it contrast).
        TopAppBar(
            title = { Text(stringResource(R.string.term_discover), fontWeight = FontWeight.SemiBold, style = MaterialTheme.typography.titleLarge.copy(shadow = TextShadow)) },
            navigationIcon = {
                if (onBack != null) IconButton(onClick = onBack) { ShadowIcon(Icons.AutoMirrored.Filled.ArrowBack, stringResource(R.string.common_back), 24) }
            },
            actions = {
                IconButton(onClick = onShowGrid) { ShadowIcon(Icons.Outlined.GridView, stringResource(R.string.discover_view_grid), 24) }
                val refreshLabel = stringResource(R.string.discover_refresh)
                val addFeedLabel = stringResource(R.string.discover_add_feed)
                val manageLabel = stringResource(R.string.discover_manage_feeds)
                val hideThisLabel = stringResource(R.string.discover_hide_this_recipe)
                val showHiddenLabel = pluralStringResource(R.plurals.discover_show_hidden, hiddenCount, hiddenCount)
                Box {
                    IconButton(onClick = { menu = true }) { ShadowIcon(Icons.Filled.MoreVert, stringResource(R.string.discover_options), 24) }
                    PankoMenu(menu, { menu = false }) {
                        group {
                            item(manageLabel, Icons.Outlined.Settings) { menu = false; onManageFeeds() }
                            item(refreshLabel, Icons.Outlined.Refresh) { menu = false; onRefresh() }
                            item(addFeedLabel, Icons.Filled.Add) { menu = false; onAddFeed() }
                        }
                        val r = recipes.getOrNull(current)
                        if (r != null || hiddenCount > 0) group {
                            if (r != null) item(hideThisLabel, Icons.Outlined.VisibilityOff) { menu = false; onHide(r) }
                            if (hiddenCount > 0) item(showHiddenLabel, Icons.Outlined.Visibility) {
                                menu = false
                                onShowHidden()
                            }
                        }
                    }
                }
            },
            colors = TopAppBarDefaults.topAppBarColors(
                containerColor = Color.Transparent,
                scrolledContainerColor = Color.Transparent,
                titleContentColor = Color.White,
                navigationIconContentColor = Color.White,
                actionIconContentColor = Color.White,
            ),
        )

        SnackbarHost(snackbar, Modifier.align(Alignment.BottomCenter).padding(bottom = 8.dp))
    }

    picking?.let { r ->
        SaveToFoldersSheet(
            collections = collections,
            recipes = library,
            tags = tags,
            saving = false,
            onDismiss = { picking = null },
            onCreateFolder = { container.recipes.createCollection(it) },
            onCreateTag = { name, color -> container.recipes.createTag(name, color) },
            onSave = { folders, tagIds -> finishSave(r, folders, tagIds) },
        )
    }
}

private val TextShadow = Shadow(Color.Black.copy(alpha = 0.5f), Offset(0f, 2f), 8f)

/** While the feed is on screen, light status bar icons (they sit over the photo). */
@Composable
private fun LightStatusBarIcons() {
    val view = LocalView.current
    val dark = isAppInDarkTheme()
    val window = remember(view) { view.context.findActivity()?.window }
    SideEffect {
        window?.let { WindowCompat.getInsetsController(it, view).isAppearanceLightStatusBars = false }
    }
    DisposableEffect(window, dark) {
        onDispose { window?.let { WindowCompat.getInsetsController(it, view).isAppearanceLightStatusBars = !dark } }
    }
}

private tailrec fun Context.findActivity(): Activity? = when (this) {
    is Activity -> this
    is ContextWrapper -> baseContext.findActivity()
    else -> null
}

// MARK: Page

@OptIn(ExperimentalFoundationApi::class)
@Composable
private fun FeedPage(
    recipe: DiscoverRecipe,
    excerpt: String?,
    saved: Boolean,
    busy: Boolean,
    onPreview: () -> Unit,
    onSave: () -> Unit,
    onEdit: () -> Unit,
    onShare: () -> Unit,
    onOpenWeb: () -> Unit,
    onHide: () -> Unit,
) {
    var menu by remember { mutableStateOf(false) }
    val post = recipe.post
    val meta = buildList {
        if (recipe.info.totalMinutes > 0) add(Icons.Outlined.Schedule to TextUtils.formatMinutes(recipe.info.totalMinutes))
        if (recipe.info.servings > 0) add(Icons.Outlined.People to pluralStringResource(R.plurals.discover_servings, recipe.info.servings, recipe.info.servings))
    }
    val fromLabel = stringResource(R.string.discover_from_feed, post.feedTitle)
    val inLibraryLabel = stringResource(R.string.discover_in_library)
    val viewRecipeLabel = stringResource(R.string.discover_view_recipe)
    val moreLabel = stringResource(R.string.common_more)
    val openInLibraryLabel = stringResource(R.string.discover_open_in_library)
    val saveToLibraryLabel = stringResource(R.string.discover_save_to_library)
    val reviewLabel = stringResource(R.string.discover_review_in_editor)
    val shareLabel = stringResource(R.string.common_share)
    val openWebLabel = stringResource(R.string.discover_open_web)
    val hideLabel = stringResource(R.string.discover_hide)
    val a11y = buildList {
        add(recipe.title)
        add(fromLabel)
        meta.forEach { add(it.second) }
        if (saved) add(inLibraryLabel)
        excerpt?.let { add(it) }
    }.joinToString(", ")
    val hasLink = post.link != null

    Box(Modifier.fillMaxSize().clipToBounds()) {
        // Photo + text: a single TalkBack element with the same actions as the right column.
        Box(
            Modifier.fillMaxSize()
                .combinedClickable(onClick = onPreview, onLongClick = { menu = true })
                .clearAndSetSemantics {
                    contentDescription = a11y
                    role = Role.Button
                    onClick(viewRecipeLabel) { onPreview(); true }
                    onLongClick(moreLabel) { menu = true; true }
                    customActions = buildList {
                        add(CustomAccessibilityAction(if (saved) openInLibraryLabel else saveToLibraryLabel) { onSave(); true })
                        add(CustomAccessibilityAction(reviewLabel) { onEdit(); true })
                        if (hasLink) {
                            add(CustomAccessibilityAction(shareLabel) { onShare(); true })
                            add(CustomAccessibilityAction(openWebLabel) { onOpenWeb(); true })
                        }
                        add(CustomAccessibilityAction(hideLabel) { onHide(); true })
                    }
                },
        ) {
            FeedPhoto(recipe.imageUrl, recipe.title)
            // Gradients: on top, for the top bar; at the bottom, for the text.
            Column(Modifier.fillMaxSize()) {
                Box(
                    Modifier.fillMaxWidth()
                        .windowInsetsTopHeight(WindowInsets.statusBars)
                        .background(Color.Black.copy(alpha = 0.45f)),
                )
                Box(
                    Modifier.fillMaxWidth().height(90.dp)
                        .background(Brush.verticalGradient(listOf(Color.Black.copy(alpha = 0.45f), Color.Transparent))),
                )
                Spacer(Modifier.weight(1f))
                Box(
                    Modifier.fillMaxWidth().height(360.dp).background(
                        Brush.verticalGradient(
                            0f to Color.Transparent,
                            0.45f to Color.Black.copy(alpha = 0.55f),
                            1f to Color.Black.copy(alpha = 0.85f),
                        ),
                    ),
                )
            }
            FeedInfo(
                recipe = recipe,
                meta = meta,
                excerpt = excerpt,
                modifier = Modifier.align(Alignment.BottomStart)
                    .padding(start = 18.dp, end = 88.dp, bottom = 20.dp),
            )
        }

        Column(
            verticalArrangement = Arrangement.spacedBy(18.dp),
            horizontalAlignment = Alignment.CenterHorizontally,
            modifier = Modifier.align(Alignment.BottomEnd).padding(end = 8.dp, bottom = 18.dp),
        ) {
            FeedActionButton(
                label = if (saved) stringResource(R.string.discover_saved) else stringResource(R.string.common_save),
                icon = if (saved) Icons.Filled.CheckCircle else Icons.Outlined.AddCircleOutline,
                busy = busy,
                onClick = onSave,
            )
            FeedActionButton(stringResource(R.string.discover_action_recipe), Icons.Outlined.EditNote, onClick = onEdit)
            FeedActionButton(shareLabel, Icons.Outlined.Share, enabled = hasLink, onClick = onShare)
            FeedActionButton(stringResource(R.string.discover_action_web), Icons.Outlined.Public, enabled = hasLink, onClick = onOpenWeb)
        }

        Box(Modifier.align(Alignment.Center)) {
            PankoMenu(menu, { menu = false }) {
                item(hideLabel, Icons.Outlined.VisibilityOff) { menu = false; onHide() }
            }
        }
    }
}

@Composable
private fun FeedInfo(
    recipe: DiscoverRecipe,
    meta: List<Pair<ImageVector, String>>,
    excerpt: String?,
    modifier: Modifier = Modifier,
) {
    val post = recipe.post
    val type = MaterialTheme.typography
    Column(modifier, verticalArrangement = Arrangement.spacedBy(8.dp)) {
        Row(verticalAlignment = Alignment.CenterVertically) {
            FeedAvatar(post.feedTitle, 22.dp, iconUrl = recipe.info.iconUrl ?: DiscoverClassifier.faviconUrl(post.link))
            Spacer(Modifier.width(8.dp))
            Text(
                sourceLine(post.feedTitle, post.link),
                color = Color.White,
                style = type.titleSmall.copy(shadow = TextShadow),
                fontWeight = FontWeight.SemiBold,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis,
            )
        }
        Text(
            recipe.title,
            color = Color.White,
            style = type.headlineSmall.copy(shadow = TextShadow),
            fontWeight = FontWeight.Bold,
            maxLines = 3,
            overflow = TextOverflow.Ellipsis,
        )
        if (meta.isNotEmpty()) {
            Row(horizontalArrangement = Arrangement.spacedBy(14.dp)) {
                meta.forEach { (icon, text) ->
                    Row(verticalAlignment = Alignment.CenterVertically) {
                        ShadowIcon(icon, null, 16, tint = Color.White)
                        Spacer(Modifier.width(5.dp))
                        Text(text, color = Color.White, style = type.labelLarge.copy(shadow = TextShadow), maxLines = 1)
                    }
                }
            }
        }
        AnimatedVisibility(excerpt != null, enter = fadeIn(), exit = fadeOut()) {
            Text(
                excerpt.orEmpty(),
                color = Color.White.copy(alpha = 0.85f),
                style = type.bodyMedium.copy(shadow = TextShadow),
                maxLines = 3,
                overflow = TextOverflow.Ellipsis,
            )
        }
    }
}

/** "Blog · website", with the website only if it doesn't repeat the blog name (directoalpaladar.com ≈ "Directo al Paladar"). */
private fun sourceLine(feedTitle: String, link: String?): String {
    val host = RecipeImporter.sourceName(link.orEmpty())?.removePrefix("www.")
    fun squash(s: String) = java.text.Normalizer.normalize(s.lowercase(), java.text.Normalizer.Form.NFD).filter { it.isLetter() && it.code < 128 }
    val parts = mutableListOf(feedTitle)
    if (host != null && host.contains('.')) {
        val site = squash(host.substringBeforeLast('.'))
        val blog = squash(feedTitle)
        if (site.isEmpty() || blog.isEmpty() || !(site.contains(blog) || blog.contains(site))) parts += host
    }
    return parts.filter { it.isNotBlank() }.joinToString(" · ")
}

/** Right column button: white icon with a shadow and a small caption, no background (like Reels). */
@OptIn(ExperimentalMaterial3ExpressiveApi::class)
@Composable
private fun FeedActionButton(
    label: String,
    icon: ImageVector,
    busy: Boolean = false,
    enabled: Boolean = true,
    onClick: () -> Unit,
) {
    val interaction = remember { MutableInteractionSource() }
    val pressed by interaction.collectIsPressedAsState()
    val scale by animateFloatAsState(if (pressed) 0.86f else 1f, label = "press")
    Column(
        horizontalAlignment = Alignment.CenterHorizontally,
        modifier = Modifier
            .widthIn(min = 64.dp)
            .scale(scale)
            .selectable(
                selected = false,
                enabled = enabled,
                interactionSource = interaction,
                indication = null,
                role = Role.Button,
                onClick = onClick,
            )
            .semantics(mergeDescendants = true) {}
            .padding(vertical = 2.dp),
    ) {
        Box(Modifier.size(width = 48.dp, height = 40.dp), contentAlignment = Alignment.Center) {
            AnimatedContent(
                targetState = if (busy) null else icon,
                transitionSpec = { (scaleIn() + fadeIn()) togetherWith (scaleOut() + fadeOut()) },
                label = "icon",
            ) { target ->
                if (target == null) {
                    LoadingIndicator(Modifier.size(32.dp), color = Color.White)
                } else {
                    ShadowIcon(target, null, 30, tint = Color.White.copy(alpha = if (enabled) 1f else 0.4f))
                }
            }
        }
        Text(
            label,
            color = Color.White.copy(alpha = if (enabled) 1f else 0.4f),
            style = MaterialTheme.typography.labelMedium.copy(shadow = TextShadow),
            fontWeight = FontWeight.SemiBold,
            maxLines = 1,
        )
    }
}

/** Icon with a soft shadow (a blurred black copy behind) to be readable over any photo. */
@Composable
private fun ShadowIcon(icon: ImageVector, description: String?, sizeDp: Int, tint: Color = LocalContentColor.current) {
    Box {
        Icon(
            icon,
            null,
            tint = Color.Black.copy(alpha = 0.45f),
            modifier = Modifier.size(sizeDp.dp).offset(y = 1.dp).blur(3.dp),
        )
        Icon(icon, description, tint = tint, modifier = Modifier.size(sizeDp.dp))
    }
}

/** Full-bleed photo; while loading, black background with an indicator (or a placeholder if there's no photo). */
@OptIn(ExperimentalMaterial3ExpressiveApi::class)
@Composable
private fun FeedPhoto(url: String?, title: String) {
    Box(Modifier.fillMaxSize().background(Color.Black), contentAlignment = Alignment.Center) {
        if (url == null) {
            RecipeArtwork(title, Modifier.fillMaxSize())
            return@Box
        }
        var state by remember(url) { mutableStateOf(0) } // 0 cargando, 1 cargada, 2 error
        if (state == 0) LoadingIndicator(color = Color.White.copy(alpha = 0.8f))
        if (state == 2) RecipeArtwork(title, Modifier.fillMaxSize())
        AsyncImage(
            model = url,
            contentDescription = null,
            contentScale = ContentScale.Crop,
            onSuccess = { state = 1 },
            onError = { state = 2 },
            modifier = Modifier.fillMaxSize(),
        )
    }
}

/** Last page: looking for more recipes or "You're all caught up" with a refresh button. */
@OptIn(ExperimentalMaterial3Api::class, ExperimentalMaterial3ExpressiveApi::class)
@Composable
private fun EndPage(searching: Boolean, pending: Int, onRefresh: () -> Unit) {
    CompositionLocalProvider(LocalContentColor provides Color.White) {
        Column(
            Modifier.fillMaxSize().background(Color.Black).padding(horizontal = 32.dp),
            verticalArrangement = Arrangement.spacedBy(12.dp, Alignment.CenterVertically),
            horizontalAlignment = Alignment.CenterHorizontally,
        ) {
            if (searching) {
                LoadingIndicator(Modifier.size(56.dp), color = Color.White)
                Text(stringResource(R.string.discover_searching_more), style = MaterialTheme.typography.titleMedium, color = Color.White)
                if (pending > 0) {
                    Text(
                        pluralStringResource(R.plurals.discover_checking_posts, pending, pending),
                        style = MaterialTheme.typography.bodyMedium,
                        color = Color.White.copy(alpha = 0.7f),
                    )
                }
            } else {
                Icon(Icons.Outlined.CheckCircle, null, Modifier.size(48.dp), tint = Color.White)
                Text(stringResource(R.string.discover_all_caught_up), style = MaterialTheme.typography.titleLarge, fontWeight = FontWeight.Bold, color = Color.White)
                Text(
                    stringResource(R.string.discover_no_more_new),
                    style = MaterialTheme.typography.bodyMedium,
                    color = Color.White.copy(alpha = 0.7f),
                    textAlign = TextAlign.Center,
                )
                OutlinedButton(
                    onClick = onRefresh,
                    colors = ButtonDefaults.outlinedButtonColors(contentColor = Color.White),
                    border = ButtonDefaults.outlinedButtonBorder(true).copy(brush = androidx.compose.ui.graphics.SolidColor(Color.White.copy(alpha = 0.5f))),
                    modifier = Modifier.padding(top = 4.dp),
                ) {
                    Icon(Icons.Outlined.Refresh, null, Modifier.size(ButtonDefaults.IconSize))
                    Spacer(Modifier.width(ButtonDefaults.IconSpacing))
                    Text(stringResource(R.string.discover_refresh))
                }
            }
        }
    }
}

// MARK: Full recipe (excerpt and save)

/**
 * Full recipe of each feed post (the page is downloaded once per session): provides the excerpt and keeps
 * the recipe ready to save without waiting. In memory only.
 */
object FeedRecipeDetails {
    class Loaded(val recipe: ImportedRecipe, val finalUrl: String)

    private sealed interface Entry {
        data object Loading : Entry
        class Done(val loaded: Loaded) : Entry
        data object Failed : Entry
    }

    private val states = mutableStateMapOf<String, Entry>()
    private val tasks = HashMap<String, Deferred<Loaded?>>()
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Main.immediate)

    fun loaded(link: String): Loaded? = (states[link] as? Entry.Done)?.loaded

    fun excerpt(link: String): String? = loaded(link)?.recipe?.let(::excerptOf)

    fun load(importer: RecipeImportService, link: String) {
        if (states[link] is Entry.Done || tasks.containsKey(link)) return
        scope.launch { recipe(importer, link) }
    }

    /** Downloads and parses the page (or returns the already downloaded one). null if there's no recipe. */
    suspend fun recipe(importer: RecipeImportService, link: String): Loaded? {
        loaded(link)?.let { return it }
        val task = tasks[link] ?: scope.async {
            states[link] = Entry.Loading
            val result = withTimeoutOrNull(20_000) {
                runCatching {
                    val (html, finalUrl) = importer.fetchText(link)
                    withContext(Dispatchers.Default) {
                        RecipeImporter.parse(html, finalUrl)
                            .takeIf { it.title.isNotBlank() && (it.ingredientsText.isNotBlank() || it.stepsText.isNotBlank()) }
                            ?.let { Loaded(it, finalUrl) }
                    }
                }.getOrNull()
            }
            states[link] = result?.let(Entry::Done) ?: Entry.Failed
            tasks.remove(link)
            result
        }.also { tasks[link] = it }
        return task.await()
    }

    /** The recipe's description (or, if none, its first ingredients), on one line. */
    fun excerptOf(recipe: ImportedRecipe): String? {
        val summary = recipe.summary.replace('\n', ' ').trim()
        if (summary.isNotEmpty()) return summary
        val ingredients = recipe.ingredientsText.lines()
            .map { it.trim() }
            .filter { it.isNotEmpty() && !it.endsWith(":") && !it.startsWith("#") }
            .take(4)
        return ingredients.takeIf { it.isNotEmpty() }?.joinToString(" · ")
    }
}
