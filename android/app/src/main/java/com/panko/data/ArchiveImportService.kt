package com.panko.data

import android.content.Context
import android.net.Uri
import android.provider.OpenableColumns
import androidx.room3.withWriteTransaction
import com.panko.app.R
import com.panko.core.importers.ArchiveContainer
import com.panko.core.importers.ArchiveFormat
import com.panko.core.importers.ArchiveImporter
import com.panko.core.importers.ArchiveRecipe
import com.panko.core.importers.Detection
import com.panko.core.importers.FormatDetector
import com.panko.core.importers.ImportItem
import com.panko.core.importers.ImportRules
import com.panko.core.importers.ZipSource
import com.panko.data.db.CollectionEntity
import com.panko.data.db.PankoDatabase
import com.panko.data.db.RecipeEntity
import com.panko.data.db.TagEntity
import com.panko.i18n.AppLocale
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.NonCancellable
import kotlinx.coroutines.currentCoroutineContext
import kotlinx.coroutines.ensureActive
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import java.io.File
import kotlin.coroutines.cancellation.CancellationException

/**
 * Import from other apps (docs/IMPORTERS.md §1, §4–§10): Paprika, Mela, Recipe Keeper, Mealie, Crouton and schema.org.
 * Each file is copied to the cache (zips are read through the central directory, entry by entry), the format is detected
 * by content ([FormatDetector]) and recipes are imported one by one ([ArchiveImporter]) saving in transactions of [BATCH].
 * Photos are re-encoded as JPEG of ≤ 1600 px ([ImageStore.jpegFullSize]). Only adds (duplicates per §1); a
 * trashed recipe with the same id is restored. Everything ends up dirty.
 *
 * Lives in the container (appScope): survives rotations and leaving Settings; the UI observes [state].
 */
class ArchiveImportService(
    private val context: Context,
    private val db: PankoDatabase,
    private val images: ImageStore,
    private val scope: CoroutineScope,
) {
    sealed interface State {
        data object Idle : State
        /** [format] null while the file is being prepared; [total] null = not known yet. */
        data class Running(val format: ArchiveFormat?, val done: Int, val total: Int?) : State
        data class Finished(val imported: Int, val skipped: Int, val failed: List<String>, val cancelled: Boolean) : State
        /** No file recognized (§10 step 2). */
        data class Unrecognized(val fileName: String) : State
    }

    private val _state = MutableStateFlow<State>(State.Idle)
    val state: StateFlow<State> = _state.asStateFlow()
    private var job: Job? = null

    fun start(uris: List<Uri>) {
        if (uris.isEmpty() || _state.value is State.Running) return
        _state.value = State.Running(null, 0, null)
        job = scope.launch(Dispatchers.IO) { run(uris) }
    }

    fun cancel() {
        job?.cancel()
    }

    /** Closes the summary or the notice. */
    fun dismiss() {
        if (_state.value is State.Finished || _state.value is State.Unrecognized) _state.value = State.Idle
    }

    private class Counters {
        var done = 0
        var total = 0
        var totalKnown = true
        var imported = 0
        var skipped = 0
        val failed = mutableListOf<String>()
    }

    private class Input(val name: String, val file: File, val detection: Detection)

    private suspend fun run(uris: List<Uri>) {
        val counters = Counters()
        var cancelled = false
        val dir = File(context.cacheDir, "archive-import").apply { deleteRecursively(); mkdirs() }
        try {
            // 1. Copy and detect.
            val inputs = mutableListOf<Input>()
            val unknown = mutableListOf<String>()
            uris.forEachIndexed { i, uri ->
                currentCoroutineContext().ensureActive()
                val name = context.uriDisplayName(uri) ?: AppLocale.str(R.string.data_file_fallback)
                try {
                    val file = File(dir, "in-$i")
                    val input = context.contentResolver.openInputStream(uri) ?: error(AppLocale.str(R.string.data_open_failed))
                    input.use { src -> file.outputStream().use { src.copyTo(it, 64 * 1024) } }
                    val detection = FormatDetector.detect(name, file)
                    if (detection.format == ArchiveFormat.UNKNOWN) unknown += name else inputs += Input(name, file, detection)
                } catch (e: CancellationException) {
                    throw e
                } catch (e: Exception) {
                    android.util.Log.w(TAG, "Could not read $name", e)
                    unknown += name
                }
            }
            if (inputs.isEmpty()) {
                withContext(NonCancellable) { _state.value = State.Unrecognized(unknown.firstOrNull() ?: "") }
                return
            }
            counters.failed += unknown
            val format = inputs.first().detection.format
            fun progress() {
                _state.value = State.Running(format, counters.done, if (counters.totalKnown) counters.total else null)
            }
            progress()

            // 2. Import recipe by recipe.
            val session = Session()
            try {
                session.load()
                for (input in inputs) {
                    currentCoroutineContext().ensureActive()
                    try {
                        val zip = if (input.detection.container == ArchiveContainer.ZIP) ZipSource(input.file) else null
                        try {
                            val bytes = if (zip == null) input.file.readBytes() else null
                            for (item in ArchiveImporter.items(input.name, input.detection, zip, bytes)) {
                                currentCoroutineContext().ensureActive()
                                when (item) {
                                    is ImportItem.Total -> counters.total += item.count
                                    is ImportItem.Failed -> {
                                        android.util.Log.w(TAG, "Error in ${item.entry}: ${item.reason}")
                                        counters.failed += item.entry
                                        counters.done++
                                    }
                                    is ImportItem.Recipe -> {
                                        try {
                                            if (session.add(item.recipe)) counters.imported++ else counters.skipped++
                                        } catch (e: CancellationException) {
                                            throw e
                                        } catch (e: Throwable) {
                                            if (e !is Exception && e !is OutOfMemoryError) throw e
                                            android.util.Log.w(TAG, "Error importing ${item.entry}", e)
                                            counters.failed += item.recipe.title.ifEmpty { item.entry }
                                        }
                                        counters.done++
                                    }
                                }
                                progress()
                                if (session.pendingCount >= BATCH) session.flush()
                            }
                        } finally {
                            zip?.close()
                        }
                    } catch (e: CancellationException) {
                        throw e
                    } catch (e: Exception) {
                        // Unreadable container (unreadable_file): what was already read stays; the file is noted.
                        android.util.Log.w(TAG, "Could not read ${input.name}", e)
                        counters.failed += input.name
                        counters.totalKnown = false
                    }
                }
            } finally {
                withContext(NonCancellable) { runCatching { session.flush() } }
            }
        } catch (e: CancellationException) {
            cancelled = true
        } finally {
            withContext(NonCancellable) {
                dir.deleteRecursively()
                if (_state.value !is State.Unrecognized) {
                    _state.value = State.Finished(counters.imported, counters.skipped, counters.failed.toList(), cancelled)
                }
            }
        }
    }

    /** Duplicate state, tags/folders and pending batch of an import. */
    private inner class Session {
        private val dedupe = ImportRules.Dedupe()
        private val tagsByName = HashMap<String, TagEntity>()
        private val foldersByName = HashMap<String, CollectionEntity>()
        private val pendingRecipes = mutableListOf<RecipeEntity>()
        private val pendingTags = mutableListOf<TagEntity>()
        private val pendingFolders = mutableListOf<CollectionEntity>()
        val pendingCount get() = pendingRecipes.size

        suspend fun load() {
            db.recipeDao().getAll().forEach { r -> dedupe.addExisting(r.id, r.title, r.sourceUrl) }
            db.tagDao().getAll().forEach { t -> tagsByName.putIfAbsent(ImportRules.nameKey(t.name), t) }
            db.collectionDao().getAll().forEach { c -> foldersByName.putIfAbsent(ImportRules.nameKey(c.name), c) }
        }

        /** true = imported (or restored); false = already there. */
        suspend fun add(r: ArchiveRecipe): Boolean {
            var existing: RecipeEntity? = null
            if (!dedupe.isActive(r.id)) {
                existing = db.recipeDao().getAny(r.id)
                // Same id in another space and not deleted: already there.
                if (existing != null && !existing.deleted) return false
            }
            val decision = dedupe.decide(r.id, r.title, r.sourceUrl, inTrash = existing?.deleted == true)
            if (decision == ImportRules.Decision.SKIP) return false

            val ts = now()
            val tagIds = r.tags.map { tag ->
                tagsByName.getOrPut(ImportRules.nameKey(tag.name)) {
                    TagEntity(id = newId(), name = tag.name, color = tag.color, createdAt = ts, updatedAt = ts, dirty = true)
                        .also { pendingTags += it }
                }.id
            }.distinct()
            val folderIds = r.folders.map { name ->
                foldersByName.getOrPut(ImportRules.nameKey(name)) {
                    CollectionEntity(id = newId(), name = name, createdAt = ts, updatedAt = ts, dirty = true)
                        .also { pendingFolders += it }
                }.id
            }.distinct()

            // Photos: the first → main, the rest → additional (max 20); anything that isn't an image is skipped without error.
            var imageHash: String? = null
            val extras = mutableListOf<String>()
            var used = 0
            for (photo in r.photos) {
                if (used >= ImportRules.MAX_PHOTOS) break
                currentCoroutineContext().ensureActive()
                val raw = runCatching { photo.load() }.getOrNull() ?: continue
                if (!ImportRules.isImage(raw)) continue
                val jpeg = images.jpegFullSize(raw) ?: continue
                used++
                if (imageHash == null) {
                    images.write(r.id, jpeg)
                    imageHash = ImageStore.sha256(jpeg)
                } else {
                    extras += images.writeBlob(jpeg)
                }
            }
            if (imageHash == null) images.delete(r.id) // restored without a photo: don't leave the old one

            pendingRecipes += RecipeEntity(
                id = r.id,
                title = r.title,
                summary = r.summary,
                sourceUrl = r.sourceUrl,
                sourceName = r.sourceName,
                imageHash = imageHash,
                servings = r.servings,
                prepMinutes = r.prepMinutes,
                cookMinutes = r.cookMinutes,
                ingredientsText = r.ingredientsText,
                stepsText = r.stepsText,
                notes = r.notes,
                rating = r.rating,
                isFavorite = r.isFavorite,
                collectionIds = folderIds,
                createdAt = r.createdAt ?: ts,
                updatedAt = ts,
                deleted = false,
                dirty = true,
                nutrition = r.nutrition,
                tagIds = tagIds,
                extraImageHashes = extras.distinct(),
                spaceId = existing?.spaceId,
            )
            dedupe.accept(r.id, r.sourceUrl)
            return true
        }

        suspend fun flush() {
            if (pendingRecipes.isEmpty() && pendingTags.isEmpty() && pendingFolders.isEmpty()) return
            val tags = pendingTags.toList()
            val folders = pendingFolders.toList()
            val recipes = pendingRecipes.toList()
            db.withWriteTransaction {
                db.tagDao().upsertAll(tags)
                db.collectionDao().upsertAll(folders)
                db.recipeDao().upsertAll(recipes)
            }
            pendingTags.clear()
            pendingFolders.clear()
            pendingRecipes.clear()
        }
    }

    companion object {
        const val BATCH = 20
        private const val TAG = "ArchiveImport"

        private val archiveExtensions = listOf(
            ".crumb", ".zip", ".paprikarecipes", ".paprikarecipe", ".melarecipes", ".melarecipe", ".json", ".html", ".htm",
        )
        private val archiveMimeTypes = setOf(
            "application/zip", "application/x-zip-compressed", "application/json", "application/gzip", "application/x-gzip",
            "text/html", "application/octet-stream",
        )

        /** Does an opened/shared file go to the importer? (by name or MIME type; the format is detected by content). */
        fun accepts(name: String?, mimeType: String?): Boolean =
            (name != null && archiveExtensions.any { name.endsWith(it, ignoreCase = true) }) ||
                (mimeType != null && mimeType.lowercase().substringBefore(';').trim() in archiveMimeTypes)
    }
}

/** Reads the display name of a shared Uri. */
fun Context.uriDisplayName(uri: Uri): String? = runCatching {
    contentResolver.query(uri, arrayOf(OpenableColumns.DISPLAY_NAME), null, null, null)?.use { c ->
        if (c.moveToFirst()) c.getString(0) else null
    }
}.getOrNull() ?: uri.lastPathSegment?.substringAfterLast('/')
