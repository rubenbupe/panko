package com.panko.data

import androidx.room3.withWriteTransaction
import com.panko.data.db.Meals
import com.panko.data.db.PankoDatabase
import com.panko.sync.MealSection
import com.panko.sync.MealSections
import com.panko.sync.SyncEngine
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.flow.SharingStarted
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.onEach
import kotlinx.coroutines.flow.stateIn
import kotlinx.serialization.json.JsonPrimitive

/**
 * The meal plan's sections, shared by the space (docs/ARCHITECTURE.md §4.5): rename, add, delete and reorder. The
 * current list is also kept in [Meals.current] so labels and ordering work outside Compose (widgets, notifications).
 */
class MealSectionRepository(private val db: PankoDatabase, private val sync: () -> SyncEngine, scope: CoroutineScope) {
    /** The active space's live sections, in order. */
    val sections: StateFlow<List<MealSection>> = sync().observeMealSections()
        .onEach { Meals.current = it }
        .stateIn(scope, SharingStarted.Eagerly, Meals.current)

    suspend fun current(): List<MealSection> = sync().mealSections().also { Meals.current = it }

    suspend fun add(title: String) {
        val name = title.trim()
        if (name.isEmpty()) return
        sync().writeMealSection(newId(), MealSections.newValues(name, MealSections.nextIndex(current()), now()))
    }

    /**
     * Renames a section. On a built-in, an empty name or its default name means the localized default (title null),
     * so it keeps following the language; a custom section always keeps a name.
     */
    suspend fun rename(section: MealSection, title: String) {
        val name = title.trim().take(MealSections.MAX_TITLE)
        if (name.isEmpty() && section.builtin == null) return
        val next = if (name.isEmpty() || (section.builtin != null && name == Meals.defaultLabel(section.builtin))) null else name
        if (next == section.title && section.stored) return
        sync().writeMealSection(section.id, MealSections.materialize(section) + ("title" to (next?.let { JsonPrimitive(it) } ?: kotlinx.serialization.json.JsonNull)))
    }

    /** Deletes a section; its entries move to "No section" (they stay in the plan). */
    suspend fun delete(section: MealSection) {
        sync().writeMealSection(section.id, MealSections.materialize(section) + ("deleted" to JsonPrimitive(true)))
        val dao = db.mealPlanDao()
        db.withWriteTransaction {
            val ts = now()
            val moved = dao.getAll().filter { MealSections.sectionOf(listOf(section), it.meal) != null }
            if (moved.isNotEmpty()) dao.upsertAll(moved.map { it.copy(meal = null, updatedAt = ts, dirty = true) })
        }
    }

    /** Moves the section at [from] to [to] (display positions). */
    suspend fun move(from: Int, to: Int) {
        for ((s, i) in MealSections.reorder(current(), from, to)) {
            sync().writeMealSection(s.id, MealSections.materialize(s) + ("sortIndex" to JsonPrimitive(i)))
        }
    }
}
