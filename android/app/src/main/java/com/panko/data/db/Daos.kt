package com.panko.data.db

import androidx.room3.Dao
import androidx.room3.Query
import androidx.room3.Upsert
import kotlinx.coroutines.flow.Flow


/** Visible records: from the active space (sync) or local-only (no space assigned yet). */
const val IN_ACTIVE_SPACE = "(spaceId IS NULL OR spaceId = (SELECT spaceId FROM active_space WHERE slot = 0))"

@Dao
interface RecipeDao {
    @Query("SELECT * FROM recipes WHERE deleted = 0 AND $IN_ACTIVE_SPACE ORDER BY updatedAt DESC")
    fun observeAll(): Flow<List<RecipeEntity>>

    @Query("SELECT * FROM recipes WHERE id = :id AND deleted = 0")
    fun observe(id: String): Flow<RecipeEntity?>

    @Query("SELECT * FROM recipes WHERE id = :id AND deleted = 0")
    suspend fun get(id: String): RecipeEntity?

    /** Includes tombstones (for sync). */
    @Query("SELECT * FROM recipes WHERE id = :id")
    suspend fun getAny(id: String): RecipeEntity?

    @Query("SELECT * FROM recipes WHERE deleted = 0 AND $IN_ACTIVE_SPACE")
    suspend fun getAll(): List<RecipeEntity>

    /** Live recipes of every space (e.g. which local photos are still in use anywhere). */
    @Query("SELECT * FROM recipes WHERE deleted = 0")
    suspend fun getAllSpaces(): List<RecipeEntity>

    @Query("SELECT * FROM recipes WHERE dirty = 1")
    suspend fun getDirty(): List<RecipeEntity>

    @Upsert
    suspend fun upsert(recipe: RecipeEntity)

    @Upsert
    suspend fun upsertAll(recipes: List<RecipeEntity>)

    @Query("UPDATE recipes SET dirty = 0 WHERE id = :id AND updatedAt = :updatedAt")
    suspend fun clearDirty(id: String, updatedAt: Long)

    @Query("UPDATE recipes SET dirty = 1")
    suspend fun markAllDirty()

    /** Local only: doesn't touch updatedAt or dirty. */
    @Query("UPDATE recipes SET lastViewedAt = :ts WHERE id = :id")
    suspend fun setLastViewed(id: String, ts: Long)

    @Query("SELECT * FROM recipes WHERE deleted = 0 AND $IN_ACTIVE_SPACE AND lastViewedAt IS NOT NULL ORDER BY lastViewedAt DESC LIMIT :limit")
    fun observeRecentlyViewed(limit: Int): Flow<List<RecipeEntity>>
}

@Dao
interface CollectionDao {
    @Query("SELECT * FROM collections WHERE deleted = 0 AND $IN_ACTIVE_SPACE ORDER BY name COLLATE NOCASE")
    fun observeAll(): Flow<List<CollectionEntity>>

    @Query("SELECT * FROM collections WHERE deleted = 0 AND $IN_ACTIVE_SPACE")
    suspend fun getAll(): List<CollectionEntity>

    /** Live folders of one space (active or not). */
    @Query("SELECT * FROM collections WHERE deleted = 0 AND spaceId = :spaceId")
    suspend fun inSpace(spaceId: String): List<CollectionEntity>

    @Query("SELECT * FROM collections WHERE id = :id")
    suspend fun getAny(id: String): CollectionEntity?

    @Query("SELECT * FROM collections WHERE dirty = 1")
    suspend fun getDirty(): List<CollectionEntity>

    @Upsert
    suspend fun upsert(collection: CollectionEntity)

    @Upsert
    suspend fun upsertAll(collections: List<CollectionEntity>)

    @Query("UPDATE collections SET dirty = 0 WHERE id = :id AND updatedAt = :updatedAt")
    suspend fun clearDirty(id: String, updatedAt: Long)

    @Query("UPDATE collections SET dirty = 1")
    suspend fun markAllDirty()
}

@Dao
interface TagDao {
    @Query("SELECT * FROM tags WHERE deleted = 0 AND $IN_ACTIVE_SPACE ORDER BY name COLLATE NOCASE")
    fun observeAll(): Flow<List<TagEntity>>

    @Query("SELECT * FROM tags WHERE deleted = 0 AND $IN_ACTIVE_SPACE")
    suspend fun getAll(): List<TagEntity>

    /** Live tags of one space (active or not). */
    @Query("SELECT * FROM tags WHERE deleted = 0 AND spaceId = :spaceId")
    suspend fun inSpace(spaceId: String): List<TagEntity>

    @Query("SELECT * FROM tags WHERE id = :id")
    suspend fun getAny(id: String): TagEntity?

    @Query("SELECT * FROM tags WHERE dirty = 1")
    suspend fun getDirty(): List<TagEntity>

    @Upsert
    suspend fun upsert(tag: TagEntity)

    @Upsert
    suspend fun upsertAll(tags: List<TagEntity>)

    @Query("UPDATE tags SET dirty = 0 WHERE id = :id AND updatedAt = :updatedAt")
    suspend fun clearDirty(id: String, updatedAt: Long)

    @Query("UPDATE tags SET dirty = 1")
    suspend fun markAllDirty()
}

@Dao
interface FeedDao {
    @Query("SELECT * FROM feeds WHERE deleted = 0 AND $IN_ACTIVE_SPACE ORDER BY title COLLATE NOCASE")
    fun observeAll(): Flow<List<FeedEntity>>

    @Query("SELECT * FROM feeds WHERE deleted = 0 AND $IN_ACTIVE_SPACE")
    suspend fun getAll(): List<FeedEntity>

    @Query("SELECT * FROM feeds WHERE id = :id")
    suspend fun getAny(id: String): FeedEntity?

    @Query("SELECT * FROM feeds WHERE dirty = 1")
    suspend fun getDirty(): List<FeedEntity>

    @Upsert
    suspend fun upsert(feed: FeedEntity)

    @Upsert
    suspend fun upsertAll(feeds: List<FeedEntity>)

    @Query("UPDATE feeds SET dirty = 0 WHERE id = :id AND updatedAt = :updatedAt")
    suspend fun clearDirty(id: String, updatedAt: Long)

    @Query("UPDATE feeds SET dirty = 1")
    suspend fun markAllDirty()
}

@Dao
interface MealPlanDao {
    @Query("SELECT * FROM meal_plan WHERE deleted = 0 AND $IN_ACTIVE_SPACE AND day >= :from AND day <= :to ORDER BY day, sortIndex, createdAt")
    fun observeRange(from: String, to: String): Flow<List<MealPlanEntryEntity>>

    @Query("SELECT * FROM meal_plan WHERE deleted = 0 AND $IN_ACTIVE_SPACE AND day >= :from AND day <= :to ORDER BY day, sortIndex, createdAt")
    suspend fun getRange(from: String, to: String): List<MealPlanEntryEntity>

    @Query("SELECT COALESCE(MAX(sortIndex), -1) FROM meal_plan WHERE deleted = 0 AND $IN_ACTIVE_SPACE AND day = :day")
    suspend fun maxSortIndex(day: String): Int

    @Query("SELECT * FROM meal_plan WHERE deleted = 0 AND $IN_ACTIVE_SPACE AND recipeId = :recipeId ORDER BY day DESC")
    fun observeForRecipe(recipeId: String): Flow<List<MealPlanEntryEntity>>

    @Query("SELECT * FROM meal_plan WHERE deleted = 0 AND $IN_ACTIVE_SPACE")
    suspend fun getAll(): List<MealPlanEntryEntity>

    @Query("SELECT * FROM meal_plan WHERE id = :id")
    suspend fun getAny(id: String): MealPlanEntryEntity?

    @Query("SELECT * FROM meal_plan WHERE dirty = 1")
    suspend fun getDirty(): List<MealPlanEntryEntity>

    @Upsert
    suspend fun upsert(entry: MealPlanEntryEntity)

    @Upsert
    suspend fun upsertAll(entries: List<MealPlanEntryEntity>)

    @Query("UPDATE meal_plan SET dirty = 0 WHERE id = :id AND updatedAt = :updatedAt")
    suspend fun clearDirty(id: String, updatedAt: Long)

    @Query("UPDATE meal_plan SET dirty = 1")
    suspend fun markAllDirty()
}

@Dao
interface ShoppingDao {
    @Query("SELECT * FROM shopping_items WHERE deleted = 0 AND $IN_ACTIVE_SPACE ORDER BY createdAt")
    fun observeAll(): Flow<List<ShoppingItemEntity>>

    @Query("SELECT * FROM shopping_items WHERE deleted = 0 AND $IN_ACTIVE_SPACE ORDER BY createdAt")
    suspend fun getAll(): List<ShoppingItemEntity>

    @Query("SELECT * FROM shopping_items WHERE id = :id")
    suspend fun getAny(id: String): ShoppingItemEntity?

    @Query("SELECT * FROM shopping_items WHERE dirty = 1")
    suspend fun getDirty(): List<ShoppingItemEntity>

    @Upsert
    suspend fun upsert(item: ShoppingItemEntity)

    @Upsert
    suspend fun upsertAll(items: List<ShoppingItemEntity>)

    @Query("UPDATE shopping_items SET dirty = 0 WHERE id = :id AND updatedAt = :updatedAt")
    suspend fun clearDirty(id: String, updatedAt: Long)

    @Query("UPDATE shopping_items SET dirty = 1")
    suspend fun markAllDirty()
}
