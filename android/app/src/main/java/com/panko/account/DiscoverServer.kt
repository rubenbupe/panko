package com.panko.account

import com.panko.app.R
import com.panko.core.FeedParseException
import com.panko.core.PostRecipeInfo
import com.panko.data.FeedPost
import com.panko.i18n.AppLocale
import com.panko.sync.Durations
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.withContext
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.booleanOrNull
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import kotlinx.serialization.json.longOrNull
import kotlinx.serialization.json.put
import java.io.IOException

/**
 * Discover with an account (docs/ARCHITECTURE.md §6.9, §10): the server polls the feeds the spaces follow and serves their
 * entries; the app only requests `feed-items` (paginated), each entry's preview (whether it's a recipe) and resolves feed URLs.
 * Subscriptions are the synced `feed` records and the per-entry state, `feedItemState` records.
 */
class DiscoverServer(private val account: AccountService) {

    /** Space whose entries are shown (the active one). */
    suspend fun spaceId(): String? = account.activeSpace.first() ?: account.state.value.user?.personalSpaceId

    /** Up to [max] (non-hidden) entries of the space, most recent first; `feedTitle` comes from the server. */
    suspend fun items(spaceId: String, max: Int = MAX_ITEMS): List<FeedPost> = call {
        val out = ArrayList<FeedPost>()
        var cursor: String? = null
        do {
            val q = "/v1/spaces/$spaceId/feed-items?limit=100" + (cursor?.let { "&cursor=" + java.net.URLEncoder.encode(it, "UTF-8") } ?: "")
            val res = api().get(q)!!.jsonObject
            res["items"]?.jsonArray?.forEach { e ->
                val o = e.jsonObject
                val id = o.str("id") ?: return@forEach
                out += FeedPost(
                    id = id,
                    feedId = o.str("feedId") ?: "",
                    feedTitle = o.str("feedTitle") ?: "",
                    title = o.str("title") ?: "",
                    link = o.str("url"),
                    imageUrl = o.str("imageUrl"),
                    publishedAt = o["publishedAt"]?.jsonPrimitive?.longOrNull,
                )
            }
            cursor = res.str("nextCursor")
        } while (cursor != null && out.size < max)
        out.take(max)
    }

    /** `GET /v1/feed-items/{id}/preview`: whether the page is a recipe (cached by the server for 7 days). */
    suspend fun preview(itemId: String, now: Long): PostRecipeInfo = call {
        val o = api().get("/v1/feed-items/$itemId/preview")!!.jsonObject
        PostRecipeInfo(
            isRecipe = o["isRecipe"]?.jsonPrimitive?.booleanOrNull == true,
            title = o.str("title") ?: "",
            imageUrl = o.str("imageUrl"),
            totalMinutes = Durations.parseMinutes(o.str("totalTime")) ?: 0,
            checkedAt = now,
        )
    }

    /** `POST /v1/feeds/resolve`: website or feed → (feed url, title). */
    suspend fun resolve(url: String): Pair<String, String> {
        try {
            return call {
                val o = api().post("/v1/feeds/resolve", buildJsonObject { put("url", url) })!!.jsonObject
                (o.str("feedUrl") ?: url) to (o.str("title") ?: "")
            }
        } catch (e: ApiException) {
            if (e.code == "not_a_feed" || e.status == 422) throw FeedParseException(AppLocale.str(R.string.error_no_feed_found))
            throw IOException(e.message ?: AppLocale.str(R.string.error_feed_check_failed))
        }
    }

    private fun JsonObject.str(k: String) = this[k]?.let { runCatching { it.jsonPrimitive.contentOrNull }.getOrNull() }

    private fun api(): ApiClient = account.client() ?: throw IOException(AppLocale.str(R.string.error_sign_in_discover))

    private suspend fun <T> call(block: () -> T): T = withContext(Dispatchers.IO) {
        try {
            block()
        } catch (e: ApiException) {
            if (e.status == 401) account.handleRevoked()
            throw e
        }
    }

    companion object {
        /** Cached entries per space (AR §10). */
        const val MAX_ITEMS = 300
    }
}
