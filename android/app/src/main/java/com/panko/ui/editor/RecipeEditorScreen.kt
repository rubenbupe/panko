package com.panko.ui.editor

import android.graphics.BitmapFactory
import android.net.Uri
import androidx.activity.compose.BackHandler
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.PickVisualMediaRequest
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.gestures.detectDragGestures
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.lazy.LazyRow
import androidx.compose.foundation.lazy.itemsIndexed
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.ArrowBack
import androidx.compose.material.icons.automirrored.filled.ArrowForward
import androidx.compose.material.icons.filled.Add
import androidx.compose.material.icons.filled.Close
import androidx.compose.material.icons.filled.DragIndicator
import androidx.compose.material.icons.filled.MoreVert
import androidx.compose.material.icons.filled.Remove
import androidx.compose.material.icons.filled.Star
import androidx.compose.material.icons.outlined.Sell
import androidx.compose.material.icons.outlined.AddPhotoAlternate
import androidx.compose.material.icons.outlined.ArrowDownward
import androidx.compose.material.icons.outlined.ArrowUpward
import androidx.compose.material.icons.outlined.Delete
import androidx.compose.material.icons.outlined.Folder
import androidx.compose.material.icons.outlined.History
import androidx.compose.material.icons.outlined.Language
import androidx.compose.material.icons.outlined.Schedule
import androidx.compose.material.icons.outlined.Title
import androidx.compose.material.icons.outlined.ViewAgenda
import androidx.compose.material.icons.outlined.ViewHeadline
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.ExperimentalMaterial3ExpressiveApi
import androidx.compose.material3.ListItem
import androidx.compose.material3.ListItemDefaults
import androidx.compose.material3.LoadingIndicator
import androidx.compose.material3.LocalContentColor
import androidx.compose.material3.OutlinedButton
import androidx.compose.material.icons.automirrored.filled.KeyboardArrowRight
import androidx.compose.ui.graphics.Shape
import androidx.compose.ui.input.nestedscroll.nestedScroll
import androidx.compose.material3.Button
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.TopAppBar
import androidx.compose.material3.TopAppBarDefaults
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.snapshotFlow
import androidx.lifecycle.SavedStateHandle
import androidx.lifecycle.createSavedStateHandle
import androidx.compose.runtime.MutableState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.mutableStateListOf
import androidx.compose.runtime.mutableStateMapOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.runtime.snapshots.SnapshotStateList
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.ImageBitmap
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.layout.onSizeChanged
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.KeyboardCapitalization
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.unit.dp
import com.panko.app.R
import androidx.compose.ui.zIndex
import androidx.lifecycle.ViewModel
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.lifecycle.viewModelScope
import androidx.lifecycle.viewmodel.compose.viewModel
import androidx.lifecycle.viewmodel.initializer
import androidx.lifecycle.viewmodel.viewModelFactory
import coil3.compose.AsyncImage
import com.panko.AppContainer
import com.panko.core.RecipeImporter
import com.panko.core.RecipeText
import com.panko.core.TextUtils
import com.panko.data.EditorDraftStore
import com.panko.data.ImageStore
import com.panko.data.db.RecipeEntity
import com.panko.ui.components.TagIcon
import com.panko.ui.components.FoldersTagsSheet
import com.panko.ui.components.PankoMenu
import com.panko.ui.components.rememberAppContainer
import com.panko.ui.theme.TagColors
import com.panko.ui.timer.DurationPickerDialog
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.FlowPreview
import kotlinx.coroutines.flow.debounce
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import java.io.File

/** An editable row (ingredient, step or section). */
class EditRow(val key: Long, text: String, section: Boolean) {
    var text by mutableStateOf(text)
    var isSection by mutableStateOf(section)
}

/** Editor photo: the existing main one, an existing extra (hash) or a new one (bytes). */
class EditorPhoto(
    val key: Long,
    val existingMain: Boolean = false,
    val hash: String? = null,
    val bytes: ByteArray? = null,
    val preview: ImageBitmap? = null,
)

class RecipeEditorViewModel(
    private val container: AppContainer,
    private val recipeId: String?,
    fromDraft: Boolean,
    private val saved: SavedStateHandle = SavedStateHandle(),
) : ViewModel() {
    var loading by mutableStateOf(recipeId != null)
        private set
    var saving by mutableStateOf(false)
        private set

    var title by mutableStateOf("")
    var summary by mutableStateOf("")
    var servings by mutableStateOf(0)
    var prepMinutes by mutableStateOf(0)
    var cookMinutes by mutableStateOf(0)
    var sourceUrl by mutableStateOf("")
    var notes by mutableStateOf("")
    var nutrition by mutableStateOf("")
    var tagIds by mutableStateOf<List<String>>(emptyList())
    var collectionIds by mutableStateOf<List<String>>(emptyList())
    val ingredients = mutableStateListOf<EditRow>()
    val steps = mutableStateListOf<EditRow>()
    val photos = mutableStateListOf<EditorPhoto>()

    /** Bulk editing: ingredients and steps as free text. */
    var bulkMode by mutableStateOf(false)
        private set
    var bulkIngredients by mutableStateOf("")
    var bulkSteps by mutableStateOf("")

    var original by mutableStateOf<RecipeEntity?>(null)
        private set
    private var draftSourceName: String? = null
    private var nextKey = 1L
    fun key(): Long = nextKey++
    private var initialSnapshot: List<Any?> = snapshot()

    val isNew: Boolean get() = recipeId == null

    /** Key of this editor's draft on disk ([EditorDraftStore]): the recipe id, or a new recipe's. */
    private val draftKey = recipeId ?: EditorDraftStore.NEW
    private val drafts get() = container.editorDrafts

    /** A draft left from an earlier session, offered to restore (dialog); null = none or already decided. */
    var storedDraft by mutableStateOf<EditorDraftStore.Draft?>(null)
        private set

    /** Autosave to disk starts once a stored draft was restored, discarded or there was none (it isn't overwritten first). */
    private var draftReady by mutableStateOf(false)

    /** Saved or discarded: nothing more is written to disk. */
    @Volatile private var draftClosed = false

    /** Hash file names of new photos (by [EditorPhoto.key]) so they aren't rehashed on every autosave. */
    private val photoNames = mutableMapOf<Long, String>()

    private fun snapshot(): List<Any?> = listOf(
        title.trim(), summary.trim(), servings, prepMinutes, cookMinutes, sourceUrl.trim(), notes.trim(), nutrition.trim(),
        tagIds.sorted(), collectionIds.sorted(), ingredientsText(), stepsText(), photos.map { it.key },
    )

    val hasChanges: Boolean get() = !loading && snapshot() != initialSnapshot

    init {
        if (saved.get<Boolean>(K_SAVED) == true) {
            restoreFromSavedState()
        } else if (recipeId != null) {
            viewModelScope.launch {
                container.recipes.getRecipe(recipeId)?.let { r ->
                    original = r
                    title = r.title
                    summary = r.summary
                    servings = r.servings
                    prepMinutes = r.prepMinutes
                    cookMinutes = r.cookMinutes
                    sourceUrl = r.sourceUrl ?: ""
                    notes = r.notes
                    nutrition = r.nutrition
                    tagIds = r.tagIds
                    collectionIds = r.collectionIds
                    setRows(ingredients, r.ingredientsText)
                    setRows(steps, r.stepsText)
                    if (r.imageHash != null) photos += EditorPhoto(key(), existingMain = true)
                    r.extraImageHashes.forEach { photos += EditorPhoto(key(), hash = it) }
                }
                initialSnapshot = snapshot()
                loading = false
                checkStoredDraft()
            }
        } else {
            val d = if (fromDraft) container.pendingDraft else null
            if (d != null) {
                container.pendingDraft = null
                title = d.title
                summary = d.summary
                servings = d.servings
                prepMinutes = d.prepMinutes
                cookMinutes = d.cookMinutes
                sourceUrl = d.sourceUrl ?: ""
                notes = d.notes
                nutrition = d.nutrition
                draftSourceName = d.sourceName
                setRows(ingredients, d.ingredientsText)
                setRows(steps, d.stepsText)
                viewModelScope.launch {
                    (listOfNotNull(d.imageJpeg) + d.extraImagesJpeg).forEach { addBytes(it) }
                }
                // An imported draft always counts as a change: confirmation is asked before discarding it.
                initialSnapshot = emptyList()
            } else {
                initialSnapshot = snapshot()
            }
            if (ingredients.isEmpty()) ingredients += EditRow(key(), "", false)
            if (steps.isEmpty()) steps += EditRow(key(), "", false)
            // An import starts its own draft (it replaces an earlier new-recipe one).
            if (d != null) draftReady = true else viewModelScope.launch { checkStoredDraft() }
        }
        persistDraft()
        autosaveDraft()
    }

    /** Offers the draft on disk from an earlier session, unless it matches what's on screen. */
    private suspend fun checkStoredDraft() {
        val stored = drafts.load(draftKey)
        if (stored == null || stored.copy(savedAt = 0) == currentDraft().copy(savedAt = 0)) {
            if (stored != null) drafts.clear(draftKey)
            draftReady = true
        } else {
            storedDraft = stored
        }
    }

    /** "Restore unsaved changes": applies the stored draft (it stays as unsaved changes). */
    fun restoreStoredDraft() {
        val d = storedDraft ?: return
        storedDraft = null
        title = d.title
        summary = d.summary
        servings = d.servings
        prepMinutes = d.prepMinutes
        cookMinutes = d.cookMinutes
        sourceUrl = d.sourceUrl
        notes = d.notes
        nutrition = d.nutrition
        tagIds = d.tagIds
        collectionIds = d.collectionIds
        d.sourceName?.let { draftSourceName = it }
        bulkMode = false
        setRows(ingredients, d.ingredientsText)
        setRows(steps, d.stepsText)
        if (d.bulkMode) {
            bulkIngredients = d.ingredientsText
            bulkSteps = d.stepsText
            bulkMode = true
        }
        if (ingredients.isEmpty()) ingredients += EditRow(key(), "", false)
        if (steps.isEmpty()) steps += EditRow(key(), "", false)
        viewModelScope.launch {
            photos.clear()
            for (ref in d.photos) {
                when {
                    ref == EditorDraftStore.MAIN_PHOTO -> if (original?.imageHash != null) photos += EditorPhoto(key(), existingMain = true)
                    ref.startsWith(EditorDraftStore.PENDING_PREFIX) -> drafts.photo(draftKey, ref)?.let { addBytes(it) }
                    else -> photos += EditorPhoto(key(), hash = ref)
                }
            }
            draftReady = true
        }
    }

    /** "Discard": forgets the stored draft. */
    fun discardStoredDraft() {
        storedDraft = null
        container.appScope.launch { drafts.clear(draftKey) }
        draftReady = true
    }

    /** The editor was saved or its changes discarded: the draft on disk is removed. */
    fun clearDraft() {
        draftClosed = true
        container.appScope.launch { drafts.clear(draftKey) }
    }

    /** Current state as a draft; new photos as pending refs (the bytes go in [pendingPhotoBytes]). */
    private fun currentDraft(): EditorDraftStore.Draft = EditorDraftStore.Draft(
        title = title, summary = summary, servings = servings, prepMinutes = prepMinutes, cookMinutes = cookMinutes,
        sourceUrl = sourceUrl, notes = notes, nutrition = nutrition, tagIds = tagIds, collectionIds = collectionIds,
        bulkMode = bulkMode,
        ingredientsText = if (bulkMode) bulkIngredients else rowsText(ingredients),
        stepsText = if (bulkMode) bulkSteps else rowsText(steps),
        photos = photos.mapNotNull { p ->
            when {
                p.existingMain -> EditorDraftStore.MAIN_PHOTO
                p.hash != null -> p.hash
                p.bytes != null -> EditorDraftStore.PENDING_PREFIX + photoNames.getOrPut(p.key) { ImageStore.sha256(p.bytes) + ".jpg" }
                else -> null
            }
        },
        sourceName = draftSourceName,
        savedAt = System.currentTimeMillis(),
    )

    private fun pendingPhotoBytes(): Map<String, ByteArray> = photos.mapNotNull { p ->
        val bytes = p.bytes ?: return@mapNotNull null
        if (p.existingMain || p.hash != null) return@mapNotNull null
        EditorDraftStore.PENDING_PREFIX + photoNames.getOrPut(p.key) { ImageStore.sha256(bytes) + ".jpg" } to bytes
    }.toMap()

    /** Writes the draft now: with unsaved changes it's kept, without them it's removed. */
    fun flushDraft() {
        if (!draftReady || draftClosed || loading) return
        val changed = hasChanges
        val draft = if (changed) currentDraft() else null
        val bytes = if (changed) pendingPhotoBytes() else emptyMap()
        container.appScope.launch {
            if (draftClosed) return@launch
            if (draft != null) drafts.save(draftKey, draft, bytes) else drafts.clear(draftKey)
        }
    }

    /** Autosave to disk, debounced, so unsaved changes survive the app being killed (offered on reopening). */
    @OptIn(FlowPreview::class)
    private fun autosaveDraft() {
        viewModelScope.launch {
            snapshotFlow {
                listOf(
                    title, summary, servings, prepMinutes, cookMinutes, sourceUrl, notes, nutrition, tagIds, collectionIds,
                    bulkMode, bulkIngredients, bulkSteps, rowsText(ingredients), rowsText(steps),
                    photos.map { it.key }, loading, draftReady,
                )
            }.debounce(600).collect { flushDraft() }
        }
    }

    /**
     * Draft to SavedStateHandle to survive process death (e.g. when going to the browser to copy
     * ingredients). New photos not yet saved (bytes) don't fit in the Bundle and aren't kept.
     */
    private fun persistDraft() {
        viewModelScope.launch {
            snapshotFlow {
                listOf(
                    title, summary, servings, prepMinutes, cookMinutes, sourceUrl, notes, nutrition, tagIds, collectionIds,
                    bulkMode, bulkIngredients, bulkSteps, rowsText(ingredients), rowsText(steps),
                    photos.map { it.key }, loading,
                )
            }.collect {
                if (loading) return@collect
                val photoRefs = withContext(Dispatchers.IO) { photos.toList().mapNotNull { photoRef(it) } }
                saved[K_SAVED] = true
                saved[K_TITLE] = title
                saved[K_SUMMARY] = summary
                saved[K_SERVINGS] = servings
                saved[K_PREP] = prepMinutes
                saved[K_COOK] = cookMinutes
                saved[K_URL] = sourceUrl
                saved[K_NOTES] = notes
                saved[K_NUTRITION] = nutrition
                saved[K_TAGS] = ArrayList(tagIds)
                saved[K_FOLDERS] = ArrayList(collectionIds)
                saved[K_BULK] = bulkMode
                saved[K_INGREDIENTS] = if (bulkMode) bulkIngredients else rowsText(ingredients)
                saved[K_STEPS] = if (bulkMode) bulkSteps else rowsText(steps)
                saved[K_PHOTOS] = ArrayList(photoRefs)
                saved[K_SOURCE_NAME] = draftSourceName
            }
        }
    }

    private fun restoreFromSavedState() {
        title = saved[K_TITLE] ?: ""
        summary = saved[K_SUMMARY] ?: ""
        servings = saved[K_SERVINGS] ?: 0
        prepMinutes = saved[K_PREP] ?: 0
        cookMinutes = saved[K_COOK] ?: 0
        sourceUrl = saved[K_URL] ?: ""
        notes = saved[K_NOTES] ?: ""
        nutrition = saved[K_NUTRITION] ?: ""
        tagIds = saved.get<ArrayList<String>>(K_TAGS)?.toList() ?: emptyList()
        collectionIds = saved.get<ArrayList<String>>(K_FOLDERS)?.toList() ?: emptyList()
        draftSourceName = saved[K_SOURCE_NAME]
        val ing: String = saved[K_INGREDIENTS] ?: ""
        val st: String = saved[K_STEPS] ?: ""
        if (saved.get<Boolean>(K_BULK) == true) {
            bulkIngredients = ing
            bulkSteps = st
            bulkMode = true
        }
        setRows(ingredients, ing)
        setRows(steps, st)
        if (ingredients.isEmpty()) ingredients += EditRow(key(), "", false)
        if (steps.isEmpty()) steps += EditRow(key(), "", false)
        val refs = saved.get<ArrayList<String>>(K_PHOTOS).orEmpty()
        viewModelScope.launch {
            for (ref in refs) {
                when {
                    ref == MAIN_PHOTO -> photos += EditorPhoto(key(), existingMain = true)
                    ref.startsWith(PENDING_PREFIX) -> withContext(Dispatchers.IO) {
                        File(draftDir(), ref.removePrefix(PENDING_PREFIX)).takeIf { it.exists() }?.readBytes()
                    }?.let { addBytes(it) }
                    else -> photos += EditorPhoto(key(), hash = ref)
                }
            }
        }
        // Restored = unsaved changes: confirmation is asked before discarding.
        initialSnapshot = emptyList()
        draftReady = true
        if (recipeId != null) {
            viewModelScope.launch {
                original = container.recipes.getRecipe(recipeId)
                loading = false
            }
        }
    }

    override fun onCleared() {
        // The editor closed (saved or discarded): the temporary photo copies are no longer needed.
        runCatching { File(container.imageStore.cacheDir(), "editor-draft").deleteRecursively() }
    }

    private fun draftDir(): File = File(container.imageStore.cacheDir(), "editor-draft").apply { mkdirs() }

    /** Persistable reference to a photo; new ones (bytes only) are copied to the cache to recover them. */
    private fun photoRef(p: EditorPhoto): String? = when {
        p.existingMain -> MAIN_PHOTO
        p.hash != null -> p.hash
        p.bytes != null -> {
            val name = ImageStore.sha256(p.bytes) + ".jpg"
            val f = File(draftDir(), name)
            if (!f.exists()) runCatching { f.writeBytes(p.bytes) }
            PENDING_PREFIX + name
        }
        else -> null
    }

    private companion object {
        const val MAIN_PHOTO = "__main__"
        const val PENDING_PREFIX = "pending:"
        const val K_SAVED = "draft.saved"
        const val K_TITLE = "draft.title"
        const val K_SUMMARY = "draft.summary"
        const val K_SERVINGS = "draft.servings"
        const val K_PREP = "draft.prep"
        const val K_COOK = "draft.cook"
        const val K_URL = "draft.url"
        const val K_NOTES = "draft.notes"
        const val K_NUTRITION = "draft.nutrition"
        const val K_TAGS = "draft.tags"
        const val K_FOLDERS = "draft.folders"
        const val K_BULK = "draft.bulk"
        const val K_INGREDIENTS = "draft.ingredients"
        const val K_STEPS = "draft.steps"
        const val K_PHOTOS = "draft.photos"
        const val K_SOURCE_NAME = "draft.sourceName"
    }

    private fun setRows(list: SnapshotStateList<EditRow>, text: String) {
        list.clear()
        RecipeText.lines(text).forEach { line ->
            val section = RecipeText.isSection(line)
            list += EditRow(key(), if (section) RecipeText.sectionName(line) else line, section)
        }
    }

    private fun rowsText(list: List<EditRow>): String =
        list.mapNotNull { r ->
            val t = r.text.trim()
            when {
                t.isEmpty() -> null
                r.isSection -> "${t.trimEnd(':')}:"
                else -> t
            }
        }.joinToString("\n")

    fun ingredientsText(): String = if (bulkMode) bulkIngredients.trim() else rowsText(ingredients)
    fun stepsText(): String = if (bulkMode) bulkSteps.trim() else rowsText(steps)

    fun toggleBulk() {
        if (bulkMode) {
            setRows(ingredients, bulkIngredients)
            setRows(steps, bulkSteps)
            if (ingredients.isEmpty()) ingredients += EditRow(key(), "", false)
            if (steps.isEmpty()) steps += EditRow(key(), "", false)
            bulkMode = false
        } else {
            bulkIngredients = rowsText(ingredients)
            bulkSteps = rowsText(steps)
            bulkMode = true
        }
    }

    val canSave: Boolean get() = title.isNotBlank() && !saving && !loading

    private suspend fun addBytes(bytes: ByteArray) {
        val preview = withContext(Dispatchers.Default) { BitmapFactory.decodeByteArray(bytes, 0, bytes.size)?.asImageBitmap() }
        photos += EditorPhoto(key(), bytes = bytes, preview = preview)
    }

    fun addPhotos(uris: List<Uri>) {
        viewModelScope.launch {
            for (uri in uris) {
                val bytes = withContext(Dispatchers.IO) { container.imageStore.jpegFromUri(uri) } ?: continue
                addBytes(bytes)
            }
        }
    }

    fun photoFile(p: EditorPhoto): File? = when {
        p.existingMain -> original?.let { container.recipes.imageFile(it) }
        p.hash != null -> container.recipes.blobFile(p.hash)
        else -> null
    }

    fun movePhoto(from: Int, to: Int) {
        if (from !in photos.indices || to !in photos.indices) return
        photos.add(to, photos.removeAt(from))
    }

    fun save(onSaved: (String) -> Unit) {
        if (!canSave) return
        saving = true
        viewModelScope.launch {
            val url = sourceUrl.trim().ifBlank { null }
            val sourceName = when {
                url == null -> null
                url == original?.sourceUrl -> original?.sourceName
                draftSourceName != null -> draftSourceName
                else -> RecipeImporter.sourceName(url)
            }
            // Starts from the current DB version (not the snapshot at open time): that way changes
            // that arrived via sync while editing (favorite, rating…) aren't overwritten. If it was deleted meanwhile,
            // it's restored with the edits (the user explicitly tapped Save).
            val base = original?.let { container.recipes.getRecipe(it.id) ?: it } ?: RecipeEntity(id = "")
            // Photos: the first is the main one; the rest, extras by content.
            val extras = photos.drop(1).mapNotNull { p ->
                when {
                    p.existingMain -> original?.let { container.recipes.mainImageBytes(it.id) }?.let { container.recipes.storeExtraPhoto(it) }
                    p.bytes != null -> container.recipes.storeExtraPhoto(p.bytes)
                    else -> p.hash
                }
            }.distinct()
            val first = photos.firstOrNull()
            var newImage: ByteArray? = null
            var removeImage = false
            when {
                first == null -> removeImage = true
                first.existingMain -> Unit
                first.bytes != null -> newImage = first.bytes
                first.hash != null -> newImage = withContext(Dispatchers.IO) { container.recipes.blobFile(first.hash).takeIf { it.exists() }?.readBytes() }
            }
            val entity = base.copy(
                title = title.trim(),
                summary = summary.trim(),
                servings = servings.coerceAtLeast(0),
                prepMinutes = prepMinutes.coerceAtLeast(0),
                cookMinutes = cookMinutes.coerceAtLeast(0),
                sourceUrl = url,
                sourceName = sourceName,
                ingredientsText = ingredientsText(),
                stepsText = stepsText(),
                notes = notes.trim(),
                nutrition = nutrition.trim(),
                tagIds = tagIds.distinct(),
                collectionIds = collectionIds.distinct(),
                extraImageHashes = extras,
            )
            val id = container.recipes.save(entity, newImage, removeImage)
            clearDraft()
            saving = false
            onSaved(id)
        }
    }
}

/** Full-screen editor ("Add recipe" / "Edit recipe"), with rows per ingredient and step. */
@OptIn(ExperimentalMaterial3Api::class, ExperimentalLayoutApi::class, ExperimentalMaterial3ExpressiveApi::class)
@Composable
fun RecipeEditorScreen(
    recipeId: String?,
    fromDraft: Boolean,
    onClose: () -> Unit,
    onSaved: (id: String, isNew: Boolean) -> Unit,
) {
    val container = rememberAppContainer()
    val vm: RecipeEditorViewModel = viewModel(
        factory = viewModelFactory { initializer { RecipeEditorViewModel(container, recipeId, fromDraft, createSavedStateHandle()) } },
    )
    var confirmDiscard by remember { mutableStateOf(false) }
    var menu by remember { mutableStateOf(false) }
    var editingTime by remember { mutableStateOf<String?>(null) }
    var foldersSheet by remember { mutableStateOf(false) }
    val focusKey = remember { mutableStateOf<Long?>(null) }
    val folders by remember { container.recipes.observeCollections() }.collectAsStateWithLifecycle(initialValue = emptyList())
    val tags by remember { container.recipes.observeTags() }.collectAsStateWithLifecycle(initialValue = emptyList())
    val requestClose = { if (vm.hasChanges) confirmDiscard = true else { vm.flushDraft(); onClose() } }
    BackHandler(enabled = !confirmDiscard) { requestClose() }
    // Leaving the app: the draft is written now, not after the debounce (the process may be killed).
    androidx.lifecycle.compose.LifecycleEventEffect(androidx.lifecycle.Lifecycle.Event.ON_STOP) { vm.flushDraft() }

    val picker = rememberLauncherForActivityResult(ActivityResultContracts.PickMultipleVisualMedia(10)) { uris ->
        if (uris.isNotEmpty()) vm.addPhotos(uris)
    }
    val launchPicker = { picker.launch(PickVisualMediaRequest(ActivityResultContracts.PickVisualMedia.ImageOnly)) }
    val scrollBehavior = TopAppBarDefaults.pinnedScrollBehavior()

    Scaffold(
        modifier = Modifier.nestedScroll(scrollBehavior.nestedScrollConnection),
        contentWindowInsets = WindowInsets(0, 0, 0, 0),
        topBar = {
            TopAppBar(
                title = { Text(if (vm.isNew) stringResource(R.string.editor_title_new) else stringResource(R.string.detail_edit)) },
                navigationIcon = { IconButton(onClick = requestClose) { Icon(Icons.Filled.Close, contentDescription = stringResource(R.string.common_close)) } },
                actions = {
                    Button(
                        colors = com.panko.ui.components.accentButtonColors(),
                        enabled = vm.canSave,
                        onClick = { vm.save { id -> onSaved(id, vm.isNew) } },
                        modifier = Modifier.padding(end = 2.dp),
                    ) {
                        if (vm.saving) {
                            CircularProgressIndicator(Modifier.size(ButtonDefaults.IconSize), strokeWidth = 2.dp, color = LocalContentColor.current)
                        } else {
                            Text(if (vm.isNew) stringResource(R.string.common_add) else stringResource(R.string.editor_update))
                        }
                    }
                    val bulkLabel = stringResource(if (vm.bulkMode) R.string.editor_mode_rows else R.string.editor_mode_bulk)
                    val addPhotosLabel = stringResource(R.string.editor_add_photos)
                    Box {
                        IconButton(onClick = { menu = true }) { Icon(Icons.Filled.MoreVert, stringResource(R.string.common_more)) }
                        PankoMenu(menu, { menu = false }) {
                            item(
                                bulkLabel,
                                if (vm.bulkMode) Icons.Outlined.ViewAgenda else Icons.Outlined.ViewHeadline,
                            ) { menu = false; vm.toggleBulk() }
                            item(addPhotosLabel, Icons.Outlined.AddPhotoAlternate) { menu = false; launchPicker() }
                        }
                    }
                },
                scrollBehavior = scrollBehavior,
            )
        },
    ) { padding ->
        if (vm.loading) {
            Box(Modifier.fillMaxSize().padding(padding), contentAlignment = Alignment.Center) { LoadingIndicator() }
            return@Scaffold
        }
        Box(Modifier.fillMaxSize().padding(padding).imePadding(), contentAlignment = Alignment.TopCenter) {
            Column(
                Modifier.widthIn(max = 760.dp).fillMaxWidth().verticalScroll(rememberScrollState())
                    .padding(horizontal = 16.dp, vertical = 8.dp),
                verticalArrangement = Arrangement.spacedBy(12.dp),
            ) {
                PhotosStrip(vm, onAdd = launchPicker)

                OutlinedTextField(
                    value = vm.title,
                    onValueChange = { vm.title = it },
                    label = { Text(stringResource(R.string.editor_field_title)) },
                    singleLine = true,
                    textStyle = MaterialTheme.typography.titleLarge,
                    keyboardOptions = KeyboardOptions(capitalization = KeyboardCapitalization.Sentences, imeAction = ImeAction.Next),
                    modifier = Modifier.fillMaxWidth(),
                )
                OutlinedTextField(
                    value = vm.summary,
                    onValueChange = { vm.summary = it },
                    label = { Text(stringResource(R.string.editor_field_summary)) },
                    minLines = 2,
                    keyboardOptions = KeyboardOptions(capitalization = KeyboardCapitalization.Sentences),
                    modifier = Modifier.fillMaxWidth(),
                )

                // Segmented group (M3 Expressive): three pieces joined with 2 dp gaps.
                Row(horizontalArrangement = Arrangement.spacedBy(2.dp), modifier = Modifier.padding(top = 4.dp)) {
                    InfoTile(stringResource(R.string.term_servings), segmentShape(0, 3, horizontal = true), Modifier.weight(1f)) {
                        Row(verticalAlignment = Alignment.CenterVertically) {
                            SmallRound(Icons.Filled.Remove, stringResource(R.string.editor_servings_less), enabled = vm.servings > 0) { vm.servings = (vm.servings - 1).coerceAtLeast(0) }
                            Text(
                                if (vm.servings > 0) "${vm.servings}" else "–",
                                style = MaterialTheme.typography.titleMedium,
                                modifier = Modifier.weight(1f),
                                textAlign = androidx.compose.ui.text.style.TextAlign.Center,
                            )
                            SmallRound(Icons.Filled.Add, stringResource(R.string.editor_servings_more), enabled = vm.servings < 99) { vm.servings = (vm.servings + 1).coerceAtMost(99) }
                        }
                    }
                    InfoTile(stringResource(R.string.detail_fact_prep), segmentShape(1, 3, horizontal = true), Modifier.weight(1f), onClick = { editingTime = "prep" }) {
                        TimeValue(vm.prepMinutes)
                    }
                    InfoTile(stringResource(R.string.detail_fact_cook), segmentShape(2, 3, horizontal = true), Modifier.weight(1f), onClick = { editingTime = "cook" }) {
                        TimeValue(vm.cookMinutes)
                    }
                }

                OutlinedTextField(
                    value = vm.sourceUrl,
                    onValueChange = { vm.sourceUrl = it },
                    label = { Text(stringResource(R.string.editor_field_website)) },
                    singleLine = true,
                    leadingIcon = { Icon(Icons.Outlined.Language, null) },
                    trailingIcon = if (vm.sourceUrl.isNotEmpty()) {
                        { IconButton(onClick = { vm.sourceUrl = "" }) { Icon(Icons.Filled.Close, stringResource(R.string.editor_clear_website)) } }
                    } else null,
                    keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Uri, capitalization = KeyboardCapitalization.None),
                    modifier = Modifier.fillMaxWidth(),
                )

                SectionTitle(stringResource(R.string.term_ingredients))
                if (vm.bulkMode) {
                    BulkField(vm.bulkIngredients, { vm.bulkIngredients = it }, stringResource(R.string.editor_bulk_ingredients_hint))
                } else {
                    RowsEditor(vm.ingredients, numbered = false, focusKey = focusKey, newKey = vm::key, placeholder = stringResource(R.string.editor_ingredient_placeholder))
                    AddButtons(
                        addLabel = stringResource(R.string.editor_add_ingredient),
                        onAdd = { val r = EditRow(vm.key(), "", false); vm.ingredients += r; focusKey.value = r.key },
                        onAddSection = { val r = EditRow(vm.key(), "", true); vm.ingredients += r; focusKey.value = r.key },
                    )
                }

                SectionTitle(stringResource(R.string.term_steps))
                if (vm.bulkMode) {
                    BulkField(vm.bulkSteps, { vm.bulkSteps = it }, stringResource(R.string.editor_bulk_steps_hint))
                } else {
                    RowsEditor(vm.steps, numbered = true, focusKey = focusKey, newKey = vm::key, placeholder = stringResource(R.string.editor_step_placeholder))
                    AddButtons(
                        addLabel = stringResource(R.string.editor_add_step),
                        onAdd = { val r = EditRow(vm.key(), "", false); vm.steps += r; focusKey.value = r.key },
                        onAddSection = { val r = EditRow(vm.key(), "", true); vm.steps += r; focusKey.value = r.key },
                    )
                }

                SectionTitle(stringResource(R.string.term_notes))
                BulkField(vm.notes, { vm.notes = it }, stringResource(R.string.editor_notes_hint), minLines = 3)

                SectionTitle(stringResource(R.string.detail_nutrition))
                BulkField(vm.nutrition, { vm.nutrition = it }, stringResource(R.string.editor_nutrition_hint), minLines = 2)

                SectionTitle(stringResource(R.string.editor_organize))
                EditorCard(Modifier.clickable { foldersSheet = true }) {
                    val chosenFolders = folders.filter { it.id in vm.collectionIds }
                    val chosenTags = tags.filter { it.id in vm.tagIds }
                    ListItem(
                        headlineContent = { Text(stringResource(R.string.library_folders_and_tags)) },
                        supportingContent = {
                            if (chosenFolders.isEmpty() && chosenTags.isEmpty()) {
                                Text(stringResource(R.string.editor_none))
                            } else {
                                FlowRow(
                                    Modifier.padding(top = 6.dp),
                                    horizontalArrangement = Arrangement.spacedBy(6.dp),
                                    verticalArrangement = Arrangement.spacedBy(6.dp),
                                ) {
                                    chosenFolders.forEach { f -> MiniChip(f.name) { Icon(Icons.Outlined.Folder, null, Modifier.size(16.dp)) } }
                                    chosenTags.forEach { t -> MiniChip(t.name) { TagIcon(t.color, size = 16.dp) } }
                                }
                            }
                        },
                        leadingContent = { Icon(Icons.Outlined.Sell, null) },
                        trailingContent = { Icon(Icons.AutoMirrored.Filled.KeyboardArrowRight, null) },
                        colors = ListItemDefaults.colors(containerColor = Color.Transparent),
                    )
                }
                Spacer(Modifier.height(40.dp))
            }
        }
    }

    editingTime?.let { which ->
        DurationPickerDialog(
            title = if (which == "prep") stringResource(R.string.editor_prep_time) else stringResource(R.string.editor_cook_time),
            initialMinutes = if (which == "prep") vm.prepMinutes else vm.cookMinutes,
            onDismiss = { editingTime = null },
            onConfirm = { m ->
                if (which == "prep") vm.prepMinutes = m else vm.cookMinutes = m
                editingTime = null
            },
        )
    }

    if (foldersSheet) {
        FoldersTagsSheet(
            title = stringResource(R.string.library_folders_and_tags),
            collections = folders,
            tags = tags,
            initialFolders = vm.collectionIds.toSet(),
            initialTags = vm.tagIds.toSet(),
            onDismiss = { foldersSheet = false },
            onCreateFolder = { container.recipes.createCollection(it) },
            onCreateTag = { name, color -> container.recipes.createTag(name, color) },
            onSave = { f, t, _, _ ->
                vm.collectionIds = f
                vm.tagIds = t
                foldersSheet = false
            },
        )
    }

    if (confirmDiscard) {
        AlertDialog(
            onDismissRequest = { confirmDiscard = false },
            title = { Text(if (vm.isNew) stringResource(R.string.editor_discard_recipe_title) else stringResource(R.string.editor_discard_changes_title)) },
            text = { Text(if (vm.isNew) stringResource(R.string.editor_discard_recipe_message) else stringResource(R.string.editor_discard_changes_message)) },
            confirmButton = {
                TextButton(onClick = { confirmDiscard = false; vm.clearDraft(); onClose() }) { Text(stringResource(R.string.editor_discard), color = MaterialTheme.colorScheme.error) }
            },
            dismissButton = { TextButton(onClick = { confirmDiscard = false }) { Text(stringResource(R.string.editor_keep_editing)) } },
            icon = { Icon(Icons.Outlined.Delete, null) },
        )
    }

    vm.storedDraft?.let { draft ->
        AlertDialog(
            // A choice is required: until then autosave doesn't overwrite the stored draft.
            onDismissRequest = {},
            title = { Text(stringResource(R.string.editor_restore_draft_title)) },
            text = {
                Text(stringResource(R.string.editor_restore_draft_message, com.panko.core.RelativeTime.format(draft.savedAt, System.currentTimeMillis())))
            },
            confirmButton = { TextButton(onClick = { vm.restoreStoredDraft() }) { Text(stringResource(R.string.editor_restore_draft)) } },
            dismissButton = { TextButton(onClick = { vm.discardStoredDraft() }) { Text(stringResource(R.string.editor_discard)) } },
            icon = { Icon(Icons.Outlined.History, null) },
        )
    }
}

// ---------- Fotos ----------

@Composable
private fun PhotosStrip(vm: RecipeEditorViewModel, onAdd: () -> Unit) {
    if (vm.photos.isEmpty()) {
        Surface(
            onClick = onAdd,
            shape = MaterialTheme.shapes.extraLarge,
            color = MaterialTheme.colorScheme.surfaceContainer,
            modifier = Modifier.fillMaxWidth().height(160.dp),
        ) {
            Column(horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.Center) {
                Surface(shape = CircleShape, color = MaterialTheme.colorScheme.surfaceContainerHighest, contentColor = MaterialTheme.colorScheme.onSurface) {
                    Icon(Icons.Outlined.AddPhotoAlternate, null, modifier = Modifier.padding(16.dp).size(28.dp))
                }
                Spacer(Modifier.height(10.dp))
                Text(stringResource(R.string.editor_add_photos), style = MaterialTheme.typography.labelLarge)
            }
        }
        return
    }
    LazyRow(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
        itemsIndexed(vm.photos, key = { _, p -> p.key }) { i, p ->
            var menu by remember { mutableStateOf(false) }
            val main = i == 0
            Box(Modifier.animateItem()) {
                Box(
                    Modifier.size(if (main) 168.dp else 120.dp, 150.dp).clip(MaterialTheme.shapes.large)
                        .background(MaterialTheme.colorScheme.surfaceContainerHighest)
                        .clickable { menu = true },
                ) {
                    val file = vm.photoFile(p)
                    when {
                        p.preview != null -> Image(p.preview, stringResource(R.string.editor_photo_n, i + 1), contentScale = ContentScale.Crop, modifier = Modifier.fillMaxSize())
                        file != null -> AsyncImage(model = file, contentDescription = stringResource(R.string.editor_photo_n, i + 1), contentScale = ContentScale.Crop, modifier = Modifier.fillMaxSize())
                    }
                    if (main) {
                        Surface(
                            shape = MaterialTheme.shapes.small,
                            color = MaterialTheme.colorScheme.surface,
                            contentColor = MaterialTheme.colorScheme.onSurface,
                            modifier = Modifier.align(Alignment.BottomStart).padding(8.dp),
                        ) {
                            Row(Modifier.padding(horizontal = 8.dp, vertical = 4.dp), verticalAlignment = Alignment.CenterVertically) {
                                Icon(Icons.Filled.Star, null, modifier = Modifier.size(14.dp))
                                Spacer(Modifier.width(4.dp))
                                Text(stringResource(R.string.editor_photo_main), style = MaterialTheme.typography.labelMedium)
                            }
                        }
                    }
                }
                val useMainLabel = stringResource(R.string.editor_photo_use_main)
                val moveLeftLabel = stringResource(R.string.editor_photo_move_left)
                val moveRightLabel = stringResource(R.string.editor_photo_move_right)
                val deletePhotoLabel = stringResource(R.string.editor_photo_delete)
                PankoMenu(menu, { menu = false }) {
                    group {
                        if (!main) item(useMainLabel, Icons.Filled.Star) { menu = false; vm.movePhoto(i, 0) }
                        if (i > 0) item(moveLeftLabel, Icons.AutoMirrored.Filled.ArrowBack) { menu = false; vm.movePhoto(i, i - 1) }
                        if (i < vm.photos.lastIndex) item(moveRightLabel, Icons.AutoMirrored.Filled.ArrowForward) { menu = false; vm.movePhoto(i, i + 1) }
                    }
                    group { destructiveItem(deletePhotoLabel, Icons.Outlined.Delete) { menu = false; vm.photos.remove(p) } }
                }
            }
        }
        item(key = "add") {
            Surface(
                onClick = onAdd,
                shape = MaterialTheme.shapes.large,
                color = MaterialTheme.colorScheme.surfaceContainer,
                modifier = Modifier.size(110.dp, 150.dp),
            ) {
                Column(horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.Center) {
                    Surface(shape = CircleShape, color = MaterialTheme.colorScheme.surfaceContainerHighest, contentColor = MaterialTheme.colorScheme.onSurface) {
                        Icon(Icons.Outlined.AddPhotoAlternate, stringResource(R.string.editor_add_photos), modifier = Modifier.padding(12.dp).size(24.dp))
                    }
                    Spacer(Modifier.height(8.dp))
                    Text(stringResource(R.string.common_add), style = MaterialTheme.typography.labelLarge)
                }
            }
        }
    }
}

// ---------- Filas ----------

@Composable
private fun RowsEditor(
    rows: SnapshotStateList<EditRow>,
    numbered: Boolean,
    focusKey: MutableState<Long?>,
    newKey: () -> Long,
    placeholder: String,
) {
    val heights = remember { mutableStateMapOf<Long, Int>() }
    var dragging by remember { mutableStateOf<Long?>(null) }
    var dragOffset by remember { mutableFloatStateOf(0f) }

    fun swap(a: Int, b: Int) {
        val t = rows[a]
        rows[a] = rows[b]
        rows[b] = t
    }

    // During the drag the list isn't reordered (the node doesn't move mid-gesture): the target is
    // computed and the other rows shift visually; on release the move is committed.
    val from = dragging?.let { k -> rows.indexOfFirst { it.key == k } } ?: -1
    val draggedHeight = dragging?.let { heights[it] } ?: 0
    val target = run {
        if (from < 0) return@run -1
        var t = from
        var acc = 0f
        if (dragOffset > 0) {
            while (t < rows.lastIndex) {
                val h = heights[rows[t + 1].key] ?: break
                if (dragOffset > acc + h / 2f) { acc += h; t++ } else break
            }
        } else {
            while (t > 0) {
                val h = heights[rows[t - 1].key] ?: break
                if (-dragOffset > acc + h / 2f) { acc += h; t-- } else break
            }
        }
        t
    }

    // M3 Expressive segmented list: each row is its own tonal piece, with 2 dp gaps and large corners
    // only at the group ends (no dividers).
    Column(Modifier.fillMaxWidth()) {
        var n = 0
        rows.forEachIndexed { index, row ->
            if (!row.isSection) n++
            val number = n
            androidx.compose.runtime.key(row.key) {
                val isDragging = dragging == row.key
                val shift = when {
                    from < 0 || isDragging -> 0f
                    from < target && index in (from + 1)..target -> -draggedHeight.toFloat()
                    from > target && index in target until from -> draggedHeight.toFloat()
                    else -> 0f
                }
                val animatedShift by androidx.compose.animation.core.animateFloatAsState(shift, label = "rowShift")
                val shape = if (isDragging) MaterialTheme.shapes.large else segmentShape(index, rows.size)
                Box(
                    Modifier.onSizeChanged { heights[row.key] = it.height }
                        .zIndex(if (isDragging) 1f else 0f)
                        .graphicsLayer { translationY = if (isDragging) dragOffset else if (from < 0) 0f else animatedShift }
                        .padding(top = if (index > 0) 2.dp else 0.dp),
                ) {
                  Surface(
                    shape = shape,
                    color = when {
                        isDragging -> MaterialTheme.colorScheme.surfaceContainerHighest
                        row.isSection -> MaterialTheme.colorScheme.surfaceContainerHigh
                        else -> MaterialTheme.colorScheme.surfaceContainer
                    },
                    shadowElevation = if (isDragging) 6.dp else 0.dp,
                    modifier = Modifier.fillMaxWidth(),
                  ) {
                    RowItem(
                        row = row,
                        number = if (numbered && !row.isSection) number else null,
                        placeholder = if (row.isSection) stringResource(R.string.editor_section_name) else placeholder,
                        focusKey = focusKey,
                        canUp = index > 0,
                        canDown = index < rows.lastIndex,
                        dragHandle = Modifier.pointerInput(row.key) {
                            fun finish(commit: Boolean) {
                                val f = rows.indexOfFirst { it.key == dragging }
                                if (commit && f >= 0) {
                                    // Recompute the target with the final state.
                                    var t = f
                                    var acc = 0f
                                    if (dragOffset > 0) {
                                        while (t < rows.lastIndex) {
                                            val h = heights[rows[t + 1].key] ?: break
                                            if (dragOffset > acc + h / 2f) { acc += h; t++ } else break
                                        }
                                    } else {
                                        while (t > 0) {
                                            val h = heights[rows[t - 1].key] ?: break
                                            if (-dragOffset > acc + h / 2f) { acc += h; t-- } else break
                                        }
                                    }
                                    if (t != f) rows.add(t, rows.removeAt(f))
                                }
                                dragging = null
                                dragOffset = 0f
                            }
                            detectDragGestures(
                                onDragStart = { dragging = row.key; dragOffset = 0f },
                                onDragEnd = { finish(true) },
                                onDragCancel = { finish(false) },
                                onDrag = { change, amount ->
                                    change.consume()
                                    dragOffset += amount.y
                                },
                            )
                        },
                        onNext = {
                            val r = EditRow(newKey(), "", false)
                            rows.add(rows.indexOf(row) + 1, r)
                            focusKey.value = r.key
                        },
                        onPasteLines = { lines ->
                            val at = rows.indexOf(row)
                            row.text = lines.first()
                            lines.drop(1).forEachIndexed { k, l ->
                                val s = RecipeText.isSection(l)
                                rows.add(at + 1 + k, EditRow(newKey(), if (s) RecipeText.sectionName(l) else l, s))
                            }
                        },
                        onMove = { delta -> val i = rows.indexOf(row); if (i + delta in rows.indices) swap(i, i + delta) },
                        onDelete = { rows.remove(row) },
                    )
                  }
                }
            }
        }
        if (rows.isEmpty()) {
            EditorCard {
                Text(
                    stringResource(R.string.editor_empty),
                    style = MaterialTheme.typography.bodyMedium,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                    modifier = Modifier.padding(16.dp),
                )
            }
        }
    }
}

@Composable
private fun RowItem(
    row: EditRow,
    number: Int?,
    placeholder: String,
    focusKey: MutableState<Long?>,
    canUp: Boolean,
    canDown: Boolean,
    dragHandle: Modifier,
    onNext: () -> Unit,
    onPasteLines: (List<String>) -> Unit,
    onMove: (Int) -> Unit,
    onDelete: () -> Unit,
) {
    val focus = remember { FocusRequester() }
    var menu by remember { mutableStateOf(false) }
    LaunchedEffect(focusKey.value) {
        if (focusKey.value == row.key) {
            focus.requestFocus()
            focusKey.value = null
        }
    }
    Row(
        Modifier.fillMaxWidth().heightIn(min = 48.dp).padding(start = 2.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Box(dragHandle.size(36.dp, 44.dp), contentAlignment = Alignment.Center) {
            Icon(Icons.Filled.DragIndicator, stringResource(R.string.editor_drag_to_reorder), tint = MaterialTheme.colorScheme.outline, modifier = Modifier.size(20.dp))
        }
        if (number != null) {
            Box(
                Modifier.padding(end = 12.dp).size(28.dp).background(MaterialTheme.colorScheme.primaryContainer, CircleShape),
                contentAlignment = Alignment.Center,
            ) {
                Text("$number", style = MaterialTheme.typography.labelLarge, color = MaterialTheme.colorScheme.onPrimaryContainer)
            }
        }
        PlainField(
            value = row.text,
            onValueChange = { v ->
                if (v.contains('\n')) {
                    val lines = v.lines().map { it.trim() }.filter { it.isNotEmpty() }
                    if (lines.size > 1) onPasteLines(lines) else { row.text = v.replace("\n", ""); onNext() }
                } else {
                    row.text = v
                }
            },
            placeholder = placeholder,
            singleLine = false,
            imeAction = ImeAction.Next,
            onImeAction = onNext,
            textStyle = if (row.isSection) {
                MaterialTheme.typography.titleMedium.copy(color = MaterialTheme.colorScheme.primary)
            } else {
                MaterialTheme.typography.bodyLarge
            },
            modifier = Modifier.weight(1f).padding(vertical = 12.dp).focusRequester(focus),
        )
        val moveUpLabel = stringResource(R.string.editor_row_move_up)
        val moveDownLabel = stringResource(R.string.editor_row_move_down)
        val convertLabel = stringResource(if (row.isSection) R.string.editor_row_to_normal else R.string.editor_row_to_section)
        val deleteLabel = stringResource(R.string.common_delete)
        Box {
            IconButton(onClick = { menu = true }, modifier = Modifier.size(40.dp)) {
                Icon(Icons.Filled.MoreVert, stringResource(R.string.editor_row_options), tint = MaterialTheme.colorScheme.onSurfaceVariant, modifier = Modifier.size(20.dp))
            }
            PankoMenu(menu, { menu = false }) {
                group {
                    if (canUp) item(moveUpLabel, Icons.Outlined.ArrowUpward) { menu = false; onMove(-1) }
                    if (canDown) item(moveDownLabel, Icons.Outlined.ArrowDownward) { menu = false; onMove(1) }
                    item(convertLabel, Icons.Outlined.Title) {
                        menu = false
                        row.isSection = !row.isSection
                    }
                }
                group { destructiveItem(deleteLabel, Icons.Outlined.Delete) { menu = false; onDelete() } }
            }
        }
    }
}

@Composable
private fun AddButtons(addLabel: String, onAdd: () -> Unit, onAddSection: () -> Unit) {
    Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
        androidx.compose.material3.Button(onClick = onAdd, colors = com.panko.ui.components.neutralButtonColors()) {
            Icon(Icons.Filled.Add, null, Modifier.size(ButtonDefaults.IconSize))
            Spacer(Modifier.width(ButtonDefaults.IconSpacing))
            Text(addLabel)
        }
        OutlinedButton(onClick = onAddSection) {
            Icon(Icons.Outlined.Title, null, Modifier.size(ButtonDefaults.IconSize))
            Spacer(Modifier.width(ButtonDefaults.IconSpacing))
            Text(stringResource(R.string.editor_add_section))
        }
    }
}

// ---------- Piezas ----------

@Composable
private fun EditorCard(modifier: Modifier = Modifier, content: @Composable ColumnScope.() -> Unit) {
    Surface(
        color = MaterialTheme.colorScheme.surfaceContainer,
        shape = MaterialTheme.shapes.large,
        modifier = modifier.fillMaxWidth().clip(MaterialTheme.shapes.large),
    ) { Column(content = content) }
}

/**
 * Shape of a piece in an M3 Expressive segmented group: large corners (shapes.large) at the group
 * ends and small ones (extraSmall) between pieces.
 */
@Composable
private fun segmentShape(index: Int, count: Int, horizontal: Boolean = false): Shape {
    val big = 16.dp
    val small = 4.dp
    val first = index == 0
    val last = index == count - 1
    return if (horizontal) {
        RoundedCornerShape(
            topStart = if (first) big else small, bottomStart = if (first) big else small,
            topEnd = if (last) big else small, bottomEnd = if (last) big else small,
        )
    } else {
        RoundedCornerShape(
            topStart = if (first) big else small, topEnd = if (first) big else small,
            bottomStart = if (last) big else small, bottomEnd = if (last) big else small,
        )
    }
}

@Composable
private fun SectionTitle(text: String) {
    Text(
        text,
        style = MaterialTheme.typography.titleLarge,
        modifier = Modifier.padding(start = 4.dp, top = 16.dp),
    )
}

@Composable
private fun InfoTile(label: String, shape: Shape, modifier: Modifier = Modifier, onClick: (() -> Unit)? = null, content: @Composable () -> Unit) {
    Surface(
        color = MaterialTheme.colorScheme.surfaceContainer,
        shape = shape,
        modifier = modifier.heightIn(min = 80.dp).clip(shape)
            .then(if (onClick != null) Modifier.clickable(onClick = onClick) else Modifier),
    ) {
        Column(Modifier.padding(horizontal = 10.dp, vertical = 12.dp), horizontalAlignment = Alignment.CenterHorizontally) {
            Text(label, style = MaterialTheme.typography.labelMedium, color = MaterialTheme.colorScheme.onSurfaceVariant, maxLines = 1)
            Spacer(Modifier.height(8.dp))
            content()
        }
    }
}

@Composable
private fun TimeValue(minutes: Int) {
    Row(verticalAlignment = Alignment.CenterVertically) {
        Icon(Icons.Outlined.Schedule, null, tint = MaterialTheme.colorScheme.primary, modifier = Modifier.size(16.dp))
        Spacer(Modifier.width(6.dp))
        Text(
            if (minutes > 0) TextUtils.formatMinutes(minutes) else stringResource(R.string.common_add),
            style = MaterialTheme.typography.titleMedium,
            color = if (minutes > 0) MaterialTheme.colorScheme.onSurface else MaterialTheme.colorScheme.primary,
            maxLines = 1,
        )
    }
}

@Composable
private fun SmallRound(icon: androidx.compose.ui.graphics.vector.ImageVector, description: String, enabled: Boolean, onClick: () -> Unit) {
    androidx.compose.material3.FilledIconButton(onClick = onClick, enabled = enabled, colors = com.panko.ui.components.neutralIconButtonColors(), modifier = Modifier.size(32.dp)) {
        Icon(icon, description, modifier = Modifier.size(18.dp))
    }
}

@Composable
private fun MiniChip(label: String, leading: @Composable () -> Unit) {
    Surface(
        shape = MaterialTheme.shapes.small,
        color = MaterialTheme.colorScheme.surfaceContainerHigh,
        contentColor = MaterialTheme.colorScheme.onSurface,
    ) {
        Row(Modifier.height(28.dp).padding(horizontal = 8.dp), verticalAlignment = Alignment.CenterVertically) {
            leading()
            Spacer(Modifier.width(6.dp))
            Text(label, style = MaterialTheme.typography.labelLarge)
        }
    }
}

@Composable
private fun BulkField(value: String, onValueChange: (String) -> Unit, placeholder: String, minLines: Int = 8) {
    OutlinedTextField(
        value = value,
        onValueChange = onValueChange,
        placeholder = { Text(placeholder) },
        minLines = minLines,
        keyboardOptions = KeyboardOptions(capitalization = KeyboardCapitalization.Sentences),
        modifier = Modifier.fillMaxWidth(),
    )
}

/** Borderless field inside a piece of the segmented list (ingredients and steps). */
@Composable
private fun PlainField(
    value: String,
    onValueChange: (String) -> Unit,
    placeholder: String,
    modifier: Modifier = Modifier,
    singleLine: Boolean = true,
    textStyle: TextStyle = MaterialTheme.typography.bodyLarge,
    keyboardType: KeyboardType = KeyboardType.Text,
    imeAction: ImeAction = ImeAction.Default,
    onImeAction: (() -> Unit)? = null,
) {
    val color = MaterialTheme.colorScheme.onSurface
    BasicTextField(
        value = value,
        onValueChange = onValueChange,
        singleLine = singleLine,
        textStyle = textStyle.copy(color = if (textStyle.color == Color.Unspecified) color else textStyle.color),
        cursorBrush = SolidColor(MaterialTheme.colorScheme.primary),
        keyboardOptions = KeyboardOptions(
            keyboardType = keyboardType,
            capitalization = if (keyboardType == KeyboardType.Uri) KeyboardCapitalization.None else KeyboardCapitalization.Sentences,
            imeAction = imeAction,
        ),
        keyboardActions = KeyboardActions(onNext = { onImeAction?.invoke() }, onDone = { onImeAction?.invoke() }),
        modifier = modifier,
        decorationBox = { inner ->
            Box {
                if (value.isEmpty()) Text(placeholder, style = textStyle, color = MaterialTheme.colorScheme.onSurfaceVariant.copy(alpha = 0.6f))
                inner()
            }
        },
    )
}
