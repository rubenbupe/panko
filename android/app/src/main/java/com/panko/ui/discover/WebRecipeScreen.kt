package com.panko.ui.discover

import com.panko.app.R
import androidx.compose.ui.res.stringResource
import android.annotation.SuppressLint
import android.content.Intent
import android.graphics.Bitmap
import android.net.Uri
import android.webkit.WebResourceRequest
import android.webkit.WebView
import android.webkit.WebViewClient
import androidx.activity.compose.BackHandler
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.ArrowBack
import androidx.compose.material.icons.filled.MoreVert
import androidx.compose.material.icons.outlined.BookmarkAdd
import androidx.compose.material.icons.outlined.Close
import androidx.compose.material.icons.outlined.OpenInBrowser
import androidx.compose.material.icons.outlined.Refresh
import androidx.compose.material.icons.outlined.Share
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.layout.heightIn
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.LinearWavyProgressIndicator
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Scaffold
import androidx.compose.material3.SnackbarHost
import androidx.compose.material3.SnackbarHostState
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TopAppBar
import androidx.compose.material3.TopAppBarDefaults
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalResources
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.viewinterop.AndroidView
import com.panko.core.DiscoverClassifier
import com.panko.core.ImportedRecipe
import com.panko.core.RecipeImporter
import com.panko.ui.components.RecipeArtwork
import com.panko.ui.components.SaveToFoldersSheet
import androidx.compose.foundation.layout.widthIn
import androidx.compose.material.icons.filled.Check
import androidx.compose.material.icons.outlined.EditNote
import androidx.compose.material3.LocalContentColor
import androidx.compose.ui.draw.clip
import androidx.compose.ui.layout.ContentScale
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import coil3.compose.SubcomposeAsyncImage
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.delay
import kotlinx.coroutines.withContext
import com.panko.core.RecipeNotFoundException
import com.panko.ui.components.PankoMenu
import com.panko.ui.components.rememberAppContainer
import kotlinx.coroutines.launch
import kotlinx.coroutines.suspendCancellableCoroutine
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.contentOrNull
import kotlin.coroutines.resume

/**
 * Discover's in-app browser (WebView: androidx.browser isn't available) with a large
 * floating "Save recipe" bar: detects the page's recipe, asks for folders and
 * tags and saves it directly (with photos). "Review in the editor" stays in the menu.
 */
@SuppressLint("SetJavaScriptEnabled")
@OptIn(ExperimentalMaterial3Api::class, androidx.compose.material3.ExperimentalMaterial3ExpressiveApi::class)
@Composable
fun WebRecipeScreen(
    url: String,
    title: String,
    onBack: () -> Unit,
    onImported: () -> Unit,
    onOpenRecipe: (String) -> Unit,
) {
    val container = rememberAppContainer()
    val context = LocalContext.current
    val contextRes = LocalResources.current
    val scope = rememberCoroutineScope()
    val snackbar = com.panko.ui.components.LocalAppSnackbar.current
    var webView by remember { mutableStateOf<WebView?>(null) }
    var progress by remember { mutableIntStateOf(0) }
    var currentUrl by remember { mutableStateOf(url) }
    var pageTitle by remember { mutableStateOf("") }
    var canGoBack by remember { mutableStateOf(false) }
    var saving by remember { mutableStateOf(false) }
    var menu by remember { mutableStateOf(false) }
    // Recipe detected in the current page (JSON-LD of the loaded HTML). null + !detecting = no recipe.
    var pageRecipe by remember { mutableStateOf<ImportedRecipe?>(null) }
    var detecting by remember { mutableStateOf(true) }
    var detectedFor by remember { mutableStateOf<String?>(null) }
    var justSavedId by remember { mutableStateOf<String?>(null) }
    var sheet by remember { mutableStateOf(false) }
    val library by remember { container.recipes.observeRecipes() }.collectAsStateWithLifecycle(initialValue = emptyList())
    val collections by remember { container.recipes.observeCollections() }.collectAsStateWithLifecycle(initialValue = emptyList())
    val tags by remember { container.recipes.observeTags() }.collectAsStateWithLifecycle(initialValue = emptyList())
    val pageKey = DiscoverClassifier.urlKey(currentUrl)
    val savedId = justSavedId ?: library.firstOrNull { DiscoverClassifier.urlKey(it.sourceUrl) == pageKey }?.id

    BackHandler(enabled = canGoBack) { webView?.goBack() }

    suspend fun pageHtml(wv: WebView): String = suspendCancellableCoroutine { cont ->
        wv.evaluateJavascript("document.documentElement.outerHTML") { raw ->
            val decoded = runCatching { (Json.parseToJsonElement(raw) as? JsonPrimitive)?.contentOrNull }.getOrNull()
            cont.resume(decoded.orEmpty())
        }
    }

    // Detects the recipe every time a page finishes loading (retries in case the JSON-LD arrives late).
    fun detect(pageUrl: String) {
        val wv = webView ?: return
        if (detectedFor == pageUrl && pageRecipe != null) return
        detectedFor = pageUrl
        justSavedId = null
        detecting = true
        scope.launch {
            var found: ImportedRecipe? = null
            for (attempt in 0 until 3) {
                if (attempt > 0) delay(1200)
                if (detectedFor != pageUrl) return@launch
                val html = pageHtml(wv)
                found = withContext(Dispatchers.Default) { runCatching { RecipeImporter.parse(html, pageUrl) }.getOrNull() }
                if (found != null) break
            }
            if (detectedFor != pageUrl) return@launch
            pageRecipe = found
            detecting = false
        }
    }

    fun saveDirect(folders: List<String>, tagIds: List<String>) {
        val wv = webView ?: return
        if (saving) return
        saving = true
        scope.launch {
            try {
                val html = pageHtml(wv)
                val draft = container.importer.importFromHtml(html, currentUrl)
                val id = container.recipes.saveDraft(draft, folders, tagIds)
                justSavedId = id
                sheet = false
                snackbar.showSnackbar(contextRes.getString(R.string.discover_recipe_saved))
            } catch (e: RecipeNotFoundException) {
                sheet = false
                snackbar.showSnackbar(contextRes.getString(R.string.web_no_recipe_found))
            } catch (e: kotlinx.coroutines.CancellationException) {
                throw e
            } catch (e: Exception) {
                snackbar.showSnackbar(contextRes.getString(R.string.discover_save_failed))
            } finally {
                saving = false
            }
        }
    }

    fun reviewInEditor() {
        val wv = webView ?: return
        if (saving) return
        saving = true
        scope.launch {
            try {
                val html = pageHtml(wv)
                container.pendingDraft = container.importer.importFromHtml(html, currentUrl)
                onImported()
            } catch (e: RecipeNotFoundException) {
                snackbar.showSnackbar(contextRes.getString(R.string.web_no_recipe_found))
            } catch (e: kotlinx.coroutines.CancellationException) {
                throw e
            } catch (e: Exception) {
                snackbar.showSnackbar(contextRes.getString(R.string.web_import_failed))
            } finally {
                saving = false
            }
        }
    }

    Scaffold(
        contentWindowInsets = WindowInsets(0, 0, 0, 0),
        snackbarHost = { SnackbarHost(snackbar, Modifier.padding(bottom = 88.dp)) },
        topBar = {
            TopAppBar(
                title = {
                    Text(pageTitle.ifBlank { title.ifBlank { stringResource(R.string.common_loading) } }, maxLines = 1, overflow = TextOverflow.Ellipsis)
                },
                subtitle = { Text(RecipeImporter.sourceName(currentUrl) ?: currentUrl, maxLines = 1, overflow = TextOverflow.Ellipsis) },
                navigationIcon = { IconButton(onClick = onBack) { Icon(Icons.Outlined.Close, stringResource(R.string.web_close_browser)) } },
                actions = {
                    if (canGoBack) IconButton(onClick = { webView?.goBack() }) { Icon(Icons.AutoMirrored.Filled.ArrowBack, stringResource(R.string.web_previous_page)) }
                    val reviewLabel = stringResource(R.string.web_review_in_editor)
                    val reloadLabel = stringResource(R.string.web_reload)
                    val shareLinkLabel = stringResource(R.string.web_share_link)
                    val openBrowserLabel = stringResource(R.string.web_open_in_browser)
                    Box {
                        IconButton(onClick = { menu = true }) { Icon(Icons.Filled.MoreVert, stringResource(R.string.common_more)) }
                        PankoMenu(menu, { menu = false }) {
                          group {
                            item(reviewLabel, Icons.Outlined.EditNote) { menu = false; reviewInEditor() }
                          }
                          group {
                            item(reloadLabel, Icons.Outlined.Refresh) { menu = false; webView?.reload() }
                            item(shareLinkLabel, Icons.Outlined.Share) {
                                menu = false
                                val send = Intent(Intent.ACTION_SEND).apply { type = "text/plain"; putExtra(Intent.EXTRA_TEXT, currentUrl) }
                                context.startActivity(Intent.createChooser(send, shareLinkLabel))
                            }
                            item(openBrowserLabel, Icons.Outlined.OpenInBrowser) {
                                menu = false
                                runCatching { context.startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(currentUrl))) }
                            }
                          }
                        }
                    }
                },
                colors = TopAppBarDefaults.topAppBarColors(containerColor = MaterialTheme.colorScheme.surfaceContainer),
            )
        },
    ) { padding ->
        Box(Modifier.fillMaxSize().padding(padding)) {
            AndroidView(
                modifier = Modifier.fillMaxSize(),
                factory = { ctx ->
                    WebView(ctx).apply {
                        settings.javaScriptEnabled = true
                        settings.domStorageEnabled = true
                        settings.loadWithOverviewMode = true
                        settings.useWideViewPort = true
                        webViewClient = object : WebViewClient() {
                            override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest): Boolean {
                                val scheme = request.url.scheme?.lowercase()
                                if (scheme == "http" || scheme == "https") return false
                                runCatching { ctx.startActivity(Intent(Intent.ACTION_VIEW, request.url)) }
                                return true
                            }

                            override fun onPageStarted(view: WebView, u: String, favicon: Bitmap?) {
                                if (u != currentUrl) {
                                    pageRecipe = null
                                    detecting = true
                                    justSavedId = null
                                }
                                currentUrl = u
                                canGoBack = view.canGoBack()
                            }

                            override fun onPageFinished(view: WebView, u: String) {
                                currentUrl = u
                                pageTitle = view.title.orEmpty().takeUnless { it.startsWith("http") }.orEmpty()
                                canGoBack = view.canGoBack()
                                detect(u)
                            }
                        }
                        webChromeClient = object : android.webkit.WebChromeClient() {
                            override fun onProgressChanged(view: WebView, newProgress: Int) {
                                progress = newProgress
                            }
                        }
                        loadUrl(url)
                        webView = this
                    }
                },
                onRelease = { it.destroy() },
            )
            if (progress in 1..99) {
                LinearWavyProgressIndicator(progress = { progress / 100f }, modifier = Modifier.fillMaxWidth())
            }
            // Floating bar (M3 floating toolbar style): thumbnail + recipe title + "Save recipe".
            SaveBar(
                recipe = pageRecipe,
                detecting = detecting,
                saving = saving,
                savedId = savedId,
                justSaved = justSavedId != null,
                pageUrl = currentUrl,
                onSave = { sheet = true },
                onOpen = { savedId?.let(onOpenRecipe) },
                modifier = Modifier.align(Alignment.BottomCenter).padding(horizontal = 12.dp, vertical = 14.dp),
            )
        }
    }

    if (sheet) {
        SaveToFoldersSheet(
            collections = collections,
            recipes = library,
            tags = tags,
            saving = saving,
            onDismiss = { sheet = false },
            onCreateFolder = { container.recipes.createCollection(it) },
            onCreateTag = { name, color -> container.recipes.createTag(name, color) },
            onSave = { folders, tagIds -> saveDirect(folders, tagIds) },
        )
    }
}

@Composable
private fun SaveBar(
    recipe: ImportedRecipe?,
    detecting: Boolean,
    saving: Boolean,
    savedId: String?,
    justSaved: Boolean,
    pageUrl: String,
    onSave: () -> Unit,
    onOpen: () -> Unit,
    modifier: Modifier = Modifier,
) {
    Surface(
        shape = CircleShape,
        color = MaterialTheme.colorScheme.surfaceContainerHigh,
        shadowElevation = 6.dp,
        modifier = modifier.fillMaxWidth().widthIn(max = 560.dp),
    ) {
        Row(Modifier.padding(start = 8.dp, end = 8.dp, top = 8.dp, bottom = 8.dp), verticalAlignment = Alignment.CenterVertically) {
            Box(Modifier.size(48.dp).clip(CircleShape)) {
                val image = recipe?.imageUrl?.let { DiscoverClassifier.absolute(it, pageUrl) }
                if (image != null) {
                    SubcomposeAsyncImage(
                        model = image,
                        contentDescription = null,
                        contentScale = ContentScale.Crop,
                        loading = { RecipeArtwork(recipe?.title, Modifier.fillMaxSize()) },
                        error = { RecipeArtwork(recipe?.title, Modifier.fillMaxSize()) },
                        modifier = Modifier.fillMaxSize(),
                    )
                } else {
                    RecipeArtwork(recipe?.title, Modifier.fillMaxSize())
                }
            }
            Spacer(Modifier.width(10.dp))
            Column(Modifier.weight(1f)) {
                Text(
                    when {
                        recipe != null -> recipe.title.ifBlank { stringResource(R.string.discover_action_recipe) }
                        detecting -> stringResource(R.string.web_detecting)
                        else -> stringResource(R.string.web_no_recipe)
                    },
                    style = MaterialTheme.typography.titleSmall,
                    maxLines = 2,
                    overflow = TextOverflow.Ellipsis,
                )
                val sub = when {
                    justSaved -> stringResource(R.string.web_just_saved)
                    savedId != null -> stringResource(R.string.web_already_saved)
                    recipe == null && !detecting -> stringResource(R.string.web_go_back_to_recipe)
                    else -> null
                }
                if (sub != null) {
                    Text(
                        sub,
                        style = MaterialTheme.typography.bodySmall,
                        color = if (savedId != null) MaterialTheme.colorScheme.primary else MaterialTheme.colorScheme.onSurfaceVariant,
                        maxLines = 1,
                    )
                }
            }
            Spacer(Modifier.width(8.dp))
            if (savedId != null) {
                androidx.compose.material3.Button(onClick = onOpen, colors = com.panko.ui.components.neutralButtonColors(), modifier = Modifier.heightIn(min = 48.dp)) {
                    Icon(Icons.Filled.Check, null, Modifier.size(ButtonDefaults.IconSize))
                    Spacer(Modifier.width(ButtonDefaults.IconSpacing))
                    Text(stringResource(R.string.web_open), maxLines = 1)
                }
            } else {
                Button(colors = com.panko.ui.components.accentButtonColors(), onClick = onSave, enabled = recipe != null && !saving, modifier = Modifier.heightIn(min = 48.dp)) {
                    if (saving || (detecting && recipe == null)) {
                        CircularProgressIndicator(Modifier.size(ButtonDefaults.IconSize), strokeWidth = 2.dp, color = LocalContentColor.current)
                        Spacer(Modifier.width(ButtonDefaults.IconSpacing))
                    }
                    Text(if (saving) stringResource(R.string.web_saving) else stringResource(R.string.web_save_recipe), maxLines = 1)
                }
            }
        }
    }
}
