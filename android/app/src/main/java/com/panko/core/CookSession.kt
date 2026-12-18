package com.panko.core

import kotlinx.serialization.Serializable
import kotlinx.serialization.json.Json

/**
 * Cook mode session (one or several recipes at once): active recipe and the step of each recipe.
 * Immutable and serializable; shared by the cook screen, the "recipe in progress" notification and its buttons.
 */
@Serializable
data class CookSession(
    val recipeIds: List<String>,
    val current: Int = 0,
    /** Step (0-based) each recipe is on. */
    val pages: Map<String, Int> = emptyMap(),
    val startedAt: Long = 0,
) {
    val currentIndex: Int get() = current.coerceIn(0, (recipeIds.size - 1).coerceAtLeast(0))
    val currentId: String? get() = recipeIds.getOrNull(currentIndex)

    fun page(id: String): Int = pages[id] ?: 0

    fun withPage(id: String, page: Int): CookSession =
        if (page(id) == page) this else copy(pages = pages + (id to page.coerceAtLeast(0)))

    fun select(index: Int): CookSession = copy(current = index.coerceIn(0, (recipeIds.size - 1).coerceAtLeast(0)))

    fun add(id: String): CookSession {
        val existing = recipeIds.indexOf(id)
        return if (existing >= 0) copy(current = existing) else copy(recipeIds = recipeIds + id, current = recipeIds.size)
    }

    /** Removes a recipe (never the last one); the active recipe stays the same. */
    fun remove(id: String): CookSession {
        val i = recipeIds.indexOf(id)
        if (i < 0 || recipeIds.size <= 1) return this
        val ids = recipeIds - id
        val cur = (if (currentIndex > i) currentIndex - 1 else currentIndex).coerceAtMost(ids.lastIndex)
        return copy(recipeIds = ids, current = cur, pages = pages - id)
    }

    /** Removes deleted recipes so [current] indexes the same list the UI sees. */
    fun prune(existing: Set<String>): CookSession {
        if (recipeIds.all { it in existing }) return this
        val activeId = currentId
        val ids = recipeIds.filter { it in existing }
        val cur = ids.indexOf(activeId).takeIf { it >= 0 } ?: currentIndex.coerceIn(0, (ids.size - 1).coerceAtLeast(0))
        return copy(recipeIds = ids, current = cur, pages = pages.filterKeys { it in existing })
    }

    /** Last step of the last recipe. [stepCount] gives the number of steps of each recipe. */
    fun isAtEnd(stepCount: (String) -> Int): Boolean {
        val id = currentId ?: return true
        return currentIndex >= recipeIds.lastIndex && page(id) >= stepCount(id) - 1
    }

    fun isAtStart(): Boolean {
        val id = currentId ?: return true
        return currentIndex == 0 && page(id) <= 0
    }

    /** Next step; from a recipe's last step it moves to the next recipe. */
    fun next(stepCount: (String) -> Int): CookSession {
        val id = currentId ?: return this
        val count = stepCount(id)
        return when {
            page(id) < count - 1 -> withPage(id, page(id) + 1)
            currentIndex < recipeIds.lastIndex -> select(currentIndex + 1)
            else -> this
        }
    }

    /** Previous step; from the first step it goes back to the previous recipe (where it was left). */
    fun previous(): CookSession {
        val id = currentId ?: return this
        return when {
            page(id) > 0 -> withPage(id, page(id) - 1)
            currentIndex > 0 -> select(currentIndex - 1)
            else -> this
        }
    }

    companion object {
        private val json = Json { ignoreUnknownKeys = true }

        fun encode(session: CookSession): String = json.encodeToString(serializer(), session)
        fun decode(text: String?): CookSession? =
            if (text.isNullOrBlank()) null
            else runCatching { json.decodeFromString(serializer(), text) }.getOrNull()?.takeIf { it.recipeIds.isNotEmpty() }
    }
}
