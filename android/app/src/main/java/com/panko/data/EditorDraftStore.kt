package com.panko.data

import android.content.Context
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.withContext
import org.json.JSONArray
import org.json.JSONObject
import java.io.File

/**
 * Unsaved recipe editor state (docs/FEATURES.md, "Editor draft autosave"), kept on disk so it survives process
 * death and the app being killed. One draft per recipe id, plus one for a new recipe ([NEW]). Lives in
 * `filesDir/editor-drafts/<key>/`: `draft.json` and the new photos not saved yet (JPEG files named by hash).
 * Local only: never synced.
 */
class EditorDraftStore(context: Context) {
    private val root = File(context.filesDir, "editor-drafts")
    private val lock = Mutex()

    data class Draft(
        val title: String,
        val summary: String,
        val servings: Int,
        val prepMinutes: Int,
        val cookMinutes: Int,
        val sourceUrl: String,
        val notes: String,
        val nutrition: String,
        val tagIds: List<String>,
        val collectionIds: List<String>,
        val bulkMode: Boolean,
        val ingredientsText: String,
        val stepsText: String,
        /** [MAIN_PHOTO], a stored blob hash, or [PENDING_PREFIX] + a file in the draft folder. */
        val photos: List<String>,
        val sourceName: String?,
        val savedAt: Long,
    )

    private fun dir(key: String) = File(root, key.replace(Regex("[^A-Za-z0-9_.-]"), "_"))

    suspend fun load(key: String): Draft? = withContext(Dispatchers.IO) {
        lock.withLock { runCatching { decode(File(dir(key), "draft.json").readText()) }.getOrNull() }
    }

    /** Bytes of a pending photo of the draft of [key]. */
    suspend fun photo(key: String, ref: String): ByteArray? = withContext(Dispatchers.IO) {
        if (!ref.startsWith(PENDING_PREFIX)) return@withContext null
        File(dir(key), ref.removePrefix(PENDING_PREFIX)).takeIf { it.isFile }?.let { runCatching { it.readBytes() }.getOrNull() }
    }

    /**
     * Writes the draft of [key]. [newPhotos] maps the pending refs of [Draft.photos] to their bytes; files of
     * photos no longer in the draft are removed.
     */
    suspend fun save(key: String, draft: Draft, newPhotos: Map<String, ByteArray>) = withContext(Dispatchers.IO) {
        lock.withLock {
            runCatching {
                val d = dir(key).apply { mkdirs() }
                for ((ref, bytes) in newPhotos) {
                    val f = File(d, ref.removePrefix(PENDING_PREFIX))
                    if (!f.exists()) f.writeBytes(bytes)
                }
                val keep = draft.photos.filter { it.startsWith(PENDING_PREFIX) }.map { it.removePrefix(PENDING_PREFIX) }.toSet() + "draft.json"
                d.listFiles().orEmpty().filter { it.name !in keep && !it.name.endsWith(".tmp") }.forEach { it.delete() }
                val tmp = File(d, "draft.json.tmp")
                tmp.writeText(encode(draft))
                tmp.renameTo(File(d, "draft.json"))
            }
        }
    }

    suspend fun clear(key: String) = withContext(Dispatchers.IO) {
        lock.withLock { runCatching { dir(key).deleteRecursively() } }
    }

    companion object {
        const val NEW = "new"
        const val MAIN_PHOTO = "__main__"
        const val PENDING_PREFIX = "pending:"

        fun encode(d: Draft): String = JSONObject().apply {
            put("version", 1)
            put("title", d.title)
            put("summary", d.summary)
            put("servings", d.servings)
            put("prepMinutes", d.prepMinutes)
            put("cookMinutes", d.cookMinutes)
            put("sourceUrl", d.sourceUrl)
            put("notes", d.notes)
            put("nutrition", d.nutrition)
            put("tagIds", JSONArray(d.tagIds))
            put("collectionIds", JSONArray(d.collectionIds))
            put("bulkMode", d.bulkMode)
            put("ingredientsText", d.ingredientsText)
            put("stepsText", d.stepsText)
            put("photos", JSONArray(d.photos))
            d.sourceName?.let { put("sourceName", it) }
            put("savedAt", d.savedAt)
        }.toString()

        fun decode(text: String): Draft {
            val o = JSONObject(text)
            fun list(name: String): List<String> = o.optJSONArray(name)?.let { a -> (0 until a.length()).map { a.getString(it) } }.orEmpty()
            return Draft(
                title = o.optString("title"),
                summary = o.optString("summary"),
                servings = o.optInt("servings"),
                prepMinutes = o.optInt("prepMinutes"),
                cookMinutes = o.optInt("cookMinutes"),
                sourceUrl = o.optString("sourceUrl"),
                notes = o.optString("notes"),
                nutrition = o.optString("nutrition"),
                tagIds = list("tagIds"),
                collectionIds = list("collectionIds"),
                bulkMode = o.optBoolean("bulkMode"),
                ingredientsText = o.optString("ingredientsText"),
                stepsText = o.optString("stepsText"),
                photos = list("photos"),
                sourceName = if (o.has("sourceName")) o.getString("sourceName") else null,
                savedAt = o.optLong("savedAt"),
            )
        }
    }
}
