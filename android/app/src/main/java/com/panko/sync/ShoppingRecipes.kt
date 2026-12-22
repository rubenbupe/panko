package com.panko.sync

import com.panko.core.TextUtils
import com.panko.sync.J.arr
import com.panko.sync.J.clip
import com.panko.sync.J.obj
import com.panko.sync.J.string
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.buildJsonObject

/** A recipe a shopping item is for (docs/ARCHITECTURE.md §4.2); `id` null = a recipe that is not saved. */
data class ShoppingRecipeRef(val id: String?, val title: String)

/**
 * The recipe list of a shopping item: reading (with the legacy `recipeId`/`recipeTitle` fallback), deduplicated
 * appends and the record value. Same rules as `@panko/core` (`shoppingItemRecipes`, `withShoppingRecipe`) and iOS.
 */
object ShoppingRecipes {
    private val UUID_RE = Regex("^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$")
    private val NON_WORD = Regex("[^\\p{L}\\p{N}]+")

    /** `recipes` when it has any, else the legacy pair. */
    fun effective(recipes: List<ShoppingRecipeRef>, legacyId: String?, legacyTitle: String?): List<ShoppingRecipeRef> {
        val list = recipes.filter { it.title.isNotBlank() }
        if (list.isNotEmpty()) return list
        val t = legacyTitle?.trim().orEmpty()
        return if (t.isEmpty()) emptyList() else listOf(ShoppingRecipeRef(legacyId, t))
    }

    private fun fold(title: String) = TextUtils.normalize(title).replace(NON_WORD, " ").trim()

    /** Same recipe: equal ids when both have one, else equal folded titles. */
    fun same(a: ShoppingRecipeRef, b: ShoppingRecipeRef): Boolean =
        if (a.id != null && b.id != null) a.id.lowercase() == b.id.lowercase() else fold(a.title) == fold(b.title)

    /** [list] with [recipe] appended unless it's already there. */
    fun adding(recipe: ShoppingRecipeRef?, list: List<ShoppingRecipeRef>): List<ShoppingRecipeRef> {
        if (recipe == null) return list
        val title = recipe.title.trim()
        if (title.isEmpty() || list.any { same(it, recipe) }) return list
        return (list + ShoppingRecipeRef(recipe.id?.lowercase(), clip(title, 300))).take(50)
    }

    /** Record value `[{id, title}]` (invalid entries dropped). */
    fun value(list: List<ShoppingRecipeRef>): JsonArray = JsonArray(
        list.mapNotNull { r ->
            val title = r.title.trim()
            if (title.isEmpty()) return@mapNotNull null
            val id = r.id?.lowercase()?.takeIf { UUID_RE.matches(it) }
            buildJsonObject {
                put("id", if (id == null) JsonNull else JsonPrimitive(id))
                put("title", JsonPrimitive(clip(title, 300)))
            }
        }.take(50),
    )

    /** The list from a record value (anything else → empty). */
    fun list(value: JsonElement?): List<ShoppingRecipeRef> = value.arr().orEmpty().mapNotNull { el ->
        val o = el.obj() ?: return@mapNotNull null
        val title = o["title"].string()?.takeIf { it.isNotEmpty() } ?: return@mapNotNull null
        ShoppingRecipeRef(o["id"].string(), title)
    }

    /** The local column (JSON text) ⇄ list. */
    fun encode(list: List<ShoppingRecipeRef>): String = value(list).toString()
    fun decode(text: String?): List<ShoppingRecipeRef> =
        if (text.isNullOrEmpty()) emptyList() else runCatching { list(Json.parseToJsonElement(text)) }.getOrDefault(emptyList())
}
