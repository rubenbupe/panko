package com.panko.data

import androidx.room3.withWriteTransaction
import com.panko.core.IngredientParser
import com.panko.core.RecipeText
import com.panko.core.Scaling
import com.panko.core.ShoppingCategorizer
import com.panko.core.ShoppingLine
import com.panko.core.ShoppingText
import com.panko.core.TextUtils
import com.panko.data.db.PankoDatabase
import com.panko.data.db.RecipeEntity
import com.panko.data.db.ShoppingItemEntity
import com.panko.data.db.recipeRefs
import com.panko.data.db.withRecipes
import com.panko.sync.ShoppingRecipeRef
import com.panko.sync.ShoppingRecipes
import kotlinx.coroutines.flow.Flow

class ShoppingRepository(private val db: PankoDatabase) {

    private val dao = db.shoppingDao()

    fun observeItems(): Flow<List<ShoppingItemEntity>> = dao.observeAll()
    suspend fun getItems(): List<ShoppingItemEntity> = dao.getAll()
    /** Includes tombstones (the widget may have a row already deleted on another device). */
    suspend fun get(id: String): ShoppingItemEntity? = dao.getAny(id)

    /** Adds the ingredients scaled to [servings]; merges with unchecked items of the same name and unit. */
    suspend fun addRecipe(recipe: RecipeEntity, servings: Int): Int =
        addRecipeScaled(recipe, Scaling.factor(servings, recipe.servings))

    /** Adds the ingredients multiplied by [factor] (free scaling from the detail screen). */
    suspend fun addRecipeScaled(recipe: RecipeEntity, factor: Double): Int =
        addLines(RecipeText.lines(recipe.ingredientsText), factor, ref(recipe))

    /**
     * Adds some ingredient lines multiplied by [factor] (sections are skipped), attributed to [recipe] (null = by hand).
     * A line that matches an unchecked item sums into it and appends the recipe to its recipes (docs/ARCHITECTURE.md
     * §4.2, same as `@panko/core`). Returns how many were added.
     */
    suspend fun addLines(lines: List<String>, factor: Double, recipe: ShoppingRecipeRef?): Int = db.withWriteTransaction {
        val current = dao.getAll().toMutableList()
        var count = 0
        for (line in lines) {
            val p = IngredientParser.parse(line)
            if (p.isSection || p.name.isBlank()) continue
            addOrMerge(current, p.name, p.quantity?.times(factor), p.unit, recipe)
            count++
        }
        count
    }

    /** Manual item: parsed ("200 g harina"). Several lines = several items. */
    suspend fun addManual(text: String) = db.withWriteTransaction {
        val current = dao.getAll().toMutableList()
        for (line in text.lines().map { it.trim() }.filter { it.isNotEmpty() }) {
            val p = IngredientParser.parse(line)
            if (p.isSection || p.name.isBlank()) continue
            addOrMerge(current, p.name, p.quantity, p.unit, null)
        }
    }

    /** Inline edit: the text is parsed again; if the name changes the aisle is recomputed. */
    suspend fun updateText(item: ShoppingItemEntity, text: String) {
        val p = IngredientParser.parse(text.trim())
        if (p.name.isBlank()) return
        val nameChanged = TextUtils.normalize(p.name) != TextUtils.normalize(item.name)
        val updated = item.copy(
            name = p.name,
            quantity = p.quantity,
            unit = p.unit,
            category = if (nameChanged) ShoppingCategorizer.categorize(p.name) else item.category,
        )
        if (updated != item) dao.upsert(updated.copy(updatedAt = now(), dirty = true))
    }

    suspend fun setCategory(item: ShoppingItemEntity, category: String) {
        if (item.category == category) return
        dao.upsert(item.copy(category = category, updatedAt = now(), dirty = true))
    }

    /** Undo a deletion. */
    suspend fun restore(items: List<ShoppingItemEntity>) = db.withWriteTransaction {
        val ts = now()
        dao.upsertAll(items.map { it.copy(deleted = false, updatedAt = ts, dirty = true) })
    }

    suspend fun deleteAll(items: List<ShoppingItemEntity>) = db.withWriteTransaction {
        val ts = now()
        dao.upsertAll(items.map { it.copy(deleted = true, updatedAt = ts, dirty = true) })
    }

    /** Adds several recipes (day or week plan) with their servings. */
    suspend fun addRecipes(items: List<Pair<RecipeEntity, Int>>): Int {
        var n = 0
        for ((r, servings) in items) n += addRecipe(r, servings)
        return n
    }

    private suspend fun addOrMerge(
        current: MutableList<ShoppingItemEntity>,
        name: String,
        quantity: Double?,
        unit: String?,
        recipe: ShoppingRecipeRef?,
    ) {
        val ts = now()
        val key = TextUtils.normalize(name)
        val index = current.indexOfFirst { !it.isChecked && TextUtils.normalize(it.name) == key && it.unit == unit }
        if (index >= 0) {
            val existing = current[index]
            val q = existing.quantity
            val merged = if (q != null && quantity != null) q + quantity else q ?: quantity
            val refs = existing.recipeRefs
            val nextRefs = ShoppingRecipes.adding(recipe, refs)
            val updated = existing.copy(quantity = merged, updatedAt = ts, dirty = true).let {
                if (nextRefs == refs) it else it.withRecipes(nextRefs)
            }
            current[index] = updated
            dao.upsert(updated)
        } else {
            val item = ShoppingItemEntity(
                id = newId(), name = name, quantity = quantity, unit = unit,
                category = ShoppingCategorizer.categorize(name),
                createdAt = ts, updatedAt = ts, dirty = true,
            ).withRecipes(ShoppingRecipes.adding(recipe, emptyList()))
            current += item
            dao.upsert(item)
        }
    }

    suspend fun toggle(item: ShoppingItemEntity) {
        dao.upsert(item.copy(isChecked = !item.isChecked, updatedAt = now(), dirty = true))
    }

    suspend fun setChecked(item: ShoppingItemEntity, checked: Boolean) {
        if (item.isChecked == checked) return
        dao.upsert(item.copy(isChecked = checked, updatedAt = now(), dirty = true))
    }

    suspend fun delete(item: ShoppingItemEntity) {
        dao.upsert(item.copy(deleted = true, updatedAt = now(), dirty = true))
    }

    /** Unchecks every checked item; returns them (for undo). */
    suspend fun uncheckAll(): List<ShoppingItemEntity> = db.withWriteTransaction {
        val ts = now()
        val checked = dao.getAll().filter { it.isChecked }
        dao.upsertAll(checked.map { it.copy(isChecked = false, updatedAt = ts, dirty = true) })
        checked
    }

    /** Checks again the given items (undo of [uncheckAll]). */
    suspend fun recheck(items: List<ShoppingItemEntity>) = db.withWriteTransaction {
        val ts = now()
        val ids = items.map { it.id }.toSet()
        dao.upsertAll(dao.getAll().filter { it.id in ids && !it.isChecked }.map { it.copy(isChecked = true, updatedAt = ts, dirty = true) })
    }

    /** Returns what was deleted (for undo). */
    suspend fun clearChecked(): List<ShoppingItemEntity> = db.withWriteTransaction {
        val ts = now()
        val checked = dao.getAll().filter { it.isChecked }
        dao.upsertAll(checked.map { it.copy(deleted = true, updatedAt = ts, dirty = true) })
        checked
    }

    suspend fun clearAll() = db.withWriteTransaction {
        val ts = now()
        dao.upsertAll(dao.getAll().map { it.copy(deleted = true, updatedAt = ts, dirty = true) })
    }

    companion object {
        /** The reference a shopping item keeps to [recipe]. */
        fun ref(recipe: RecipeEntity) = ShoppingRecipeRef(recipe.id, recipe.title)

        /** "200 g harina", "1½ tazas leche", "Sal". */
        fun displayText(item: ShoppingItemEntity, decimals: Boolean = false): String =
            ShoppingText.line(item.name, item.quantity, item.unit, decimals)

        /** Text to copy: unchecked items grouped by aisle. */
        fun copyText(items: List<ShoppingItemEntity>, decimals: Boolean = false): String = ShoppingText.copyText(
            items.map { ShoppingLine(it.name, it.quantity, it.unit, it.category, it.isChecked) },
            decimals,
        )
    }
}
