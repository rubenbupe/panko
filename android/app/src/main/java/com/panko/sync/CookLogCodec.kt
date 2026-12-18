package com.panko.sync

import com.panko.sync.J.bool
import com.panko.sync.J.clip
import com.panko.sync.J.long
import com.panko.sync.J.string
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonPrimitive

/** A "cooked" event of a recipe (`cookLog` record, shared/schema/records/cook-log.schema.json). */
data class CookLogEntry(
    val id: String,
    val recipeId: String,
    val cookedAt: Long,
    /** null = the recipe had no servings. */
    val servings: Int?,
    val note: String,
    val createdAt: Long,
    val deleted: Boolean = false,
)

/**
 * `cookLog` records have no UI table: they live only in `sync_records` (like `feedItemState`). This maps their record
 * values to [CookLogEntry] and back, clamping to the schema limits.
 */
object CookLogCodec {
    const val MAX_NOTE = 2000
    private val UUID_RE = Regex("^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$")

    fun toValues(e: CookLogEntry): Map<String, JsonElement> = mapOf(
        "deleted" to JsonPrimitive(e.deleted),
        "createdAt" to JsonPrimitive(maxOf(0L, e.createdAt)),
        "recipeId" to JsonPrimitive(e.recipeId.lowercase()),
        "cookedAt" to JsonPrimitive(maxOf(0L, e.cookedAt)),
        "servings" to (e.servings?.takeIf { it >= 1 }?.let { JsonPrimitive(it.coerceAtMost(1000)) } ?: JsonNull),
        "note" to JsonPrimitive(clip(e.note.trim(), MAX_NOTE)),
    )

    /** null if the record lacks a valid recipe id. */
    fun fromValues(id: String, v: Map<String, JsonElement>): CookLogEntry? {
        val recipeId = v["recipeId"].string()?.lowercase()?.takeIf { UUID_RE.matches(it) } ?: return null
        val createdAt = v["createdAt"].long() ?: 0L
        return CookLogEntry(
            id = id,
            recipeId = recipeId,
            cookedAt = v["cookedAt"].long() ?: createdAt,
            servings = v["servings"].long()?.toInt()?.takeIf { it >= 1 },
            note = v["note"].string().orEmpty(),
            createdAt = createdAt,
            deleted = v["deleted"].bool() ?: false,
        )
    }

    /** Servings cooked: the recipe's servings × the scale factor, rounded (min 1); null if the recipe has none. */
    fun servingsCooked(recipeServings: Int, factor: Double): Int? =
        if (recipeServings <= 0) null
        else Math.round(recipeServings * (if (factor.isFinite() && factor > 0) factor else 1.0)).toInt().coerceIn(1, 1000)
}
