package com.panko.data

import androidx.room3.withWriteTransaction
import com.panko.app.R
import com.panko.data.db.CollectionEntity
import com.panko.data.db.PankoDatabase
import com.panko.data.db.RecipeEntity
import com.panko.data.db.TagEntity
import com.panko.i18n.AppLocale
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.withContext
import java.io.File

/** Recipes, folders (collections) and tags. Every local change: updatedAt = now, dirty = true; delete = tombstone. */
class RecipeRepository(private val db: PankoDatabase, private val images: ImageStore) {
    private val recipes = db.recipeDao()
    private val collections = db.collectionDao()
    private val tags = db.tagDao()

    fun observeRecipes(): Flow<List<RecipeEntity>> = recipes.observeAll()
    fun observeRecipe(id: String): Flow<RecipeEntity?> = recipes.observe(id)
    fun observeRecentlyViewed(limit: Int = 12): Flow<List<RecipeEntity>> = recipes.observeRecentlyViewed(limit)
    suspend fun getRecipe(id: String): RecipeEntity? = recipes.get(id)
    suspend fun getAllRecipes(): List<RecipeEntity> = recipes.getAll()
    fun observeCollections(): Flow<List<CollectionEntity>> = collections.observeAll()
    fun observeTags(): Flow<List<TagEntity>> = tags.observeAll()

    fun imageFile(recipe: RecipeEntity): File? =
        if (recipe.imageHash != null) images.file(recipe.id).takeIf { it.exists() } else null

    /** Path of the main image without touching disk (for the UI: Coil reads it in the background). */
    fun imageFileUnchecked(recipeId: String): File = images.file(recipeId)

    /** The recipe's photos in order: main (if any) + additional ones present on disk. */
    fun photoFiles(recipe: RecipeEntity): List<File> =
        listOfNotNull(imageFile(recipe)) + recipe.extraImageHashes.map { images.blobFile(it) }.filter { it.exists() }

    /** Bytes of a photo (main by recipe id, or additional by hash). */
    suspend fun mainImageBytes(recipeId: String): ByteArray? = withContext(Dispatchers.IO) { images.read(recipeId) }
    fun blobFile(hash: String): File = images.blobFile(hash)

    /** Local only: doesn't mark dirty or touch updatedAt. */
    suspend fun markViewed(id: String) = recipes.setLastViewed(id, now())

    /**
     * Saves (creates or updates) a recipe.
     * @param newImage new JPEG, or null to keep the image.
     * @param removeImage true to remove the image.
     */
    suspend fun save(recipe: RecipeEntity, newImage: ByteArray?, removeImage: Boolean): String {
        val ts = now()
        val id = recipe.id.ifBlank { newId() }
        var hash = recipe.imageHash
        withContext(Dispatchers.IO) {
            if (newImage != null) {
                images.write(id, newImage)
                hash = ImageStore.sha256(newImage)
            } else if (removeImage) {
                images.delete(id)
                hash = null
            }
        }
        recipes.upsert(
            recipe.copy(
                id = id,
                imageHash = hash,
                createdAt = if (recipe.createdAt == 0L) ts else recipe.createdAt,
                updatedAt = ts,
                deleted = false,
                dirty = true,
            )
        )
        return id
    }

    /**
     * Saves an imported draft directly (Discover → "Save recipe"), without going through the editor.
     * Returns the new recipe's id.
     */
    suspend fun saveDraft(draft: RecipeDraft, collectionIds: List<String>, tagIds: List<String>): String {
        val extras = draft.extraImagesJpeg.map { storeExtraPhoto(it) }.distinct()
        val entity = RecipeEntity(
            id = "",
            title = draft.title.trim().ifBlank { AppLocale.str(R.string.data_untitled_recipe) },
            summary = draft.summary.trim(),
            servings = draft.servings.coerceAtLeast(0),
            prepMinutes = draft.prepMinutes.coerceAtLeast(0),
            cookMinutes = draft.cookMinutes.coerceAtLeast(0),
            sourceUrl = draft.sourceUrl?.trim()?.ifBlank { null },
            sourceName = draft.sourceName,
            ingredientsText = draft.ingredientsText.trim(),
            stepsText = draft.stepsText.trim(),
            notes = draft.notes.trim(),
            nutrition = draft.nutrition.trim(),
            collectionIds = collectionIds.distinct(),
            tagIds = tagIds.distinct(),
            extraImageHashes = extras,
        )
        return save(entity, draft.imageJpeg, removeImage = false)
    }

    /** Saves an additional photo (by content) and returns its hash. */
    suspend fun storeExtraPhoto(jpeg: ByteArray): String = withContext(Dispatchers.IO) { images.writeBlob(jpeg) }

    private suspend fun mutate(id: String, transform: (RecipeEntity) -> RecipeEntity) {
        val current = recipes.get(id) ?: return
        recipes.upsert(transform(current).copy(updatedAt = now(), dirty = true))
    }

    suspend fun setRating(id: String, rating: Int) = mutate(id) { it.copy(rating = rating.coerceIn(0, 5)) }
    suspend fun setCollections(id: String, collectionIds: List<String>) =
        mutate(id) { it.copy(collectionIds = collectionIds.distinct()) }
    suspend fun setTags(id: String, tagIds: List<String>) = mutate(id) { it.copy(tagIds = tagIds.distinct()) }
    suspend fun setFoldersAndTags(id: String, collectionIds: List<String>, tagIds: List<String>) =
        mutate(id) { it.copy(collectionIds = collectionIds.distinct(), tagIds = tagIds.distinct()) }

    /**
     * Multi-select "Folders and tags": [setFolders]/[setTags] go into every recipe; every other folder/tag is
     * removed from all of them except [keepFolders]/[keepTags] (half-checked: left as each recipe has it).
     */
    suspend fun organize(
        ids: Collection<String>,
        setFolders: List<String>,
        setTags: List<String>,
        keepFolders: Set<String>,
        keepTags: Set<String>,
    ) = db.withWriteTransaction {
        val ts = now()
        for (id in ids) {
            val r = recipes.get(id) ?: continue
            val c = (r.collectionIds.filter { it in keepFolders || it in setFolders } + setFolders).distinct()
            val t = (r.tagIds.filter { it in keepTags || it in setTags } + setTags).distinct()
            if (c != r.collectionIds || t != r.tagIds) {
                recipes.upsert(r.copy(collectionIds = c, tagIds = t, updatedAt = ts, dirty = true))
            }
        }
    }

    /** Full copy with a new id ("<title> (copy)"); shares additional photos by hash. */
    suspend fun duplicate(id: String): String? {
        val r = recipes.get(id) ?: return null
        val ts = now()
        val newId = newId()
        val hasImage = withContext(Dispatchers.IO) { r.imageHash != null && images.copy(r.id, newId) }
        recipes.upsert(
            r.copy(
                id = newId,
                title = "${r.title} (copia)",
                imageHash = if (hasImage) r.imageHash else null,
                createdAt = ts,
                updatedAt = ts,
                lastViewedAt = null,
                deleted = false,
                dirty = true,
            )
        )
        return newId
    }

    suspend fun delete(id: String) = deleteAll(listOf(id))

    suspend fun deleteAll(ids: Collection<String>) {
        val removed = mutableListOf<RecipeEntity>()
        db.withWriteTransaction {
            val ts = now()
            for (id in ids) {
                val r = recipes.get(id) ?: continue
                recipes.upsert(r.copy(deleted = true, updatedAt = ts, dirty = true))
                removed += r
            }
        }
        withContext(Dispatchers.IO) {
            // Any space: a copy in another space (moved or copied there) may share the photo.
            val alive = recipes.getAllSpaces()
            val stillUsed = alive.flatMap { it.extraImageHashes + com.panko.core.Cutout.blobs(com.panko.core.Cutout.parse(it.cutouts)) }.toSet()
            removed.forEach { r ->
                images.delete(r.id)
                // Additional photos and the cover's cutouts go with the recipe.
                (r.extraImageHashes + com.panko.core.Cutout.blobs(com.panko.core.Cutout.parse(r.cutouts)))
                    .filter { it !in stillUsed }.forEach(images::deleteBlob)
            }
        }
    }

    // ---------- Carpetas ----------

    suspend fun createCollection(name: String, fixedId: String? = null): String {
        val ts = now()
        val id = fixedId ?: newId()
        collections.upsert(CollectionEntity(id = id, name = name.trim(), createdAt = ts, updatedAt = ts, dirty = true))
        return id
    }

    suspend fun renameCollection(id: String, name: String) {
        val c = collections.getAny(id) ?: return
        collections.upsert(c.copy(name = name.trim(), updatedAt = now(), dirty = true))
    }

    /** Folder tombstone; it's removed from the recipes that contained it (the recipes are kept). */
    suspend fun deleteCollection(id: String) = db.withWriteTransaction {
        val ts = now()
        collections.getAny(id)?.let { collections.upsert(it.copy(deleted = true, updatedAt = ts, dirty = true)) }
        val affected = recipes.getAll().filter { id in it.collectionIds }
        recipes.upsertAll(affected.map { it.copy(collectionIds = it.collectionIds - id, updatedAt = ts, dirty = true) })
    }

    // ---------- Etiquetas ----------

    suspend fun createTag(name: String, color: String, fixedId: String? = null): String {
        val ts = now()
        val id = fixedId ?: newId()
        tags.upsert(TagEntity(id = id, name = name.trim(), color = color, createdAt = ts, updatedAt = ts, dirty = true))
        return id
    }

    suspend fun updateTag(id: String, name: String, color: String) {
        val t = tags.getAny(id) ?: return
        tags.upsert(t.copy(name = name.trim(), color = color, updatedAt = now(), dirty = true))
    }

    suspend fun deleteTag(id: String) = db.withWriteTransaction {
        val ts = now()
        tags.getAny(id)?.let { tags.upsert(it.copy(deleted = true, updatedAt = ts, dirty = true)) }
        val affected = recipes.getAll().filter { id in it.tagIds }
        recipes.upsertAll(affected.map { it.copy(tagIds = it.tagIds - id, updatedAt = ts, dirty = true) })
    }
}
