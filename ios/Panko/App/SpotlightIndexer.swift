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
    nonisolated static let domain = "recipes"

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

    nonisolated private static func signature(_ r: Recipe, language: String) -> String {
        // Fingerprint stable across launches (`hashValue` changes in every process).
        let text = [r.title, String(r.servings), String(r.prepMinutes), String(r.cookMinutes), r.imageHash ?? "",
                    r.ingredientsText, r.summary,
                    // The detail is written in the UI language: if it changes, everything is reindexed.
                    language].joined(separator: "\u{1F}")
        return Hashing.sha256(Data(text.utf8))
    }

    /// Off the main thread, in its own model context: with a large book, fetching and fingerprinting every recipe
    /// after each save held the main thread.
    func reindex() async {
        guard let container else { return }
        let key = signaturesKey
        await Task.detached(priority: .utility) { await Self.reindex(container: container, signaturesKey: key) }.value
    }

    nonisolated private static func reindex(container: ModelContainer, signaturesKey: String) async {
        let old = UserDefaults.standard.dictionary(forKey: signaturesKey) as? [String: String] ?? [:]
        // Every read of the store happens here (no suspension while a context is in use), in short pieces
        // (`StoreScan`): one fetch of every recipe held the shared store, and the main thread waited.
        // A read that fails halfway changes nothing (a partial list would remove the rest from the index).
        let scanned: ([CSSearchableItem], [String: String])? = StoreTrace.span("spotlight") {
            let language = Locale.preferredLanguages.first ?? ""
            var current: [String: String] = [:]
            var items: [CSSearchableItem] = []
            do {
                try StoreScan.forEach(Recipe.self, container: container, predicate: #Predicate { !$0.trashed && !$0.offSpace }) { recipes in
                    for recipe in recipes where !recipe.trashed && !recipe.offSpace {
                        let id = recipe.id.uuidString
                        let sig = signature(recipe, language: language)
                        current[id] = sig
                        guard old[id] != sig else { continue }
                        // After a first sync that's every recipe: the photo bytes are let go after each one.
                        autoreleasepool {
                            let photo = recipe.imageData
                            items.append(item(recipe, thumbnail: thumbnail(photo), entityThumbnail: photo.flatMap(RecipeEntity.smallImage)))
                        }
                    }
                }
            } catch {
                return nil
            }
            return (items, current)
        }
        guard let (items, current) = scanned else { return }
        let removed = Set(old.keys).subtracting(current.keys)
        guard !items.isEmpty || !removed.isEmpty || current != old else { return }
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

    nonisolated private static func item(_ r: Recipe, thumbnail: Data?, entityThumbnail: Data?) -> CSSearchableItem {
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
