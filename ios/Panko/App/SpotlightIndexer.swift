import Foundation
import SwiftData
import CoreSpotlight
import UniformTypeIdentifiers
import UIKit
import ImageIO
import PankoKit

/// Indexes recipes in Spotlight (title, thumbnail, "Servings: 4 · Prep: 15 min · Cook: 20 min" and
/// ingredients as keywords). Listens to SwiftData saves (editor, import, sync, trash…)
/// and reindexes only what changed, comparing a fingerprint per recipe.
@MainActor
final class SpotlightIndexer {
    static let shared = SpotlightIndexer()
    static let domain = "recipes"

    private var container: ModelContainer?
    private var observer: NSObjectProtocol?
    private var pending: Task<Void, Never>?
    private let signaturesKey = "spotlight.signatures.v1"

    func start(container: ModelContainer) {
        guard self.container == nil, CSSearchableIndex.isIndexingAvailable() else { return }
        self.container = container
        observer = NotificationCenter.default.addObserver(forName: ModelContext.didSave, object: nil, queue: .main) { [weak self] _ in
            MainActor.assumeIsolated { self?.schedule() }
        }
        schedule(delay: .seconds(2))
    }

    private func schedule(delay: Duration = .milliseconds(1200)) {
        pending?.cancel()
        pending = Task {
            try? await Task.sleep(for: delay)
            guard !Task.isCancelled else { return }
            await reindex()
        }
    }

    /// Detail shared with the in-app search: "Servings: 4 · Prep: 15 min · Cook: 20 min".
    nonisolated static func detail(_ r: Recipe) -> String? {
        var parts: [String] = []
        if r.servings > 0 { parts.append(String(localized: "Raciones: \(r.servings)")) }
        if r.prepMinutes > 0 { parts.append(String(localized: "Prep: \(TimerDetector.label(seconds: r.prepMinutes * 60))", comment: "tiempo de preparación (abreviado)")) }
        if r.cookMinutes > 0 { parts.append(String(localized: "Cocción: \(TimerDetector.label(seconds: r.cookMinutes * 60))", comment: "tiempo de cocción")) }
        return parts.isEmpty ? nil : parts.joined(separator: " · ")
    }

    private func signature(_ r: Recipe) -> String {
        // Fingerprint stable across launches (`hashValue` changes in every process).
        let text = [r.title, String(r.servings), String(r.prepMinutes), String(r.cookMinutes), r.imageHash ?? "",
                    r.ingredientsText, r.summary,
                    // The detail is written in the UI language: if it changes, everything is reindexed.
                    Locale.preferredLanguages.first ?? ""].joined(separator: "\u{1F}")
        return Hashing.sha256(Data(text.utf8))
    }

    func reindex() async {
        guard let container else { return }
        let context = container.mainContext
        let recipes = (try? context.fetch(FetchDescriptor<Recipe>(predicate: #Predicate { !$0.trashed && !$0.offSpace }))) ?? []
        let old = UserDefaults.standard.dictionary(forKey: signaturesKey) as? [String: String] ?? [:]
        var current: [String: String] = [:]
        var changed: [Recipe] = []
        for recipe in recipes {
            let id = recipe.id.uuidString
            let sig = signature(recipe)
            current[id] = sig
            if old[id] != sig { changed.append(recipe) }
        }
        // Thumbnails are decoded off the main thread, a batch at a time (after a first sync that's every recipe).
        var items: [CSSearchableItem] = []
        for start in stride(from: 0, to: changed.count, by: 20) {
            let batch = Array(changed[start..<min(start + 20, changed.count)])
            let photos = batch.map(\.imageData)
            let thumbnails = await Task.detached(priority: .utility) {
                photos.map { data in (Self.thumbnail(data), data.flatMap(RecipeEntity.smallImage)) }
            }.value
            for (recipe, thumbs) in zip(batch, thumbnails) where !recipe.isDeleted && recipe.modelContext != nil {
                items.append(item(recipe, thumbnail: thumbs.0, entityThumbnail: thumbs.1))
            }
        }
        let removed = Set(old.keys).subtracting(current.keys)
        let index = CSSearchableIndex.default()
        do {
            if !items.isEmpty {
                // In batches so as not to retain too many thumbnails at once.
                for start in stride(from: 0, to: items.count, by: 100) {
                    try await index.indexSearchableItems(Array(items[start..<min(start + 100, items.count)]))
                }
            }
            if !removed.isEmpty { try await index.deleteSearchableItems(withIdentifiers: Array(removed)) }
            UserDefaults.standard.set(current, forKey: signaturesKey)
        } catch {
            NSLog("[Spotlight] \(error.localizedDescription)")
        }
    }

    private func item(_ r: Recipe, thumbnail: Data?, entityThumbnail: Data?) -> CSSearchableItem {
        let attributes = CSSearchableItemAttributeSet(contentType: .content)
        attributes.title = r.title
        attributes.displayName = r.title
        attributes.contentDescription = Self.detail(r) ?? (r.summary.isEmpty ? nil : r.summary)
        let ingredientNames = r.ingredientLines
            .filter { !IngredientParser.isSection($0) }
            .map { IngredientParser.parse($0).name }
            .filter { !$0.isEmpty }
        attributes.keywords = Array(Array(Set(ingredientNames)).prefix(40)) + Array(Set(["receta", String(localized: "receta", comment: "palabra clave de Spotlight"), "Panko"]))
        attributes.thumbnailData = thumbnail
        attributes.contentURL = AppRoute.url(recipe: r.id)
        let item = CSSearchableItem(uniqueIdentifier: r.id.uuidString, domainIdentifier: Self.domain, attributeSet: attributes)
        if #available(iOS 18.0, *) {
            item.associateAppEntity(RecipeEntity(recipe: r, thumbnail: entityThumbnail), priority: 0)
        }
        return item
    }

    nonisolated private static func thumbnail(_ data: Data?) -> Data? {
        guard let data, let source = CGImageSourceCreateWithData(data as CFData, nil) else { return nil }
        let options = [
            kCGImageSourceCreateThumbnailFromImageAlways: true,
            kCGImageSourceThumbnailMaxPixelSize: 180,
            kCGImageSourceCreateThumbnailWithTransform: true,
        ] as CFDictionary
        guard let cg = CGImageSourceCreateThumbnailAtIndex(source, 0, options) else { return nil }
        return UIImage(cgImage: cg).jpegData(compressionQuality: 0.7)
    }

    /// Settings → Delete everything, restores… : reindexes from scratch.
    func rebuild() async {
        UserDefaults.standard.removeObject(forKey: signaturesKey)
        try? await CSSearchableIndex.default().deleteSearchableItems(withDomainIdentifiers: [Self.domain])
        await reindex()
    }
}
