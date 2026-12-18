package com.panko.sync

import com.panko.account.ApiException
import com.panko.core.TextUtils
import com.panko.data.db.SpaceEntity
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.contentOrNull
import java.security.SecureRandom
import java.util.UUID

/** «Move to…» / «Copy to…» another space of the account (docs/ARCHITECTURE.md §5.10). */
enum class TransferMode { MOVE, COPY }

/**
 * Pure logic of moving or copying recipes between spaces: which spaces they can go to, the fields a copy keeps, the
 * photos it references and how its folders and tags are resolved by name in the target space. No database or network
 * here (unit-tested in TransferPlanTest); [com.panko.data.RecipeTransfer] does the writing.
 */
object TransferPlan {
    /** The record fields a copy keeps: everything the recipe is (not its id, dates, trash state, folders or tags). */
    val COPIED_FIELDS = listOf(
        "title", "summary", "language", "source", "author", "yield", "prepTime", "cookTime", "totalTime", "ingredients",
        "steps", "notes", "nutrition", "images", "video", "categories", "cuisines", "rating", "isFavorite",
    )

    /**
     * The spaces recipes of [from] can go to: the account's others where the user can write (owner or editor), the
     * personal one first. None without an account or for local-only recipes.
     */
    fun targets(from: String?, spaces: List<SpaceEntity>, signedIn: Boolean): List<SpaceEntity> {
        if (!signedIn || from == null) return emptyList()
        return spaces
            .filter { it.spaceId != from && (it.role == "owner" || it.role == "editor") }
            .sortedWith(compareBy<SpaceEntity> { if (it.kind == "personal") 0 else 1 }.thenBy { TextUtils.normalize(it.name) })
    }

    /**
     * The record values of the copy of a recipe whose values are [values]: the copied fields, with the folders and
     * tags already in the target space; on a move it keeps when it was added (`createdAt`), a copy is new ([now]).
     */
    fun copiedValues(values: Values, collectionIds: List<String>, tagIds: List<String>, mode: TransferMode, now: Long): Values {
        val out = LinkedHashMap<String, JsonElement>()
        for (k in COPIED_FIELDS) values[k]?.let { out[k] = it }
        out["collectionIds"] = JsonArray(collectionIds.map(::JsonPrimitive))
        out["tagIds"] = JsonArray(tagIds.map(::JsonPrimitive))
        out["createdAt"] = values["createdAt"]?.takeIf { mode == TransferMode.MOVE } ?: JsonPrimitive(now)
        out["deleted"] = JsonPrimitive(false)
        return out
    }

    /** The photos a recipe's values reference (cover and gallery `images[].hash`, step `imageHash`), once each. */
    fun blobHashes(values: Values): List<String> {
        val out = LinkedHashSet<String>()
        fun add(e: JsonElement?) {
            (e as? JsonPrimitive)?.contentOrNull?.lowercase()?.takeIf { it.isNotEmpty() }?.let(out::add)
        }
        (values["images"] as? JsonArray)?.forEach { add((it as? JsonObject)?.get("hash")) }
        (values["steps"] as? JsonArray)?.forEach { section ->
            ((section as? JsonObject)?.get("items") as? JsonArray)?.forEach { add((it as? JsonObject)?.get("imageHash")) }
        }
        return out.toList()
    }

    /** A folder or tag name as compared across spaces: trimmed, ignoring case and accents. */
    fun nameKey(name: String): String = TextUtils.normalize(name.trim())

    data class Named(val id: String, val name: String)

    /**
     * Resolves folders or tags of the source space ([wanted]) in the target one by name. `matched` maps each source
     * id whose name already exists in [target] to that record; `missing` are the ones to create (one per name, in
     * order).
     */
    fun matchByName(wanted: List<Named>, target: List<Named>): Pair<Map<String, String>, List<Named>> {
        val byKey = HashMap<String, String>()
        for (t in target) {
            val k = nameKey(t.name)
            if (k.isNotEmpty() && k !in byKey) byKey[k] = t.id
        }
        val matched = LinkedHashMap<String, String>()
        val missing = LinkedHashMap<String, Named>()
        for (w in wanted) {
            val k = nameKey(w.name)
            if (k.isEmpty()) continue
            val hit = byKey[k]
            if (hit != null) matched[w.id] = hit else if (k !in missing) missing[k] = w
        }
        return matched to missing.values.toList()
    }

    /**
     * Completes [matched] with the records created for [missing] (`created[i]` is the new id of `missing[i]`): every
     * source id with the same name as a created one maps to it.
     */
    fun withCreated(wanted: List<Named>, matched: Map<String, String>, missing: List<Named>, created: List<String>): Map<String, String> {
        val byKey = missing.zip(created).associate { (m, id) -> nameKey(m.name) to id }
        val out = LinkedHashMap(matched)
        for (w in wanted) {
            if (w.id in out) continue
            byKey[nameKey(w.name)]?.let { out[w.id] = it }
        }
        return out
    }

    /** Source ids → target ids, in order, without the unknown ones and without repeats. */
    fun remap(ids: List<String>, map: Map<String, String>): List<String> = ids.mapNotNull { map[it] }.distinct()

    /**
     * What to do when linking a photo to the target space fails: a photo the server doesn't have (404 `not_found`)
     * is no worse off in the copy than in the original; no permission is no permission; any other failure
     * (offline…) is fine only if this device has the photo, because sync then uploads it to the target.
     */
    fun linkFailureIsFatal(error: Throwable, photoOnDevice: Boolean): Boolean {
        if (error is ApiException) {
            if (error.status == 404 && error.code == "not_found") return false
            if (error.status == 403) return true
        }
        return !photoOnDevice
    }

    private val random = SecureRandom()

    /** A time-ordered UUID (version 7, lowercase), as the other clients give new records. */
    fun uuidv7(nowMs: Long = System.currentTimeMillis()): String {
        val b = ByteArray(16).also(random::nextBytes)
        val ms = maxOf(0L, nowMs)
        for (i in 0 until 6) b[i] = ((ms ushr (8 * (5 - i))) and 0xff).toByte()
        b[6] = ((b[6].toInt() and 0x0f) or 0x70).toByte()
        b[8] = ((b[8].toInt() and 0x3f) or 0x80).toByte()
        var hi = 0L
        var lo = 0L
        for (i in 0 until 8) hi = (hi shl 8) or (b[i].toLong() and 0xff)
        for (i in 8 until 16) lo = (lo shl 8) or (b[i].toLong() and 0xff)
        return UUID(hi, lo).toString().lowercase()
    }
}
