package com.panko.sync

import android.util.Log
import androidx.room3.withWriteTransaction
import com.panko.account.AccountStore
import com.panko.account.ApiClient
import com.panko.account.ApiException
import com.panko.app.R
import com.panko.data.ImageStore
import com.panko.data.db.CollectionEntity
import com.panko.data.db.FeedEntity
import com.panko.data.db.MealPlanEntryEntity
import com.panko.data.db.PankoDatabase
import com.panko.data.db.RecipeEntity
import com.panko.data.db.ShoppingItemEntity
import com.panko.data.db.SpaceEntity
import com.panko.data.db.SyncRecordEntity
import com.panko.data.db.TagEntity
import com.panko.i18n.AppLocale
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.FlowPreview
import kotlinx.coroutines.Job
import kotlinx.coroutines.NonCancellable
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.map
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.debounce
import kotlinx.coroutines.flow.distinctUntilChanged
import kotlinx.coroutines.flow.filter
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.withContext
import kotlinx.serialization.builtins.ListSerializer
import kotlinx.serialization.builtins.MapSerializer
import kotlinx.serialization.builtins.serializer
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.booleanOrNull
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import kotlinx.serialization.json.longOrNull
import kotlinx.serialization.json.put
import java.io.IOException

data class SyncStatus(
    val running: Boolean = false,
    val lastSyncAt: Long = 0,
    val lastError: String? = null,
)

/** Result of syncing a space (AR §5.8). */
enum class SpaceOutcome { OK, READ_ONLY, DEVICE_REVOKED, SPACE_GONE, ERROR }

/**
 * The app's sync (docs/ARCHITECTURE.md §5): per-field state with HLC in `sync_records`, editable projection in the
 * UI tables and the `POST /v1/spaces/{id}/sync` protocol. Port of `core/src/sync/engine.ts`.
 *
 * Local edits: repositories keep writing the entities (updatedAt = now). [reconcile] (≈300 ms after
 * each change, and always before merging remote) compares each entity with its record values, seals the changed fields
 * with **one** HLC and marks them dirty (AR §5.2: unchanged fields aren't touched).
 */
class SyncEngine(
    private val db: PankoDatabase,
    private val images: ImageStore,
    private val store: AccountStore,
    private val scope: CoroutineScope,
) {
    private val dao = db.syncDao()
    val clock: Hlc = store.loadClock()
    @Volatile var clockOffsetMs: Long = store.clockOffsetMs
        private set
    private val localMutex = Mutex()
    private val syncMutex = Mutex()
    private val _status = MutableStateFlow(SyncStatus())
    val status: StateFlow<SyncStatus> = _status.asStateFlow()

    /** Client with the current token (null without a session). Assigned by AccountService. */
    @Volatile var client: () -> ApiClient? = { null }
    var onRevoked: suspend () -> Unit = {}
    var onSpaceGone: suspend (String) -> Unit = {}
    /** Refreshes GET /v1/spaces (forbidden, `spaces` event, every 5 min). */
    var refreshSpaces: suspend () -> Unit = {}

    private var pendingSync: Job? = null

    /** Call once (Application.onCreate). */
    @OptIn(FlowPreview::class)
    fun start() {
        scope.launch {
            dao.observePendingCount().distinctUntilChanged().filter { it > 0 }.debounce(300).collect {
                runCatching { reconcile() }.onFailure { Log.w(TAG, "reconcile", it) }
            }
        }
        scope.launch {
            dao.observeDirtyCount().distinctUntilChanged().filter { it > 0 }.debounce(2_000).collect { requestSync(0) }
        }
    }

    /** Debounced sync (AR §5.8: 2 s for local changes, 300 ms for SSE events). */
    fun requestSync(delayMs: Long = 2_000) {
        if (client() == null) return
        synchronized(this) {
            pendingSync?.cancel()
            pendingSync = scope.launch {
                delay(delayMs)
                // Once started, the sync isn't cancelled by another request (it's queued behind syncMutex).
                withContext(NonCancellable) { syncAll() }
            }
        }
    }

    // ------------------------------------------------------------------ reconcile (ediciones locales → campos)

    suspend fun reconcile() {
        localMutex.withLock {
            db.withWriteTransaction { reconcileLocked() }
            persistClock()
        }
    }

    private fun stamp(): String = clock.now(System.currentTimeMillis() + clockOffsetMs)

    private suspend fun reconcileLocked() {
        normalizeIds()
        val active = dao.activeSpace()
        for (e in dao.pendingRecipes()) reconcileOne(RecordTypes.RECIPE, e.id, e, e.updatedAt, e.spaceId, active) { db.recipeDao().upsert(e.copy(spaceId = it)) }
        for (e in dao.pendingCollections()) reconcileOne(RecordTypes.COLLECTION, e.id, e, e.updatedAt, e.spaceId, active) { db.collectionDao().upsert(e.copy(spaceId = it)) }
        for (e in dao.pendingTags()) reconcileOne(RecordTypes.TAG, e.id, e, e.updatedAt, e.spaceId, active) { db.tagDao().upsert(e.copy(spaceId = it)) }
        for (e in dao.pendingMealPlan()) reconcileOne(RecordTypes.MEAL_PLAN_ENTRY, e.id, e, e.updatedAt, e.spaceId, active) { db.mealPlanDao().upsert(e.copy(spaceId = it)) }
        for (e in dao.pendingShopping()) reconcileOne(RecordTypes.SHOPPING_ITEM, e.id, e, e.updatedAt, e.spaceId, active) { db.shoppingDao().upsert(e.copy(spaceId = it)) }
        for (e in dao.pendingFeeds()) reconcileOne(RecordTypes.FEED, e.id, e, e.updatedAt, e.spaceId, active) { db.feedDao().upsert(e.copy(spaceId = it)) }
    }

    /**
     * The server requires lowercase UUID ids (AR §4.2); rows with uppercase ids (e.g. UUIDs created on iOS) are
     * lowercased here (rows, references and cover image) before creating their records.
     */
    private suspend fun normalizeIds() {
        dao.scopeMealSectionRecords(); dao.deleteUnscopedMealSectionRecords()
        if (dao.upperIdCount() == 0) { renameNonUuidIds(); return }
        for (id in dao.upperRecipeIds()) {
            val from = images.file(id)
            val to = images.file(id.lowercase())
            if (from.exists() && !to.exists()) from.renameTo(to)
        }
        dao.lowerRecipes(); dao.lowerCollections(); dao.lowerTags(); dao.lowerMealPlan(); dao.lowerShopping(); dao.lowerFeeds()
        dao.deleteUpperRecords()
        dao.rediffReferencing()
        Log.i(TAG, "ids normalized to lowercase")
        renameNonUuidIds()
    }

    /** Ids that aren't even UUIDs (test data, old versions): deterministic uuidv5 along with their references. */
    private suspend fun renameNonUuidIds() {
        val bad = dao.nonUuidIds()
        if (bad.isEmpty()) return
        for ((type, from) in bad) {
            val to = DeterministicIds.uuidv5(DeterministicIds.NAMESPACE, "legacy-id\n$type\n$from")
            when (type) {
                RecordTypes.RECIPE -> {
                    images.file(from).takeIf { it.exists() }?.renameTo(images.file(to))
                    dao.renameRecipe(from, to); dao.renameMealPlanRefs(from, to)
                }
                RecordTypes.COLLECTION -> { dao.renameCollection(from, to); dao.renameRecipeRefs("\"$from\"", "\"$to\"") }
                RecordTypes.TAG -> { dao.renameTag(from, to); dao.renameRecipeRefs("\"$from\"", "\"$to\"") }
                RecordTypes.MEAL_PLAN_ENTRY -> dao.renameMealPlan(from, to)
                RecordTypes.SHOPPING_ITEM -> dao.renameShopping(from, to)
                RecordTypes.FEED -> dao.renameFeed(from, to)
            }
        }
        dao.deleteNonUuidRecords()
        dao.rediffReferencing()
        Log.i(TAG, "${bad.size} non-UUID ids renamed")
    }

    private suspend fun reconcileOne(
        type: String, id: String, entity: Any, updatedAt: Long, entitySpace: String?, active: String?,
        writeSpace: suspend (String?) -> Unit,
    ) {
        val rec = dao.get(type, id)
        if (rec == null) {
            val space = entitySpace ?: active
            val fields = stamp().let { t -> RecordCodec.toValues(type, entity, null).mapValues { (_, v) -> FieldValue(v, t) } }
            dao.upsert(SyncRecordEntity(type, id, space, encodeFields(fields), encodeList(fields.keys.sorted()), true, null, null, updatedAt))
            if (space != entitySpace) writeSpace(space)
            return
        }
        val prev = decodeFields(rec.fields)
        val edits = RecordCodec.localEdits(type, id, entity, prev.mapValues { it.value.v }, rec.spaceId)
        var fields = prev
        var dirty = decodeList(rec.dirtyFields)
        if (edits.isNotEmpty()) {
            val t = stamp()
            fields = prev + edits.mapValues { (_, v) -> FieldValue(v, t) }
            dirty = (dirty + edits.keys).distinct().sorted()
        }
        dao.upsert(rec.copy(fields = encodeFields(fields), dirtyFields = encodeList(dirty), dirty = dirty.isNotEmpty(), localUpdatedAt = updatedAt))
        if (entitySpace != rec.spaceId) writeSpace(rec.spaceId)
    }

    // ------------------------------------------------------------------ edit history: restore a revision

    private val restoredLock = Any()

    private fun loadPendingRestored(): MutableMap<String, String> =
        store.pendingRestoredJson?.let { s -> runCatching { SyncJson.decodeFromString(MapSerializer(String.serializer(), String.serializer()), s) }.getOrNull() }
            ?.toMutableMap() ?: mutableMapOf()

    private fun savePendingRestored(m: Map<String, String>) {
        store.pendingRestoredJson = if (m.isEmpty()) null else SyncJson.encodeToString(MapSerializer(String.serializer(), String.serializer()), m)
    }

    private fun pendingRestored(type: String, id: String): String? = synchronized(restoredLock) { loadPendingRestored()["$type:$id"] }

    private fun clearPendingRestored(type: String, id: String) = synchronized(restoredLock) {
        val m = loadPendingRestored()
        if (m.remove("$type:$id") != null) savePendingRestored(m)
    }

    /**
     * Restores a recipe revision as a **new local edit**: the revision's visible [fields] (GET …/revisions/{id} `fields`)
     * replace the current values; the fields that differ are sealed with a fresh HLC and marked dirty, the UI entity is
     * re-projected, and the next push of the record carries `restoredFrom = revisionId`. `deleted`, `isFavorite` and
     * `createdAt` are never touched. @return the number of fields that changed (0 = already identical, nothing to push).
     */
    suspend fun restoreRecipe(id: String, revisionId: String, fields: JsonObject): Int {
        val type = RecordTypes.RECIPE
        val allowed = RecordTypes.clientFields.getValue(type).toSet() - setOf("deleted", "isFavorite", "createdAt")
        val changed = localMutex.withLock {
            db.withWriteTransaction {
                reconcileLocked()
                val rec = dao.get(type, id) ?: return@withWriteTransaction 0
                val prev = decodeFields(rec.fields)
                val t = stamp()
                val edits = fields.filterKeys { it in allowed }.filter { (k, v) -> Canon.of(v) != Canon.of(prev[k]?.v ?: JsonNull) }
                if (edits.isEmpty()) return@withWriteTransaction 0
                val merged = prev + edits.mapValues { (_, v) -> FieldValue(v, t) }
                val dirty = (decodeList(rec.dirtyFields) + edits.keys).distinct().sorted()
                val now = System.currentTimeMillis()
                val base = getEntity(type, id) as? RecipeEntity
                val updatedAt = maxOf(now, (base?.updatedAt ?: 0L) + 1)
                val entity = RecordCodec.project(type, id, merged.mapValues { it.value.v }, base, updatedAt, rec.spaceId) as RecipeEntity
                putEntity(type, entity)
                // Cover changed: reuse a local copy of the blob if there is one, otherwise downloadBlobs fetches it.
                if (entity.imageHash != base?.imageHash) {
                    images.delete(id)
                    entity.imageHash?.let { h -> images.readBlob(h)?.let { images.write(id, it) } }
                }
                // Marked before the row turns dirty so no push of this edit can go out without it.
                synchronized(restoredLock) {
                    val m = loadPendingRestored()
                    m["$type:$id"] = revisionId.lowercase()
                    savePendingRestored(m)
                }
                dao.upsert(rec.copy(fields = encodeFields(merged), dirtyFields = encodeList(dirty), dirty = true, localUpdatedAt = updatedAt))
                edits.size
            }.also { persistClock() }
        }
        if (changed > 0) requestSync(0)
        return changed
    }

    // ------------------------------------------------------------------ Descubrir: feedItemState (AR §10)

    /** Read/saved/hidden state of a Discover entry. */
    data class ItemState(val read: Boolean, val saved: Boolean, val hidden: Boolean)

    /** itemId → state, from the `feedItemState` records (personal space; deleted ones don't count). */
    fun observeFeedItemStates(): Flow<Map<String, ItemState>> = dao.observeType(RecordTypes.FEED_ITEM_STATE).map { recs ->
        recs.mapNotNull { r ->
            val f = decodeFields(r.fields)
            fun b(k: String) = (f[k]?.v as? JsonPrimitive)?.booleanOrNull == true
            if (b("deleted")) return@mapNotNull null
            val item = (f["itemId"]?.v as? JsonPrimitive)?.contentOrNull ?: return@mapNotNull null
            item to ItemState(b("read"), b("saved"), b("hidden"))
        }.toMap()
    }

    /**
     * Changes an entry's state (offline-first): `feedItemState` record with a deterministic id
     * `uuidv5(NS, itemId)` in the personal space; only the changed fields are sealed and marked for upload.
     */
    suspend fun setFeedItemState(itemId: String, read: Boolean? = null, saved: Boolean? = null, hidden: Boolean? = null) {
        val personal = dao.spaces().firstOrNull { it.kind == "personal" }?.spaceId ?: return
        val id = DeterministicIds.feedItemStateId(itemId)
        localMutex.withLock {
            db.withWriteTransaction {
                val rec = dao.get(RecordTypes.FEED_ITEM_STATE, id)
                val prev = rec?.let { decodeFields(it.fields) }.orEmpty()
                val t = stamp()
                val updates = LinkedHashMap<String, JsonElement>()
                if (rec == null || (prev["deleted"]?.v as? JsonPrimitive)?.booleanOrNull == true) {
                    updates["itemId"] = JsonPrimitive(itemId)
                    updates["createdAt"] = JsonPrimitive(System.currentTimeMillis())
                    updates["deleted"] = JsonPrimitive(false)
                    for (k in listOf("read", "saved", "hidden")) updates[k] = JsonPrimitive(false)
                }
                read?.let { updates["read"] = JsonPrimitive(it) }
                saved?.let { updates["saved"] = JsonPrimitive(it) }
                hidden?.let { updates["hidden"] = JsonPrimitive(it) }
                val changed = updates.filter { (k, v) -> prev[k]?.v != v }
                if (changed.isEmpty()) return@withWriteTransaction
                val fields = prev + changed.mapValues { (_, v) -> FieldValue(v, t) }
                val dirty = (decodeList(rec?.dirtyFields ?: "[]") + changed.keys).distinct().sorted()
                dao.upsert(
                    SyncRecordEntity(
                        RecordTypes.FEED_ITEM_STATE, id, rec?.spaceId ?: personal, encodeFields(fields), encodeList(dirty), true,
                        rec?.syncIssue, rec?.meta, rec?.localUpdatedAt ?: 0L,
                    ),
                )
            }
            persistClock()
        }
        requestSync()
    }

    // ------------------------------------------------------------------ cook log (`cookLog` records)

    /** Every cook log entry that isn't deleted (all spaces), most recent first. */
    fun observeCookLogs(): Flow<List<CookLogEntry>> = dao.observeType(RecordTypes.COOK_LOG).map { recs ->
        recs.mapNotNull { r -> CookLogCodec.fromValues(r.id, decodeFields(r.fields).mapValues { it.value.v }) }
            .filter { !it.deleted }
            .sortedByDescending { it.cookedAt }
    }

    /**
     * Registers that a recipe was cooked (offline-first). It goes to [spaceId] (the recipe's space) or, failing
     * that, the active one; with no session it stays space-less and moves on sign-in (AR §5.9).
     */
    suspend fun addCookLog(recipeId: String, cookedAt: Long, servings: Int?, note: String, spaceId: String?): String {
        val id = java.util.UUID.randomUUID().toString().lowercase()
        val entry = CookLogEntry(id, recipeId, cookedAt, servings, note, createdAt = System.currentTimeMillis())
        writeCookLog(id, CookLogCodec.toValues(entry), spaceId, create = true)
        requestSync()
        return id
    }

    /** Edits an entry's note (LWW: only `note` is sealed). */
    suspend fun setCookLogNote(id: String, note: String) {
        writeCookLog(id, mapOf("note" to JsonPrimitive(J.clip(note.trim(), CookLogCodec.MAX_NOTE))), null)
        requestSync()
    }

    /** Tombstone: the entry disappears from every device. */
    suspend fun deleteCookLog(id: String) {
        writeCookLog(id, mapOf("deleted" to JsonPrimitive(true)), null)
        requestSync()
    }

    // ------------------------------------------------------------------ meal sections (`mealSection` records, AR §4.5)

    /** The active space's live meal sections, in order (built-ins nobody edited included). */
    fun observeMealSections(): Flow<List<MealSection>> = dao.observeInActiveSpace(RecordTypes.MEAL_SECTION).map(::resolveMealSections)

    suspend fun mealSections(): List<MealSection> = resolveMealSections(dao.inActiveSpace(RecordTypes.MEAL_SECTION))

    /** Records stored per space ([RecordKeys]): a local-only copy goes first, so the active space's copy wins. */
    private fun resolveMealSections(recs: List<SyncRecordEntity>): List<MealSection> = MealSections.resolve(
        recs.sortedBy { it.spaceId != null }
            .map { r -> MealSections.Record(RecordKeys.wire(r.type, r.id), decodeFields(r.fields).mapValues { it.value.v }) },
    )

    /** Writes the changed [updates] of a section (creating its record: a custom one, or a built-in edited for the first time). */
    suspend fun writeMealSection(id: String, updates: Map<String, JsonElement>) {
        writeSyncOnly(RecordTypes.MEAL_SECTION, id, updates, null, create = true)
        requestSync()
    }

    // ------------------------------------------------------------------ `.panko` backup (panko.export v1, AR §15.4)

    /**
     * Records of the active space (or local-only, without an account) with their full record values, after sealing any
     * pending local edit. Deleted records are filtered out by [PankoExport.records]. @return active space name + rows.
     */
    suspend fun exportRows(): Pair<String, List<PankoExport.Row>> {
        reconcile()
        val active = dao.activeSpace()
        val name = active?.let { dao.space(it)?.name }.orEmpty()
        val rows = PankoExport.TYPES.flatMap { type ->
            dao.inActiveSpace(type).map { r -> PankoExport.Row(type, RecordKeys.wire(type, r.id), decodeFields(r.fields).mapValues { it.value.v }) }
        }
        return name to rows
    }

    /** [imported]: rows actually written (added or restored). */
    data class ImportOutcome(val imported: List<PankoExport.Row>, val restored: Int, val skipped: Int)

    /**
     * Lossless import: each record is seeded with its full values, a fresh HLC and every field dirty (so it uploads),
     * in the active space (none without an account), and projected to its UI table the way a remote merge is.
     * Existing non-deleted ids (or ids living in another space) are skipped; tombstones are restored.
     */
    suspend fun importRows(rows: List<PankoExport.Row>): ImportOutcome {
        val outcome = localMutex.withLock {
            db.withWriteTransaction {
                reconcileLocked()
                val active = dao.activeSpace()
                val imported = mutableListOf<PankoExport.Row>()
                var restored = 0
                var skipped = 0
                for (r in rows) {
                    val prev = dao.get(r.type, RecordKeys.local(r.type, r.id, active))
                    val prevFields = prev?.let { decodeFields(it.fields) }
                    if (prev != null && ((prevFields?.get("deleted")?.v as? JsonPrimitive)?.booleanOrNull != true ||
                            (prev.spaceId != null && prev.spaceId != active))
                    ) {
                        skipped++
                        continue
                    }
                    if (prev != null) restored++
                    val t = stamp()
                    val fields = prevFields.orEmpty() + r.values.mapValues { (_, v) -> FieldValue(v, t) }
                    val space = prev?.spaceId ?: active
                    var localUpdatedAt = 0L
                    if (r.type in RecordTypes.all) {
                        val base = getEntity(r.type, r.id)
                        val updatedAt = Merge.maxWall(fields)
                        putEntity(r.type, RecordCodec.project(r.type, r.id, fields.mapValues { it.value.v }, base, updatedAt, space))
                        localUpdatedAt = updatedAt
                    }
                    dao.upsert(
                        SyncRecordEntity(
                            r.type, RecordKeys.local(r.type, r.id, space), space, encodeFields(fields), encodeList(fields.keys.sorted()), true, null, prev?.meta, localUpdatedAt,
                        ),
                    )
                    imported += r
                }
                ImportOutcome(imported, restored, skipped)
            }.also { persistClock() }
        }
        if (outcome.imported.isNotEmpty()) requestSync()
        return outcome
    }

    /** Seals the changed [updates] with one HLC and marks them dirty. A new record takes [spaceId] (or the active space). */
    private suspend fun writeCookLog(id: String, updates: Map<String, JsonElement>, spaceId: String?, create: Boolean = false) =
        writeSyncOnly(RecordTypes.COOK_LOG, id, updates, spaceId, create)

    /** A record type without a UI table ([RecordTypes.COOK_LOG], [RecordTypes.MEAL_SECTION]): writes straight to sync_records. */
    private suspend fun writeSyncOnly(type: String, id: String, updates: Map<String, JsonElement>, spaceId: String?, create: Boolean = false) {
        localMutex.withLock {
            db.withWriteTransaction {
                val space = if (RecordKeys.perSpace(type)) spaceId ?: dao.activeSpace() else null
                val key = RecordKeys.local(type, id, space)
                val rec = dao.get(type, key)
                if (rec == null && !create) return@withWriteTransaction // edit of an unknown entry
                val prev = rec?.let { decodeFields(it.fields) }.orEmpty()
                val changed = updates.filter { (k, v) -> Canon.of(prev[k]?.v) != Canon.of(v) }
                if (changed.isEmpty()) return@withWriteTransaction
                val t = stamp()
                val fields = prev + changed.mapValues { (_, v) -> FieldValue(v, t) }
                val dirty = (decodeList(rec?.dirtyFields ?: "[]") + changed.keys).distinct().sorted()
                dao.upsert(
                    SyncRecordEntity(
                        type, key, rec?.spaceId ?: spaceId ?: dao.activeSpace(), encodeFields(fields), encodeList(dirty), true,
                        rec?.syncIssue, rec?.meta, rec?.localUpdatedAt ?: 0L,
                    ),
                )
            }
            persistClock()
        }
    }

    // ------------------------------------------------------------------ records in another space (move/copy, AR §5.10)

    /**
     * The record values of the recipes [ids] as they are now (pending local edits sealed first): everything the record
     * holds, also what the flat UI entity doesn't represent (structured ingredients, step photos, language, author,
     * video…). A recipe without a record yet falls back to its entity's values.
     */
    suspend fun recipeValues(ids: List<String>): Map<String, Values> = localMutex.withLock {
        db.withWriteTransaction {
            reconcileLocked()
            ids.associateWith { id ->
                dao.get(RecordTypes.RECIPE, id)?.let { rec -> decodeFields(rec.fields).mapValues { it.value.v } }
                    ?: db.recipeDao().getAny(id)?.let { RecordCodec.toValues(RecordTypes.RECIPE, it, null) }
                    ?: emptyMap()
            }
        }.also { persistClock() }
    }

    /** true if sync could upload the photo [hash] from this device (as a blob, or as the cover of one of [recipeIds]). */
    fun hasLocalBlob(hash: String, recipeIds: Collection<String>): Boolean =
        localBlob(hash, null) != null || recipeIds.any { localBlob(hash, it) != null }

    /** A new record for [insertRecords]: [values] are the record's full values; [spaceId] may be any synced space. */
    class NewRecord(val type: String, val id: String, val spaceId: String, val values: Values)

    /**
     * Inserts new records into any space of the account (every space is kept locally; the UI only shows the active
     * one): fresh HLCs for every field, all of them dirty, and the UI row projected with the same `updatedAt` and
     * space, so reconcile leaves them alone and the next sync of that space uploads them like any other create.
     * Everything goes in one transaction.
     */
    suspend fun insertRecords(records: List<NewRecord>) {
        if (records.isEmpty()) return
        localMutex.withLock {
            db.withWriteTransaction {
                val now = System.currentTimeMillis()
                for (r in records) {
                    val t = stamp()
                    val fields = r.values.mapValues { (_, v) -> FieldValue(v, t) }
                    val entity = RecordCodec.project(r.type, r.id, r.values, null, now, r.spaceId)
                    putEntity(r.type, entity)
                    dao.upsert(SyncRecordEntity(r.type, r.id, r.spaceId, encodeFields(fields), encodeList(fields.keys.sorted()), true, null, null, now))
                }
            }
            persistClock()
        }
        // Pre-stamped records don't go through reconcile: sync explicitly.
        requestSync(0)
    }

    // ------------------------------------------------------------------ session: assign / release spaces

    /**
     * First sign-in (AR §5.9): records without a space move to [spaceId] with **all** their fields dirty.
     */
    suspend fun assignUnassigned(spaceId: String) = localMutex.withLock {
        db.withWriteTransaction {
            reconcileLocked()
            for (rec in dao.unassigned()) {
                var fields = decodeFields(rec.fields)
                var target = rec.copy(spaceId = spaceId)
                if (RecordKeys.perSpace(rec.type)) {
                    // Stored per space: moves to the space's key, merged (per field, newer HLC wins) with a copy already there.
                    val key = RecordKeys.local(rec.type, rec.id, spaceId)
                    dao.delete(rec.type, rec.id)
                    dao.get(rec.type, key)?.let { existing ->
                        fields = Merge.mergeRecord(decodeFields(existing.fields), emptyList(), fields).fields
                        target = existing
                    }
                    target = target.copy(id = key, fields = encodeFields(fields))
                }
                val keys = fields.keys.sorted()
                dao.upsert(target.copy(dirtyFields = encodeList(keys), dirty = keys.isNotEmpty()))
            }
            dao.assignRecipes(spaceId); dao.assignCollections(spaceId); dao.assignTags(spaceId)
            dao.assignMealPlan(spaceId); dao.assignShopping(spaceId); dao.assignFeeds(spaceId)
        }
    }

    /** Sign out keeping a copy: the space becomes local-only (same ids and clocks). */
    suspend fun detachSpace(spaceId: String) = localMutex.withLock {
        db.withWriteTransaction {
            // Records stored per space become local-only under their plain id (kept only if there isn't one yet).
            for (r in dao.all(spaceId)) {
                if (!RecordKeys.perSpace(r.type)) continue
                dao.delete(r.type, r.id)
                val plain = RecordKeys.wire(r.type, r.id)
                if (dao.get(r.type, plain) == null) dao.upsert(r.copy(id = plain, spaceId = null))
            }
            dao.detachRecipes(spaceId); dao.detachCollections(spaceId); dao.detachTags(spaceId)
            dao.detachMealPlan(spaceId); dao.detachShopping(spaceId); dao.detachFeeds(spaceId); dao.detachRecords(spaceId)
            dao.deleteSpace(spaceId)
        }
    }

    /** Deletes everything local of a space (removal, deleted space, sign out without a copy). */
    suspend fun deleteSpaceData(spaceId: String) = localMutex.withLock {
        db.withWriteTransaction {
            dao.deleteRecipes(spaceId); dao.deleteCollections(spaceId); dao.deleteTags(spaceId)
            dao.deleteMealPlan(spaceId); dao.deleteShopping(spaceId); dao.deleteFeeds(spaceId); dao.deleteRecords(spaceId)
            dao.deleteSpace(spaceId)
        }
    }

    // ------------------------------------------------------------------ sync

    /** Syncs every space (active first). @return null if it went fine; a message if it failed. */
    suspend fun syncAll(): String? {
        val api = client() ?: return AppLocale.str(R.string.sync_error_sign_in)
        return syncMutex.withLock {
            _status.update { it.copy(running = true) }
            var error: String? = null
            try {
                withContext(Dispatchers.IO) {
                    // With a session nothing should be left without a space (e.g. if the first sign-in was interrupted
                    // before assigning the local data): it goes to the personal space with all fields dirty (AR §5.9).
                    val personal = dao.spaces().firstOrNull { it.kind == "personal" }?.spaceId
                    if (personal != null && dao.unassignedCount() > 0) {
                        Log.i(TAG, "assigning space-less data to $personal")
                        assignUnassigned(personal)
                    }
                    reconcile()
                    if (System.currentTimeMillis() - store.spacesRefreshedAt > 5 * 60_000) runCatching { refreshSpaces() }
                    val active = dao.activeSpace()
                    val spaces = dao.spaces().sortedBy { if (it.spaceId == active) 0 else 1 }
                    for (s in spaces) {
                        when (syncSpace(api, s.spaceId)) {
                            SpaceOutcome.DEVICE_REVOKED -> { onRevoked(); error = AppLocale.str(R.string.sync_error_device_revoked); return@withContext }
                            SpaceOutcome.SPACE_GONE -> onSpaceGone(s.spaceId)
                            SpaceOutcome.ERROR -> error = error ?: lastSpaceError
                            else -> Unit
                        }
                    }
                    downloadBlobs(api)
                }
            } catch (e: Exception) {
                Log.w(TAG, "syncAll", e)
                error = describe(e)
            }
            val ts = if (error == null) System.currentTimeMillis() else _status.value.lastSyncAt
            _status.value = SyncStatus(running = false, lastSyncAt = ts, lastError = error)
            error
        }
    }

    @Volatile private var lastSpaceError: String? = null

    private class Sent(val clocks: Map<String, String>)

    private suspend fun syncSpace(api: ApiClient, spaceId: String): SpaceOutcome {
        var rounds = 0
        var resyncs = 0
        var readOnly = dao.space(spaceId)?.role == "viewer"
        var reconcileIds: MutableSet<String>? = null
        while (rounds < MAX_ROUNDS) {
            rounds++
            val state = dao.space(spaceId) ?: return SpaceOutcome.SPACE_GONE
            val dirtyRecs = if (readOnly) emptyList() else dao.dirty(spaceId, PUSH_BATCH)
            val blobs = uploadBlobs(api, spaceId, dirtyRecs)
            // Records whose photo was just downscaled: they go in the next round, already with the new hash.
            val pushRecs = dirtyRecs.filter { key(it.type, it.id) !in blobs.reduced }
            val sent = HashMap<String, Sent>()
            val changes = pushRecs.mapNotNull { r ->
                val fields = decodeFields(r.fields)
                val out = LinkedHashMap<String, JsonElement>()
                val clocks = HashMap<String, String>()
                for (f in decodeList(r.dirtyFields)) {
                    val fv = fields[f] ?: continue
                    out[f] = buildJsonObject { put("v", fv.v); put("t", fv.t) }
                    clocks[f] = fv.t
                }
                val wireId = RecordKeys.wire(r.type, r.id)
                sent[key(r.type, wireId)] = Sent(clocks)
                val restoredFrom = pendingRestored(r.type, wireId)
                if (out.isEmpty()) null else buildJsonObject {
                    put("type", r.type); put("id", wireId)
                    if (restoredFrom != null) put("restoredFrom", restoredFrom)
                    put("fields", JsonObject(out))
                }
            }
            val body = buildJsonObject {
                put("cursor", state.cursor)
                put("epoch", J.str(state.epoch))
                put("limit", PULL_LIMIT)
                put("changes", JsonArray(changes))
            }
            Log.d(TAG, "sync $spaceId round $rounds: ${changes.size} changes, cursor ${state.cursor}")
            val tSend = System.currentTimeMillis()
            val resp: JsonObject = try {
                api.post("/v1/spaces/$spaceId/sync", body)!!.jsonObject
            } catch (e: ApiException) {
                Log.w(TAG, "sync $spaceId: ${e.status} ${e.code} ${e.message}")
                if (e.code == "invalid_request") Regex("/changes/(\\d+)/").findAll(e.details.toString()).map { it.groupValues[1].toInt() }.toSet().forEach { i ->
                    changes.getOrNull(i)?.jsonObject?.let { c -> Log.w(TAG, "  invalid: ${c["type"]} ${c["id"]}") }
                }
                when {
                    (e.code == "epoch_mismatch" || e.code == "cursor_ahead") && resyncs < 3 -> { resyncs++; resyncUploadAll(spaceId); continue }
                    e.code == "cursor_expired" && resyncs < 3 -> {
                        resyncs++
                        reconcileIds = HashSet()
                        dao.upsertSpace(state.copy(cursor = 0, epoch = null))
                        continue
                    }
                    e.code == "device_revoked" || e.status == 401 -> return SpaceOutcome.DEVICE_REVOKED
                    e.code == "space_not_found" || e.status == 404 -> return SpaceOutcome.SPACE_GONE
                    e.code == "forbidden" && !readOnly -> { readOnly = true; runCatching { refreshSpaces() }; continue }
                    else -> { lastSpaceError = e.message; return SpaceOutcome.ERROR }
                }
            } catch (e: IOException) {
                Log.w(TAG, "sync $spaceId", e)
                lastSpaceError = describe(e)
                return SpaceOutcome.ERROR
            }
            val tResp = System.currentTimeMillis()
            val serverTime = resp["serverTime"]?.jsonPrimitive?.longOrNull ?: tResp
            val measured = serverTime - (tSend + tResp) / 2
            clockOffsetMs = if (kotlin.math.abs(measured) > OFFSET_THRESHOLD_MS) measured else 0
            val pulled = resp["changes"]?.jsonArray.orEmpty()
            val rejected = resp["rejected"]?.jsonArray.orEmpty().map { it.jsonObject }
            var skew = false
            var retry = false

            Log.d(TAG, "sync $spaceId round $rounds: response ${pulled.size} changes, ${rejected.size} rejections")
            localMutex.withLock {
                db.withWriteTransaction {
                    reconcileLocked()
                    for (c in pulled) {
                        val o = c.jsonObject
                        val type = o["type"]!!.jsonPrimitive.content
                        val id = o["id"]!!.jsonPrimitive.content
                        reconcileIds?.add(key(type, id))
                        val remote = o["fields"]!!.jsonObject.mapValues { (_, f) ->
                            FieldValue(f.jsonObject["v"] ?: JsonNull, f.jsonObject["t"]!!.jsonPrimitive.content)
                        }
                        applyRemote(spaceId, type, id, remote, o["meta"]?.toString())
                    }
                    val rejectedKeys = rejected.associateBy { key(it["type"]!!.jsonPrimitive.content, it["id"]!!.jsonPrimitive.content) }
                    for ((k, s) in sent) {
                        if (k in rejectedKeys) continue
                        val (type, id) = k.split(SEP)
                        clearPendingRestored(type, id)
                        val local = dao.get(type, RecordKeys.local(type, id, spaceId)) ?: continue
                        val fields = decodeFields(local.fields)
                        val dirty = decodeList(local.dirtyFields)
                        val left = dirty.filter { f -> !(s.clocks[f] != null && fields[f]?.t == s.clocks[f]) }
                        if (left.size != dirty.size || local.syncIssue != null) {
                            dao.upsert(local.copy(dirtyFields = encodeList(left), dirty = left.isNotEmpty(), syncIssue = null))
                        }
                    }
                    for (j in rejected) {
                        val type = j["type"]!!.jsonPrimitive.content
                        val id = j["id"]!!.jsonPrimitive.content
                        if (key(type, id) !in sent) continue
                        val local = dao.get(type, RecordKeys.local(type, id, spaceId)) ?: continue
                        val reason = j["reason"]?.jsonPrimitive?.contentOrNull ?: "invalid_record"
                        when (reason) {
                            "clock_skew" -> { skew = true; retry = true }
                            "incomplete_record" -> {
                                val all = decodeFields(local.fields).keys.sorted()
                                dao.upsert(local.copy(dirtyFields = encodeList(all), dirty = all.isNotEmpty()))
                                retry = true
                            }
                            else -> {
                                val fieldsRejected = j["fields"]?.jsonArray?.map { it.jsonPrimitive.content }.orEmpty()
                                val dirty = decodeList(local.dirtyFields)
                                val affected = if (fieldsRejected.isNotEmpty()) fieldsRejected.toSet() else dirty.toSet()
                                val left = dirty.filter { it !in affected }
                                Log.w(TAG, "rechazo $reason $type/$id ${j["detail"]}")
                                dao.upsert(local.copy(dirtyFields = encodeList(left), dirty = left.isNotEmpty(), syncIssue = j.toString()))
                                if (reason == "forbidden") runCatching { refreshSpaces() }
                            }
                        }
                    }
                    dao.upsertSpace(
                        state.copy(
                            cursor = resp["cursor"]?.jsonPrimitive?.longOrNull ?: state.cursor,
                            epoch = resp["epoch"]?.jsonPrimitive?.contentOrNull,
                            lastSyncAt = System.currentTimeMillis(),
                        ),
                    )
                }
            }
            if (skew) fixSkew(spaceId, serverTime)
            if (blobs.issues.isNotEmpty()) markBlobIssues(blobs.issues)
            if (blobs.reduced.isNotEmpty()) retry = true
            persistClock()

            if (resp["hasMore"]?.jsonPrimitive?.content != "true") {
                reconcileIds?.let {
                    finishReconcile(spaceId, it)
                    reconcileIds = null
                    continue
                }
                val more = if (readOnly) emptyList() else dao.dirty(spaceId, 1)
                if (!retry && more.isEmpty()) return if (readOnly) SpaceOutcome.READ_ONLY else SpaceOutcome.OK
                if (!retry && changes.isEmpty()) return SpaceOutcome.OK
            }
        }
        return SpaceOutcome.OK
    }

    /** Merge of a remote record + projection to the UI table. Inside the transaction. */
    private suspend fun applyRemote(spaceId: String, type: String, id: String, remote: FieldMap, meta: String?) {
        val localId = RecordKeys.local(type, id, spaceId)
        val local = dao.get(type, localId)
        val m = Merge.mergeRecord(local?.let { decodeFields(it.fields) }, local?.let { decodeList(it.dirtyFields) }.orEmpty(), remote)
        for (fv in remote.values) clock.observe(fv.t)
        var localUpdatedAt = local?.localUpdatedAt ?: 0L
        if (type in RecordTypes.all) {
            val base = getEntity(type, id)
            if (m.changed.isNotEmpty() || base == null || local == null) {
                val updatedAt = Merge.maxWall(m.fields)
                val entity = RecordCodec.project(type, id, m.fields.mapValues { it.value.v }, base, updatedAt, spaceId)
                putEntity(type, entity)
                if (type == RecordTypes.RECIPE) {
                    val oldHash = (base as? RecipeEntity)?.imageHash
                    val newHash = (entity as RecipeEntity).imageHash
                    // Stale local cover: deleted and downloadBlobs fetches the new one.
                    if (newHash == null || (oldHash != newHash && !(images.exists(id) && ImageStore.sha256(images.read(id)!!) == newHash))) images.delete(id)
                }
                localUpdatedAt = updatedAt
            }
        }
        dao.upsert(
            SyncRecordEntity(
                type = type, id = localId, spaceId = spaceId, fields = encodeFields(m.fields), dirtyFields = encodeList(m.dirty),
                dirty = m.dirty.isNotEmpty(), syncIssue = local?.syncIssue, meta = meta ?: local?.meta, localUpdatedAt = localUpdatedAt,
            ),
        )
    }

    private suspend fun getEntity(type: String, id: String): Any? = when (type) {
        RecordTypes.RECIPE -> db.recipeDao().getAny(id)
        RecordTypes.COLLECTION -> db.collectionDao().getAny(id)
        RecordTypes.TAG -> db.tagDao().getAny(id)
        RecordTypes.MEAL_PLAN_ENTRY -> db.mealPlanDao().getAny(id)
        RecordTypes.SHOPPING_ITEM -> db.shoppingDao().getAny(id)
        RecordTypes.FEED -> db.feedDao().getAny(id)
        else -> null
    }

    private suspend fun putEntity(type: String, e: Any) {
        when (type) {
            RecordTypes.RECIPE -> db.recipeDao().upsert(e as RecipeEntity)
            RecordTypes.COLLECTION -> db.collectionDao().upsert(e as CollectionEntity)
            RecordTypes.TAG -> db.tagDao().upsert(e as TagEntity)
            RecordTypes.MEAL_PLAN_ENTRY -> db.mealPlanDao().upsert(e as MealPlanEntryEntity)
            RecordTypes.SHOPPING_ITEM -> db.shoppingDao().upsert(e as ShoppingItemEntity)
            RecordTypes.FEED -> db.feedDao().upsert(e as FeedEntity)
        }
    }

    private suspend fun resyncUploadAll(spaceId: String) = localMutex.withLock {
        db.withWriteTransaction {
            for (r in dao.all(spaceId)) {
                val keys = decodeFields(r.fields).keys.sorted()
                dao.upsert(r.copy(dirtyFields = encodeList(keys), dirty = keys.isNotEmpty(), syncIssue = null))
            }
            dao.space(spaceId)?.let { dao.upsertSpace(it.copy(cursor = 0, epoch = null)) }
        }
    }

    private suspend fun finishReconcile(spaceId: String, received: Set<String>) = localMutex.withLock {
        db.withWriteTransaction {
            for (r in dao.all(spaceId)) {
                if (key(r.type, RecordKeys.wire(r.type, r.id)) in received) continue
                if (!r.dirty) {
                    dao.delete(r.type, r.id)
                    deleteEntity(r.type, r.id)
                } else {
                    val keys = decodeFields(r.fields).keys.sorted()
                    dao.upsert(r.copy(dirtyFields = encodeList(keys), dirty = true))
                }
            }
        }
    }

    private suspend fun deleteEntity(type: String, id: String) {
        // Tombstone purged on the server: the local record is marked deleted (the UI never shows deleted = true).
        when (val e = getEntity(type, id)) {
            is RecipeEntity -> db.recipeDao().upsert(e.copy(deleted = true))
            is CollectionEntity -> db.collectionDao().upsert(e.copy(deleted = true))
            is TagEntity -> db.tagDao().upsert(e.copy(deleted = true))
            is MealPlanEntryEntity -> db.mealPlanDao().upsert(e.copy(deleted = true))
            is ShoppingItemEntity -> db.shoppingDao().upsert(e.copy(deleted = true))
            is FeedEntity -> db.feedDao().upsert(e.copy(deleted = true))
        }
    }

    private suspend fun fixSkew(spaceId: String, serverTime: Long) = localMutex.withLock {
        clockOffsetMs = serverTime - System.currentTimeMillis()
        clock.reset(System.currentTimeMillis() + clockOffsetMs)
        val limit = serverTime + SYNC_MAX_SKEW_MS / 2
        db.withWriteTransaction {
            for (r in dao.dirty(spaceId, Int.MAX_VALUE)) {
                val fields = decodeFields(r.fields)
                val ahead = decodeList(r.dirtyFields).filter { f -> fields[f]?.let { Hlc.wallOf(it.t) > limit } == true }
                if (ahead.isEmpty()) continue
                val t = stamp()
                dao.upsert(r.copy(fields = encodeFields(fields + ahead.associateWith { FieldValue(fields.getValue(it).v, t) })))
            }
        }
    }

    // ------------------------------------------------------------------ blobs

    private fun referencedBlobs(r: SyncRecordEntity): List<String> {
        if (r.type != RecordTypes.RECIPE) return emptyList()
        val f = decodeFields(r.fields)
        val out = LinkedHashSet<String>()
        (f["images"]?.v as? JsonArray)?.forEach { (it as? JsonObject)?.get("hash")?.jsonPrimitive?.contentOrNull?.let(out::add) }
        (f["steps"]?.v as? JsonArray)?.forEach { s ->
            ((s as? JsonObject)?.get("items") as? JsonArray)?.forEach { item ->
                ((item as? JsonObject)?.get("imageHash") as? JsonPrimitive)?.contentOrNull?.let(out::add)
            }
        }
        // Cutout PNGs (≤ 768 px, under the photo limits); `raw` AI images live on the server already.
        out += com.panko.core.Cutout.blobs(com.panko.core.Cutout.entries(f["cutouts"]?.v))
        return out.toList()
    }

    /** Local bytes of a blob (cover by recipe id or additional photo by hash), only if the hash matches. */
    private fun localBlob(hash: String, recipeId: String?): ByteArray? {
        images.readBlob(hash)?.let { if (ImageStore.sha256(it) == hash) return it }
        recipeId?.let { id -> images.read(id)?.let { if (ImageStore.sha256(it) == hash) return it } }
        return null
    }

    /** [reduced]: keys of records whose photo was downscaled (pushed in the next round); [issues]: key → visible problem. */
    private class BlobOutcome(val reduced: Set<String>, val issues: Map<String, String>)

    private suspend fun uploadBlobs(api: ApiClient, spaceId: String, recs: List<SyncRecordEntity>): BlobOutcome {
        val done = HashSet<String>()
        val reduced = HashSet<String>()
        val issues = HashMap<String, String>()
        for (r in recs) {
            for (h in referencedBlobs(r)) {
                if (!done.add(h)) continue
                val bytes = localBlob(h, r.id) ?: continue
                try {
                    if (api.head("/v1/spaces/$spaceId/blobs/$h")) continue
                    api.putBytes("/v1/spaces/$spaceId/blobs/$h", bytes, contentType(bytes))
                } catch (e: ApiException) {
                    when {
                        // Common photo rule (JPEG ≤ 1600 px, ≤ 2 MB): downscaled and the hash changed in the recipes.
                        e.code == "photo_too_large" || e.status == 413 -> {
                            if (reducePhoto(h, bytes)) reduced += key(r.type, r.id)
                            else issues[key(r.type, r.id)] = e.message ?: AppLocale.str(R.string.sync_issue_photo_too_large)
                        }
                        e.status == 400 || e.status == 415 || e.status == 422 -> issues[key(r.type, r.id)] = e.message ?: AppLocale.str(R.string.sync_issue_photo_invalid)
                        else -> throw e
                    }
                }
            }
        }
        return BlobOutcome(reduced, issues)
    }

    /**
     * Downscales a photo rejected as too large to the common rule (JPEG ≤ 1600 px, quality 82; [ImageStore.jpegFromBytes]) and sets
     * the new hash in the recipes that use it (cover or additional photos). The recipes end up edited, so
     * reconcile marks their `images` field for sync. false if it can't be reduced further (it already met the rule).
     */
    private suspend fun reducePhoto(oldHash: String, bytes: ByteArray): Boolean {
        val bounds = android.graphics.BitmapFactory.Options().apply { inJustDecodeBounds = true }
        android.graphics.BitmapFactory.decodeByteArray(bytes, 0, bytes.size, bounds)
        val fits = bounds.outWidth in 1..MAX_PHOTO_PX && bounds.outHeight in 1..MAX_PHOTO_PX && bytes.size <= MAX_PHOTO_BYTES
        if (fits) return false
        val smaller = images.jpegFromBytes(bytes)?.takeIf { it.size <= MAX_PHOTO_BYTES } ?: return false
        val newHash = ImageStore.sha256(smaller)
        if (newHash == oldHash) return false
        localMutex.withLock {
            db.withWriteTransaction {
                val now = System.currentTimeMillis()
                for (recipe in dao.recipesUsingImage(oldHash)) {
                    var e = recipe
                    if (e.imageHash == oldHash) {
                        images.write(e.id, smaller)
                        e = e.copy(imageHash = newHash)
                    }
                    if (oldHash in e.extraImageHashes) {
                        images.writeBlob(smaller)
                        e = e.copy(extraImageHashes = e.extraImageHashes.map { if (it == oldHash) newHash else it }.distinct())
                    }
                    db.recipeDao().upsert(e.copy(updatedAt = maxOf(now, e.updatedAt + 1)))
                }
                reconcileLocked()
            }
        }
        Log.i(TAG, "photo downscaled ${bytes.size} → ${smaller.size} bytes")
        return true
    }

    private suspend fun markBlobIssues(issues: Map<String, String>) = localMutex.withLock {
        for ((k, msg) in issues) {
            val (type, id) = k.split(SEP)
            val rec = dao.get(type, id) ?: continue
            dao.upsert(rec.copy(syncIssue = msg))
        }
    }

    /** Downloads missing images (covers first). */
    private suspend fun downloadBlobs(api: ApiClient) {
        val recipes = dao.syncedRecipes()
        for (r in recipes) {
            val h = r.imageHash ?: continue
            if (images.exists(r.id)) continue
            val bytes = runCatching { api.getBytes("/v1/spaces/${r.spaceId}/blobs/$h") }.getOrNull() ?: continue
            if (ImageStore.sha256(bytes) == h) images.write(r.id, bytes)
        }
        for (r in recipes) {
            val cutouts = com.panko.core.Cutout.parse(r.cutouts).filter { it.status == "ready" }.mapNotNull { it.hash }
            for (h in r.extraImageHashes + cutouts) {
                if (images.blobExists(h)) continue
                val bytes = runCatching { api.getBytes("/v1/spaces/${r.spaceId}/blobs/$h") }.getOrNull() ?: continue
                if (ImageStore.sha256(bytes) == h) images.write(h, bytes)
            }
        }
    }

    // ------------------------------------------------------------------ util

    private fun persistClock() = store.saveClock(clock, clockOffsetMs)

    /** Diagnostics: records with an unrecoverable rejection (Settings → Sync). */
    suspend fun issues(): List<SyncRecordEntity> = dao.withIssues()

    companion object {
        private const val TAG = "PankoSync"
        const val SYNC_MAX_SKEW_MS = 300_000L
        private const val MAX_ROUNDS = 50
        private const val MAX_PHOTO_PX = 1600
        private const val MAX_PHOTO_BYTES = 2_000_000
        private const val PUSH_BATCH = 1000
        private const val PULL_LIMIT = 500
        private const val OFFSET_THRESHOLD_MS = 30_000L
        private const val SEP = "\u0000"

        private fun key(type: String, id: String) = type + SEP + id

        private val fieldMapSerializer = MapSerializer(String.serializer(), FieldValue.serializer())
        private val listSerializer = ListSerializer(String.serializer())

        fun encodeFields(f: FieldMap): String = SyncJson.encodeToString(fieldMapSerializer, f)
        fun decodeFields(s: String): FieldMap = runCatching { SyncJson.decodeFromString(fieldMapSerializer, s) }.getOrDefault(emptyMap())
        fun encodeList(l: List<String>): String = SyncJson.encodeToString(listSerializer, l)
        fun decodeList(s: String): List<String> = runCatching { SyncJson.decodeFromString(listSerializer, s) }.getOrDefault(emptyList())

        fun contentType(bytes: ByteArray): String = when {
            bytes.size > 3 && bytes[0] == 0xFF.toByte() && bytes[1] == 0xD8.toByte() -> "image/jpeg"
            bytes.size > 8 && bytes[0] == 0x89.toByte() && bytes[1] == 'P'.code.toByte() -> "image/png"
            bytes.size > 12 && String(bytes, 8, 4, Charsets.US_ASCII) == "WEBP" -> "image/webp"
            bytes.size > 12 && String(bytes, 4, 4, Charsets.US_ASCII) == "ftyp" -> "image/heic"
            else -> "image/jpeg"
        }

        fun describe(e: Throwable): String = when (e) {
            is ApiException -> e.message ?: AppLocale.str(R.string.sync_error_server)
            is IOException -> AppLocale.str(R.string.sync_error_connect)
            else -> e.message ?: AppLocale.str(R.string.sync_error_generic)
        }
    }
}
