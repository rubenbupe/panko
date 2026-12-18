import Foundation
import SwiftData
import PankoKit

/// A feed post, cached locally (posts aren't synced; see SPEC → Feed).
/// Without an account they're downloaded and parsed on the phone; with an account they come from `GET /v1/spaces/{id}/feed-items` (AR §10).
struct DiscoverPost: Codable, Identifiable, Hashable {
    /// Without an account: `<feedID>|<item id>`. With an account: the entry's id on the server (`feedItemId`).
    var id: String
    var feedID: UUID
    var feedTitle: String
    var title: String
    var link: String?
    var imageUrl: String?
    var publishedAt: Int64?
    /// Blog website (for the favicon).
    var siteUrl: String?
    /// Entry id on the server (only with an account).
    var itemID: String?
    /// State the server sent (read/saved/hidden); the local `feedItemState` record, if any, takes precedence.
    var serverRead: Bool?
    var serverSaved: Bool?
    var serverHidden: Bool?

    var date: Date? { publishedAt.map { Date(timeIntervalSince1970: Double($0) / 1000) } }
    var url: URL? { link.flatMap(URL.init(string:)) }
    var host: String? { (url ?? siteUrl.flatMap(URL.init(string:)))?.host }
}

/// Result of opening a post's page and looking for its recipe (schema.org Recipe).
/// Cached per link so the page isn't downloaded again.
enum PostClassification: Codable, Hashable {
    case recipe(RecipeSummary)
    case notRecipe

    var recipe: RecipeSummary? { if case .recipe(let r) = self { r } else { nil } }
}

struct RecipeSummary: Codable, Hashable {
    var title: String
    var imageURL: String?
    var servings: Int
    var totalMinutes: Int
}

/// A Discover post that is a recipe, with the recipe data.
struct DiscoverRecipe: Identifiable, Hashable {
    let post: DiscoverPost
    let recipe: RecipeSummary
    var id: String { post.id }
    var imageURL: URL? { (recipe.imageURL ?? post.imageUrl).flatMap(URL.init(string:)) }
}

/// Suggested feeds (real recipe blogs, verified with schema.org Recipe JSON-LD or microdata).
/// Only added if the user asks.
struct SuggestedFeed: Identifiable {
    let title: String
    let url: String
    let language: String
    var id: String { url }

    static let all: [SuggestedFeed] = [
        SuggestedFeed(title: "Directo al Paladar", url: "https://www.directoalpaladar.com/index.xml", language: "ES"),
        SuggestedFeed(title: "Recetas de Rechupete", url: "https://www.recetasderechupete.com/feed/", language: "ES"),
        SuggestedFeed(title: "PequeRecetas", url: "https://www.pequerecetas.com/feed/", language: "ES"),
        SuggestedFeed(title: "Javi Recetas", url: "https://www.javirecetas.com/feed/", language: "ES"),
        SuggestedFeed(title: "In Bloom Bakery", url: "https://www.inbloombakery.com/feed/", language: "EN"),
        SuggestedFeed(title: "Love and Lemons", url: "https://www.loveandlemons.com/feed/", language: "EN"),
        SuggestedFeed(title: "Smitten Kitchen", url: "https://smittenkitchen.com/feed/", language: "EN"),
        SuggestedFeed(title: "Cookie and Kate", url: "https://cookieandkate.com/feed/", language: "EN"),
        SuggestedFeed(title: "Budget Bytes", url: "https://www.budgetbytes.com/feed/", language: "EN"),
        SuggestedFeed(title: "Sally's Baking Addiction", url: "https://sallysbakingaddiction.com/feed/", language: "EN"),
    ]
}

/// Discover download, cache (JSON in Caches) and hidden posts (local list).
/// Only posts that are recipes are shown: each post is opened in the background (4 at a time) and its
/// recipe looked up with `RecipeImporter.parse`; the result is stored per link and not downloaded again.
@MainActor
@Observable
final class FeedStore {
    static let shared = FeedStore()

    private(set) var posts: [DiscoverPost] = []
    /// Classification by post link.
    private(set) var classified: [String: PostClassification] = [:]
    private(set) var hidden: Set<String>
    private(set) var isRefreshing = false
    /// Posts pending classification in the current pass (0 if there's none).
    private(set) var pendingCount = 0
    private(set) var lastRefresh: Date?
    /// Feeds that failed in the last refresh (id → message).
    private(set) var errors: [UUID: String] = [:]
    /// Links that couldn't be downloaded in this session (retried on the next refresh).
    private var failedLinks: Set<String> = []
    private var classifyTask: Task<Void, Never>?

    static let maxPostsPerFeed = 25
    static let concurrency = 4

    private let cacheURL: URL = {
        let dir = FileManager.default.urls(for: .cachesDirectory, in: .userDomainMask)[0]
        return dir.appendingPathComponent("discover-posts.json")
    }()
    private let classifiedURL: URL = {
        let dir = FileManager.default.urls(for: .cachesDirectory, in: .userDomainMask)[0]
        return dir.appendingPathComponent("discover-classified.json")
    }()
    private static let hiddenKey = "discover.hidden"
    private static let lastRefreshKey = "discover.lastRefresh"

    private init() {
        hidden = Set(UserDefaults.standard.stringArray(forKey: Self.hiddenKey) ?? [])
        lastRefresh = UserDefaults.standard.object(forKey: Self.lastRefreshKey) as? Date
        #if DEBUG
        if LaunchArgs.has("-resetDiscoverCache") {
            try? FileManager.default.removeItem(at: cacheURL)
            try? FileManager.default.removeItem(at: classifiedURL)
            lastRefresh = nil
        }
        #endif
        if let data = try? Data(contentsOf: cacheURL), let cached = try? JSONDecoder().decode([DiscoverPost].self, from: data) {
            posts = cached
        }
        if let data = try? Data(contentsOf: classifiedURL),
           let cached = try? JSONDecoder().decode([String: PostClassification].self, from: data) {
            classified = cached
        }
    }

    /// Visible recipes from the given feeds, newest to oldest. `states`: `feedItemState`
    /// records by entry id (with an account).
    func visibleRecipes(feeds: [Feed], states: [String: FeedItemState] = [:]) -> [DiscoverRecipe] {
        let ids = Set(feeds.map(\.id))
        var seen = Set<String>()
        return posts
            .filter { ids.contains($0.feedID) && !isHidden($0, states: states) }
            .sorted { ($0.publishedAt ?? 0) > ($1.publishedAt ?? 0) }
            .compactMap { post in
                guard let link = post.link, let recipe = classified[link]?.recipe, seen.insert(link).inserted else { return nil }
                return DiscoverRecipe(post: post, recipe: recipe)
            }
    }

    /// There are posts from these feeds not yet classified.
    func hasUnclassified(feeds: [Feed]) -> Bool {
        let ids = Set(feeds.map(\.id))
        return posts.contains { post in
            guard ids.contains(post.feedID), let link = post.link else { return false }
            return classified[link] == nil && !failedLinks.contains(link)
        }
    }

    func classification(for link: String) -> PostClassification? { classified[link] }

    func isHidden(_ post: DiscoverPost, states: [String: FeedItemState]) -> Bool {
        guard let itemID = post.itemID else { return hidden.contains(post.id) }
        if let st = states[itemID], !st.trashed { return st.hidden }
        return post.serverHidden ?? false
    }

    /// Hides a post: with an account, a synced `feedItemState` record; without one, a local list.
    func hide(_ post: DiscoverPost, context: ModelContext) {
        if post.itemID != nil {
            FeedItemStates.update(post, context: context) { $0.hidden = true }
            return
        }
        hidden.insert(post.id)
        UserDefaults.standard.set(Array(hidden), forKey: Self.hiddenKey)
    }

    /// Hidden posts (with an account, those from the synced record).
    func hiddenCount(states: [FeedItemState]) -> Int {
        isRemote ? states.filter { $0.hidden && !$0.trashed }.count : hidden.count
    }

    func unhideAll(context: ModelContext) {
        if isRemote {
            for st in FeedItemStates.all(context: context) where st.hidden {
                st.hidden = false
                st.touch()
            }
            try? context.save()
            return
        }
        hidden.removeAll()
        UserDefaults.standard.removeObject(forKey: Self.hiddenKey)
    }

    // MARK: Mode (no account: local; with account: server)

    /// Active space with an account (Discover from the server); nil = no account.
    var remoteSpace: String? {
        let account = AccountStore.shared
        return account.isSignedIn ? account.activeSpace?.id : nil
    }
    var isRemote: Bool { remoteSpace != nil }
    private var currentMode: String { remoteSpace.map { "space:\($0)" } ?? "local" }
    /// Mode of the cached posts (if it changes, they must be fetched again).
    private var postsMode: String {
        get { UserDefaults.standard.string(forKey: Self.modeKey) ?? "local" }
        set { UserDefaults.standard.set(newValue, forKey: Self.modeKey) }
    }
    private static let modeKey = "discover.postsMode"

    /// There are account feeds the server hasn't resolved yet (no entries yet).
    func hasPendingFeeds(_ feeds: [Feed]) -> Bool {
        isRemote && feeds.contains { $0.serverStatus == nil || $0.serverStatus == "pending" }
    }

    /// Refreshes if the cache is older than `maxAge` seconds; otherwise, only finishes classifying what's pending.
    func refreshIfStale(feeds: [Feed], maxAge: TimeInterval = 30 * 60) async {
        // A newly added feed (no cached posts or error) forces a refresh.
        let known = Set(posts.map(\.feedID)).union(errors.keys)
        let hasNewFeed = feeds.contains { !known.contains($0.id) }
        if let lastRefresh, Date().timeIntervalSince(lastRefresh) < maxAge, !posts.isEmpty, !hasNewFeed,
           postsMode == currentMode {
            Task { await classifyPending() }
            return
        }
        await refresh(feeds: feeds)
    }

    func refresh(feeds: [Feed]) async {
        if let space = remoteSpace { return await refreshRemote(feeds: feeds, space: space) }
        guard !isRefreshing else { return }
        isRefreshing = true
        if postsMode != "local" {
            posts = []
            postsMode = "local"
        }
        let sources = feeds.map { (id: $0.id, url: $0.url, title: $0.title) }
        var fresh: [DiscoverPost] = []
        var failures: [UUID: String] = [:]
        await withTaskGroup(of: (UUID, Result<[DiscoverPost], Error>).self) { group in
            for source in sources {
                group.addTask {
                    do {
                        let parsed = try await FeedParser.fetch(source.url)
                        let title = source.title.isEmpty ? parsed.title : source.title
                        let items = parsed.items.prefix(Self.maxPostsPerFeed).map { item in
                            DiscoverPost(id: "\(source.id.uuidString)|\(item.id)", feedID: source.id, feedTitle: title,
                                         title: item.title, link: item.link, imageUrl: item.imageUrl,
                                         publishedAt: item.publishedAt, siteUrl: parsed.siteUrl ?? source.url)
                        }
                        return (source.id, .success(Array(items)))
                    } catch {
                        return (source.id, .failure(error))
                    }
                }
            }
            for await (id, result) in group {
                switch result {
                case .success(let items): fresh += items
                case .failure(let error): failures[id] = error.localizedDescription
                }
            }
        }
        // Feeds that fail keep their cached posts (works offline).
        let failedIDs = Set(failures.keys)
        let kept = posts.filter { failedIDs.contains($0.feedID) }
        posts = fresh + kept
        errors = failures
        lastRefresh = Date()
        UserDefaults.standard.set(lastRefresh, forKey: Self.lastRefreshKey)
        failedLinks.removeAll()
        save()
        isRefreshing = false
        // Classification continues in the background: "pull to refresh" ends once the feeds are in and the
        // recipes appear as they're checked.
        Task { await classifyPending() }
    }

    /// With an account: entries of the active space from the server (all, including hidden ones: local state wins),
    /// up to 300 (the ones kept for offline viewing).
    private func refreshRemote(feeds: [Feed], space: String) async {
        guard !isRefreshing, let api = AccountStore.shared.api else { return }
        isRefreshing = true
        defer { isRefreshing = false }
        let siteByFeed = Dictionary(feeds.map { ($0.id, $0.serverField("siteUrl") ?? $0.url) }, uniquingKeysWith: { a, _ in a })
        var fresh: [DiscoverPost] = []
        var cursor: String?
        do {
            repeat {
                let page = try await api.feedItems(spaceId: space, state: "all", cursor: cursor, limit: 100)
                for item in page["items"]?.array ?? [] {
                    guard let id = item["id"]?.string, let feedID = item["feedId"]?.string.flatMap(UUID.init(uuidString:)) else { continue }
                    let st = item["state"]
                    fresh.append(DiscoverPost(
                        id: id, feedID: feedID, feedTitle: item["feedTitle"]?.string ?? "",
                        title: item["title"]?.string ?? "", link: item["url"]?.string, imageUrl: item["imageUrl"]?.string,
                        publishedAt: item["publishedAt"]?.number.map { Int64($0) }, siteUrl: siteByFeed[feedID],
                        itemID: id.lowercased(), serverRead: st?["read"]?.bool, serverSaved: st?["saved"]?.bool,
                        serverHidden: st?["hidden"]?.bool))
                }
                cursor = page["nextCursor"]?.string
            } while cursor != nil && fresh.count < Self.remoteCacheMax
        } catch {
            NSLog("[Discover] Could not fetch the entries: \(error.localizedDescription)")
            // Offline: keep what's cached (if it's from this space).
            if postsMode != currentMode { posts = [] }
            let message = (error as? PankoAPIError)?.message ?? error.localizedDescription
            errors = Dictionary(feeds.map { ($0.id, message) }, uniquingKeysWith: { a, _ in a })
            return
        }
        // The feed title may be missing (record without a title): use the local record's.
        let titles = Dictionary(feeds.map { ($0.id, $0.title) }, uniquingKeysWith: { a, _ in a })
        for i in fresh.indices where fresh[i].feedTitle.isEmpty { fresh[i].feedTitle = titles[fresh[i].feedID] ?? "" }
        posts = Array(fresh.prefix(Self.remoteCacheMax))
        postsMode = currentMode
        NSLog("[Discover] \(posts.count) entries from the server (space \(space))")
        errors = Dictionary(feeds.filter { $0.serverStatus == "error" }.map { ($0.id, String(localized: "No se pudo leer el feed")) },
                            uniquingKeysWith: { a, _ in a })
        lastRefresh = Date()
        UserDefaults.standard.set(lastRefresh, forKey: Self.lastRefreshKey)
        failedLinks.removeAll()
        save()
        Task { await classifyPending() }
    }

    static let remoteCacheMax = 300

    /// Classifies (in the background, with limited concurrency) the posts not yet checked.
    /// Only new ones are downloaded: what's already classified comes from the cache.
    func classifyPending() async {
        if let classifyTask { await classifyTask.value; return }
        let task = Task { await runClassification() }
        classifyTask = task
        await task.value
        classifyTask = nil
    }

    /// Repeats while there are unchecked posts left (a refresh may bring more mid-pass).
    private func runClassification() async {
        while await classifyRound() {}
        pendingCount = 0
    }

    /// One pass over what's pending. Returns `false` if there was nothing to check.
    private func classifyRound() async -> Bool {
        // Newest first, so what's visible at the top shows up sooner.
        var seen = Set<String>()
        let pending = posts
            .sorted { ($0.publishedAt ?? 0) > ($1.publishedAt ?? 0) }
            .compactMap { post -> (link: String, url: URL, itemID: String?, title: String)? in
                guard let link = post.link, classified[link] == nil, !failedLinks.contains(link),
                      seen.insert(link).inserted, let url = URL(string: link) else { return nil }
                // The key is the link exactly as it comes in the feed (URL(string:) may re-encode it).
                return (link, url, post.itemID, post.title)
            }
        guard !pending.isEmpty else { return false }
        pendingCount = pending.count
        var iterator = pending.makeIterator()
        var sinceSave = 0
        // With an account, the server checks the page (`/v1/feed-items/{id}/preview`, cached 7 days).
        let api = isRemote ? AccountStore.shared.api : nil
        await withTaskGroup(of: (String, PostClassification?).self) { group in
            func addNext() {
                guard let next = iterator.next() else { return }
                if let api, let itemID = next.itemID {
                    group.addTask { (next.link, await Self.classifyRemote(itemID, title: next.title, api: api)) }
                } else {
                    group.addTask { (next.link, await Self.classify(next.url)) }
                }
            }
            for _ in 0..<Self.concurrency { addNext() }
            for await (link, result) in group {
                if let result {
                    classified[link] = result
                } else {
                    failedLinks.insert(link)
                }
                pendingCount = max(pendingCount - 1, 0)
                sinceSave += 1
                if sinceSave >= 8 { saveClassified(); sinceSave = 0 }
                addNext()
            }
        }
        saveClassified()
        return true
    }

    /// Downloads the page and looks for the recipe. `nil` = couldn't download (will retry).
    nonisolated static func classify(_ url: URL) async -> PostClassification? {
        guard let (html, finalURL) = try? await RecipeImporter.fetchHTML(url, timeout: 15) else { return nil }
        guard let recipe = try? RecipeImporter.parse(html: html, url: finalURL) else { return .notRecipe }
        // Some pages with an embedded recipe have no ingredients (e.g. roundups): they don't count.
        guard !recipe.title.isEmpty, !recipe.ingredientsText.isEmpty || !recipe.stepsText.isEmpty else { return .notRecipe }
        return .recipe(RecipeSummary(title: recipe.title, imageURL: recipe.imageURL?.absoluteString,
                                     servings: recipe.servings, totalMinutes: recipe.prepMinutes + recipe.cookMinutes))
    }

    /// With an account: the server says whether the entry is a recipe. `nil` = couldn't check (will retry).
    nonisolated static func classifyRemote(_ itemID: String, title: String, api: PankoAPI) async -> PostClassification? {
        do {
            let p = try await api.feedItemPreview(itemID)
            guard p["isRecipe"]?.bool == true else { return .notRecipe }
            return .recipe(RecipeSummary(title: p["title"]?.string ?? title, imageURL: p["imageUrl"]?.string, servings: 0,
                                         totalMinutes: Durations.parseMinutes(p["totalTime"]?.string) ?? 0))
        } catch let e as PankoAPIError where e.status == 404 || e.status == 422 || e.status == 400 {
            return .notRecipe
        } catch {
            return nil
        }
    }

    func removePosts(feedID: UUID) {
        posts.removeAll { $0.feedID == feedID }
        save()
        saveClassified()
    }

    private func save() {
        if let data = try? JSONEncoder().encode(posts) { try? data.write(to: cacheURL, options: .atomic) }
    }

    /// Stores the classification of posts still in some feed (the rest is discarded).
    private func saveClassified() {
        let links = Set(posts.compactMap(\.link))
        classified = classified.filter { links.contains($0.key) }
        if let data = try? JSONEncoder().encode(classified) { try? data.write(to: classifiedURL, options: .atomic) }
    }
}

enum FeedService {
    /// Adds a feed (accepts the blog URL: discovers the feed in its HTML). Returns the created feed.
    @MainActor
    static func add(_ text: String, context: ModelContext) async throws -> Feed {
        if FeedStore.shared.isRemote, let api = AccountStore.shared.api {
            return try await addRemote(text, api: api, context: context)
        }
        let (url, parsed) = try await FeedDiscovery.resolve(text)
        let urlString = url.absoluteString
        let existing = (try? context.fetch(FetchDescriptor<Feed>(predicate: #Predicate { $0.url == urlString && !$0.trashed && !$0.offSpace }))) ?? []
        if let feed = existing.first { return feed }
        let title = parsed.title.trimmingCharacters(in: .whitespacesAndNewlines)
        let feed = Feed(url: urlString, title: title.isEmpty ? (url.host ?? urlString) : title)
        context.insert(feed)
        try? context.save()
        return feed
    }

    /// With an account: the server resolves the URL (`POST /v1/feeds/resolve`) and the subscription is a `feed` record in the
    /// active space; when synced, the server polls it and writes `sourceId`/`status`.
    @MainActor
    private static func addRemote(_ text: String, api: PankoAPI, context: ModelContext) async throws -> Feed {
        var raw = text.trimmingCharacters(in: .whitespacesAndNewlines)
        if !raw.contains("://") { raw = "https://" + raw }
        let resolved = try await api.resolveFeed(url: raw)
        guard let feedURL = resolved["feedUrl"]?.string else { throw FeedParseError.invalid }
        let urls = Set([feedURL, raw, text.trimmingCharacters(in: .whitespacesAndNewlines)])
        let existing = (try? context.fetch(FetchDescriptor<Feed>(predicate: #Predicate { !$0.trashed && !$0.offSpace }))) ?? []
        if let feed = existing.first(where: { urls.contains($0.url) || $0.serverField("feedUrl") == feedURL }) { return feed }
        let title = (resolved["title"]?.string ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
        let feed = Feed(url: String(feedURL.prefix(2000)), title: String((title.isEmpty ? (URL(string: feedURL)?.host ?? feedURL) : title).prefix(300)))
        context.insert(feed)
        try? context.save()
        SyncEngine.shared.stampAll()
        SyncEngine.shared.scheduleSync(delay: 0)
        return feed
    }

    @MainActor
    static func remove(_ feed: Feed, context: ModelContext) {
        FeedStore.shared.removePosts(feedID: feed.id)
        feed.softDelete()
        try? context.save()
    }
}
