package com.panko.ui.recipes

import com.panko.app.R
import com.panko.core.TextUtils
import com.panko.data.AppPreferences
import com.panko.data.LibrarySort
import com.panko.data.db.CollectionEntity
import com.panko.data.db.RecipeEntity
import com.panko.data.db.TagEntity
import com.panko.i18n.AppLocale

/** Which recipes a list screen shows: all, a folder, "No folder" or a tag. */
sealed interface RecipeFilter {
    data object All : RecipeFilter
    data object Unsorted : RecipeFilter
    data class Folder(val id: String) : RecipeFilter
    data class Tag(val id: String) : RecipeFilter

    /** Serialized form for the navigation route. */
    val key: String
        get() = when (this) {
            All -> "all"
            Unsorted -> "unsorted"
            is Folder -> "folder:$id"
            is Tag -> "tag:$id"
        }

    fun matches(r: RecipeEntity, liveFolderIds: Set<String>): Boolean = when (this) {
        All -> true
        Unsorted -> r.collectionIds.none { it in liveFolderIds }
        is Folder -> id in r.collectionIds
        is Tag -> id in r.tagIds
    }

    fun title(collections: List<CollectionEntity>, tags: List<TagEntity>): String = when (this) {
        All -> AppLocale.str(R.string.term_all_recipes)
        Unsorted -> AppLocale.str(R.string.term_no_folder)
        is Folder -> collections.firstOrNull { it.id == id }?.name ?: AppLocale.str(R.string.filter_folder)
        is Tag -> tags.firstOrNull { it.id == id }?.name ?: AppLocale.str(R.string.filter_tag)
    }

    companion object {
        fun parse(key: String?): RecipeFilter = when {
            key == null || key == "all" -> All
            key == "unsorted" -> Unsorted
            key.startsWith("folder:") -> Folder(key.removePrefix("folder:"))
            key.startsWith("tag:") -> Tag(key.removePrefix("tag:"))
            else -> All
        }
    }
}

/** Search in title and ingredients (accent- and case-insensitive). */
fun RecipeEntity.matchesQuery(normalizedQuery: String): Boolean =
    normalizedQuery.isEmpty() ||
        TextUtils.normalize(title).contains(normalizedQuery) ||
        TextUtils.normalize(ingredientsText).contains(normalizedQuery)

/** Normalized text (title + ingredients) to precompute the search index. */
fun RecipeEntity.searchText(): String = TextUtils.normalize(title) + "\n" + TextUtils.normalize(ingredientsText)

fun List<RecipeEntity>.sortedFor(sort: AppPreferences.Sort): List<RecipeEntity> {
    val base = when (sort.by) {
        LibrarySort.NAME -> map { TextUtils.normalize(it.title) to it }.sortedWith(compareBy(String.CASE_INSENSITIVE_ORDER) { it.first }).map { it.second }
        LibrarySort.DATE -> sortedBy { it.createdAt }
    }
    return if (sort.ascending) base else base.reversed()
}
