package com.panko.cutout

import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.util.Log
import com.panko.account.AccountService
import com.panko.account.ApiException
import com.panko.core.Cutout
import com.panko.data.AppPreferences
import com.panko.data.ImageStore
import com.panko.data.db.PankoDatabase
import com.panko.data.db.RecipeEntity
import com.panko.flavor.Flavor
import com.panko.sync.SyncEngine
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.FlowPreview
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.combine
import kotlinx.coroutines.flow.debounce
import kotlinx.coroutines.launch
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.Semaphore
import kotlinx.coroutines.sync.withPermit
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.withContext
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.int
import kotlinx.serialization.json.intOrNull
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import kotlinx.serialization.json.put
import java.io.ByteArrayOutputStream
import kotlin.math.max
import kotlin.math.min
import kotlin.math.roundToInt

/** Card style and cutout method in effect: the account's when signed in and synced, else this device's. */
data class CardPrefs(val cardPhotos: Cutout.CardPhotos, val method: Cutout.Method)

/**
 * Makes and keeps the cutouts of recipe covers (docs/ARCHITECTURE.md §4.6): on-device cutouts (ML Kit, full flavor),
 * finishing AI images the server left as `raw`, one-by-one AI requests for new covers, the AI batches (offered when
 * switching to an AI method, and the covers device+ai left once the on-device pass is done), and the per-recipe actions
 * (regenerate, discard).
 */
class CutoutService(
    private val db: PankoDatabase,
    private val images: ImageStore,
    private val account: AccountService,
    private val sync: SyncEngine,
    private val prefs: AppPreferences,
    private val scope: CoroutineScope,
) {
    private val segmenter: CutoutSegmenter? = Flavor.cutoutSegmenter

    private val _prefs = MutableStateFlow(currentPrefs())
    val cardPrefs: StateFlow<CardPrefs> = _prefs.asStateFlow()

    /** Recipes with a single AI request in flight (their cards show the "reveal" placeholder). */
    private val _inFlight = MutableStateFlow<Set<String>>(emptySet())
    val inFlight: StateFlow<Set<String>> = _inFlight.asStateFlow()

    /** Recipes the background pass is about to cut out on this device (their cards show the same placeholder). */
    private val _queued = MutableStateFlow<Set<String>>(emptySet())
    val queued: StateFlow<Set<String>> = _queued.asStateFlow()

    /** On-device segmentation runs here (null = not tried yet; false in the foss flavor). */
    private val _deviceAvailable = MutableStateFlow<Boolean?>(if (segmenter == null) false else null)
    val deviceAvailable: StateFlow<Boolean?> = _deviceAvailable.asStateFlow()

    /** Covers the current AI method still leaves for a batch ([planBatch]), counted when the background pass ends; 0
     *  while the on-device pass has covers to try. Offered in the library (device+ai) and in Settings → Recipe cards. */
    private val _aiLeft = MutableStateFlow(0)
    val aiLeft: StateFlow<Int> = _aiLeft.asStateFlow()

    private val passMutex = Mutex()
    private var timer: Job? = null
    private var prefsChangedAt = 0L
    /** Covers whose AI request failed in this run of the app (quota, network…): not retried automatically. */
    private val gaveUp = HashSet<String>()
    @Volatile private var aiStopped = false
    /** When the service started: the on-device pass waits for a sync after it, so it never works from what was stored
     *  before (a device closed for days would cut out again covers that got a cutout elsewhere meanwhile). */
    private val startedAt = System.currentTimeMillis()

    /** The account's card settings are the ones shown (signed in, and not "only on this device"). */
    private fun followAccount(): Boolean = account.state.value.signedIn && !prefs.cardsDeviceOnly.value

    private fun currentPrefs(): CardPrefs {
        val user = account.state.value.user?.takeIf { followAccount() }
        val photos = Cutout.CardPhotos.of(user?.cardPhotos) ?: Cutout.CardPhotos.of(prefs.cardPhotosLocal.value) ?: Cutout.CardPhotos.FULL
        val method = Cutout.Method.of(user?.cutoutMethod) ?: Cutout.Method.of(prefs.cutoutMethodLocal.value) ?: Cutout.Method.DEVICE
        return CardPrefs(photos, method)
    }

    @OptIn(FlowPreview::class)
    fun start() {
        scope.launch {
            combine(account.state, prefs.cardPhotosLocal.flow, prefs.cutoutMethodLocal.flow, prefs.cardsDeviceOnly.flow) { _, _, _, _ -> currentPrefs() }
                .collect { p ->
                    if (p != _prefs.value) {
                        _prefs.value = p
                        prefsChanged()
                    }
                }
        }
        scope.launch {
            db.recipeDao().observeAll().collect { all ->
                // Mid-pass, a sync may bring cutouts for covers still in the queue: they leave it at once.
                val q = _queued.value
                if (q.isNotEmpty()) {
                    val method = _prefs.value.method
                    val done = all.filter { it.id in q && !Cutout.needsDevice(Cutout.parse(it.cutouts), it.imageHash, method) }.map { it.id }
                    if (done.isNotEmpty()) _queued.value = _queued.value - done.toSet()
                }
            }
        }
        scope.launch { db.recipeDao().observeAll().debounce(3_000).collect { kick(0) } }
        scope.launch { sync.status.collect { if (!it.running) kick() } }
        kick(5_000)
    }

    fun kick(delayMs: Long = 3_000) {
        synchronized(this) {
            timer?.cancel()
            timer = scope.launch {
                delay(delayMs)
                runCatching { pass() }.onFailure { Log.w(TAG, "cutout pass", it) }
            }
        }
    }

    private fun prefsChanged() {
        prefsChangedAt = System.currentTimeMillis()
        aiStopped = false
        synchronized(gaveUp) { gaveUp.clear() }
        _aiLeft.value = 0
        kick()
    }

    /**
     * Saves the setting: this device's copy always, the account's when signed in and synced. Throws when the server
     * refuses.
     */
    suspend fun setPrefs(cardPhotos: Cutout.CardPhotos? = null, method: Cutout.Method? = null) {
        if (method != null && method != _prefs.value.method) prefs.cutoutMethodAtLocal.set(System.currentTimeMillis())
        cardPhotos?.let { prefs.cardPhotosLocal.set(it.wire) }
        method?.let { prefs.cutoutMethodLocal.set(it.wire) }
        if (followAccount()) account.updateCardPrefs(cardPhotos?.wire, method?.wire)
        _prefs.value = currentPrefs()
        prefsChanged()
    }

    /**
     * "Use these settings only on this device" (docs/ARCHITECTURE.md §4.7): on, this device keeps a copy of what it
     * shows now (Card photos, the cutout method and when it was chosen, the design) and neither reads nor uploads the
     * account's; off, it adopts the account's again (and uploads its design if the account has none).
     */
    fun setDeviceOnly(on: Boolean, designs: com.panko.data.CardDesignStore) {
        if (on == prefs.cardsDeviceOnly.value) return
        if (on) {
            val now = _prefs.value
            prefs.cutoutMethodAtLocal.set(if (followAccount()) account.state.value.user?.cutoutMethodAt ?: 0 else prefs.cutoutMethodAtLocal.value)
            prefs.cardPhotosLocal.set(now.cardPhotos.wire)
            prefs.cutoutMethodLocal.set(now.method.wire)
            designs.keepShown()
        }
        prefs.cardsDeviceOnly.set(on)
        designs.deviceOnlyChanged()
        _prefs.value = currentPrefs()
        prefsChanged()
    }

    /** Why AI cutouts aren't available (null = allowed): "signed_out", "not_configured" or "ai_disabled". */
    fun aiReason(): String? = account.capabilities.value.cutoutAiReason

    private suspend fun writable(): List<RecipeEntity> {
        val spaces = db.syncDao().spaces().associateBy { it.spaceId }
        return db.recipeDao().getAllSpaces().filter { r ->
            r.imageHash != null && (r.spaceId == null || spaces[r.spaceId]?.role.let { it == "owner" || it == "editor" })
        }
    }

    // ---------- background pass ----------

    private suspend fun pass() = passMutex.withLock {
        try {
            passLocked()
        } finally {
            refreshAiLeft()
        }
    }

    private suspend fun passLocked() {
        val p = _prefs.value
        if (p.cardPhotos != Cutout.CardPhotos.CUTOUT) return
        // Signed in: only once this run has synced (the pass runs again when the sync ends), or after a minute without
        // one (offline).
        val grace = 60_000L
        val fresh = !account.state.value.signedIn || sync.status.value.lastSyncAt > startedAt ||
            System.currentTimeMillis() - startedAt > grace
        if (!fresh) kick(grace)
        // 1. On-device cutouts of covers that don't have one.
        if (fresh && p.method != Cutout.Method.AI && _deviceAvailable.value != false) {
            val todo = writable().filter { Cutout.needsDevice(Cutout.parse(it.cutouts), it.imageHash, p.method) }
            _queued.value = todo.mapTo(HashSet()) { it.id }
            if (todo.isNotEmpty()) _aiLeft.value = 0
            try {
                for (r in todo) {
                    if (_prefs.value.cardPhotos != Cutout.CardPhotos.CUTOUT) return
                    // Checked again right before: a sync may have brought its cutout since the list was made.
                    val now = db.recipeDao().get(r.id)
                    if (r.id !in _queued.value || now == null || !Cutout.needsDevice(Cutout.parse(now.cutouts), now.imageHash, p.method)) {
                        _queued.value = _queued.value - r.id
                        continue
                    }
                    runDevice(now)
                    _queued.value = _queued.value - r.id
                    if (_deviceAvailable.value == false) break
                }
            } finally {
                _queued.value = emptySet()
            }
        }
        if (!account.state.value.signedIn) return
        // 2. AI images waiting to be made transparent.
        // A few at a time: each one is mostly waiting (the download, then the segmentation off the main thread).
        // One task per recipe (its entries in turn), so two writes never race on the same recipe.
        val raws = writable().filter { it.id !in _inFlight.value }
            .map { r -> r.id to Cutout.rawEntries(Cutout.parse(r.cutouts)) }.filter { it.second.isNotEmpty() }
        val permits = Semaphore(RAW_CONCURRENCY)
        coroutineScope { for ((id, list) in raws) launch { permits.withPermit { for (e in list) finishRaw(id, e) } } }
        // 3. One by one AI, only once a sync has run since the method changed (a batch's `pending` marks come with it),
        // and only for covers set after the method was chosen (older ones were offered in the batch).
        val synced = sync.status.value.lastSyncAt > prefsChangedAt
        if (p.method == Cutout.Method.DEVICE || aiStopped || !synced || aiReason() != null) return
        // when the method in use was chosen: the account's, or this device's own while it keeps its settings
        val methodAt = if (followAccount()) account.state.value.user?.cutoutMethodAt ?: Long.MAX_VALUE else prefs.cutoutMethodAtLocal.value
        for (r in writable()) {
            val cover = r.imageHash ?: continue
            if (r.spaceId == null) continue
            val key = "${r.id}:$cover"
            if (synchronized(gaveUp) { key in gaveUp } || r.id in _inFlight.value) continue
            val deviceOk = _deviceAvailable.value != false
            if (!Cutout.needsAi(Cutout.parse(r.cutouts), cover, p.method, deviceAvailable = deviceOk, coverAt = coverAt(r.id), methodAt = methodAt)) continue
            try {
                // Finished by the server: its entry arrives with the sync, so it isn't requested again meanwhile.
                val out = requestAi(r)
                if (out == Outcome.FAILED || out == Outcome.READY) synchronized(gaveUp) { gaveUp += key }
            } catch (e: ApiException) {
                synchronized(gaveUp) { gaveUp += key }
                if (e.status == 429 || e.status == 403) aiStopped = true
                return
            } catch (e: Exception) {
                synchronized(gaveUp) { gaveUp += key }
                return
            }
        }
    }

    /** Wall time (ms) of the last write of the recipe's photos, from the field's clock. */
    private suspend fun coverAt(id: String): Long {
        val rec = db.syncDao().get("recipe", id) ?: return 0
        val t = runCatching { Json.parseToJsonElement(rec.fields).jsonObject["images"]?.jsonObject?.get("t")?.jsonPrimitive?.contentOrNull }.getOrNull()
        return t?.take(13)?.toLongOrNull() ?: 0
    }

    // ---------- writes ----------

    private suspend fun put(recipeId: String, entry: Cutout.Entry) = write(recipeId) { r -> Cutout.put(Cutout.parse(r.cutouts), entry, r.imageHash) }

    private suspend fun write(recipeId: String, change: (RecipeEntity) -> List<Cutout.Entry>) {
        val dao = db.recipeDao()
        val r = dao.get(recipeId) ?: return
        val next = Cutout.encode(change(r))
        if (next == r.cutouts) return
        dao.upsert(r.copy(cutouts = next, updatedAt = max(System.currentTimeMillis(), r.updatedAt + 1)))
    }

    enum class Outcome { READY, REJECTED, FAILED, PENDING, UNAVAILABLE }

    /** Cuts out the recipe's cover on this device and writes the verdict. */
    suspend fun runDevice(r: RecipeEntity): Outcome {
        val seg = segmenter ?: return Outcome.UNAVAILABLE
        val cover = r.imageHash ?: return Outcome.FAILED
        val bytes = withContext(Dispatchers.IO) { images.read(r.id) ?: images.readBlob(cover) } ?: return Outcome.FAILED
        val now = System.currentTimeMillis()
        val px = withContext(Dispatchers.Default) { pixels(bytes, 1024) } ?: run {
            put(r.id, Cutout.Entry(cover, "device", "failed", at = now))
            return Outcome.FAILED
        }
        val mask = try {
            seg.mask(px.bitmap)
        } catch (e: CutoutSegmenter.Unavailable) {
            Log.i(TAG, "on-device segmentation unavailable", e)
            _deviceAvailable.value = false
            return Outcome.UNAVAILABLE
        } finally {
            px.bitmap.recycle()
        }
        _deviceAvailable.value = true
        if (mask == null || Cutout.judgeMask(mask, px.w, px.h) != null) {
            put(r.id, Cutout.Entry(cover, "device", "rejected", at = now))
            return Outcome.REJECTED
        }
        for (i in 0 until px.w * px.h) px.rgba[i * 4 + 3] = mask[i]
        val done = withContext(Dispatchers.Default) { Cutout.cleanEdges(px.rgba, px.w, px.h); finish(px.rgba, px.w, px.h) } ?: run {
            put(r.id, Cutout.Entry(cover, "device", "rejected", at = now))
            return Outcome.REJECTED
        }
        val hash = withContext(Dispatchers.IO) { images.writeBlob(done.first) }
        put(r.id, Cutout.Entry(cover, "device", "ready", hash = hash, tint = done.second, at = System.currentTimeMillis()))
        return Outcome.READY
    }

    /**
     * Asks the server for one AI cutout of the recipe's cover. The server finishes it and writes it to the recipe
     * (`ready`, which arrives with a sync); an older server answers `raw`, which is finished here.
     */
    suspend fun requestAi(r: RecipeEntity): Outcome {
        val cover = r.imageHash ?: return Outcome.PENDING
        val space = r.spaceId ?: return Outcome.PENDING
        val client = account.client() ?: return Outcome.PENDING
        if (r.id in _inFlight.value) return Outcome.PENDING
        _inFlight.value = _inFlight.value + r.id
        try {
            // The server reads the cover from the space's blobs: make sure it's there.
            sync.syncAll()
            val body = buildJsonObject { put("spaceId", space); put("recipeId", r.id.lowercase()); put("source", cover) }
            val res = withContext(Dispatchers.IO) { client.post("/v1/cutouts", body) } as? JsonObject ?: return Outcome.FAILED
            val status = res["status"]?.jsonPrimitive?.contentOrNull
            val raw = res["raw"]?.jsonPrimitive?.contentOrNull
            if (status == "ready") {
                // Pull it now, with the placeholder still on, so the card turns straight into the cutout.
                sync.syncAll()
                return Outcome.READY
            }
            if (status != "raw" || raw == null) return if (status == "failed") Outcome.FAILED else Outcome.PENDING
            finishRaw(r.id, Cutout.Entry(cover, "ai", "raw", raw = raw, at = System.currentTimeMillis()))
            val after = db.recipeDao().get(r.id) ?: return Outcome.FAILED
            return if (Cutout.state(Cutout.parse(after.cutouts), after.imageHash) is Cutout.State.Ready) Outcome.READY else Outcome.FAILED
        } finally {
            _inFlight.value = _inFlight.value - r.id
        }
    }

    /** Finishes an AI entry (`raw`): writes `ready` or `failed`. */
    private suspend fun finishRaw(recipeId: String, e: Cutout.Entry) {
        val raw = e.raw ?: return
        val r = db.recipeDao().get(recipeId) ?: return
        var bytes = withContext(Dispatchers.IO) { images.readBlob(raw)?.takeIf { ImageStore.sha256(it) == raw } }
        if (bytes == null) {
            val client = account.client() ?: return
            val space = r.spaceId ?: return
            bytes = withContext(Dispatchers.IO) { runCatching { client.getBytes("/v1/spaces/$space/blobs/$raw") }.getOrNull() }
        }
        bytes ?: return // not downloadable yet: the next pass tries again
        val done = finishAi(bytes)
        if (done == null) {
            put(recipeId, Cutout.Entry(e.source, "ai", "failed", at = System.currentTimeMillis()))
            return
        }
        val hash = withContext(Dispatchers.IO) { images.writeBlob(done.first) }
        put(recipeId, Cutout.Entry(e.source, "ai", "ready", hash = hash, tint = done.second, at = System.currentTimeMillis()))
    }

    /** AI image (dish on flat light grey) → transparent PNG and tint: ML Kit when there is one, else the flood fill.
     *  null (a failed cutout: the card keeps the photo) only when no dish is left: an AI image is kept even when the
     *  dish touches the frame (it was paid for). */
    private suspend fun finishAi(bytes: ByteArray): Pair<ByteArray, String>? {
        val px = withContext(Dispatchers.Default) { pixels(bytes, 1024) } ?: return null
        val mask = segmenter?.let { s -> runCatching { s.mask(px.bitmap) }.getOrNull() }
        px.bitmap.recycle()
        return withContext(Dispatchers.Default) {
            if (mask != null) {
                for (i in 0 until px.w * px.h) px.rgba[i * 4 + 3] = mask[i]
            } else if (Cutout.floodFill(px.rgba, px.w, px.h) < Cutout.MIN_COVERAGE) {
                return@withContext null
            }
            if (Cutout.judgeMask(Cutout.alpha(px.rgba, px.w, px.h), px.w, px.h) == "no_subject") return@withContext null
            Cutout.cleanEdges(px.rgba, px.w, px.h)
            finish(px.rgba, px.w, px.h)
        }
    }

    // ---------- per-recipe actions ----------

    /** "Regenerate thumbnail" with a method: device+ai falls back to AI when the device rejects the cover. */
    suspend fun regenerate(recipeId: String, method: Cutout.Method): Outcome {
        val r = db.recipeDao().get(recipeId) ?: return Outcome.FAILED
        return when (method) {
            Cutout.Method.DEVICE -> runDevice(r)
            Cutout.Method.DEVICE_AI -> {
                val out = runDevice(r)
                if (out == Outcome.READY || aiReason() != null) out else runCatching { requestAi(db.recipeDao().get(recipeId) ?: r) }.getOrDefault(Outcome.FAILED)
            }
            Cutout.Method.AI -> runCatching { requestAi(r) }.getOrDefault(Outcome.FAILED)
        }
    }

    /** [regenerate] in the service's scope (it outlives the screen that asked), reporting the outcome on the main thread. */
    fun regenerateInBackground(recipeId: String, method: Cutout.Method, onDone: suspend (Outcome) -> Unit) {
        scope.launch {
            val out = runCatching { regenerate(recipeId, method) }
                .onFailure { Log.w(TAG, "regenerate", it) }.getOrDefault(Outcome.FAILED)
            Log.i(TAG, "regenerate $method: $out")
            withContext(Dispatchers.Main) { onDone(out) }
        }
    }

    /** "Discard cutout": the cover goes back to the photo card and isn't cut out again automatically. */
    suspend fun discard(recipeId: String) = write(recipeId) { r ->
        val cover = r.imageHash
        if (cover == null) Cutout.parse(r.cutouts) else Cutout.discard(Cutout.parse(r.cutouts), cover, cover, System.currentTimeMillis())
    }

    /** Methods offered by "Regenerate thumbnail" (AI only when allowed; device only where segmentation runs). */
    fun regenerateMethods(): List<Cutout.Method> {
        val device = _deviceAvailable.value != false
        val ai = aiReason() == null
        return buildList {
            if (device) add(Cutout.Method.DEVICE)
            if (ai) { if (device) add(Cutout.Method.DEVICE_AI); add(Cutout.Method.AI) }
        }
    }

    // ---------- AI batches ----------

    /** A cover to send. [viewedAt] (when this device last opened the recipe, 0 = never) and [updatedAt] order it in
     *  [Cutout.splitBatch] when the month's AI images don't cover them all. */
    data class BatchItem(val spaceId: String, val recipeId: String, val source: String, val viewedAt: Long = 0, val updatedAt: Long = 0)

    /** ML Kit may run here: not known to fail yet (always false in the foss flavor). */
    val deviceCapable: Boolean get() = _deviceAvailable.value != false

    /** Switching to [method] asks for a batch at once: AI always, device+ai only where the device can't cut out (its
     *  covers otherwise go through the on-device pass first and only the rejects are offered, see [aiLeft]). */
    fun batchesOnSwitch(method: Cutout.Method): Boolean =
        method == Cutout.Method.AI || (method == Cutout.Method.DEVICE_AI && !deviceCapable)

    /** Covers of every space the user can edit that would go to the AI in a batch for [method]. With device+ai on a
     *  device that can cut out, only those the device rejected or failed (never one it hasn't tried). Cut it to the
     *  month's images left with [splitBatch]. */
    suspend fun planBatch(method: Cutout.Method): List<BatchItem> {
        if (method == Cutout.Method.DEVICE) return emptyList()
        val capable = deviceCapable
        val busy = _inFlight.value
        return writable().mapNotNull { r ->
            val space = r.spaceId ?: return@mapNotNull null
            val cover = r.imageHash ?: return@mapNotNull null
            if (r.id in busy) return@mapNotNull null
            if (!Cutout.needsAi(Cutout.parse(r.cutouts), cover, method, batch = true, deviceAvailable = capable)) return@mapNotNull null
            BatchItem(space, r.id.lowercase(), cover, r.lastViewedAt ?: 0, r.updatedAt)
        }
    }

    /** [items] split by the month's AI images left: (send now, keep for later). */
    fun splitBatch(items: List<BatchItem>): Pair<List<BatchItem>, List<BatchItem>> {
        val (send, later) = Cutout.splitBatch(items.map { Cutout.BatchCandidate(it.recipeId, it.viewedAt, it.updatedAt, it) }, quota()?.first)
        return send.map { it.item } to later.map { it.item }
    }

    private suspend fun refreshAiLeft() {
        val p = _prefs.value
        _aiLeft.value = if (p.cardPhotos != Cutout.CardPhotos.CUTOUT || p.method == Cutout.Method.DEVICE ||
            !account.state.value.signedIn || aiReason() != null) 0 else planBatch(p.method).size
        Log.d(TAG, "AI batch left: ${_aiLeft.value}")
    }

    /** Recounts [aiLeft] (e.g. after the capabilities change), without running a pass. */
    fun recountAiLeft() {
        scope.launch { passMutex.withLock { runCatching { refreshAiLeft() } } }
    }

    /** Sends the batch; returns how many covers the server accepted. */
    suspend fun submitBatch(items: List<BatchItem>): Int {
        val client = account.client() ?: return 0
        sync.syncAll()
        var accepted = 0
        for (chunk in items.chunked(500)) {
            val body = buildJsonObject {
                put("items", JsonArray(chunk.map { buildJsonObject { put("spaceId", it.spaceId); put("recipeId", it.recipeId); put("source", it.source) } }))
            }
            val res = withContext(Dispatchers.IO) { client.post("/v1/cutouts/batch", body) } as? JsonObject
            accepted += res?.get("accepted")?.jsonPrimitive?.intOrNull ?: 0
        }
        sync.syncAll()
        kick(500)
        return accepted
    }

    /** `cutout` capabilities: (remaining, limit) of this month's AI images, and the batch price per image. */
    fun quota(): Pair<Int, Int>? {
        val q = account.capabilities.value.cutout?.get("quota") as? JsonObject ?: return null
        val limit = (q["limit"] as? JsonPrimitive)?.intOrNull ?: return null
        val remaining = (q["remaining"] as? JsonPrimitive)?.intOrNull ?: return null
        return max(0, remaining) to limit
    }

    fun batchPriceUsd(): Double? = (account.capabilities.value.cutout?.get("batchPriceUsd") as? JsonPrimitive)?.contentOrNull?.toDoubleOrNull()

    // ---------- pixels ----------

    private class Pixels(val bitmap: Bitmap, val rgba: IntArray, val w: Int, val h: Int)

    /** Straight RGBA (4 ints per pixel) of an image, longest side ≤ [maxSide], with the bitmap for segmentation. */
    private fun pixels(bytes: ByteArray, maxSide: Int): Pixels? {
        val bounds = BitmapFactory.Options().apply { inJustDecodeBounds = true }
        BitmapFactory.decodeByteArray(bytes, 0, bytes.size, bounds)
        if (bounds.outWidth <= 0 || bounds.outHeight <= 0) return null
        var sample = 1
        while (max(bounds.outWidth, bounds.outHeight) / (sample * 2) >= maxSide) sample *= 2
        val decoded = BitmapFactory.decodeByteArray(bytes, 0, bytes.size, BitmapFactory.Options().apply {
            inSampleSize = sample
            inPreferredConfig = Bitmap.Config.ARGB_8888
        }) ?: return null
        val k = min(1.0, maxSide.toDouble() / max(decoded.width, decoded.height))
        val bmp = if (k < 1) {
            Bitmap.createScaledBitmap(decoded, max(1, (decoded.width * k).roundToInt()), max(1, (decoded.height * k).roundToInt()), true)
                .also { if (it !== decoded) decoded.recycle() }
        } else decoded
        val w = bmp.width
        val h = bmp.height
        val argb = IntArray(w * h)
        bmp.getPixels(argb, 0, w, 0, 0, w, h)
        val rgba = IntArray(w * h * 4)
        for (i in 0 until w * h) {
            val c = argb[i]
            rgba[i * 4] = (c shr 16) and 0xff
            rgba[i * 4 + 1] = (c shr 8) and 0xff
            rgba[i * 4 + 2] = c and 0xff
            rgba[i * 4 + 3] = 255
        }
        return Pixels(bmp, rgba, w, h)
    }

    /** Crops straight RGBA to the dish (≤ [Cutout.MAX_SIDE]), returns its PNG and tint. */
    private fun finish(rgba: IntArray, w: Int, h: Int): Pair<ByteArray, String>? {
        val b = Cutout.alphaBounds(rgba, w, h) ?: return null
        val crop = IntArray(b.w * b.h * 4)
        for (y in 0 until b.h) System.arraycopy(rgba, ((b.y + y) * w + b.x) * 4, crop, y * b.w * 4, b.w * 4)
        val tint = Cutout.tint(crop, b.w, b.h) ?: return null
        val argb = IntArray(b.w * b.h) { i ->
            (crop[i * 4 + 3] shl 24) or (crop[i * 4] shl 16) or (crop[i * 4 + 1] shl 8) or crop[i * 4 + 2]
        }
        // setPixels takes unpremultiplied colours.
        val bmp = Bitmap.createBitmap(argb, b.w, b.h, Bitmap.Config.ARGB_8888)
        val k = min(1.0, Cutout.MAX_SIDE.toDouble() / max(b.w, b.h))
        val out = if (k < 1) Bitmap.createScaledBitmap(bmp, max(1, (b.w * k).roundToInt()), max(1, (b.h * k).roundToInt()), true) else bmp
        val png = ByteArrayOutputStream().use { s -> out.compress(Bitmap.CompressFormat.PNG, 100, s); s.toByteArray() }
        if (out !== bmp) out.recycle()
        bmp.recycle()
        return png to tint
    }

    companion object {
        /** AI images finished at the same time. */
        private const val RAW_CONCURRENCY = 3
        private const val TAG = "PankoCutout"
    }
}
