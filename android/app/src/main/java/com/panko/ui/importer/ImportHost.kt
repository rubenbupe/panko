package com.panko.ui.importer

import com.panko.app.R
import androidx.compose.ui.res.stringResource
import com.panko.i18n.AppLocale
import android.content.ClipboardManager
import android.content.Context
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.ContentPaste
import androidx.compose.material.icons.outlined.Language
import androidx.compose.material.icons.outlined.PhotoCamera
import androidx.compose.material.icons.outlined.PhotoLibrary
import androidx.compose.material.icons.outlined.PictureAsPdf
import androidx.compose.material.icons.outlined.Notes
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.ExperimentalMaterial3ExpressiveApi
import androidx.compose.material3.LinearWavyProgressIndicator
import androidx.compose.material3.Button
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.SnackbarDuration
import androidx.compose.material3.SnackbarHostState
import androidx.compose.material3.SnackbarResult
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.Stable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.ui.Modifier
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalResources
import androidx.compose.ui.platform.LocalWindowInfo
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.unit.dp
import com.panko.AppContainer
import com.panko.core.RecipeImporter
import com.panko.core.RecipeNotFoundException
import com.panko.core.TextUtils
import com.panko.data.RecipeDraft
import com.panko.ui.components.rememberAppContainer
import kotlinx.coroutines.Job
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import kotlinx.coroutines.Dispatchers
import java.io.IOException

/**
 * "Add recipe" entry points shared by the whole app ("+" menu, sharing from the browser,
 * clipboard detection, Discover): Manual, From link, From text and Import file.
 * They all end in the editor to review before saving.
 */
@Stable
class ImportController internal constructor(
    private val container: AppContainer,
    private val openEditorDraft: () -> Unit,
    private val openEditorNew: () -> Unit,
) {
    internal var linkOpen by mutableStateOf(false)
    internal var linkUrl by mutableStateOf("")
    internal var loading by mutableStateOf(false)
    internal var error by mutableStateOf<String?>(null)
    internal var textOpen by mutableStateOf(false)
    /** "From link" is reading a video (TikTok, Instagram, YouTube): only a loader is shown, no stage text. */
    internal var videoLoading by mutableStateOf(false)
    internal var instagramLoginOpen by mutableStateOf(false)
    internal var job: Job? = null

    fun createManual() = openEditorNew()

    /** Opens "From link". With [autoStart] the import starts right away (shared URL or from the clipboard). */
    fun fromLink(url: String? = null, autoStart: Boolean = false) {
        linkUrl = url ?: ""
        error = null
        linkOpen = true
        if (autoStart && !url.isNullOrBlank()) pendingAutoStart = true
    }

    internal var pendingAutoStart by mutableStateOf(false)

    internal var launchFile: () -> Unit = {}
    fun fromFile() = launchFile()

    /** "From photo or PDF": camera, gallery or a PDF, then the same pipeline as files shared with Panko. */
    internal var mediaOpen by mutableStateOf(false)
    fun fromMedia() { mediaOpen = true }
    fun fromText() { textOpen = true }

    internal fun draftReady(draft: RecipeDraft) {
        container.pendingDraft = draft
        openEditorDraft()
    }

    internal fun startLinkImport(scope: kotlinx.coroutines.CoroutineScope) {
        val target = TextUtils.extractUrl(linkUrl) ?: linkUrl.trim().takeIf { it.isNotEmpty() }?.let {
            if (it.startsWith("http", ignoreCase = true)) it else "https://$it"
        }
        if (target == null) {
            error = AppLocale.str(R.string.import_enter_url)
            return
        }
        if (loading) return
        loading = true
        videoLoading = com.panko.core.VideoPlatform.from(target) != null
        error = null
        job = scope.launch {
            try {
                val draft = importLink(target)
                linkOpen = false
                draftReady(draft)
                detectFeed(target)
            } catch (e: com.panko.data.VideoCaptureException) {
                error = if (e.loginRequired) AppLocale.str(R.string.import_instagram_login_needed)
                else AppLocale.str(R.string.import_video_failed, e.platform.displayName)
            } catch (e: RecipeNotFoundException) {
                error = e.message
            } catch (e: com.panko.account.AiImportException) {
                error = e.message
            } catch (e: IOException) {
                error = AppLocale.str(R.string.import_download_failed)
            } catch (e: kotlinx.coroutines.CancellationException) {
                throw e
            } catch (e: Exception) {
                error = AppLocale.str(R.string.import_failed_reason, e.message ?: e.javaClass.simpleName)
            } finally {
                loading = false
                videoLoading = false
            }
        }
    }

    /**
     * Link → draft (AR §8.1): the phone downloads the page and looks for structured data (JSON-LD/microdata). If there's no
     * recipe and the account has "AI fallback" (§6.6), it sends the already downloaded HTML to the server (`page`); if the download
     * fails, it passes the URL so the server fetches it (`url`). Without AI, the usual local error.
     */
    private suspend fun importLink(target: String): RecipeDraft {
        val ai = container.aiImport
        // YouTube: the server hands the link to Gemini (nothing is downloaded). The server never fetches TikTok/Instagram
        // videos, so those links go through the normal page import.
        if (com.panko.sync.UrlNormalizer.normalize(target)?.platform == "youtube") {
            if (!ai.available("video")) throw com.panko.account.AiImportException(AppLocale.str(R.string.import_video_needs_ai), "ai_not_allowed")
            return ai.importUrl(target)
        }
        // TikTok and Instagram: captured here (text, audio, frames); with AI the server transcribes and extracts the recipe,
        // without it the description goes through the text parser.
        if (com.panko.core.VideoPlatform.from(target) != null) {
            container.videoCapture.capture(target).use { captured ->
                return if (ai.available("video")) ai.importVideo(captured) else videoDraft(captured)
            }
        }
        val useAi = ai.available("urlFallback")
        val (html, finalUrl) = try {
            container.importer.fetchPage(target)
        } catch (e: IOException) {
            if (useAi) return ai.importUrl(target) else throw e
        }
        container.importer.draftFromHtmlOrNull(html, finalUrl, target)?.let { return it }
        if (!useAi) throw RecipeNotFoundException()
        return ai.importPage(finalUrl, html).let { if (it.sourceUrl == null) it.copy(sourceUrl = target) else it }
    }

    /** Draft from the captured description (no AI): parsed as text; if it has no ingredients, it stays as notes. */
    private fun videoDraft(c: com.panko.data.VideoCaptureResult): RecipeDraft {
        val caption = c.caption.orEmpty().trim()
        val body = listOf(c.photoText.orEmpty(), caption).filter { it.isNotEmpty() }.joinToString("\n\n")
        val parsed = com.panko.core.TextRecipeParser.parse(body)
        val draft = if (parsed.ingredientsText.isEmpty()) RecipeDraft(notes = body) else RecipeDraft.fromText(body)
        val fallbackTitle = (c.title ?: caption.lineSequence().firstOrNull().orEmpty()).take(80)
        val title = draft.title.takeUnless { it.isEmpty() || it == caption || it == body } ?: fallbackTitle
        return draft.copy(
            title = title.ifEmpty { AppLocale.str(R.string.import_video_recipe_title, c.platform.displayName) },
            sourceUrl = c.pageUrl,
            sourceName = c.author?.let { "${c.platform.displayName} · $it" } ?: c.platform.displayName,
            imageJpeg = c.photos.firstOrNull() ?: c.thumbnail ?: c.frames.firstOrNull(),
        )
    }

    /** Feed found while importing, pending to be offered (Settings → Import → Detect feeds when importing). */
    internal var feedOffer by mutableStateOf<FeedOffer?>(null)

    /**
     * In the background without blocking the editor: if the recipe's website has an RSS/Atom feed not followed yet,
     * it's offered once per website. Any error (offline, no feed) is silently ignored.
     */
    private fun detectFeed(url: String) {
        val prefs = container.preferences
        if (!prefs.detectFeedsOnImport.value) return
        if (com.panko.sync.UrlNormalizer.normalize(url)?.platform != null) return
        val uri = runCatching { java.net.URI(url) }.getOrNull() ?: return
        val host = uri.host?.lowercase()?.removePrefix("www.") ?: return
        if (host in prefs.offeredFeedHosts.value) return
        container.appScope.launch {
            runCatching {
                val existing = container.feeds.observeFeeds().first()
                val followed = existing.any { f -> runCatching { java.net.URI(f.url).host?.lowercase()?.removePrefix("www.") }.getOrNull() == host }
                if (followed) return@runCatching
                val (feedUrl, title) = container.discover.resolve("${uri.scheme ?: "https"}://${uri.host}/")
                if (existing.any { it.url.trimEnd('/').equals(feedUrl.trimEnd('/'), ignoreCase = true) }) return@runCatching
                prefs.offeredFeedHosts.set(prefs.offeredFeedHosts.value + host)
                feedOffer = FeedOffer(feedUrl, title.ifBlank { RecipeImporter.sourceName(url) ?: host })
            }
        }
    }

    internal fun cancelLink() {
        job?.cancel()
        loading = false
        videoLoading = false
        linkOpen = false
    }
}

internal data class FeedOffer(val url: String, val title: String)

val LocalImportController = staticCompositionLocalOf<ImportController> { error("ImportController not available") }

@Composable
fun rememberImportController(openEditorDraft: () -> Unit, openEditorNew: () -> Unit): ImportController {
    val container = rememberAppContainer()
    return remember(container) { ImportController(container, openEditorDraft, openEditorNew) }
}

/** Recipe URL in the clipboard (or null). Only called with the window focused. */
fun clipboardUrl(context: Context): String? {
    val cm = context.getSystemService(Context.CLIPBOARD_SERVICE) as? ClipboardManager ?: return null
    // Without reading the content if what's there isn't text.
    val desc = runCatching { cm.primaryClipDescription }.getOrNull() ?: return null
    if (!desc.hasMimeType("text/*")) return null
    val text = runCatching { cm.primaryClip?.takeIf { it.itemCount > 0 }?.getItemAt(0)?.text?.toString() }.getOrNull() ?: return null
    return TextUtils.extractUrl(text)
}

/**
 * Import dialogs + file picker + clipboard prompt. Place once at the root.
 */
@Composable
fun ImportHost(controller: ImportController, snackbar: SnackbarHostState) {
    val container = rememberAppContainer()
    val context = LocalContext.current
    val contextRes = LocalResources.current
    val scope = rememberCoroutineScope()

    // ---- Import file (.panko) ----
    fun importFile(uri: android.net.Uri) {
        scope.launch {
            val result = runCatching {
                val bytes = withContext(Dispatchers.IO) { context.contentResolver.openInputStream(uri)?.use { it.readBytes() } }
                    ?: error(contextRes.getString(R.string.import_file_open_failed))
                val single = container.backup.singleRecipeDraft(bytes)
                if (single != null) {
                    controller.draftReady(single)
                    null
                } else {
                    container.backup.import(bytes.inputStream())
                }
            }
            result.exceptionOrNull()?.let { snackbar.showSnackbar(contextRes.getString(R.string.import_failed_reason, it.message ?: contextRes.getString(R.string.import_invalid_file))) }
            result.getOrNull()?.let { r ->
                snackbar.showSnackbar(
                    if (r.recipes + r.collections + r.tags + r.mealPlan + r.shopping + r.feeds == 0) contextRes.getString(R.string.import_nothing_new)
                    else contextRes.getString(
                        R.string.import_file_result,
                        contextRes.getQuantityString(R.plurals.common_recipes_count, r.recipes, r.recipes),
                        contextRes.getQuantityString(R.plurals.import_folders_count, r.collections, r.collections),
                        contextRes.getQuantityString(R.plurals.import_tags_count, r.tags, r.tags),
                    ),
                )
            }
        }
    }
    val fileLauncher = rememberLauncherForActivityResult(ActivityResultContracts.OpenDocument()) { uri ->
        if (uri != null) importFile(uri)
    }
    controller.launchFile = { fileLauncher.launch(arrayOf("*/*")) }

    // ---- Camera, gallery and PDF picker → the shared-media pipeline below (on-device OCR; server AI as fallback) ----
    var cameraUri by androidx.compose.runtime.saveable.rememberSaveable { mutableStateOf<android.net.Uri?>(null) }
    val cameraLauncher = rememberLauncherForActivityResult(ActivityResultContracts.TakePicture()) { ok ->
        val uri = cameraUri
        if (ok && uri != null) container.sharedMedia.value = com.panko.data.SharedMedia.Images(listOf(uri))
    }
    val galleryLauncher = rememberLauncherForActivityResult(ActivityResultContracts.PickMultipleVisualMedia(10)) { uris ->
        if (uris.isNotEmpty()) container.sharedMedia.value = com.panko.data.SharedMedia.Images(uris)
    }
    val pdfLauncher = rememberLauncherForActivityResult(ActivityResultContracts.OpenDocument()) { uri ->
        if (uri != null) container.sharedMedia.value = com.panko.data.SharedMedia.Pdf(uri)
    }
    if (controller.mediaOpen) {
        MediaImportDialog(
            onDismiss = { controller.mediaOpen = false },
            onCamera = {
                controller.mediaOpen = false
                val dir = java.io.File(context.cacheDir, "camera").apply { mkdirs() }
                dir.listFiles()?.forEach { it.delete() } // only the latest photo is kept
                val file = java.io.File(dir, "photo-${System.currentTimeMillis()}.jpg")
                val uri = androidx.core.content.FileProvider.getUriForFile(context, context.packageName + ".fileprovider", file)
                cameraUri = uri
                runCatching { cameraLauncher.launch(uri) }
                    .onFailure { scope.launch { snackbar.showSnackbar(contextRes.getString(R.string.import_no_camera)) } }
            },
            onGallery = {
                controller.mediaOpen = false
                galleryLauncher.launch(androidx.activity.result.PickVisualMediaRequest(ActivityResultContracts.PickVisualMedia.ImageOnly))
            },
            onPdf = {
                controller.mediaOpen = false
                pdfLauncher.launch(arrayOf("application/pdf"))
            },
        )
    }

    // ---- Recipe detection in the clipboard ----
    val focused = LocalWindowInfo.current.isWindowFocused
    LaunchedEffect(focused) {
        if (!focused || !container.preferences.clipboardDetection.value || controller.linkOpen) return@LaunchedEffect
        val url = clipboardUrl(context) ?: return@LaunchedEffect
        if (url == container.preferences.lastOfferedClipboardUrl.value) return@LaunchedEffect
        container.preferences.lastOfferedClipboardUrl.set(url)
        val host = RecipeImporter.sourceName(url) ?: url
        val r = snackbar.showSnackbar(contextRes.getString(R.string.import_clipboard_link, host), actionLabel = contextRes.getString(R.string.term_import), withDismissAction = true, duration = SnackbarDuration.Long)
        if (r == SnackbarResult.ActionPerformed) controller.fromLink(url, autoStart = true)
    }

    // ---- Photos / PDF shared with Panko → draft in the editor ----
    LaunchedEffect(Unit) {
        container.sharedMedia.collect { media ->
            if (media == null) return@collect
            container.sharedMedia.value = null
            if (media is com.panko.data.SharedMedia.PankoFile) {
                importFile(media.uri)
                return@collect
            }
            // Notice while the text is read on the device (and, if that finds no recipe, the server AI works: it can
            // take tens of seconds).
            val progressText = contextRes.getString(R.string.import_media_progress)
            val progress = scope.launch { snackbar.showSnackbar(progressText, duration = SnackbarDuration.Indefinite) }
            val result = runCatching {
                when (media) {
                    is com.panko.data.SharedMedia.Images -> container.mediaImport.fromImages(media.uris)
                    is com.panko.data.SharedMedia.Pdf -> container.mediaImport.fromPdf(media.uri)
                    is com.panko.data.SharedMedia.PankoFile -> error("handled above")
                }
            }
            progress.cancel()
            snackbar.currentSnackbarData?.takeIf { it.visuals.message == progressText }?.dismiss()
            result.onSuccess { r ->
                android.util.Log.i("PankoShare", "Borrador listo, reconocido=${r.recognized}")
                controller.draftReady(r.draft)
                // Without blocking the collection (showSnackbar suspends until it's dismissed).
                val aiError = container.aiImport.takeLastError()
                if (!r.recognized || aiError != null) scope.launch {
                    snackbar.showSnackbar(
                        if (aiError != null) contextRes.getString(R.string.import_ai_failed_local, aiError)
                        // Builds without on-device OCR (foss flavor): say why nothing was read.
                        else if (!container.mediaImport.onDeviceOcr) contextRes.getString(R.string.import_image_text_needs_server)
                        else if (media is com.panko.data.SharedMedia.Pdf) contextRes.getString(R.string.import_pdf_no_text)
                        else contextRes.getString(R.string.import_photo_added),
                        withDismissAction = true,
                        duration = SnackbarDuration.Long,
                    )
                }
            }.onFailure { e ->
                if (e is kotlinx.coroutines.CancellationException) throw e
                android.util.Log.w("PankoShare", "Could not import the shared file", e)
                scope.launch { snackbar.showSnackbar(contextRes.getString(R.string.import_failed_reason, e.message ?: contextRes.getString(R.string.import_invalid_file))) }
            }
        }
    }

    // ---- Feed of the imported website: offer to follow it in Discover ----
    val offer = controller.feedOffer
    LaunchedEffect(offer) {
        if (offer == null) return@LaunchedEffect
        val r = snackbar.showSnackbar(contextRes.getString(R.string.import_feed_offer, offer.title), actionLabel = contextRes.getString(R.string.import_feed_follow), withDismissAction = true, duration = SnackbarDuration.Long)
        controller.feedOffer = null
        if (r == SnackbarResult.ActionPerformed) {
            val result = runCatching { container.discover.addFeed(offer.url, container.feeds.observeFeeds().first()) }
            snackbar.showSnackbar(
                result.fold({ contextRes.getString(R.string.import_feed_following, it) }, { it.message ?: contextRes.getString(R.string.feeds_add_failed) }),
            )
        }
    }

    if (controller.linkOpen) LinkDialog(controller)
    if (controller.instagramLoginOpen) InstagramLoginDialog(onDismiss = { controller.instagramLoginOpen = false })
    if (controller.textOpen) {
        TextImportDialog(
            onDismiss = { controller.textOpen = false },
            onImport = { draft ->
                controller.textOpen = false
                controller.draftReady(draft)
            },
        )
    }
}

/** "From photo or PDF": take a photo, choose photos or choose a PDF. */
@Composable
private fun MediaImportDialog(onDismiss: () -> Unit, onCamera: () -> Unit, onGallery: () -> Unit, onPdf: () -> Unit) {
    val container = rememberAppContainer()
    val caps by container.account.capabilities.collectAsStateWithLifecycle()
    val ai = caps.aiKind("image") || caps.aiKind("file")
    AlertDialog(
        onDismissRequest = onDismiss,
        icon = { Icon(Icons.Outlined.PhotoCamera, null) },
        title = { Text(stringResource(R.string.import_media_title)) },
        text = {
            Column {
                Text(
                    stringResource(if (ai) R.string.import_media_message_ai else R.string.import_media_message),
                    style = MaterialTheme.typography.bodyMedium,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                )
                Spacer(Modifier.height(8.dp))
                listOf(
                    Triple(R.string.import_media_camera, Icons.Outlined.PhotoCamera, onCamera),
                    Triple(R.string.import_media_gallery, Icons.Outlined.PhotoLibrary, onGallery),
                    Triple(R.string.import_media_pdf, Icons.Outlined.PictureAsPdf, onPdf),
                ).forEach { (label, icon, action) ->
                    TextButton(onClick = action, modifier = Modifier.fillMaxWidth()) {
                        Icon(icon, null, Modifier.size(ButtonDefaults.IconSize))
                        Spacer(Modifier.width(ButtonDefaults.IconSpacing))
                        Text(stringResource(label), modifier = Modifier.weight(1f))
                    }
                }
            }
        },
        confirmButton = {},
        dismissButton = { TextButton(onClick = onDismiss) { Text(stringResource(R.string.common_cancel)) } },
    )
}

@OptIn(ExperimentalMaterial3ExpressiveApi::class)
@Composable
private fun LinkDialog(controller: ImportController) {
    val context = LocalContext.current
    val contextRes = LocalResources.current
    val container = rememberAppContainer()
    val scope = rememberCoroutineScope()
    val focus = remember { FocusRequester() }
    LaunchedEffect(Unit) {
        if (controller.linkUrl.isBlank() && container.preferences.clipboardDetection.value) {
            clipboardUrl(context)?.let { controller.linkUrl = it }
        }
        if (controller.pendingAutoStart) {
            controller.pendingAutoStart = false
            controller.startLinkImport(scope)
        } else {
            runCatching { focus.requestFocus() }
        }
    }
    AlertDialog(
        onDismissRequest = { if (!controller.loading) controller.cancelLink() },
        icon = { Icon(Icons.Outlined.Language, null) },
        title = { Text(stringResource(R.string.import_link_title)) },
        text = {
            Column {
                Text(
                    stringResource(R.string.import_link_message) +
                        if (container.aiImport.available("video")) " " + stringResource(R.string.import_link_video_hint) else "",
                    style = MaterialTheme.typography.bodyMedium,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                )
                Spacer(Modifier.height(14.dp))
                OutlinedTextField(
                    value = controller.linkUrl,
                    onValueChange = { controller.linkUrl = it; controller.error = null },
                    label = { Text(stringResource(R.string.import_link_label)) },
                    placeholder = { Text("https://…") },
                    singleLine = true,
                    enabled = !controller.loading,
                    isError = controller.error != null,
                    supportingText = controller.error?.let { e -> { Text(e) } },
                    trailingIcon = {
                        IconButton(onClick = { clipboardUrl(context)?.let { controller.linkUrl = it } }) {
                            Icon(Icons.Outlined.ContentPaste, stringResource(R.string.import_paste_link))
                        }
                    },
                    keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Uri, imeAction = ImeAction.Go),
                    keyboardActions = KeyboardActions(onGo = { controller.startLinkImport(scope) }),
                    modifier = Modifier.fillMaxWidth().focusRequester(focus),
                )
                if (controller.loading) {
                    Spacer(Modifier.height(8.dp))
                    LinearWavyProgressIndicator(Modifier.fillMaxWidth())
                    Spacer(Modifier.height(8.dp))
                    val stage by container.aiImport.stage.collectAsStateWithLifecycle()
                    val label = if (controller.videoLoading) null else stage
                    Text(label ?: stringResource(R.string.import_link_progress), style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
                }
                if (controller.error != null && !controller.loading &&
                    com.panko.core.VideoPlatform.from(TextUtils.extractUrl(controller.linkUrl) ?: controller.linkUrl.trim()) == com.panko.core.VideoPlatform.INSTAGRAM
                ) {
                    TextButton(onClick = { controller.instagramLoginOpen = true }) { Text(stringResource(R.string.import_instagram_sign_in)) }
                }
            }
        },
        confirmButton = {
            Button(colors = com.panko.ui.components.accentButtonColors(), onClick = { controller.startLinkImport(scope) }, enabled = controller.linkUrl.isNotBlank() && !controller.loading) {
                Text(stringResource(R.string.term_import))
            }
        },
        dismissButton = { TextButton(onClick = { controller.cancelLink() }) { Text(stringResource(R.string.common_cancel)) } },
    )
}

@OptIn(ExperimentalMaterial3ExpressiveApi::class)
@Composable
private fun TextImportDialog(onDismiss: () -> Unit, onImport: (RecipeDraft) -> Unit) {
    var text by remember { mutableStateOf("") }
    val container = rememberAppContainer()
    val scope = rememberCoroutineScope()
    val caps by container.account.capabilities.collectAsStateWithLifecycle()
    val aiText = caps.aiKind("text")
    var aiJob by remember { mutableStateOf<Job?>(null) }
    var aiError by remember { mutableStateOf<String?>(null) }
    val context = LocalContext.current
    val contextRes = LocalResources.current
    AlertDialog(
        onDismissRequest = onDismiss,
        icon = { Icon(Icons.Outlined.Notes, null) },
        title = { Text(stringResource(R.string.import_text_title)) },
        text = {
            Column {
                Text(
                    stringResource(R.string.import_text_message),
                    style = MaterialTheme.typography.bodyMedium,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                )
                Spacer(Modifier.height(12.dp))
                OutlinedTextField(
                    value = text,
                    onValueChange = { text = it },
                    minLines = 6,
                    maxLines = 12,
                    label = { Text(stringResource(R.string.import_text_label)) },
                    modifier = Modifier.fillMaxWidth(),
                    placeholder = { Text(stringResource(R.string.import_text_placeholder)) },
                )
                Row {
                    TextButton(onClick = {
                        val cm = context.getSystemService(Context.CLIPBOARD_SERVICE) as? ClipboardManager
                        val pasted = runCatching { cm?.primaryClip?.takeIf { it.itemCount > 0 }?.getItemAt(0)?.text?.toString() }.getOrNull()
                        if (!pasted.isNullOrBlank()) text = pasted
                    }) {
                        Icon(Icons.Outlined.ContentPaste, null, Modifier.size(ButtonDefaults.IconSize))
                        Spacer(Modifier.width(ButtonDefaults.IconSpacing))
                        Text(stringResource(R.string.import_paste))
                    }
                }
                if (aiJob != null) {
                    val stage by container.aiImport.stage.collectAsStateWithLifecycle()
                    LinearWavyProgressIndicator(Modifier.fillMaxWidth())
                    Spacer(Modifier.height(6.dp))
                    Text(stage ?: stringResource(R.string.import_ai_progress), style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
                }
                aiError?.let { Text(it, style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.error) }
            }
        },
        confirmButton = {
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                // Text with AI (§6.6): only if the account has it; otherwise it doesn't even show.
                if (aiText) {
                    TextButton(
                        onClick = {
                            aiError = null
                            aiJob = scope.launch {
                                runCatching { container.aiImport.importText(text) }
                                    .onSuccess(onImport)
                                    .onFailure { e -> if (e is kotlinx.coroutines.CancellationException) throw e; aiError = e.message ?: contextRes.getString(R.string.import_failed) }
                                aiJob = null
                            }
                        },
                        enabled = text.isNotBlank() && aiJob == null,
                    ) { Text(stringResource(R.string.import_with_ai_short)) }
                }
                Button(colors = com.panko.ui.components.accentButtonColors(), onClick = { onImport(RecipeDraft.fromText(text)) }, enabled = text.isNotBlank() && aiJob == null) { Text(stringResource(R.string.common_continue)) }
            }
        },
        dismissButton = { TextButton(onClick = { aiJob?.cancel(); onDismiss() }) { Text(stringResource(R.string.common_cancel)) } },
    )
}
