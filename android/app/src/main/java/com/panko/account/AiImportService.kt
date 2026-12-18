package com.panko.account

import android.util.Log
import com.panko.app.R
import com.panko.core.UnitSystem
import com.panko.data.AppPreferences
import com.panko.data.ImageStore
import com.panko.data.RecipeDraft
import com.panko.data.db.RecipeEntity
import com.panko.i18n.AppLocale
import com.panko.sync.RecordCodec
import com.panko.sync.RecordTypes
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.NonCancellable
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.filter
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.withContext
import kotlinx.coroutines.withTimeoutOrNull
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import kotlinx.serialization.json.longOrNull
import kotlinx.serialization.json.put
import java.util.UUID

/** AI import failure, with a user-facing message (in Spanish). */
class AiImportException(message: String, val code: String) : Exception(message)

/**
 * Server AI import (docs/ARCHITECTURE.md §6.8, §8): presigned uploads (`POST /v1/uploads` → `PUT putUrl` →
 * `complete`), job `POST /v1/imports` (with `locale` and `units`) and waiting via SSE (`import`) + polling (2 s for the first 30 s,
 * then 5 s). The result (Panko Recipe JSON with images already stored as space blobs) becomes a draft for the
 * editor (`options.save = false`).
 *
 * Visibility (§6.6 rule 1): AI options are only used if [available] for their kind; otherwise the local import stays.
 */
class AiImportService(
    private val account: AccountService,
    private val images: ImageStore,
    private val preferences: AppPreferences,
) {
    /** Clases: `text`, `urlFallback`, `image`, `file`, `video`. */
    fun available(kind: String): Boolean = account.capabilities.value.aiKind(kind)

    /** Readable progress of the ongoing job (for the UI), or null. */
    private val _stage = MutableStateFlow<String?>(null)
    val stage: StateFlow<String?> = _stage

    /** Last failure of an AI import done without a dialog (shared photos/PDF), to notify; consumed on read. */
    @Volatile var lastError: String? = null

    fun takeLastError(): String? = lastError.also { lastError = null }

    /**
     * Hook for [com.panko.data.MediaImportService]: photos → `image`, PDF → `file` if the account has that kind; otherwise (or if
     * it fails), null and the local result stays.
     */
    val recognizer = com.panko.data.MediaImportService.Recognizer { pages, _, pdf ->
        try {
            when {
                pdf != null && available("file") -> importPdf(pdf)
                pdf == null && pages.isNotEmpty() && available("image") -> importImages(pages)
                else -> null
            }
        } catch (e: AiImportException) {
            Log.w(TAG, "AI: ${e.code}")
            lastError = e.message
            null
        }
    }

    /** Page already downloaded by the phone where local extraction found no recipe (§8.1.1). */
    suspend fun importPage(url: String, html: String): RecipeDraft {
        val input = if (html.length <= MAX_INLINE_HTML) {
            buildJsonObject { put("kind", "page"); put("url", url); put("html", html) }
        } else {
            val id = upload("html", "text/html", html.toByteArray(Charsets.UTF_8), "page.html")
            buildJsonObject { put("kind", "page"); put("url", url); put("uploadId", id) }
        }
        return run(input, sourceUrl = url)
    }

    /** URL the phone couldn't download: the server fetches it. */
    suspend fun importUrl(url: String): RecipeDraft =
        run(buildJsonObject { put("kind", "url"); put("url", url) }, sourceUrl = url)

    suspend fun importText(text: String): RecipeDraft =
        run(buildJsonObject { put("kind", "text"); put("text", text.take(100_000)) }, sourceUrl = null)

    /** 1–6 fotos (JPEG). */
    suspend fun importImages(jpegs: List<ByteArray>): RecipeDraft {
        val ids = jpegs.take(6).mapIndexed { i, b -> upload("image", "image/jpeg", b, "photo-${i + 1}.jpg") }
        return run(buildJsonObject { put("kind", "image"); put("uploadIds", JsonArray(ids.map(::JsonPrimitive))) }, sourceUrl = null)
    }

    suspend fun importPdf(pdf: ByteArray): RecipeDraft {
        val id = upload("pdf", "application/pdf", pdf, "recipe.pdf")
        return run(buildJsonObject { put("kind", "file"); put("uploadId", id) }, sourceUrl = null)
    }

    /**
     * Video captured on the phone ([com.panko.data.VideoCapture]): description, m4a audio, frames and thumbnail, same request
     * shape as iOS (`kind: video`). TikTok photo carousels go as frames and their OCR is appended to the description.
     */
    suspend fun importVideo(c: com.panko.data.VideoCaptureResult): RecipeDraft {
        val audioId = c.audioFile?.takeIf { it.length() in 1..com.panko.data.VideoCapture.MAX_AUDIO_BYTES }?.let { file ->
            upload("audio", "audio/mp4", withContext(Dispatchers.IO) { file.readBytes() }, "audio.m4a")
        }
        val frames = c.photos.ifEmpty { c.frames }.take(12).filter { it.size <= com.panko.data.VideoCapture.MAX_FRAME_BYTES }
        val frameIds = frames.mapIndexed { i, b -> upload("frames", "image/jpeg", b, "frame-${i + 1}.jpg") }
        val thumbId = c.thumbnail?.takeIf { it.size <= 5_000_000 }?.let { upload("image", "image/jpeg", it, "thumbnail.jpg") }
        val caption = listOfNotNull(c.caption?.trim()?.takeIf { it.isNotEmpty() }, c.photoText).joinToString("\n\n")
        val input = buildJsonObject {
            put("kind", "video")
            put("url", c.pageUrl)
            put("platform", c.platform.id)
            c.title?.trim()?.takeIf { it.isNotEmpty() }?.let { put("title", it.take(1000)) }
            c.author?.trim()?.takeIf { it.isNotEmpty() }?.let { put("author", it.take(300)) }
            if (caption.isNotEmpty()) put("caption", caption.take(50_000))
            c.durationSec?.let { put("durationSec", kotlin.math.round(it)) }
            audioId?.let { put("audioUploadId", it) }
            if (frameIds.isNotEmpty()) {
                put("frameUploadIds", JsonArray(frameIds.map(::JsonPrimitive)))
                // Approximate timestamps: frames spread across the duration (carousels: no timestamps).
                val d = c.durationSec
                if (c.photos.isEmpty() && d != null && d > 0) {
                    put("frameTimesSec", JsonArray(frameIds.indices.map { i -> JsonPrimitive(kotlin.math.round((i + 0.5) * d / frameIds.size * 10) / 10) }))
                }
            }
            thumbId?.let { put("thumbnailUploadId", it) }
        }
        return run(input, sourceUrl = c.pageUrl)
    }

    // ------------------------------------------------------------------ subidas

    private suspend fun upload(kind: String, contentType: String, bytes: ByteArray, filename: String): String = call {
        val api = api()
        val req = buildJsonObject {
            put("kind", kind); put("contentType", contentType); put("size", bytes.size); put("filename", filename)
        }
        val res = api.post("/v1/uploads", req)!!.jsonObject
        val id = res["uploadId"]!!.jsonPrimitive.content
        val putUrl = reachable(res["putUrl"]!!.jsonPrimitive.content, api.base)
        val headers = (res["headers"] as? JsonObject)?.mapValues { it.value.jsonPrimitive.content }.orEmpty()
        // No token: the signature is in the URL (bucket or server in local mode).
        api.putBytes(putUrl, bytes, headers["Content-Type"] ?: contentType, absolute = true, headers = headers - "Content-Type")
        api.post("/v1/uploads/$id/complete")
        id
    }

    // ------------------------------------------------------------------ trabajo

    /** Working space: the active one if editable; otherwise the personal one. */
    private suspend fun targetSpace(): String {
        val spaces = account.spaces.first()
        val active = account.activeSpace.first()?.let { id -> spaces.firstOrNull { it.spaceId == id } }
        return active?.takeIf { it.role != "viewer" }?.spaceId ?: account.state.value.user?.personalSpaceId
            ?: throw AiImportException(AppLocale.str(R.string.ai_error_sign_in), "unauthorized")
    }

    private suspend fun run(input: JsonObject, sourceUrl: String?): RecipeDraft {
        // The draft's photos are stored as blobs in this space.
        val spaceId = targetSpace()
        _stage.value = AppLocale.str(R.string.ai_stage_sending)
        try {
            val body = buildJsonObject {
                put("spaceId", spaceId)
                put("locale", com.panko.i18n.AppLocale.localeTag())
                units()?.let { put("units", it) }
                put("input", input)
                put("options", buildJsonObject { put("save", false) })
            }
            val job = await(call { api().post("/v1/imports", body, mapOf("Idempotency-Key" to UUID.randomUUID().toString()))!!.jsonObject })
            val result = job["result"]!!.jsonObject
            return toDraft(result["recipe"]!!.jsonObject, job["spaceId"]?.jsonPrimitive?.contentOrNull ?: spaceId, sourceUrl)
        } finally {
            _stage.value = null
        }
    }

    /**
     * Discover → "Save to recipes" (AR §6.9): `POST /v1/feed-items/{id}/import` creates a URL import job that
     * saves the recipe in the space (with [collectionIds]) and marks the entry as saved and read. Returns the
     * recipe id (arrives via sync). Not an AI option: structured URL import works without permission.
     */
    suspend fun importFeedItem(itemId: String, collectionIds: List<String>): String {
        val spaceId = targetSpace()
        _stage.value = AppLocale.str(R.string.ai_stage_saving)
        try {
            val body = buildJsonObject {
                put("spaceId", spaceId)
                put("locale", com.panko.i18n.AppLocale.localeTag())
                units()?.let { put("units", it) }
                put("save", true)
                if (collectionIds.isNotEmpty()) put("collectionIds", JsonArray(collectionIds.map(::JsonPrimitive)))
            }
            val job = await(call { api().post("/v1/feed-items/$itemId/import", body, mapOf("Idempotency-Key" to UUID.randomUUID().toString()))!!.jsonObject })
            return (job["result"] as? JsonObject)?.get("recipeId")?.jsonPrimitive?.contentOrNull
                ?: throw AiImportException(AppLocale.str(R.string.ai_error_save_failed), "internal")
        } finally {
            _stage.value = null
        }
    }

    /** Follows a job until it ends (SSE `import` + polling 2 s / 5 s). Returns the `done` `Job` or throws the error. */
    private suspend fun await(created: JsonObject): JsonObject {
        var job = created
        val id = job["id"]!!.jsonPrimitive.content
        val started = System.currentTimeMillis()
        try {
            while (job.status() !in FINAL) {
                _stage.value = stageLabel(job["stage"]?.jsonPrimitive?.contentOrNull)
                if (System.currentTimeMillis() - started > MAX_WAIT_MS) throw AiImportException(AppLocale.str(R.string.ai_error_timeout), "timeout")
                val wait = if (System.currentTimeMillis() - started < 30_000) 2_000L else 5_000L
                // Whichever comes first: the job's SSE event or the next poll.
                withTimeoutOrNull(wait) { account.events.imports.filter { it.jobId == id }.first() }
                job = call { api().get("/v1/imports/$id")!!.jsonObject }
            }
        } catch (e: CancellationException) {
            withContext(NonCancellable + Dispatchers.IO) { runCatching { api().delete("/v1/imports/$id") } }
            throw e
        }
        when (job.status()) {
            "done" -> return job
            "canceled" -> throw CancellationException("Import cancelled")
            else -> {
                val err = job["error"] as? JsonObject
                val code = err?.get("code")?.jsonPrimitive?.contentOrNull ?: "internal"
                if (code == "ai_not_allowed") account.markAiDisabled()
                throw AiImportException(err?.get("message")?.jsonPrimitive?.contentOrNull ?: AppLocale.str(R.string.ai_error_import_failed), code)
            }
        }
    }

    private fun JsonObject.status() = this["status"]?.jsonPrimitive?.contentOrNull

    private fun units(): String? = when (preferences.defaultUnits.value) {
        UnitSystem.METRIC -> "metric"
        UnitSystem.IMPERIAL -> "imperial"
        // "Original": the account setting (users.units), which the server applies if missing.
        UnitSystem.ORIGINAL -> null
    }

    /** Panko Recipe JSON → draft. Images are already space blobs: they're downloaded for the editor. */
    private suspend fun toDraft(recipe: JsonObject, spaceId: String, sourceUrl: String?): RecipeDraft = withContext(Dispatchers.IO) {
        val e = RecordCodec.project(RecordTypes.RECIPE, "draft", recipe, null, 0, spaceId) as RecipeEntity
        val api = api()
        val hashes = recipe["images"]?.let { runCatching { it.jsonArray }.getOrNull() }.orEmpty()
            .mapNotNull { (it as? JsonObject)?.get("hash")?.jsonPrimitive?.contentOrNull }
        val photos = hashes.take(MAX_IMAGES).mapNotNull { h ->
            // As is (same hash as on the server: no need to re-upload it when saving). Only converted if it's not a JPEG.
            runCatching { api.getBytes("/v1/spaces/$spaceId/blobs/$h")?.let { b -> if (isJpeg(b)) b else images.jpegFromBytes(b) } }
                .onFailure { Log.w(TAG, "blob $h", it) }.getOrNull()
        }
        RecipeDraft(
            title = e.title, summary = e.summary, servings = e.servings,
            prepMinutes = e.prepMinutes, cookMinutes = e.cookMinutes,
            sourceUrl = e.sourceUrl ?: sourceUrl, sourceName = e.sourceName,
            ingredientsText = e.ingredientsText, stepsText = e.stepsText, notes = e.notes, nutrition = e.nutrition,
            imageJpeg = photos.firstOrNull(), extraImagesJpeg = photos.drop(1),
        )
    }

    /**
     * Development server in local mode with `PUBLIC_URL=http://localhost…`: that URL doesn't exist as seen from the emulator or the
     * phone. If the signed URL points to loopback and our server doesn't, our origin is used with the same path and signature.
     */
    private fun reachable(putUrl: String, base: String): String {
        val u = runCatching { java.net.URI(putUrl) }.getOrNull() ?: return putUrl
        val b = runCatching { java.net.URI(base) }.getOrNull() ?: return putUrl
        val loop = setOf("localhost", "127.0.0.1", "::1")
        if (u.host?.lowercase() !in loop || b.host?.lowercase() in loop) return putUrl
        return java.net.URI(b.scheme, null, b.host, b.port, u.rawPath.let { java.net.URLDecoder.decode(it, "UTF-8") }, null, null).toString() +
            (u.rawQuery?.let { "?$it" } ?: "")
    }

    private fun isJpeg(b: ByteArray) = b.size >= 3 && b[0] == 0xFF.toByte() && b[1] == 0xD8.toByte() && b[2] == 0xFF.toByte()

    private fun api(): ApiClient = account.client() ?: throw AiImportException(AppLocale.str(R.string.ai_error_sign_in), "unauthorized")

    /** HTTP call on IO translating API errors into messages (§6.8: 403 ai_not_allowed, 429 quota_exceeded). */
    private suspend fun <T> call(block: () -> T): T = withContext(Dispatchers.IO) {
        try {
            block()
        } catch (e: ApiException) {
            when {
                e.code == "ai_not_allowed" -> {
                    account.markAiDisabled()
                    throw AiImportException(AppLocale.str(R.string.ai_error_not_allowed), e.code)
                }
                e.code == "quota_exceeded" -> {
                    val reset = e.details?.get("resetAt")?.jsonPrimitive?.longOrNull
                    val message = reset?.let {
                        val whenText = java.text.SimpleDateFormat(AppLocale.str(R.string.ai_quota_reset_pattern), AppLocale.locale()).format(java.util.Date(it))
                        AppLocale.str(R.string.ai_error_quota_reset, whenText)
                    } ?: AppLocale.str(R.string.ai_error_quota)
                    throw AiImportException(message, e.code)
                }
                e.status == 401 -> {
                    account.handleRevoked()
                    throw AiImportException(AppLocale.str(R.string.ai_error_signed_out), "unauthorized")
                }
                else -> throw AiImportException(e.message ?: AppLocale.str(R.string.ai_error_server), e.code)
            }
        } catch (e: java.io.IOException) {
            throw AiImportException(AppLocale.str(R.string.ai_error_network), "network")
        }
    }

    companion object {
        private const val TAG = "PankoAiImport"
        private const val MAX_INLINE_HTML = 1_900_000
        /** Above the server's 10-minute limit for video jobs (speech-to-text + AI). */
        private const val MAX_WAIT_MS = 11 * 60_000L
        private const val MAX_IMAGES = 6
        private val FINAL = setOf("done", "failed", "canceled")

        fun stageLabel(stage: String?): String = when (stage) {
            "fetching_page" -> AppLocale.str(R.string.ai_stage_fetching_page)
            "reading_client_content", "reading_structured_data", "reading_metadata", "reading_description" -> AppLocale.str(R.string.ai_stage_reading)
            "selecting_frames", "reading_frames", "ocr" -> AppLocale.str(R.string.ai_stage_reading_images)
            "ai_extraction", "ai_escalation" -> AppLocale.str(R.string.ai_stage_extracting)
            "validating" -> AppLocale.str(R.string.ai_stage_validating)
            "saving_images", "saving_recipe" -> AppLocale.str(R.string.ai_stage_saving_photos)
            else -> AppLocale.str(R.string.ai_stage_queued)
        }
    }
}
