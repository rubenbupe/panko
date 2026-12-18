package com.panko.search

import com.panko.data.db.CollectionEntity
import com.panko.data.db.RecipeEntity
import com.panko.data.db.TagEntity
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotEquals
import org.junit.Assert.assertTrue
import org.junit.Test

class RecipeSearchDocumentsTest {
    private val labels = object : RecipeSearchLabels {
        override fun servings(count: Int) = "$count servings"
        override val prep = "Prep"
        override val cook = "Cook"
        override val recipeKeyword = "recipe"
    }

    private val recipe = RecipeEntity(
        id = "r1", title = " Tortilla ", servings = 4, prepMinutes = 15, cookMinutes = 90,
        ingredientsText = "# For the base\n4 eggs\n500 g potatoes\n2 Eggs\n\nSalt",
        collectionIds = listOf("c1", "gone"), tagIds = listOf("t1"), updatedAt = 1_000,
    )
    private val folders = listOf(CollectionEntity(id = "c1", name = "Dinners"))
    private val tags = listOf(TagEntity(id = "t1", name = "Quick"))

    @Test
    fun mapsTitleDetailIngredientsKeywordsAndDeepLink() {
        val e = RecipeSearchDocuments.entries(listOf(recipe), folders, tags, labels).single()
        assertEquals("r1", e.id)
        assertEquals("Tortilla", e.title)
        assertEquals("4 servings · Prep 15 min · Cook 1 h 30 min", e.description)
        // Section headers and duplicates dropped, quantities stripped.
        assertEquals(listOf("eggs", "potatoes", "Salt"), e.ingredients.lines())
        assertEquals(listOf("Dinners", "Quick", "recipe", "Panko"), e.keywords)
        assertEquals("panko://recipe/r1", e.url)
    }

    @Test
    fun skipsDeletedAndUntitledAndFallsBackToSummary() {
        val list = listOf(
            recipe.copy(id = "deleted", deleted = true),
            recipe.copy(id = "untitled", title = "  "),
            RecipeEntity(id = "plain", title = "Bread", summary = "Crusty loaf"),
        )
        val entries = RecipeSearchDocuments.entries(list, folders, tags, labels)
        assertEquals(listOf("plain"), entries.map { it.id })
        assertEquals("Crusty loaf", entries.single().description)
        assertTrue(entries.single().ingredients.isEmpty())
    }

    @Test
    fun signatureChangesOnlyWithIndexedContent() {
        fun sig(r: RecipeEntity, f: List<CollectionEntity> = folders) =
            RecipeSearchDocuments.entries(listOf(r), f, tags, labels).single().signature
        val base = sig(recipe)
        assertEquals(base, sig(recipe.copy(rating = 5, notes = "not indexed")))
        assertNotEquals(base, sig(recipe.copy(title = "Spanish omelette")))
        assertNotEquals(base, sig(recipe, listOf(CollectionEntity(id = "c1", name = "Lunches"))))
    }
}
