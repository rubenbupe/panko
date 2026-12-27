import Foundation
import SwiftData
import Observation
import os

/// The library grid needs counts, preview keys and recent IDs. Folder pages use the full
/// models. Cache both per context and invalidate on save, independently of view redraws.
@MainActor
@Observable
final class RecipeLibrary {
    @ObservationIgnored private let context: ModelContext
    @ObservationIgnored private var cache: [Recipe]?
    @ObservationIgnored private var pending: OSAllocatedUnfairLock<Contents?>?
    @ObservationIgnored private var recentCache: (ids: [UUID], recipes: [Recipe])?
    @ObservationIgnored private var index: FolderIndex?
    @ObservationIgnored private var observer: NSObjectProtocol?
    /// Bumped on every save; reading `recipes` tracks it.
    private var version = 0

    @ObservationIgnored private static var libraries: [ObjectIdentifier: RecipeLibrary] = [:]

    /// The library of `context` (the view's model context; the unit tests use their own container).
    static func shared(_ context: ModelContext) -> RecipeLibrary {
        let key = ObjectIdentifier(context)
        if let library = libraries[key] { return library }
        let library = RecipeLibrary(context: context)
        libraries[key] = library
        return library
    }

    private init(context: ModelContext) {
        self.context = context
        // Any context's save (this one, the sync's, a background one) can change the list. The fetch itself waits
        // for the next read, so a burst of saves costs one fetch and saved deletions are never served.
        observer = NotificationCenter.default.addObserver(forName: ModelContext.didSave, object: nil, queue: nil) { [weak self] _ in
            if Thread.isMainThread {
                MainActor.assumeIsolated { self?.invalidate() }
            } else {
                DispatchQueue.main.async { self?.invalidate() }
            }
        }
    }

    nonisolated private static var visibleRecipes: FetchDescriptor<Recipe> {
        FetchDescriptor<Recipe>(predicate: #Predicate { !$0.trashed && !$0.offSpace }, sortBy: [SortDescriptor(\.title)])
    }

    var recipes: [Recipe] {
        _ = version
        if let cache { return cache }
        let fetched = StoreTrace.span("library.recipes") { (try? context.fetch(Self.visibleRecipes)) ?? [] }
        cache = fetched
        return fetched
    }

    /// Only value types cross from the launch reader to the view's context.
    struct Entry: Sendable, RecentRecipe {
        let id: UUID
        let imageHash: String?
        let initial: String?
        let hasMainImage: Bool
        let lastViewedAt: Date?
        /// The ready cutout of the cover (folder tiles in Cut-out dish mode).
        var cutout: String?
    }

    struct Contents: Sendable {
        var all: [Entry] = []
        var byFolder: [UUID: [Entry]] = [:]
        var unsorted: [Entry] = []

        init(_ recipes: [Recipe]) {
            for recipe in recipes {
                let entry = Entry(id: recipe.id, imageHash: recipe.imageHash,
                                  initial: RecipeArtwork.initial(of: recipe.title),
                                  hasMainImage: recipe.hasMainImage, lastViewedAt: recipe.lastViewedAt,
                                  cutout: RecipeCutouts.readyHash(recipe))
                all.append(entry)
                let ids = recipe.collectionIDs
                if ids.isEmpty { unsorted.append(entry) }
                for id in ids { byFolder[id, default: []].append(entry) }
            }
        }
    }

    /// Overlap the first fetch with scene construction. Never wait for a worker
    /// on the main thread. A save discards the slot, including any late result.
    @discardableResult
    func prepareForLaunch() -> Task<Void, Never> {
        let slot = OSAllocatedUnfairLock<Contents?>(initialState: nil)
        pending = slot
        let container = context.container
        return Task.detached(priority: .userInitiated) {
            guard let contents = StoreTrace.span("prepareForLaunch", { () -> Contents? in
                let reader = ModelContext(container)
                guard let recipes = try? reader.fetch(Self.visibleRecipes) else { return nil }
                return Contents(recipes)
            }) else { return }
            slot.withLock { $0 = contents }
        }
    }

    struct FolderIndex {
        let collections: [RecipeCollection]
        let tags: [Tag]
        let contents: Contents
    }

    /// The folder grid also redraws for account and toolbar changes. Group the recipes
    /// and fetch the visible folders and tags only when the store changes.
    var folders: FolderIndex {
        _ = version
        if let index { return index }
        let folders = FetchDescriptor<RecipeCollection>(predicate: #Predicate { !$0.trashed && !$0.offSpace },
                                                        sortBy: [SortDescriptor(\.name, comparator: .lexical)])
        let tags = FetchDescriptor<Tag>(predicate: #Predicate { !$0.trashed && !$0.offSpace }, sortBy: [SortDescriptor(\.name, comparator: .lexical)])
        let prepared = context.hasChanges ? nil : pending?.withLock { $0 }
        pending = nil
        #if DEBUG
        if LaunchArgs.has("-hangWatch") { NSLog("[Perf] prepared library: %@", prepared == nil ? "no" : "yes") }
        #endif
        let result = FolderIndex(collections: (try? context.fetch(folders)) ?? [], tags: (try? context.fetch(tags)) ?? [],
                                 contents: prepared ?? Contents(recipes))
        index = result
        return result
    }

    /// Resolve only the cards that can appear in the recent row, in display order.
    func resolveRecent(_ entries: [Entry]) -> [Recipe] {
        _ = version
        let ids = entries.map(\.id)
        if let last = recentCache, last.ids == ids { return last.recipes }
        guard !ids.isEmpty else { return [] }
        let models = (try? context.fetch(Recipe.withIDs(ids))) ?? []
        let ordered = ids.compactMap { id in models.first { $0.id == id && !$0.offSpace && !$0.trashed } }
        recentCache = (ids, ordered)
        return ordered
    }

    func invalidate() {
        pending = nil
        recentCache = nil
        index = nil
        cache = nil
        version &+= 1
    }
}
