import AppIntents
import SwiftData

/// Recipe folder for Shortcuts.
struct FolderEntity: AppEntity {
    static var typeDisplayRepresentation = TypeDisplayRepresentation(name: "Carpeta")
    static var defaultQuery = FolderQuery()
    var id: UUID
    var name: String
    var displayRepresentation: DisplayRepresentation {
        DisplayRepresentation(title: "\(name)", image: .init(systemName: "folder"))
    }
}

struct FolderQuery: EntityStringQuery {
    @MainActor func entities(for identifiers: [UUID]) async throws -> [FolderEntity] {
        OrganizerStore.folders().filter { identifiers.contains($0.id) }.map { FolderEntity(id: $0.id, name: $0.name) }
    }
    @MainActor func entities(matching string: String) async throws -> [FolderEntity] {
        OrganizerStore.folders().filter { $0.name.localizedStandardContains(string) }.map { FolderEntity(id: $0.id, name: $0.name) }
    }
    @MainActor func suggestedEntities() async throws -> [FolderEntity] {
        OrganizerStore.folders().map { FolderEntity(id: $0.id, name: $0.name) }
    }
}

/// Recipe tag for Shortcuts.
struct TagEntity: AppEntity {
    static var typeDisplayRepresentation = TypeDisplayRepresentation(name: "Etiqueta")
    static var defaultQuery = TagQuery()
    var id: UUID
    var name: String
    var displayRepresentation: DisplayRepresentation {
        DisplayRepresentation(title: "\(name)", image: .init(systemName: "tag"))
    }
}

struct TagQuery: EntityStringQuery {
    @MainActor func entities(for identifiers: [UUID]) async throws -> [TagEntity] {
        OrganizerStore.tags().filter { identifiers.contains($0.id) }.map { TagEntity(id: $0.id, name: $0.name) }
    }
    @MainActor func entities(matching string: String) async throws -> [TagEntity] {
        OrganizerStore.tags().filter { $0.name.localizedStandardContains(string) }.map { TagEntity(id: $0.id, name: $0.name) }
    }
    @MainActor func suggestedEntities() async throws -> [TagEntity] {
        OrganizerStore.tags().map { TagEntity(id: $0.id, name: $0.name) }
    }
}

@MainActor
enum OrganizerStore {
    static func folders() -> [RecipeCollection] {
        (try? RecipeStore.context.fetch(FetchDescriptor<RecipeCollection>(
            predicate: #Predicate { !$0.trashed && !$0.offSpace }, sortBy: [SortDescriptor(\.name)]))) ?? []
    }
    static func tags() -> [Tag] {
        (try? RecipeStore.context.fetch(FetchDescriptor<Tag>(
            predicate: #Predicate { !$0.trashed && !$0.offSpace }, sortBy: [SortDescriptor(\.name)]))) ?? []
    }

    /// Folder IDs by name; creates the ones that don't exist.
    static func folderIDs(named names: [String]) -> [UUID] {
        let existing = folders()
        return names.map { $0.trimmingCharacters(in: .whitespacesAndNewlines) }.filter { !$0.isEmpty }.map { name in
            if let f = existing.first(where: { $0.name.localizedCaseInsensitiveCompare(name) == .orderedSame }) { return f.id }
            let f = RecipeCollection(name: name)
            RecipeStore.context.insert(f)
            return f.id
        }
    }

    /// Tag IDs by name; creates the ones that don't exist.
    static func tagIDs(named names: [String]) -> [UUID] {
        let existing = tags()
        return names.map { $0.trimmingCharacters(in: .whitespacesAndNewlines) }.filter { !$0.isEmpty }.map { name in
            if let t = existing.first(where: { $0.name.localizedCaseInsensitiveCompare(name) == .orderedSame }) { return t.id }
            let t = Tag(name: name)
            RecipeStore.context.insert(t)
            return t.id
        }
    }
}
