package com.panko.sync

import com.panko.sync.J.bool
import com.panko.sync.J.long
import com.panko.sync.J.string
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonPrimitive

/**
 * A meal plan section as shown (docs/ARCHITECTURE.md §4.5; port of core/src/domain/meal-sections.ts, vectors
 * shared/vectors/meal-sections.json).
 */
data class MealSection(
    val id: String,
    /** What plan entries store in `meal`: the built-in key, or the id of a custom section. */
    val ref: String,
    /** The built-in key, or null for a custom section. */
    val builtin: String?,
    /** The user's name; null = the localized default name of the built-in. */
    val title: String?,
    val sortIndex: Int,
    val createdAt: Long,
    /** false while a built-in has no record (implicit, untouched). */
    val stored: Boolean,
)

/**
 * The space's sections are `mealSection` records (no UI table: they live only in sync_records, like `cookLog`). The
 * five built-ins have fixed ids and exist implicitly, with their default position and localized name, until someone
 * edits them; editing one writes its record. A plan entry's `meal` is a built-in key, a custom section's id or null.
 */
object MealSections {
    const val MAX_TITLE = 60
    val BUILTIN = listOf("breakfast", "lunch", "dinner", "dessert", "snack")

    /** Fixed id of a built-in section: uuidv5(NS, "meal-section:<key>") (vectors ids.json). */
    fun builtinId(key: String): String = DeterministicIds.uuidv5(DeterministicIds.NAMESPACE, "meal-section:$key")

    private val builtinById: Map<String, String> by lazy { BUILTIN.associateBy { builtinId(it) } }

    fun builtinOfId(id: String): String? = builtinById[id.lowercase()]

    /** A record's values as stored (id + fields). */
    data class Record(val id: String, val values: Map<String, JsonElement?>)

    /**
     * The live sections in display order: the built-ins without a record (default position 0–4), plus every live
     * record. A deleted built-in is gone; a custom section without a name is ignored. Order: `sortIndex`, then built-ins
     * (default order) before custom ones, then `createdAt`, then id.
     */
    fun resolve(records: List<Record>): List<MealSection> {
        val out = LinkedHashMap<String, MealSection>()
        BUILTIN.forEachIndexed { i, key ->
            val id = builtinId(key)
            out[id] = MealSection(id, key, key, null, i, 0L, false)
        }
        for (r in records) {
            val id = r.id.lowercase()
            val builtin = builtinOfId(id)
            val title = r.values["title"].string()?.trim()?.takeIf { it.isNotEmpty() }
            if (r.values["deleted"].bool() == true) {
                if (builtin != null) out.remove(id)
                continue
            }
            if (builtin == null && title == null) continue
            out[id] = MealSection(
                id = id, ref = builtin ?: id, builtin = builtin, title = title,
                sortIndex = r.values["sortIndex"].long()?.toInt() ?: 0,
                createdAt = r.values["createdAt"].long() ?: 0L,
                stored = true,
            )
        }
        fun rank(s: MealSection) = s.builtin?.let { BUILTIN.indexOf(it) } ?: BUILTIN.size
        return out.values.sortedWith(compareBy<MealSection>({ it.sortIndex }, { rank(it) }, { it.createdAt }, { it.id }))
    }

    /** The section an entry's `meal` points to, or null (no section, or a missing/deleted one). */
    fun sectionOf(sections: List<MealSection>, meal: String?): MealSection? {
        if (meal.isNullOrEmpty()) return null
        val m = meal.lowercase()
        return sections.firstOrNull { it.ref == m || it.id == m }
    }

    /** An entry's `meal` as shown: the ref of a live section, or null. */
    fun effective(sections: List<MealSection>, meal: String?): String? = sectionOf(sections, meal)?.ref

    /** `sortIndex` for a new section: after every other one. */
    fun nextIndex(sections: List<MealSection>): Int = (sections.maxOfOrNull { it.sortIndex } ?: -1) + 1

    /** Moves [from] to [to] (display positions) and returns the sections whose `sortIndex` must be written (0…n-1). */
    fun reorder(sections: List<MealSection>, from: Int, to: Int): List<Pair<MealSection, Int>> {
        if (from !in sections.indices || to !in sections.indices) return emptyList()
        val list = sections.toMutableList()
        val moved = list.removeAt(from)
        list.add(to, moved)
        return list.mapIndexedNotNull { i, s -> if (s.sortIndex != i) s to i else null }
    }

    /** Values that bring an implicit built-in into existence (its record, at its current position). */
    fun materialize(s: MealSection): Map<String, JsonElement> =
        if (s.stored) emptyMap()
        else mapOf(
            "title" to (s.title?.let { JsonPrimitive(it) } ?: JsonNull),
            "sortIndex" to JsonPrimitive(s.sortIndex),
            "deleted" to JsonPrimitive(false),
            "createdAt" to JsonPrimitive(System.currentTimeMillis()),
        )

    /** Full values of a new custom section. */
    fun newValues(title: String, sortIndex: Int, now: Long): Map<String, JsonElement> = mapOf(
        "deleted" to JsonPrimitive(false),
        "createdAt" to JsonPrimitive(now),
        "title" to JsonPrimitive(J.clip(title.trim(), MAX_TITLE)),
        "sortIndex" to JsonPrimitive(sortIndex),
    )
}

/**
 * Local key of a record in sync_records (primary key `type` + `id`). Built-in meal sections have the same fixed id in
 * every space (AR §4.5), so a `mealSection` record of a space is stored as `<id>@<spaceId>`: each space keeps its own
 * copy and only the active space's is read. Every other record (and a local-only section) is stored under its id.
 * The server only ever sees [wire] ids.
 */
object RecordKeys {
    private const val SCOPE = '@'

    /** Whether records of [type] are stored once per space. */
    fun perSpace(type: String): Boolean = type == RecordTypes.MEAL_SECTION

    /** Stored id of the record [id] of [type] in [spaceId] (null = local-only). */
    fun local(type: String, id: String, spaceId: String?): String {
        val wire = wire(type, id)
        return if (perSpace(type) && spaceId != null) "$wire$SCOPE$spaceId" else wire
    }

    /** Record id as synced (the stored id without its space). */
    fun wire(type: String, localId: String): String = if (perSpace(type)) localId.substringBefore(SCOPE) else localId
}
