package com.panko.search

import com.panko.core.DeepLink
import com.panko.core.IngredientParser
import com.panko.core.TextUtils
import com.panko.data.db.CollectionEntity
import com.panko.data.db.RecipeEntity
import com.panko.data.db.TagEntity
import java.security.MessageDigest

/** What the system search index holds for one recipe (AppSearch document; same content as iOS Spotlight). */
data class RecipeSearchEntry(
    val id: String,
    val title: String,
    /** "4 servings · Prep 15 min · Cook 20 min", or the summary. */
    val description: String,
    /** Ingredient names (no quantities or section headers), one per line. */
    val ingredients: String,
    /** Folder and tag names, plus the app's keywords ("recipe", "Panko"). */
    val keywords: List<String>,
    /** Deep link that opens the recipe: `panko://recipe/<id>`. */
    val url: String,
    val updatedAt: Long,
    /** Fingerprint of everything above: unchanged → not re-put. */
    val signature: String,
)

/** Localized pieces of the description and keywords (resources in the app, plain strings in tests). */
interface RecipeSearchLabels {
    fun servings(count: Int): String
    val prep: String
    val cook: String
    /** Localized "recipe" keyword. */
    val recipeKeyword: String
}

/** Pure mapping recipes → index entries. */
object RecipeSearchDocuments {
    const val MAX_INGREDIENTS = 40

    /**
     * Entries for the recipes that belong in the system index: [recipes] must already be the visible ones (not deleted,
     * in the active space: [com.panko.data.db.RecipeDao.getAll]); untitled ones are skipped (nothing to show).
     */
    fun entries(
        recipes: List<RecipeEntity>,
        collections: List<CollectionEntity>,
        tags: List<TagEntity>,
        labels: RecipeSearchLabels,
    ): List<RecipeSearchEntry> {
        val folderNames = collections.associate { it.id to it.name }
        val tagNames = tags.associate { it.id to it.name }
        return recipes.filter { !it.deleted && it.title.isNotBlank() }.map { r ->
            val ingredients = r.ingredientsText.lines()
                .map { IngredientParser.parse(it) }
                .filter { !it.isSection && it.name.isNotBlank() }
                .map { it.name.trim() }
                .distinctBy { it.lowercase() }
                .take(MAX_INGREDIENTS)
            val keywords = (r.collectionIds.mapNotNull { folderNames[it] } + r.tagIds.mapNotNull { tagNames[it] } +
                listOf(labels.recipeKeyword, "Panko"))
                .map { it.trim() }.filter { it.isNotEmpty() }.distinctBy { it.lowercase() }
            val description = detail(r, labels) ?: r.summary.trim()
            val url = DeepLink.Recipe(r.id).toUri()
            val title = r.title.trim()
            val ingredientsText = ingredients.joinToString("\n")
            RecipeSearchEntry(
                id = r.id, title = title, description = description, ingredients = ingredientsText,
                keywords = keywords, url = url, updatedAt = r.updatedAt,
                signature = sha256(listOf(title, description, ingredientsText, keywords.joinToString("\u001F"), url, r.updatedAt.toString())),
            )
        }
    }

    /** "4 servings · Prep 15 min · Cook 20 min" (iOS: SpotlightIndexer.detail); null if there's nothing. */
    fun detail(r: RecipeEntity, labels: RecipeSearchLabels): String? {
        val parts = buildList {
            if (r.servings > 0) add(labels.servings(r.servings))
            if (r.prepMinutes > 0) add("${labels.prep} ${TextUtils.formatMinutes(r.prepMinutes)}")
            if (r.cookMinutes > 0) add("${labels.cook} ${TextUtils.formatMinutes(r.cookMinutes)}")
        }
        return parts.takeIf { it.isNotEmpty() }?.joinToString(" · ")
    }

    private fun sha256(parts: List<String>): String =
        MessageDigest.getInstance("SHA-256").digest(parts.joinToString("\u001E").toByteArray())
            .joinToString("") { "%02x".format(it) }
}
