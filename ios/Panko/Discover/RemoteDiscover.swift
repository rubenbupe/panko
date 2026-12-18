import Foundation
import SwiftData
import UIKit
import PankoKit

/// Read/saved/hidden state of Discover entries with an account (`feedItemState` records in the personal
/// space, AR §10). Offline-first: written locally and synced.
@MainActor
enum FeedItemStates {
    static func all(context: ModelContext) -> [FeedItemState] {
        (try? context.fetch(FetchDescriptor<FeedItemState>(predicate: #Predicate { !$0.trashed }))) ?? []
    }

    /// Changes the state of the post's entry (creates it if missing, starting from the state the server sent
    /// so as not to overwrite what another device already marked).
    static func update(_ post: DiscoverPost, context: ModelContext, _ change: (FeedItemState) -> Void) {
        guard let itemID = post.itemID?.lowercased(), let personal = AccountStore.shared.personalSpaceID,
              let id = UUID(uuidString: PankoIds.feedItemStateId(itemID)) else { return }
        let existing = (try? context.fetch(FetchDescriptor<FeedItemState>(predicate: #Predicate { $0.id == id })))?.first
        let st: FeedItemState
        if let existing {
            st = existing
            if st.trashed {
                st.trashed = false
                st.read = false
                st.saved = false
                st.hidden = false
            }
        } else {
            st = FeedItemState(itemID: itemID)
            st.id = id
            st.spaceID = personal
            st.read = post.serverRead ?? false
            st.saved = post.serverSaved ?? false
            st.hidden = post.serverHidden ?? false
            context.insert(st)
        }
        let before = (st.read, st.saved, st.hidden)
        change(st)
        guard existing == nil || before != (st.read, st.saved, st.hidden) || existing?.trashed == true else { return }
        st.touch()
        try? context.save()
    }

    static func markRead(_ post: DiscoverPost, context: ModelContext) {
        update(post, context: context) { $0.read = true }
    }
}

/// Discover's "Save to recipes". With an account, `POST /v1/feed-items/{id}/import` (server-side URL
/// import, which saves the recipe in the space and marks the entry as saved); without an account, or if the server doesn't
/// find the recipe, the one extracted on the phone is saved.
@MainActor
enum DiscoverSaver {
    static func save(post: DiscoverPost, local: ImportedRecipe?, folders: [UUID], tags: [UUID],
                     context: ModelContext) async throws -> Recipe {
        let account = AccountStore.shared
        if let itemID = post.itemID, let api = account.api, account.isSignedIn,
           let space = account.activeSpace, space.canWrite {
            do {
                return try await saveRemote(itemID: itemID, space: space.id, api: api, folders: folders, tags: tags, context: context)
            } catch let e as AIImport.Failure where local != nil && ["not_a_recipe", "ai_not_allowed", "extraction_failed", "fetch_failed"].contains(e.code) {
                NSLog("[Discover] The server could not import \(itemID) (\(e.code)); saving the recipe read on the phone")
            }
        }
        guard let local else { throw AIImport.Failure(code: "not_a_recipe", message: String(localized: "No se encontró la receta en la página.")) }
        var draft = await RecipeImportService.draft(from: local)
        draft.collectionIDs = folders
        draft.tagIDs = tags
        let saved = RecipeImportService.save(draft, in: context)
        if post.itemID != nil { FeedItemStates.update(post, context: context) { $0.saved = true; $0.read = true } }
        return saved
    }

    private static func saveRemote(itemID: String, space: String, api: PankoAPI, folders: [UUID], tags: [UUID],
                                   context: ModelContext) async throws -> Recipe {
        let account = AccountStore.shared
        var body: [String: JSONValue] = [
            "spaceId": .string(space), "locale": .string(AccountStore.localeTag), "units": .string(AIImport.unitsPreference),
            "save": true, "ai": .bool(account.aiAllows("urlFallback")),
        ]
        if !folders.isEmpty { body["collectionIds"] = .array(folders.map { .string($0.uuidString.lowercased()) }) }
        let job: JSONValue
        do {
            job = try await api.importFeedItem(itemID, body: .object(body), idempotencyKey: UUID().uuidString.lowercased())
        } catch let e as PankoAPIError {
            throw AIImport.failure(e)
        }
        NSLog("[Discover] Importing entry \(itemID) (job \(job["id"]?.string ?? "?"))")
        let done = try await AIImport.follow(job, api: api, progress: { _ in })
        Task { await account.refreshCapabilities() }
        guard let recipeID = done["result"]?["recipeId"]?.string.flatMap(UUID.init(uuidString:)) else {
            throw AIImport.Failure(code: "internal", message: String(localized: "El servidor no devolvió la receta."))
        }
        // The server saved the recipe in the space: it arrives via sync.
        var recipe: Recipe?
        for attempt in 0..<20 {
            recipe = (try? context.fetch(FetchDescriptor<Recipe>(predicate: #Predicate { $0.id == recipeID })))?.first
            if recipe != nil { break }
            if attempt % 3 == 0 { await SyncEngine.shared.syncAll() }
            try? await Task.sleep(for: .milliseconds(500))
        }
        guard let recipe else {
            throw AIImport.Failure(code: "pending", message: String(localized: "La receta se ha guardado; aparecerá al sincronizar."))
        }
        if !tags.isEmpty {
            recipe.tagIDs = Array(Set(recipe.tagIDs).union(tags))
            recipe.touch()
            try? context.save()
        }
        return recipe
    }
}
