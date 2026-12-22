package com.panko.sync

import com.panko.core.Fixtures
import com.panko.data.db.ShoppingItemEntity
import com.panko.data.db.recipeRefs
import com.panko.data.db.withRecipes
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import org.junit.Assert.assertEquals
import org.junit.Test

/** shared/vectors/shopping-recipes.json: the recipes of a shopping item (docs/ARCHITECTURE.md §4.2). */
class ShoppingRecipesVectorTest {
    private fun JsonElement?.strOrNull() = (this as? JsonPrimitive)?.takeIf { it.isString }?.content
    private fun refs(e: JsonElement?) = e!!.jsonArray.map { it.jsonObject }.map { ShoppingRecipeRef(it["id"].strOrNull(), it["title"].strOrNull() ?: "") }
    private fun ref(e: JsonElement?) = if (e == null || e is JsonNull) null else refs(kotlinx.serialization.json.JsonArray(listOf(e))).first()

    @Test
    fun effective() {
        for (c in Fixtures.vector("shopping-recipes.json").jsonObject["effective"]!!.jsonArray.map { it.jsonObject }) {
            assertEquals(c.toString(), refs(c["expected"]), ShoppingRecipes.effective(refs(c["recipes"]), c["recipeId"].strOrNull(), c["recipeTitle"].strOrNull()))
        }
    }

    @Test
    fun adding() {
        for (c in Fixtures.vector("shopping-recipes.json").jsonObject["adding"]!!.jsonArray.map { it.jsonObject }) {
            assertEquals(c.toString(), refs(c["expected"]), ShoppingRecipes.adding(ref(c["recipe"]), refs(c["list"])))
        }
    }

    @Test
    fun codecKeepsStoredValuesOfRowsFromBeforeTheColumn() {
        val prev = mapOf(
            "recipeId" to JsonPrimitive("11111111-1111-4111-8111-111111111111"),
            "recipes" to ShoppingRecipes.value(listOf(ShoppingRecipeRef("11111111-1111-4111-8111-111111111111", "Cheesecake"), ShoppingRecipeRef(null, "Flan"))),
        )
        val legacy = ShoppingItemEntity(id = "x", name = "eggs", recipeTitle = "Cheesecake", recipes = null)
        val v = RecordCodec.shopping(legacy, prev)
        assertEquals(prev["recipes"], v["recipes"])
        assertEquals(prev["recipeId"], v["recipeId"])
        // Setting the list writes the legacy pair from its first entry (recipeId kept from the stored value if it has none).
        val set = legacy.withRecipes(listOf(ShoppingRecipeRef(null, "Punch"), ShoppingRecipeRef(null, "Flan")))
        assertEquals(listOf("Punch", "Flan"), set.recipeRefs.map { it.title })
        val v2 = RecordCodec.shopping(set, prev)
        assertEquals(JsonPrimitive("Punch"), v2["recipeTitle"])
        assertEquals(2, (v2["recipes"] as kotlinx.serialization.json.JsonArray).size)
    }
}
