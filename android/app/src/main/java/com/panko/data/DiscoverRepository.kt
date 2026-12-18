package com.panko.data

import android.content.Context
import com.panko.app.R
import com.panko.core.FeedDiscovery
import com.panko.core.FeedParseException
import com.panko.core.FeedParser
import com.panko.core.ParsedFeed
import com.panko.core.DiscoverClassifier
import com.panko.core.PostRecipeInfo
import com.panko.data.db.FeedEntity
import com.panko.i18n.AppLocale
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.launch
import kotlinx.coroutines.withTimeout
import kotlinx.coroutines.flow.SharingStarted
import kotlinx.coroutines.flow.combine
import kotlinx.coroutines.flow.stateIn
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.Semaphore
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.sync.withPermit
import kotlinx.coroutines.async
import kotlinx.coroutines.awaitAll
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.withContext
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.Json
import java.io.File
import java.io.IOException

/** Post from a Discover feed (local only: not synced). */
@Serializable
data class FeedPost(
    val id: String,
    val feedId: String,
    val feedTitle: String,
    val title: String,
    val link: String?,
    val imageUrl: String?,
    val publishedAt: Long?,
)

@Serializable
private data class DiscoverCache(
    val refreshedAt: Long = 0,
    val posts: List<FeedPost> = emptyList(),
    /** Classification per post link (recipe / not a recipe). */
    val recipes: Map<String, PostRecipeInfo> = emptyMap(),
    /** Format of [recipes]; if it changes everything is re-checked once. */
    val version: Int = 0,
    /** Origin of [posts]: "local" (feeds downloaded on the phone) or "space:<id>" (server entries). */
    val source: String = "local",
)

/** Discover post that contains a recipe (what's shown). */
data class DiscoverRecipe(val post: FeedPost, val info: PostRecipeInfo) {
    val title: String get() = info.title.ifBlank { post.title }
    val imageUrl: String? get() = info.imageUrl ?: post.imageUrl
}

/** Suggested source the user can add with one tap. */
data class SuggestedFeed(val name: String, val url: String, val description: String)

/**
 * Discover: downloads the feeds, opens each post in the background and keeps only those with a
 * schema.org recipe (no news, roundups or giveaways). Everything is cached as JSON
 * (cacheDir) to view offline; posts already checked aren't downloaded again.
 */
class DiscoverRepository(
    context: Context,
    private val feeds: FeedRepository,
    private val net: RecipeImportService,
    private val scope: CoroutineScope,
    /** With a session: Discover from the server (AR §6.9, §10). Without a session: null and everything local. */
    private val server: () -> com.panko.account.DiscoverServer? = { null },
) {
    private val cacheFile = File(context.cacheDir, "discover_posts.json")
    private val json = Json { ignoreUnknownKeys = true }
    private val writeLock = Mutex()

    private val _posts = MutableStateFlow<List<FeedPost>>(emptyList())
    val posts: StateFlow<List<FeedPost>> = _posts.asStateFlow()

    private val _classified = MutableStateFlow<Map<String, PostRecipeInfo>>(emptyMap())

    /** Posts with a recipe, in feed order (most recent first). Filled progressively. */
    val recipes: StateFlow<List<DiscoverRecipe>> = combine(_posts, _classified) { posts, map ->
        posts.mapNotNull { p -> p.link?.let { map[it] }?.takeIf { it.isRecipe }?.let { DiscoverRecipe(p, it) } }
            .distinctBy { it.post.link }
    }.stateIn(scope, SharingStarted.Eagerly, emptyList())

    /** Posts left to check (0 = nothing in progress). */
    private val _pending = MutableStateFlow(0)
    val pending: StateFlow<Int> = _pending.asStateFlow()

    private val _refreshing = MutableStateFlow(false)
    val refreshing: StateFlow<Boolean> = _refreshing.asStateFlow()

    private val _refreshedAt = MutableStateFlow(0L)
    val refreshedAt: StateFlow<Long> = _refreshedAt.asStateFlow()

    private var cacheLoaded = false
    /** Origin of the in-memory posts (see [DiscoverCache.source]). */
    @Volatile private var source = "local"

    private suspend fun currentSource(): String = server()?.let { s -> s.spaceId()?.let { "space:$it" } } ?: "local"
    private var classifyJob: Job? = null
    @Volatile private var rerun = false

    suspend fun loadCache() = withContext(Dispatchers.IO) {
        if (cacheLoaded) return@withContext
        cacheLoaded = true
        val cache = runCatching { json.decodeFromString(DiscoverCache.serializer(), cacheFile.readText()) }.getOrNull() ?: return@withContext
        _classified.value = if (cache.version == CACHE_VERSION) cache.recipes else emptyMap()
        // Classification is per link and valid in both modes; posts (and their ids) only if from the same origin.
        source = currentSource()
        _posts.value = if (cache.source == source) cache.posts else emptyList()
        _refreshedAt.value = cache.refreshedAt
        classifyPending()
    }

    /**
     * Downloads every feed. If a feed fails its cached posts are kept. Then checks the new posts in
     * the background. Returns an error message (or null if everything went fine).
     */
    suspend fun refresh(feedList: List<FeedEntity>): String? = withContext(Dispatchers.IO) {
        loadCache()
        server()?.let { return@withContext refreshFromServer(it) }
        source = "local"
        _refreshing.value = true
        try {
            val previous = _posts.value.groupBy { it.feedId }
            val results = coroutineScope {
                feedList.map { feed ->
                    async {
                        feed to runCatching { fetchFeed(feed.url) }
                    }
                }.awaitAll()
            }
            val posts = results.flatMap { (feed, result) ->
                result.getOrNull()?.items?.take(POSTS_PER_FEED)?.map { item ->
                    FeedPost(
                        id = item.id,
                        feedId = feed.id,
                        feedTitle = feed.title.ifBlank { result.getOrNull()?.title.orEmpty() },
                        title = item.title,
                        link = item.link,
                        imageUrl = item.imageUrl,
                        publishedAt = item.publishedAt,
                    )
                } ?: previous[feed.id].orEmpty()
            }.distinctBy { it.feedId + "|" + it.id }
                .sortedByDescending { it.publishedAt ?: 0L }
            val ts = now()
            // Only the classification of posts still in the feeds is kept.
            val links = posts.mapNotNull { it.link }.toSet()
            _classified.update { map -> map.filterKeys { it in links } }
            _posts.value = posts
            _refreshedAt.value = ts
            writeCache()
            classifyPending()
            val failed = results.filter { it.second.isFailure }.map { it.first.title.ifBlank { it.first.url } }
            when {
                failed.isEmpty() -> null
                failed.size == results.size -> AppLocale.str(R.string.data_feeds_refresh_failed)
                else -> AppLocale.str(R.string.data_feeds_refresh_some_failed, failed.joinToString(", "))
            }
        } finally {
            _refreshing.value = false
        }
    }

    /** With an account: entries of the active space from the server (which polls the feeds for everyone). */
    private suspend fun refreshFromServer(s: com.panko.account.DiscoverServer): String? {
        val spaceId = s.spaceId() ?: return null
        _refreshing.value = true
        return try {
            val posts = s.items(spaceId)
            val links = posts.mapNotNull { it.link }.toSet()
            _classified.update { map -> map.filterKeys { it in links } }
            source = "space:$spaceId"
            _posts.value = posts
            _refreshedAt.value = now()
            writeCache()
            classifyPending()
            null
        } catch (e: kotlinx.coroutines.CancellationException) {
            throw e
        } catch (e: Exception) {
            AppLocale.str(R.string.data_discover_refresh_failed)
        } finally {
            _refreshing.value = false
        }
    }

    private fun needsCheck(info: PostRecipeInfo?): Boolean =
        info == null || (!info.isRecipe && info.failures in 1 until DiscoverClassifier.MAX_FAILURES)

    /**
     * Opens unclassified posts in the background (max [CONCURRENCY] at a time) and stores whether they have a recipe.
     * Network failures are retried on the next refresh (up to [DiscoverClassifier.MAX_FAILURES]).
     */
    fun classifyPending() {
        synchronized(this) {
            if (classifyJob?.isActive == true) {
                rerun = true
                return
            }
            classifyJob = scope.launch(Dispatchers.IO) {
                do {
                    rerun = false
                    val srv = server()?.takeIf { source.startsWith("space:") }
                    val itemOf = _posts.value.filter { it.link != null }.associate { it.link!! to it.id }
                    val todo = _posts.value.mapNotNull { it.link }.distinct().filter { needsCheck(_classified.value[it]) }
                    if (todo.isEmpty()) break
                    _pending.value = todo.size
                    val gate = Semaphore(CONCURRENCY)
                    val sinceWrite = java.util.concurrent.atomic.AtomicInteger()
                    coroutineScope {
                        todo.forEach { link ->
                            launch {
                                gate.withPermit {
                                    val previous = _classified.value[link]
                                    val info = try {
                                        withTimeout(POST_TIMEOUT_MS) {
                                            // With an account, the server does (and caches) the preview.
                                            if (srv != null) srv.preview(itemOf.getValue(link), now()) else net.classifyPost(link, now())
                                        }
                                    } catch (e: kotlinx.coroutines.CancellationException) {
                                        if (e is kotlinx.coroutines.TimeoutCancellationException) null else throw e
                                    } catch (e: Exception) {
                                        null
                                    } ?: PostRecipeInfo(isRecipe = false, checkedAt = now(), failures = (previous?.failures ?: 0) + 1)
                                    _classified.update { it + (link to info) }
                                    _pending.update { (it - 1).coerceAtLeast(0) }
                                    if (sinceWrite.incrementAndGet() % 8 == 0) {
                                        writeCache()
                                    }
                                }
                            }
                        }
                    }
                    writeCache()
                } while (rerun)
                _pending.value = 0
            }
        }
    }

    private suspend fun writeCache() = writeLock.withLock {
        withContext(Dispatchers.IO) {
            val cache = DiscoverCache(_refreshedAt.value, _posts.value, _classified.value, CACHE_VERSION, source)
            runCatching {
                val tmp = File(cacheFile.parentFile, cacheFile.name + ".tmp")
                tmp.writeText(json.encodeToString(DiscoverCache.serializer(), cache))
                tmp.renameTo(cacheFile)
            }
        }
    }

    /** Removes posts of deleted feeds from the cache. */
    fun prune(liveFeedIds: Set<String>) {
        val kept = _posts.value.filter { it.feedId in liveFeedIds }
        if (kept.size != _posts.value.size) _posts.value = kept
    }

    private suspend fun fetchFeed(url: String): ParsedFeed {
        val (text, _) = net.fetchText(url)
        return FeedParser.parse(text)
    }

    /**
     * Resolves what the user types to a feed: if it's XML it's used as is; if it's a website its
     * `<link rel="alternate" type="application/rss+xml|atom+xml">` is looked up. Returns (feed url, title).
     */
    suspend fun resolve(input: String): Pair<String, String> = withContext(Dispatchers.IO) {
        val url = FeedDiscovery.normalizeInput(input)
        server()?.let { return@withContext it.resolve(url) }
        val (text, finalUrl) = try {
            net.fetchText(url)
        } catch (e: IOException) {
            throw IOException(AppLocale.str(R.string.data_feed_open_failed, url))
        }
        if (FeedDiscovery.looksLikeFeed(text)) {
            val parsed = runCatching { FeedParser.parse(text) }.getOrElse { throw IOException(AppLocale.str(R.string.data_feed_invalid)) }
            return@withContext finalUrl to parsed.title
        }
        val candidates = FeedDiscovery.findFeedLinks(text, finalUrl)
        // Common paths on the typed website and on the final one (if it redirects to another domain).
        val fallbacks = (FeedDiscovery.fallbackCandidates(url, candidates) + FeedDiscovery.fallbackCandidates(finalUrl, candidates)).distinct()
        for (candidate in candidates + fallbacks) {
            val body = runCatching { net.fetchText(candidate).first }.getOrNull() ?: continue
            if (!FeedDiscovery.looksLikeFeed(body)) continue
            val parsed = runCatching { FeedParser.parse(body) }.getOrNull() ?: continue
            return@withContext candidate to parsed.title
        }
        throw FeedParseException(AppLocale.str(R.string.error_no_feed_found))
    }

    /** Adds a feed (resolving websites). Returns the title. */
    suspend fun addFeed(input: String, existing: List<FeedEntity>): String {
        val (feedUrl, title) = resolve(input)
        if (existing.any { it.url.trimEnd('/').equals(feedUrl.trimEnd('/'), ignoreCase = true) }) {
            throw IllegalStateException(AppLocale.str(R.string.data_feed_already_following))
        }
        val name = title.ifBlank { com.panko.core.RecipeImporter.sourceName(feedUrl) ?: feedUrl }
        feeds.add(feedUrl, name)
        return name
    }

    companion object {
        private const val CONCURRENCY = 4
        private const val CACHE_VERSION = 2
        private const val POST_TIMEOUT_MS = 30_000L

        /** Posts per feed that are shown and checked (PequeRecetas publishes 100 in its feed). */
        const val POSTS_PER_FEED = 30

        /** Blogs with schema.org recipes in their posts (checked live on 2026-12-05). */
        val suggestions: List<SuggestedFeed>
            get() = listOf(
                SuggestedFeed("Directo al Paladar", "https://www.directoalpaladar.com/index.xml", AppLocale.str(R.string.data_suggested_directo_al_paladar)),
                SuggestedFeed("Recetas de Rechupete", "https://www.recetasderechupete.com/feed/", AppLocale.str(R.string.data_suggested_rechupete)),
                SuggestedFeed("PequeRecetas", "https://www.pequerecetas.com/feed/", AppLocale.str(R.string.data_suggested_pequerecetas)),
                SuggestedFeed("Javirecetas", "https://www.javirecetas.com/feed/", AppLocale.str(R.string.data_suggested_javirecetas)),
                SuggestedFeed("Anna Recetas Fáciles", "https://www.annarecetasfaciles.com/feed", AppLocale.str(R.string.data_suggested_anna)),
                SuggestedFeed("In Bloom Bakery", "https://www.inbloombakery.com/feed/", AppLocale.str(R.string.data_suggested_in_bloom)),
                SuggestedFeed("Love and Lemons", "https://www.loveandlemons.com/feed/", AppLocale.str(R.string.data_suggested_love_lemons)),
                SuggestedFeed("RecipeTin Eats", "https://www.recipetineats.com/feed/", AppLocale.str(R.string.data_suggested_recipetin)),
                SuggestedFeed("Minimalist Baker", "https://minimalistbaker.com/feed/", AppLocale.str(R.string.data_suggested_minimalist)),
                SuggestedFeed("The Woks of Life", "https://www.thewoksoflife.com/feed/", AppLocale.str(R.string.data_suggested_woks)),
            )
    }
}
