import Foundation

/// Unsaved state of the recipe editor, saved on the device while editing (debounced) so it survives closing the
/// editor or the app being killed. One draft per recipe (`recipe-<id>`) plus one for a new recipe (`new`).
/// Photos are `PhotoStore` hashes: new photos are already on disk, so the draft keeps them too.
struct EditorDraft: Codable, Equatable {
    var title = ""
    var summary = ""
    var sourceURL = ""
    var sourceName = ""
    var servingsText = ""
    var prepMinutes = 0
    var cookMinutes = 0
    var ingredientsText = ""
    var stepsText = ""
    var notes = ""
    var nutrition = ""
    var photos: [String] = []
    var collectionIDs: [UUID] = []
    var tagIDs: [UUID] = []
    var savedAt = Date()
}

enum EditorDraftStore {
    static func key(recipe id: UUID?) -> String { id.map { "recipe-\($0.uuidString)" } ?? "new" }

    static let directory: URL = {
        let base = FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask)[0]
        let dir = base.appendingPathComponent("EditorDrafts", isDirectory: true)
        try? FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
        return dir
    }()

    private static func url(_ key: String) -> URL { directory.appendingPathComponent("\(key).json") }

    static func load(_ key: String) -> EditorDraft? {
        guard let data = try? Data(contentsOf: url(key)) else { return nil }
        return try? JSONDecoder().decode(EditorDraft.self, from: data)
    }

    static func save(_ draft: EditorDraft, key: String) {
        guard let data = try? JSONEncoder().encode(draft) else { return }
        try? data.write(to: url(key), options: .atomic)
    }

    static func clear(_ key: String) {
        try? FileManager.default.removeItem(at: url(key))
    }
}
