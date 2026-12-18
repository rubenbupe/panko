package com.panko.data

import com.panko.account.AccountService
import com.panko.account.ApiException
import com.panko.app.R
import com.panko.data.db.PankoDatabase
import com.panko.data.db.RecipeEntity
import com.panko.i18n.AppLocale
import com.panko.sync.RecordTypes
import com.panko.sync.SyncEngine
import com.panko.sync.TransferMode
import com.panko.sync.TransferPlan
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put

/**
 * Moves or copies recipes to another space of the account (docs/ARCHITECTURE.md §5.10). Every space is kept locally
 * in Room (rows carry their `spaceId`; the UI only shows the active one), and [SyncEngine.syncAll] syncs all of them,
 * so the copies are written straight into the target as new records (new id, fresh HLCs, every field dirty) and the
 * next sync uploads them.
 */
class RecipeTransfer(
    private val db: PankoDatabase,
    private val images: ImageStore,
    private val recipes: RecipeRepository,
    private val sync: SyncEngine,
    private val account: AccountService,
) {
    /**
     * Writes the copies of [list] (all from the same space) into [targetId], with their folders and tags resolved by
     * name (created there if missing); on a move the originals are then deleted the usual way. Photos are linked to
     * the target on the server first, before any copy exists locally, so sync can never push a copy whose photos the
     * target lacks. Returns the ids of the copies (same order).
     */
    suspend fun run(list: List<RecipeEntity>, targetId: String, mode: TransferMode): List<String> {
        val source = list.firstOrNull()?.spaceId
        require(source != null && source != targetId && list.all { it.spaceId == source }) { "transfer: recipes must come from one other space" }
        val api = account.client() ?: throw ApiException(401, "unauthorized", AppLocale.str(R.string.error_sign_in))
        val originalIds = list.map { it.id }

        // 1. Photos: linked to the target before anything references them there.
        val values = sync.recipeValues(originalIds)
        val hashes = originalIds.flatMap { TransferPlan.blobHashes(values[it].orEmpty()) }.distinct()
        withContext(Dispatchers.IO) {
            for (hash in hashes) {
                try {
                    api.post("/v1/spaces/$targetId/blobs/$hash/link", buildJsonObject { put("fromSpaceId", source) })
                } catch (e: Exception) {
                    if (TransferPlan.linkFailureIsFatal(e, sync.hasLocalBlob(hash, originalIds))) throw e
                }
            }
        }

        // 2. Folders and tags of the target, by name (created once if missing).
        val records = mutableListOf<SyncEngine.NewRecord>()
        val now = System.currentTimeMillis()
        val folderIds = list.flatMap { it.collectionIds }.toSet()
        val tagIds = list.flatMap { it.tagIds }.toSet()
        val sourceFolders = db.collectionDao().inSpace(source).filter { it.id in folderIds }
        val folders = resolve(
            wanted = sourceFolders.map { TransferPlan.Named(it.id, it.name) },
            target = db.collectionDao().inSpace(targetId).map { TransferPlan.Named(it.id, it.name) },
        ) { missing, id ->
            records += SyncEngine.NewRecord(
                RecordTypes.COLLECTION, id, targetId,
                mapOf("name" to JsonPrimitive(missing.name.trim()), "sortIndex" to JsonPrimitive(0), "createdAt" to JsonPrimitive(now), "deleted" to JsonPrimitive(false)),
            )
        }
        val sourceTags = db.tagDao().inSpace(source).filter { it.id in tagIds }
        val tags = resolve(
            wanted = sourceTags.map { TransferPlan.Named(it.id, it.name) },
            target = db.tagDao().inSpace(targetId).map { TransferPlan.Named(it.id, it.name) },
        ) { missing, id ->
            val color = sourceTags.firstOrNull { it.id == missing.id }?.color ?: "blue"
            records += SyncEngine.NewRecord(
                RecordTypes.TAG, id, targetId,
                mapOf("name" to JsonPrimitive(missing.name.trim()), "color" to JsonPrimitive(color), "createdAt" to JsonPrimitive(now), "deleted" to JsonPrimitive(false)),
            )
        }

        // 3. The copies (never their cook log or plan entries). The cover is stored per recipe id: copied first.
        val copyIds = list.map { TransferPlan.uuidv7(now) }
        list.zip(copyIds).forEach { (r, id) ->
            val fields = TransferPlan.copiedValues(
                values[r.id].orEmpty(), TransferPlan.remap(r.collectionIds, folders), TransferPlan.remap(r.tagIds, tags), mode, now,
            )
            records += SyncEngine.NewRecord(RecordTypes.RECIPE, id, targetId, fields)
            if (r.imageHash != null) withContext(Dispatchers.IO) { images.copy(r.id, id) }
        }
        sync.insertRecords(records)

        // 4. A move leaves the source space the usual way.
        if (mode == TransferMode.MOVE) recipes.deleteAll(originalIds)
        return copyIds
    }

    private fun resolve(
        wanted: List<TransferPlan.Named>,
        target: List<TransferPlan.Named>,
        create: (TransferPlan.Named, String) -> Unit,
    ): Map<String, String> {
        val (matched, missing) = TransferPlan.matchByName(wanted, target)
        val created = missing.map { m -> TransferPlan.uuidv7().also { create(m, it) } }
        return TransferPlan.withCreated(wanted, matched, missing, created)
    }
}
