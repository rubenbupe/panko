package com.panko.data

import com.panko.data.db.FeedEntity
import com.panko.data.db.PankoDatabase
import kotlinx.coroutines.flow.Flow

/** Discover RSS/Atom sources (synced). Posts are downloaded and cached locally (phase 2). */
class FeedRepository(db: PankoDatabase) {
    private val dao = db.feedDao()

    fun observeFeeds(): Flow<List<FeedEntity>> = dao.observeAll()

    suspend fun add(url: String, title: String): String {
        val ts = now()
        val id = newId()
        dao.upsert(FeedEntity(id = id, url = url.trim(), title = title.trim(), createdAt = ts, updatedAt = ts, dirty = true))
        return id
    }

    suspend fun delete(feed: FeedEntity) {
        dao.upsert(feed.copy(deleted = true, updatedAt = now(), dirty = true))
    }
}
