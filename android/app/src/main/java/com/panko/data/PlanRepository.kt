package com.panko.data

import androidx.room3.withWriteTransaction
import com.panko.data.db.MealKinds
import com.panko.data.db.MealPlanEntryEntity
import com.panko.data.db.Meals
import com.panko.data.db.PankoDatabase
import kotlinx.coroutines.flow.Flow

/** Meal plan. Every local change: updatedAt = now, dirty = true; remove = tombstone. */
class PlanRepository(private val db: PankoDatabase) {
    private val dao = db.mealPlanDao()

    fun observeRange(fromDay: String, toDay: String): Flow<List<MealPlanEntryEntity>> = dao.observeRange(fromDay, toDay)
    fun observeForRecipe(recipeId: String): Flow<List<MealPlanEntryEntity>> = dao.observeForRecipe(recipeId)
    suspend fun getRange(fromDay: String, toDay: String): List<MealPlanEntryEntity> = dao.getRange(fromDay, toDay)

    /** Appends at the end of the day. [meal] null = no section. */
    suspend fun add(
        day: String,
        meal: String?,
        recipeId: String?,
        title: String,
        servings: Int,
        kind: String = if (recipeId != null) MealKinds.RECIPE else MealKinds.NOTE,
        id: String? = null,
    ): String {
        val ts = now()
        val newId = id ?: newId()
        dao.upsert(
            MealPlanEntryEntity(
                id = newId, day = day, kind = kind, meal = meal, recipeId = recipeId, title = title.trim(),
                servings = servings, sortIndex = dao.maxSortIndex(day) + 1, createdAt = ts, updatedAt = ts, dirty = true,
            )
        )
        return newId
    }

    suspend fun update(entry: MealPlanEntryEntity) {
        dao.upsert(entry.copy(updatedAt = now(), dirty = true))
    }

    suspend fun delete(entry: MealPlanEntryEntity) {
        dao.upsert(entry.copy(deleted = true, updatedAt = now(), dirty = true))
    }

    suspend fun deleteAll(entries: List<MealPlanEntryEntity>) = db.withWriteTransaction {
        val ts = now()
        dao.upsertAll(entries.map { it.copy(deleted = true, updatedAt = ts, dirty = true) })
    }

    /** Moves an entry to another day (at the end). */
    suspend fun moveToDay(entry: MealPlanEntryEntity, day: String) {
        if (entry.day == day) return
        dao.upsert(entry.copy(day = day, sortIndex = dao.maxSortIndex(day) + 1, updatedAt = now(), dirty = true))
    }

    /** Replaces an entry's recipe. */
    suspend fun changeRecipe(entry: MealPlanEntryEntity, recipeId: String, title: String, servings: Int) {
        dao.upsert(
            entry.copy(kind = MealKinds.RECIPE, recipeId = recipeId, title = title, servings = servings, updatedAt = now(), dirty = true),
        )
    }

    /**
     * Reorders: [ordered] is the day's full list in the desired visual order. Only entries whose
     * sortIndex changes are written.
     */
    suspend fun reorder(ordered: List<MealPlanEntryEntity>) = db.withWriteTransaction {
        val ts = now()
        val changed = ordered.mapIndexedNotNull { i, e -> if (e.sortIndex != i) e.copy(sortIndex = i, updatedAt = ts, dirty = true) else null }
        if (changed.isNotEmpty()) dao.upsertAll(changed)
    }

    companion object {
        /** Visual order of a day: no section first, then the space's sections in order; within each, by sortIndex. */
        fun sortForDay(entries: List<MealPlanEntryEntity>, sections: List<com.panko.sync.MealSection> = Meals.current): List<MealPlanEntryEntity> =
            entries.sortedWith(compareBy<MealPlanEntryEntity>({ Meals.order(it.meal, sections) }, { it.sortIndex }, { it.createdAt }))
    }
}
