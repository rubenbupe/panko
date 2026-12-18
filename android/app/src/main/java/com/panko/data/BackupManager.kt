package com.panko.data

import com.panko.app.R
import com.panko.data.db.RecipeEntity
import com.panko.i18n.AppLocale
import com.panko.sync.PankoExport
import com.panko.sync.RecordCodec
import com.panko.sync.RecordTypes
import com.panko.sync.SyncJson
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.decodeFromStream
import kotlinx.serialization.json.jsonObject
import java.io.BufferedInputStream
import java.io.Closeable
import java.io.File
import java.io.InputStream
import java.io.OutputStream
import java.util.UUID
import java.util.zip.ZipFile

/**
 * `.panko` files (docs/PANKO-FORMAT.md), told apart by content, not by extension.
 *
 * Export = ZIP archive: `manifest.json` ([PankoExport.manifest]), `panko.json` (the `panko.export` v1 document,
 * [PankoExport.document], identical to the web's and iOS's) and the photos as `photos/<sha256>.<ext>`.
 *
 * Import accepts exactly two things: a `.panko` archive whose `panko.json` is a `panko.export` v1 document (from any
 * platform, losslessly; a single recipe export is that archive with one recipe) and a single recipe document
 * (`panko.recipe`, plain, import only, no photos). Anything else is not a Panko file.
 */
class BackupManager(
    private val images: ImageStore,
    /** Every exported/imported record goes through sync records; null = unavailable (tests). */
    private val syncEngine: (() -> com.panko.sync.SyncEngine)? = null,
) {

    data class ImportResult(
        val recipes: Int,
        val collections: Int,
        val mealPlan: Int,
        val shopping: Int,
        val tags: Int = 0,
        val feeds: Int = 0,
        val cookLogs: Int = 0,
    )

    /**
     * Writes the `panko.export` v1 document of the active space (or the local-only library) — the same document the
     * web and iOS write — then its photos one by one, so images aren't all held in memory (large libraries OOMed).
     */
    suspend fun export(out: OutputStream, only: Set<String>? = null): ExportStats = withContext(Dispatchers.IO) {
        val sync = syncEngine?.invoke() ?: error("sync unavailable")
        val (spaceName, all) = sync.exportRows()
        val rows = if (only == null) all else PankoExport.selection(all, only)
        val document = PankoExport.document(rows, spaceName, now())
        // Every photo referenced by the exported recipes (images and step photos) that is available locally.
        val photoCount = PankoExport.writeArchive(out, document, now(), PLATFORM) { hash, recipeId -> localPhoto(hash, recipeId) }
        ExportStats(recipes = rows.count { it.type == RecordTypes.RECIPE }, photos = photoCount)
    }

    data class ExportStats(val recipes: Int, val photos: Int)

    /**
     * One recipe as its own `.panko` archive (docs/PANKO-FORMAT.md §1): the backup's shape with just that recipe, its
     * folders, tags, cook logs and photos.
     */
    suspend fun exportRecipe(recipeId: String, out: OutputStream): ExportStats =
        export(out, only = setOf(recipeId)).also { if (it.recipes == 0) error(AppLocale.str(R.string.export_recipe_missing)) }

    /** Local bytes of a photo: stored by hash, or the cover stored by recipe id; only if the content matches. */
    private fun localPhoto(hash: String, recipeId: String): ByteArray? {
        images.readBlob(hash)?.let { if (ImageStore.sha256(it) == hash) return it }
        images.read(recipeId)?.let { if (ImageStore.sha256(it) == hash) return it }
        return null
    }

    /** An opened `.panko` file: a library archive or a single recipe document. */
    private sealed interface Opened : Closeable {
        /** `.panko` archive: the `panko.export` v1 [document] and its `photos/` entries by hash. */
        class Archive(val document: JsonObject, private val photos: (String) -> ByteArray?, private val onClose: () -> Unit) : Opened {
            /** Photo bytes by hash, only if the content matches the hash. */
            fun photo(hash: String): ByteArray? =
                runCatching { photos(hash.lowercase()) }.getOrNull()?.takeIf { ImageStore.sha256(it) == hash.lowercase() }
            override fun close() = onClose()
        }

        /** Single `panko.recipe` document (plain): its recipe object. */
        class Recipe(val recipe: JsonObject) : Opened {
            override fun close() {}
        }
    }

    private fun notPanko(): Nothing = throw IllegalArgumentException(AppLocale.str(R.string.backup_error_not_panko_file))

    private fun open(input: InputStream): Opened {
        val stream = BufferedInputStream(input)
        stream.mark(4)
        val head = ByteArray(4)
        var n = 0
        while (n < 4) {
            val r = stream.read(head, n, 4 - n)
            if (r < 0) break
            n += r
        }
        stream.reset()
        val isZip = n == 4 && head[0] == 0x50.toByte() && head[1] == 0x4B.toByte() && head[2] == 3.toByte() && head[3] == 4.toByte()
        if (!isZip) {
            val root = runCatching { SyncJson.decodeFromStream(JsonElement.serializer(), stream).jsonObject }.getOrNull() ?: notPanko()
            return Opened.Recipe(PankoExport.recipeDocument(root) ?: notPanko())
        }
        // Archive: copied to a temporary file so photos are read one at a time.
        val tmp = File.createTempFile("import-", ".panko", images.cacheDir())
        try {
            tmp.outputStream().use { stream.copyTo(it) }
            val zip = ZipFile(tmp)
            try {
                val doc = zip.getEntry(DOCUMENT) ?: notPanko()
                val root = runCatching { zip.getInputStream(doc).use { SyncJson.decodeFromStream(JsonElement.serializer(), it).jsonObject } }
                    .getOrNull() ?: notPanko()
                if (!PankoExport.isDocument(root)) {
                    if ((root["format"] as? JsonPrimitive)?.contentOrNull == PankoExport.FORMAT) {
                        throw IllegalArgumentException(AppLocale.str(R.string.backup_error_unsupported_version))
                    }
                    notPanko()
                }
                val entries = zip.entries().asSequence().mapNotNull { e -> photoHash(e.name)?.let { it to e } }.toMap()
                return Opened.Archive(root, { h -> entries[h]?.let { e -> zip.getInputStream(e).use { it.readBytes() } } }) {
                    zip.close()
                    tmp.delete()
                }
            } catch (e: Exception) {
                zip.close()
                throw e
            }
        } catch (e: Exception) {
            tmp.delete()
            throw e
        }
    }

    /**
     * A single recipe document (`panko.recipe`) as a draft to review in the editor (saved as a new recipe).
     * null = a `.panko` library archive → [import].
     */
    suspend fun singleRecipeDraft(bytes: ByteArray): RecipeDraft? = withContext(Dispatchers.IO) {
        open(bytes.inputStream()).use { opened -> (opened as? Opened.Recipe)?.let { draft(it.recipe) } }
    }

    private fun draft(recipe: JsonObject): RecipeDraft {
        // Same projection sync uses, so the draft reads the document exactly like a synced recipe.
        val e = RecordCodec.project(RecordTypes.RECIPE, UUID.randomUUID().toString(), PankoExport.recipeValues(recipe, 0L), null, 0L, null) as RecipeEntity
        return RecipeDraft(
            title = e.title,
            summary = e.summary,
            servings = e.servings,
            prepMinutes = e.prepMinutes,
            cookMinutes = e.cookMinutes,
            sourceUrl = e.sourceUrl,
            sourceName = e.sourceName,
            ingredientsText = e.ingredientsText,
            stepsText = e.stepsText,
            notes = e.notes,
            nutrition = e.nutrition,
        )
    }

    /**
     * Imports merging by id: records that already exist (and aren't deleted) are ignored. Imported data is seeded
     * dirty, so it's uploaded on the next sync.
     */
    suspend fun import(input: InputStream): ImportResult = withContext(Dispatchers.IO) {
        // Straight from the stream (or the archive's temporary file): the whole file isn't held in memory.
        open(input).use { opened ->
            when (opened) {
                is Opened.Archive -> importArchive(opened)
                is Opened.Recipe -> importRecipe(opened.recipe)
            }
        }
    }

    /**
     * `panko.export` v1: lossless (full record values seeded by [com.panko.sync.SyncEngine.importRows]); then the photos of
     * the imported recipes from the archive's `photos/` entries.
     */
    private suspend fun importArchive(opened: Opened.Archive): ImportResult {
        val sync = syncEngine?.invoke() ?: error("sync unavailable")
        val outcome = sync.importRows(PankoExport.rows(opened.document))
        for (r in outcome.imported) {
            for (h in PankoExport.referencedBlobs(r.type, r.values)) if (!images.blobExists(h)) opened.photo(h)?.let(images::writeBlob)
            storeCover(r)
        }
        return result(outcome.imported)
    }

    /** A plain `panko.recipe` document: one new recipe. It carries no photos (§2): image refs without a hash are dropped. */
    private suspend fun importRecipe(recipe: JsonObject): ImportResult {
        val sync = syncEngine?.invoke() ?: error("sync unavailable")
        val values = LinkedHashMap(PankoExport.recipeValues(recipe, now()))
        val refs = (recipe["images"] as? JsonArray).orEmpty().mapNotNull { img ->
            val o = img as? JsonObject ?: return@mapNotNull null
            val hash = (o["hash"] as? JsonPrimitive)?.contentOrNull?.lowercase()?.takeIf { SHA_RE.matches(it) } ?: return@mapNotNull null
            JsonObject(o.filterKeys { it != "url" && it != "hash" } + ("hash" to JsonPrimitive(hash)))
        }
        values["images"] = JsonArray(refs)
        val outcome = sync.importRows(listOf(PankoExport.Row(RecordTypes.RECIPE, UUID.randomUUID().toString(), values)))
        outcome.imported.forEach(::storeCover)
        return result(outcome.imported)
    }

    /** The cover is also stored by recipe id (what lists and widgets read). */
    private fun storeCover(r: PankoExport.Row) {
        if (r.type != RecordTypes.RECIPE) return
        val cover = (((r.values["images"] as? JsonArray)?.firstOrNull() as? JsonObject)?.get("hash") as? JsonPrimitive)?.contentOrNull?.lowercase()
            ?: return
        images.readBlob(cover)?.takeIf { ImageStore.sha256(it) == cover }?.let { images.write(r.id, it) }
    }

    private fun result(imported: List<PankoExport.Row>): ImportResult {
        val count = imported.groupingBy { it.type }.eachCount()
        return ImportResult(
            recipes = count[RecordTypes.RECIPE] ?: 0,
            collections = count[RecordTypes.COLLECTION] ?: 0,
            mealPlan = count[RecordTypes.MEAL_PLAN_ENTRY] ?: 0,
            shopping = count[RecordTypes.SHOPPING_ITEM] ?: 0,
            tags = count[RecordTypes.TAG] ?: 0,
            feeds = count[RecordTypes.FEED] ?: 0,
            cookLogs = count[RecordTypes.COOK_LOG] ?: 0,
        )
    }

    private companion object {
        const val DOCUMENT = PankoExport.DOCUMENT_ENTRY
        const val PHOTOS = PankoExport.PHOTOS_PREFIX
        const val PLATFORM = "android"
        private val SHA_RE = Regex("^[0-9a-f]{64}$")

        fun photoHash(name: String): String? {
            if (!name.startsWith(PHOTOS)) return null
            val base = name.removePrefix(PHOTOS).substringBefore('.').lowercase()
            return base.takeIf { SHA_RE.matches(it) }
        }

    }
}
