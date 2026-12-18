import SwiftUI
import SwiftData
import PhotosUI
import PankoKit

/// Editable values of a recipe (we don't touch the model until saving).
struct RecipeDraft {
    var title = ""
    var summary = ""
    var sourceURL = ""
    var sourceName = ""
    var imageData: Data?
    /// Hash of the main photo. It may not have bytes yet (synced but not downloaded): it's kept.
    var imageHash: String?
    var servings = 4
    var prepMinutes = 0
    var cookMinutes = 0
    var ingredientsText = ""
    var stepsText = ""
    var notes = ""
    var nutrition = ""
    var collectionIDs: [UUID] = []
    var tagIDs: [UUID] = []
    /// Additional photos (already stored in `PhotoStore`, which is addressed by hash).
    var extraImageHashes: [String] = []

    init() {}

    /// New recipe inside a folder or tag.
    init(folder: UUID?, tag: UUID?) {
        collectionIDs = folder.map { [$0] } ?? []
        tagIDs = tag.map { [$0] } ?? []
    }

    init(_ r: Recipe) {
        title = r.title; summary = r.summary; sourceURL = r.sourceURL ?? ""; sourceName = r.sourceName ?? ""
        imageData = r.imageData; imageHash = r.imageHash; servings = r.servings; prepMinutes = r.prepMinutes; cookMinutes = r.cookMinutes
        ingredientsText = r.ingredientsText; stepsText = r.stepsText; notes = r.notes
        nutrition = r.nutrition; collectionIDs = r.collectionIDs; tagIDs = r.tagIDs; extraImageHashes = r.extraImageHashes
    }

    init(imported r: ImportedRecipe, imageData: Data?, extraImages: [Data] = [], folder: UUID? = nil) {
        title = r.title; summary = r.summary; sourceURL = r.sourceURL?.absoluteString ?? ""
        // Any incoming photo (downloaded, shared, from a shortcut) is stored as JPEG ≤ 1600 px (`PhotoLimits`).
        sourceName = r.sourceName ?? ""; self.imageData = imageData.flatMap(PhotoLimits.normalized)
        servings = r.servings; prepMinutes = r.prepMinutes; cookMinutes = r.cookMinutes
        ingredientsText = r.ingredientsText; stepsText = r.stepsText
        notes = r.notes; nutrition = r.nutrition
        extraImageHashes = extraImages.compactMap(PhotoLimits.normalized).map { PhotoStore.save($0) }
        collectionIDs = folder.map { [$0] } ?? []
    }

    func apply(to r: Recipe) {
        r.title = title.trimmingCharacters(in: .whitespacesAndNewlines)
        r.summary = summary.trimmingCharacters(in: .whitespacesAndNewlines)
        r.sourceURL = sourceURL.isEmpty ? nil : sourceURL
        r.sourceName = sourceName.isEmpty ? (URL(string: sourceURL)?.host?.replacingOccurrences(of: "www.", with: "")) : sourceName
        if let imageData {
            if imageData != r.imageData { r.setImage(imageData) }
        } else if r.imageHash != imageHash || r.imageData != nil {
            // Main photo without local bytes (pending download) or removed.
            r.imageData = nil
            r.imageHash = imageHash
        }
        r.servings = servings; r.prepMinutes = prepMinutes; r.cookMinutes = cookMinutes
        r.ingredientsText = ingredientsText.trimmingCharacters(in: .whitespacesAndNewlines)
        r.stepsText = stepsText.trimmingCharacters(in: .whitespacesAndNewlines)
        r.notes = notes.trimmingCharacters(in: .whitespacesAndNewlines)
        r.nutrition = nutrition.trimmingCharacters(in: .whitespacesAndNewlines)
        r.collectionIDs = collectionIDs
        r.tagIDs = tagIDs
        r.extraImageHashes = extraImageHashes
        r.touch()
    }
}

