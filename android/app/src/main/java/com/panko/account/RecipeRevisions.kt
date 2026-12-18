package com.panko.account

import android.net.Uri
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import kotlinx.serialization.json.longOrNull

/** One entry of a record's edit history (`GET …/revisions`). */
data class Revision(
    val id: String,
    val createdAt: Long,
    val updatedAt: Long,
    val userId: String,
    val userName: String?,
    val deviceName: String?,
    /** Changed field names; may start with a lifecycle marker ("created", "deleted", "restored"). */
    val changed: List<String>,
    val restoredFrom: String?,
) {
    val isCreated get() = MARKER_CREATED in changed
    val isDeleted get() = MARKER_DELETED in changed
    val isRestoredFromTrash get() = MARKER_RESTORED in changed
    /** Field names without lifecycle markers, in the shared display order (unknown ones last, server order). */
    val fields get() = changed.filter { it !in MARKERS }.sortedBy { FIELD_ORDER.indexOf(it).let { i -> if (i < 0) Int.MAX_VALUE else i } }

    companion object {
        const val MARKER_CREATED = "created"
        const val MARKER_DELETED = "deleted"
        const val MARKER_RESTORED = "restored"
        val MARKERS = setOf(MARKER_CREATED, MARKER_DELETED, MARKER_RESTORED)
        /** Display order of fields (same on iOS, Android and web). */
        val FIELD_ORDER = listOf(
            "title", "summary", "notes", "language", "source", "author", "yield", "prepTime", "cookTime", "totalTime",
            "ingredients", "steps", "nutrition", "images", "video", "categories", "cuisines", "rating", "collectionIds", "tagIds", "isFavorite",
        )
    }
}

data class RevisionPage(val revisions: List<Revision>, val nextCursor: String?)

/** A revision with its diff (`before`/`after` of the changed fields) and the recipe's visible fields as of it. */
data class RevisionDetail(val revision: Revision, val before: JsonObject, val after: JsonObject, val fields: JsonObject)

/** Read access to the server's recipe edit history (docs: `/v1/spaces/{id}/records/recipe/{recordId}/revisions`). */
class RecipeRevisions(private val account: AccountService) {
    /** Revisions seen in listings this process (to label "restored a version from <date>" in the detail). */
    val known = java.util.concurrent.ConcurrentHashMap<String, Revision>()

    private fun api(): ApiClient = account.client() ?: throw ApiException(401, "unauthorized", "")

    private fun base(spaceId: String, recipeId: String) = "/v1/spaces/$spaceId/records/recipe/${recipeId.lowercase()}/revisions"

    suspend fun list(spaceId: String, recipeId: String, cursor: String?, limit: Int = 30): RevisionPage = withContext(Dispatchers.IO) {
        val q = buildString {
            append("?limit=").append(limit)
            if (cursor != null) append("&cursor=").append(Uri.encode(cursor))
        }
        val o = api().get(base(spaceId, recipeId) + q)!!.jsonObject
        RevisionPage(
            revisions = (o["revisions"] as? JsonArray).orEmpty().mapNotNull { (it as? JsonObject)?.let(::parse) }.onEach { known[it.id] = it },
            nextCursor = (o["nextCursor"] as? JsonPrimitive)?.contentOrNull,
        )
    }

    suspend fun get(spaceId: String, recipeId: String, revisionId: String): RevisionDetail = withContext(Dispatchers.IO) {
        val o = api().get(base(spaceId, recipeId) + "/" + revisionId.lowercase())!!.jsonObject
        RevisionDetail(
            revision = parse(o["revision"]!!.jsonObject),
            before = o["before"] as? JsonObject ?: JsonObject(emptyMap()),
            after = o["after"] as? JsonObject ?: JsonObject(emptyMap()),
            fields = o["fields"] as? JsonObject ?: JsonObject(emptyMap()),
        )
    }

    private fun parse(o: JsonObject): Revision {
        val user = o["user"] as? JsonObject
        val device = o["device"] as? JsonObject
        return Revision(
            id = o["id"]!!.jsonPrimitive.content,
            createdAt = o["createdAt"]?.jsonPrimitive?.longOrNull ?: 0L,
            updatedAt = o["updatedAt"]?.jsonPrimitive?.longOrNull ?: 0L,
            userId = (user?.get("id") as? JsonPrimitive)?.contentOrNull.orEmpty(),
            userName = (user?.get("name") as? JsonPrimitive)?.contentOrNull?.takeIf { it.isNotBlank() },
            deviceName = (device?.get("name") as? JsonPrimitive)?.contentOrNull?.takeIf { it.isNotBlank() },
            changed = (o["changed"] as? JsonArray).orEmpty().mapNotNull { (it as? JsonPrimitive)?.contentOrNull },
            restoredFrom = (o["restoredFrom"] as? JsonPrimitive)?.contentOrNull,
        )
    }
}
