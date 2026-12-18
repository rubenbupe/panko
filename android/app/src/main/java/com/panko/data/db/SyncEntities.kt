package com.panko.data.db

import androidx.room3.Dao
import androidx.room3.Entity
import androidx.room3.Index
import androidx.room3.PrimaryKey
import androidx.room3.Query
import androidx.room3.Upsert
import kotlinx.coroutines.flow.Flow

/**
 * sync state of each record (docs/ARCHITECTURE.md §4.4): values with their per-field HLC, pending fields and space.
 * The UI tables (recipes, collections…) are the editable projection of these values; `localUpdatedAt` = the entity's
 * updatedAt already reflected here (if it differs, there's an unsealed local edit → SyncEngine.reconcile).
 */
@Entity(tableName = "sync_records", primaryKeys = ["type", "id"], indices = [Index("spaceId"), Index("dirty")])
data class SyncRecordEntity(
    val type: String,
    val id: String,
    val spaceId: String?,
    /** JSON `{campo: {v, t}}`. */
    val fields: String,
    /** JSON `[campo]` ordenado. */
    val dirtyFields: String,
    val dirty: Boolean,
    val syncIssue: String? = null,
    /** JSON `{createdBy, updatedBy, serverUpdatedAt}` from the last pull. */
    val meta: String? = null,
    val localUpdatedAt: Long,
)

/** The user's space and its sync state (`SyncState` from AR §4.4). */
@Entity(tableName = "sync_spaces")
data class SpaceEntity(
    @PrimaryKey val spaceId: String,
    val name: String,
    val kind: String,
    val role: String,
    val memberCount: Int = 1,
    val cursor: Long = 0,
    val epoch: String? = null,
    val lastSyncAt: Long = 0,
    /** Last seq announced by the server (hello/space). */
    val seq: Long = 0,
)

/** Active space (one row, slot 0): used by the UI queries (IN_ACTIVE_SPACE). */
@Entity(tableName = "active_space")
data class ActiveSpaceEntity(
    @PrimaryKey val slot: Int = 0,
    val spaceId: String,
)

data class TypedId(val type: String, val id: String)

/** Shape of a lowercase UUID (for SQLite GLOB). */
const val UUID_GLOB = "[0-9a-f][0-9a-f][0-9a-f][0-9a-f][0-9a-f][0-9a-f][0-9a-f][0-9a-f]-[0-9a-f][0-9a-f][0-9a-f][0-9a-f]-[0-9a-f][0-9a-f][0-9a-f][0-9a-f]-[0-9a-f][0-9a-f][0-9a-f][0-9a-f]-[0-9a-f][0-9a-f][0-9a-f][0-9a-f][0-9a-f][0-9a-f][0-9a-f][0-9a-f][0-9a-f][0-9a-f][0-9a-f][0-9a-f]"

@Dao
interface SyncDao {
    @Query("SELECT * FROM sync_records WHERE type = :type AND id = :id")
    suspend fun get(type: String, id: String): SyncRecordEntity?

    @Upsert
    suspend fun upsert(record: SyncRecordEntity)

    @Query("DELETE FROM sync_records WHERE type = :type AND id = :id")
    suspend fun delete(type: String, id: String)

    @Query("SELECT * FROM sync_records WHERE spaceId = :spaceId AND dirty = 1 LIMIT :limit")
    suspend fun dirty(spaceId: String, limit: Int): List<SyncRecordEntity>

    @Query("SELECT * FROM sync_records WHERE spaceId = :spaceId")
    suspend fun all(spaceId: String): List<SyncRecordEntity>

    @Query(
        "SELECT (SELECT COUNT(*) FROM sync_records WHERE spaceId IS NULL) + (SELECT COUNT(*) FROM recipes WHERE spaceId IS NULL)" +
            " + (SELECT COUNT(*) FROM collections WHERE spaceId IS NULL) + (SELECT COUNT(*) FROM tags WHERE spaceId IS NULL)" +
            " + (SELECT COUNT(*) FROM meal_plan WHERE spaceId IS NULL) + (SELECT COUNT(*) FROM shopping_items WHERE spaceId IS NULL)" +
            " + (SELECT COUNT(*) FROM feeds WHERE spaceId IS NULL)",
    )
    suspend fun unassignedCount(): Int

    // ---- Lowercase ids (AR §4.2): e.g. UUIDs created on iOS (uppercase) ----
    @Query(
        "SELECT (SELECT COUNT(*) FROM recipes WHERE id != lower(id) OR collectionIds != lower(collectionIds) OR tagIds != lower(tagIds))" +
            " + (SELECT COUNT(*) FROM collections WHERE id != lower(id)) + (SELECT COUNT(*) FROM tags WHERE id != lower(id))" +
            " + (SELECT COUNT(*) FROM meal_plan WHERE id != lower(id) OR recipeId != lower(recipeId))" +
            " + (SELECT COUNT(*) FROM shopping_items WHERE id != lower(id)) + (SELECT COUNT(*) FROM feeds WHERE id != lower(id))",
    )
    suspend fun upperIdCount(): Int

    @Query("SELECT id FROM recipes WHERE id != lower(id)")
    suspend fun upperRecipeIds(): List<String>

    @Query("UPDATE OR IGNORE recipes SET id = lower(id), collectionIds = lower(collectionIds), tagIds = lower(tagIds) WHERE id != lower(id) OR collectionIds != lower(collectionIds) OR tagIds != lower(tagIds)")
    suspend fun lowerRecipes()
    @Query("UPDATE OR IGNORE collections SET id = lower(id) WHERE id != lower(id)")
    suspend fun lowerCollections()
    @Query("UPDATE OR IGNORE tags SET id = lower(id) WHERE id != lower(id)")
    suspend fun lowerTags()
    @Query("UPDATE OR IGNORE meal_plan SET id = lower(id), recipeId = lower(recipeId) WHERE id != lower(id) OR recipeId != lower(recipeId)")
    suspend fun lowerMealPlan()
    @Query("UPDATE OR IGNORE shopping_items SET id = lower(id) WHERE id != lower(id)")
    suspend fun lowerShopping()
    @Query("UPDATE OR IGNORE feeds SET id = lower(id) WHERE id != lower(id)")
    suspend fun lowerFeeds()
    // ---- Ids that aren't UUIDs (e.g. old test data): renamed to deterministic uuidv5 ----
    @Query(
        "SELECT 'recipe' AS type, id FROM recipes WHERE id NOT GLOB '$UUID_GLOB'" +
            " UNION ALL SELECT 'collection', id FROM collections WHERE id NOT GLOB '$UUID_GLOB'" +
            " UNION ALL SELECT 'tag', id FROM tags WHERE id NOT GLOB '$UUID_GLOB'" +
            " UNION ALL SELECT 'mealPlanEntry', id FROM meal_plan WHERE id NOT GLOB '$UUID_GLOB'" +
            " UNION ALL SELECT 'shoppingItem', id FROM shopping_items WHERE id NOT GLOB '$UUID_GLOB'" +
            " UNION ALL SELECT 'feed', id FROM feeds WHERE id NOT GLOB '$UUID_GLOB'",
    )
    suspend fun nonUuidIds(): List<TypedId>

    @Query("UPDATE OR IGNORE recipes SET id = :to WHERE id = :from")
    suspend fun renameRecipe(from: String, to: String)
    @Query("UPDATE OR IGNORE collections SET id = :to WHERE id = :from")
    suspend fun renameCollection(from: String, to: String)
    @Query("UPDATE OR IGNORE tags SET id = :to WHERE id = :from")
    suspend fun renameTag(from: String, to: String)
    @Query("UPDATE OR IGNORE meal_plan SET id = :to WHERE id = :from")
    suspend fun renameMealPlan(from: String, to: String)
    @Query("UPDATE OR IGNORE shopping_items SET id = :to WHERE id = :from")
    suspend fun renameShopping(from: String, to: String)
    @Query("UPDATE OR IGNORE feeds SET id = :to WHERE id = :from")
    suspend fun renameFeed(from: String, to: String)
    /** References in recipe JSON lists (`["id",…]`): [fromQ]/[toQ] with quotes. */
    @Query("UPDATE recipes SET collectionIds = replace(collectionIds, :fromQ, :toQ), tagIds = replace(tagIds, :fromQ, :toQ) WHERE collectionIds LIKE '%' || :fromQ || '%' OR tagIds LIKE '%' || :fromQ || '%'")
    suspend fun renameRecipeRefs(fromQ: String, toQ: String)
    @Query("UPDATE meal_plan SET recipeId = :to WHERE recipeId = :from")
    suspend fun renameMealPlanRefs(from: String, to: String)
    /** Records whose id isn't a UUID (a meal section's per-space key `<uuid>@<spaceId>` is kept: RecordKeys). */
    @Query("DELETE FROM sync_records WHERE id NOT GLOB '$UUID_GLOB' AND NOT (type = 'mealSection' AND id GLOB '$UUID_GLOB@*')")
    suspend fun deleteNonUuidRecords()

    /**
     * Meal section records stored before they were kept per space (sync.RecordKeys): moved to `<id>@<spaceId>`. A
     * built-in section has the same id in every space, so one row per id would mix the spaces' copies.
     */
    @Query("UPDATE OR IGNORE sync_records SET id = id || '@' || spaceId WHERE type = 'mealSection' AND spaceId IS NOT NULL AND instr(id, '@') = 0")
    suspend fun scopeMealSectionRecords()

    /** What [scopeMealSectionRecords] couldn't move because the space's copy already exists (stale duplicates). */
    @Query("DELETE FROM sync_records WHERE type = 'mealSection' AND spaceId IS NOT NULL AND instr(id, '@') = 0")
    suspend fun deleteUnscopedMealSectionRecords()

    /** Sync records with an uppercase id: they never reached the server (it rejects them); recreated on reconcile. */
    @Query("DELETE FROM sync_records WHERE id != lower(id)")
    suspend fun deleteUpperRecords()
    /** Forces a re-diff (renamed references) on recipes and plan. */
    @Query("UPDATE sync_records SET localUpdatedAt = -1 WHERE type IN ('recipe', 'mealPlanEntry')")
    suspend fun rediffReferencing()

    @Query("SELECT * FROM recipes WHERE imageHash = :hash OR extraImageHashes LIKE '%' || :hash || '%'")
    suspend fun recipesUsingImage(hash: String): List<com.panko.data.db.RecipeEntity>

    @Query("SELECT * FROM sync_records WHERE type = :type")
    fun observeType(type: String): Flow<List<SyncRecordEntity>>

    @Query("SELECT * FROM sync_records WHERE spaceId IS NULL")
    suspend fun unassigned(): List<SyncRecordEntity>

    /** Records of a type in the active space or local-only, observed (follows a change of the active space). */
    @Query("SELECT * FROM sync_records WHERE type = :type AND $IN_ACTIVE_SPACE")
    fun observeInActiveSpace(type: String): Flow<List<SyncRecordEntity>>

    /** Records of a type in the active space or local-only (same scope as the UI's IN_ACTIVE_SPACE). */
    @Query("SELECT * FROM sync_records WHERE type = :type AND $IN_ACTIVE_SPACE")
    suspend fun inActiveSpace(type: String): List<SyncRecordEntity>

    @Query("SELECT COUNT(*) FROM sync_records WHERE dirty = 1 AND spaceId IS NOT NULL")
    fun observeDirtyCount(): Flow<Int>

    @Query("SELECT COUNT(*) FROM sync_records WHERE syncIssue IS NOT NULL")
    fun observeIssueCount(): Flow<Int>

    @Query("SELECT * FROM sync_records WHERE syncIssue IS NOT NULL")
    suspend fun withIssues(): List<SyncRecordEntity>

    @Query("SELECT COUNT(*) FROM sync_records")
    suspend fun count(): Int

    // ---- entities with unsealed local edits (or without a record) ----

    @Query("SELECT r.* FROM recipes r LEFT JOIN sync_records s ON s.type = 'recipe' AND s.id = r.id WHERE s.id IS NULL OR s.localUpdatedAt != r.updatedAt OR r.spaceId IS NOT s.spaceId")
    suspend fun pendingRecipes(): List<RecipeEntity>

    @Query("SELECT r.* FROM collections r LEFT JOIN sync_records s ON s.type = 'collection' AND s.id = r.id WHERE s.id IS NULL OR s.localUpdatedAt != r.updatedAt OR r.spaceId IS NOT s.spaceId")
    suspend fun pendingCollections(): List<CollectionEntity>

    @Query("SELECT r.* FROM tags r LEFT JOIN sync_records s ON s.type = 'tag' AND s.id = r.id WHERE s.id IS NULL OR s.localUpdatedAt != r.updatedAt OR r.spaceId IS NOT s.spaceId")
    suspend fun pendingTags(): List<TagEntity>

    @Query("SELECT r.* FROM meal_plan r LEFT JOIN sync_records s ON s.type = 'mealPlanEntry' AND s.id = r.id WHERE s.id IS NULL OR s.localUpdatedAt != r.updatedAt OR r.spaceId IS NOT s.spaceId")
    suspend fun pendingMealPlan(): List<MealPlanEntryEntity>

    @Query("SELECT r.* FROM shopping_items r LEFT JOIN sync_records s ON s.type = 'shoppingItem' AND s.id = r.id WHERE s.id IS NULL OR s.localUpdatedAt != r.updatedAt OR r.spaceId IS NOT s.spaceId")
    suspend fun pendingShopping(): List<ShoppingItemEntity>

    @Query("SELECT r.* FROM feeds r LEFT JOIN sync_records s ON s.type = 'feed' AND s.id = r.id WHERE s.id IS NULL OR s.localUpdatedAt != r.updatedAt OR r.spaceId IS NOT s.spaceId")
    suspend fun pendingFeeds(): List<FeedEntity>

    /** Changes with any write to the UI tables or sync_records (triggers reconcile). */
    @Query(
        "SELECT (SELECT COUNT(*) FROM recipes r LEFT JOIN sync_records s ON s.type = 'recipe' AND s.id = r.id WHERE s.id IS NULL OR s.localUpdatedAt != r.updatedAt OR r.spaceId IS NOT s.spaceId) + " +
            "(SELECT COUNT(*) FROM collections r LEFT JOIN sync_records s ON s.type = 'collection' AND s.id = r.id WHERE s.id IS NULL OR s.localUpdatedAt != r.updatedAt OR r.spaceId IS NOT s.spaceId) + " +
            "(SELECT COUNT(*) FROM tags r LEFT JOIN sync_records s ON s.type = 'tag' AND s.id = r.id WHERE s.id IS NULL OR s.localUpdatedAt != r.updatedAt OR r.spaceId IS NOT s.spaceId) + " +
            "(SELECT COUNT(*) FROM meal_plan r LEFT JOIN sync_records s ON s.type = 'mealPlanEntry' AND s.id = r.id WHERE s.id IS NULL OR s.localUpdatedAt != r.updatedAt OR r.spaceId IS NOT s.spaceId) + " +
            "(SELECT COUNT(*) FROM shopping_items r LEFT JOIN sync_records s ON s.type = 'shoppingItem' AND s.id = r.id WHERE s.id IS NULL OR s.localUpdatedAt != r.updatedAt OR r.spaceId IS NOT s.spaceId) + " +
            "(SELECT COUNT(*) FROM feeds r LEFT JOIN sync_records s ON s.type = 'feed' AND s.id = r.id WHERE s.id IS NULL OR s.localUpdatedAt != r.updatedAt OR r.spaceId IS NOT s.spaceId)"
    )
    fun observePendingCount(): Flow<Int>

    // ---- espacios ----

    @Query("SELECT * FROM sync_spaces ORDER BY CASE kind WHEN 'personal' THEN 0 ELSE 1 END, name COLLATE NOCASE")
    fun observeSpaces(): Flow<List<SpaceEntity>>

    @Query("SELECT * FROM sync_spaces ORDER BY CASE kind WHEN 'personal' THEN 0 ELSE 1 END, name COLLATE NOCASE")
    suspend fun spaces(): List<SpaceEntity>

    @Query("SELECT * FROM sync_spaces WHERE spaceId = :id")
    suspend fun space(id: String): SpaceEntity?

    @Upsert
    suspend fun upsertSpace(space: SpaceEntity)

    @Query("DELETE FROM sync_spaces WHERE spaceId = :id")
    suspend fun deleteSpace(id: String)

    @Query("DELETE FROM sync_spaces")
    suspend fun deleteAllSpaces()

    @Query("SELECT spaceId FROM active_space WHERE slot = 0")
    fun observeActiveSpace(): Flow<String?>

    @Query("SELECT spaceId FROM active_space WHERE slot = 0")
    suspend fun activeSpace(): String?

    @Upsert
    suspend fun setActive(active: ActiveSpaceEntity)

    @Query("DELETE FROM active_space")
    suspend fun clearActive()

    // ---- per-space assignment and deletion ----

    @Query("UPDATE recipes SET spaceId = :spaceId WHERE spaceId IS NULL")
    suspend fun assignRecipes(spaceId: String)
    @Query("UPDATE collections SET spaceId = :spaceId WHERE spaceId IS NULL")
    suspend fun assignCollections(spaceId: String)
    @Query("UPDATE tags SET spaceId = :spaceId WHERE spaceId IS NULL")
    suspend fun assignTags(spaceId: String)
    @Query("UPDATE meal_plan SET spaceId = :spaceId WHERE spaceId IS NULL")
    suspend fun assignMealPlan(spaceId: String)
    @Query("UPDATE shopping_items SET spaceId = :spaceId WHERE spaceId IS NULL")
    suspend fun assignShopping(spaceId: String)
    @Query("UPDATE feeds SET spaceId = :spaceId WHERE spaceId IS NULL")
    suspend fun assignFeeds(spaceId: String)

    @Query("UPDATE recipes SET spaceId = NULL WHERE spaceId = :spaceId")
    suspend fun detachRecipes(spaceId: String)
    @Query("UPDATE collections SET spaceId = NULL WHERE spaceId = :spaceId")
    suspend fun detachCollections(spaceId: String)
    @Query("UPDATE tags SET spaceId = NULL WHERE spaceId = :spaceId")
    suspend fun detachTags(spaceId: String)
    @Query("UPDATE meal_plan SET spaceId = NULL WHERE spaceId = :spaceId")
    suspend fun detachMealPlan(spaceId: String)
    @Query("UPDATE shopping_items SET spaceId = NULL WHERE spaceId = :spaceId")
    suspend fun detachShopping(spaceId: String)
    @Query("UPDATE feeds SET spaceId = NULL WHERE spaceId = :spaceId")
    suspend fun detachFeeds(spaceId: String)
    @Query("UPDATE sync_records SET spaceId = NULL WHERE spaceId = :spaceId")
    suspend fun detachRecords(spaceId: String)

    @Query("DELETE FROM recipes WHERE spaceId = :spaceId")
    suspend fun deleteRecipes(spaceId: String)
    @Query("DELETE FROM collections WHERE spaceId = :spaceId")
    suspend fun deleteCollections(spaceId: String)
    @Query("DELETE FROM tags WHERE spaceId = :spaceId")
    suspend fun deleteTags(spaceId: String)
    @Query("DELETE FROM meal_plan WHERE spaceId = :spaceId")
    suspend fun deleteMealPlan(spaceId: String)
    @Query("DELETE FROM shopping_items WHERE spaceId = :spaceId")
    suspend fun deleteShopping(spaceId: String)
    @Query("DELETE FROM feeds WHERE spaceId = :spaceId")
    suspend fun deleteFeeds(spaceId: String)
    @Query("DELETE FROM sync_records WHERE spaceId = :spaceId")
    suspend fun deleteRecords(spaceId: String)

    @Query("SELECT * FROM recipes WHERE deleted = 0 AND spaceId IS NOT NULL")
    suspend fun syncedRecipes(): List<RecipeEntity>

    /** Image hashes still referenced by local recipes (so blobs in use aren't deleted). */
    @Query("SELECT imageHash FROM recipes WHERE imageHash IS NOT NULL")
    suspend fun coverHashes(): List<String>
}
