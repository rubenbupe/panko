import Foundation
import SwiftUI
import SwiftData
import PankoKit

/// «Move to…» / «Copy to…» another space of the account (docs/ARCHITECTURE.md §5.10).
enum TransferMode: Hashable {
    case move, copy
}

/// Pure logic of moving or copying recipes between spaces: which spaces they can go to, the fields a copy keeps,
/// the photos it references and how its folders and tags are resolved by name in the target space. No store or
/// network here (unit-tested in RecipeTransferTests); `RecipeTransfer` does the writing.
enum TransferPlan {
    /// The record fields a copy keeps: everything the recipe is (not its id, dates, trash state, folders or tags).
    static let copiedFields = ["title", "summary", "language", "source", "author", "yield", "prepTime", "cookTime",
                               "totalTime", "ingredients", "steps", "notes", "nutrition", "images", "video",
                               "categories", "cuisines", "rating", "isFavorite"]

    /// The spaces recipes of `from` can go to: the account's others where the user can write (owner or editor),
    /// the personal one first. None without an account or for local-only recipes.
    static func targets(from: String?, spaces: [SpaceInfo]) -> [SpaceInfo] {
        guard let from else { return [] }
        return spaces
            .filter { $0.id != from && ($0.role == "owner" || $0.role == "editor") }
            .sorted { a, b in
                if a.isPersonal != b.isPersonal { return a.isPersonal }
                return a.name.localizedStandardCompare(b.name) == .orderedAscending
            }
    }

    /// The record values of the copy of a recipe whose values are `values`: the copied fields, with the folders and
    /// tags already in the target space; on a move it keeps when it was added (`createdAt`), a copy is new.
    static func copiedValues(_ values: [String: JSONValue], collectionIDs: [UUID], tagIDs: [UUID],
                             mode: TransferMode) -> [String: JSONValue] {
        var out: [String: JSONValue] = [:]
        for k in copiedFields { if let v = values[k] { out[k] = v } }
        out["collectionIds"] = .array(collectionIDs.map { .string(idString($0)) })
        out["tagIds"] = .array(tagIDs.map { .string(idString($0)) })
        if mode == .move, let created = values["createdAt"] { out["createdAt"] = created }
        return out
    }

    /// The photos a recipe's values reference (cover and gallery `images[].hash`, step `imageHash`), once each.
    static func blobHashes(_ values: [String: JSONValue]) -> [String] {
        var out: [String] = []
        func add(_ hash: String?) {
            guard let h = hash?.lowercased(), !h.isEmpty, !out.contains(h) else { return }
            out.append(h)
        }
        for image in values["images"]?.array ?? [] { add(image["hash"]?.string) }
        for section in values["steps"]?.array ?? [] {
            for step in section["items"]?.array ?? [] { add(step["imageHash"]?.string) }
        }
        return out
    }

    /// A folder or tag name as compared across spaces: trimmed, ignoring case and accents.
    static func nameKey(_ name: String) -> String {
        TextNormalizer.fold(name.trimmingCharacters(in: .whitespacesAndNewlines))
    }

    struct Named: Equatable {
        var id: UUID
        var name: String
    }

    /// Resolves folders or tags of the source space (`wanted`) in the target one by name. `matched` maps each
    /// source id whose name already exists in `target` to that record; `missing` are the ones to create (one per
    /// name, in order).
    static func matchByName(_ wanted: [Named], target: [Named]) -> (matched: [UUID: UUID], missing: [Named]) {
        var byKey: [String: UUID] = [:]
        for t in target {
            let k = nameKey(t.name)
            if !k.isEmpty, byKey[k] == nil { byKey[k] = t.id }
        }
        var matched: [UUID: UUID] = [:]
        var missing: [Named] = []
        var missingKeys = Set<String>()
        for w in wanted {
            let k = nameKey(w.name)
            guard !k.isEmpty else { continue }
            if let hit = byKey[k] {
                matched[w.id] = hit
            } else if missingKeys.insert(k).inserted {
                missing.append(w)
            }
        }
        return (matched, missing)
    }

    /// Completes `matched` with the records created for `missing` (`created[i]` is the new id of `missing[i]`):
    /// every source id with the same name as a created one maps to it.
    static func withCreated(_ wanted: [Named], matched: [UUID: UUID], missing: [Named], created: [UUID]) -> [UUID: UUID] {
        var byKey: [String: UUID] = [:]
        for (m, id) in zip(missing, created) { byKey[nameKey(m.name)] = id }
        var out = matched
        for w in wanted where out[w.id] == nil {
            if let id = byKey[nameKey(w.name)] { out[w.id] = id }
        }
        return out
    }

    /// Source ids → target ids, in order, without the unknown ones and without repeats.
    static func remap(_ ids: [UUID], _ map: [UUID: UUID]) -> [UUID] {
        var out: [UUID] = []
        for id in ids {
            if let to = map[id], !out.contains(to) { out.append(to) }
        }
        return out
    }

    /// What to do when linking a photo to the target space fails: a photo the server doesn't have (404
    /// `not_found`) is no worse off in the copy than in the original; no permission is no permission; any other
    /// failure (offline…) is fine only if this device has the photo, because sync then uploads it to the target.
    static func linkFailureIsFatal(_ error: Error, photoOnDevice: Bool) -> Bool {
        if let e = error as? PankoAPIError {
            if e.status == 404 && e.code == "not_found" { return false }
            if e.status == 403 { return true }
        }
        return !photoOnDevice
    }

    static func idString(_ id: UUID) -> String { id.uuidString.lowercased() }

    /// A time-ordered UUID (version 7), as the other clients give new records.
    static func uuidv7(_ now: Date = Date()) -> UUID {
        var b = [UInt8](repeating: 0, count: 16)
        for i in b.indices { b[i] = UInt8.random(in: 0...255) }
        let ms = UInt64(max(0, now.timeIntervalSince1970 * 1000))
        for i in 0..<6 { b[i] = UInt8((ms >> (8 * UInt64(5 - i))) & 0xff) }
        b[6] = (b[6] & 0x0f) | 0x70
        b[8] = (b[8] & 0x3f) | 0x80
        return UUID(uuid: (b[0], b[1], b[2], b[3], b[4], b[5], b[6], b[7], b[8], b[9], b[10], b[11], b[12], b[13], b[14], b[15]))
    }
}

/// Moves or copies recipes to another space. Every space of the account is kept locally (the non-active ones
/// hidden with `offSpace`) and synced by `SyncEngine.syncAll`, so the copies are written straight into the target as
/// new records (new id, fresh HLCs) and the next sync uploads them.
@MainActor
enum RecipeTransfer {
    /// Where `recipes` (all from the active space) can go; empty hides the actions.
    static func targets(for recipes: [Recipe]) -> [SpaceInfo] {
        let account = AccountStore.shared
        guard account.isSignedIn, let from = recipes.first?.spaceID,
              recipes.allSatisfy({ $0.spaceID == from }) else { return [] }
        return TransferPlan.targets(from: from, spaces: account.spaces)
    }

    /// Writes the copies of `recipes` into `target`, with their folders and tags resolved by name (created there if
    /// missing); on a move the originals are then deleted the usual way. Photos are linked to the target on the
    /// server first, before any copy exists locally, so sync can never push a copy whose photos the target lacks.
    /// Returns the ids of the copies (same order).
    @discardableResult
    static func run(_ recipes: [Recipe], to target: SpaceInfo, mode: TransferMode, in context: ModelContext) async throws -> [UUID] {
        guard let source = recipes.first?.spaceID, source != target.id,
              recipes.allSatisfy({ $0.spaceID == source }) else { return [] }
        guard let api = AccountStore.shared.api else { throw PankoAPIError.network(URLError(.userAuthenticationRequired)) }
        let sync = SyncEngine.shared

        // 1. Photos: linked to the target before anything references them there.
        let values = recipes.map { sync.recordValues($0) }
        var hashes: [String] = []
        for v in values { for h in TransferPlan.blobHashes(v) where !hashes.contains(h) { hashes.append(h) } }
        for hash in hashes {
            do {
                try await api.linkBlob(spaceId: target.id, hash: hash, fromSpaceId: source)
            } catch {
                // Sync uploads the gallery photos it has (not step photos): only those count as "on the device".
                let onDevice = recipes.contains { r in
                    r.allImageHashes.contains(hash) && sync.localBytes(hash, recipe: r) != nil
                }
                if TransferPlan.linkFailureIsFatal(error, photoOnDevice: onDevice) { throw error }
            }
        }

        // 2. Folders and tags of the target, by name (created once if missing).
        let collectionIDs = Set(recipes.flatMap(\.collectionIDs))
        let tagIDs = Set(recipes.flatMap(\.tagIDs))
        let allCollections = (try? context.fetch(FetchDescriptor<RecipeCollection>(predicate: #Predicate { !$0.trashed }))) ?? []
        let allTags = (try? context.fetch(FetchDescriptor<Tag>(predicate: #Predicate { !$0.trashed }))) ?? []
        let targetID = target.id
        let folders = resolve(
            wanted: allCollections.filter { $0.spaceID == source && collectionIDs.contains($0.id) }.map { .init(id: $0.id, name: $0.name) },
            target: allCollections.filter { $0.spaceID == targetID }.map { .init(id: $0.id, name: $0.name) }
        ) { missing, id in
            sync.insertRecord(RecipeCollection.self, id: id, values: ["name": .string(missing.name), "sortIndex": 0],
                              spaceID: targetID, in: context)
        }
        let sourceTags = allTags.filter { $0.spaceID == source && tagIDs.contains($0.id) }
        let tags = resolve(
            wanted: sourceTags.map { .init(id: $0.id, name: $0.name) },
            target: allTags.filter { $0.spaceID == targetID }.map { .init(id: $0.id, name: $0.name) }
        ) { missing, id in
            let color = sourceTags.first { $0.id == missing.id }?.color ?? TagColor.blue.rawValue
            sync.insertRecord(Tag.self, id: id, values: ["name": .string(missing.name), "color": .string(color)],
                              spaceID: targetID, in: context)
        }

        // 3. The copies (never their cook log or plan entries).
        var ids: [UUID] = []
        for (r, v) in zip(recipes, values) {
            let id = TransferPlan.uuidv7()
            let fields = TransferPlan.copiedValues(v, collectionIDs: TransferPlan.remap(r.collectionIDs, folders),
                                                   tagIDs: TransferPlan.remap(r.tagIDs, tags), mode: mode)
            let copy = sync.insertRecord(Recipe.self, id: id, values: fields, spaceID: targetID, in: context)
            // The cover may only be on the original (not in the photo store): keep it so sync can upload it.
            if copy.imageData == nil, copy.imageHash != nil, copy.imageHash == r.imageHash { copy.imageData = r.imageData }
            ids.append(id)
        }
        try context.save()

        // 4. A move leaves the source space the usual way.
        if mode == .move { RecipeActions.delete(recipes, in: context) }
        sync.scheduleSync(delay: 0)
        return ids
    }

    private static func resolve(wanted: [TransferPlan.Named], target: [TransferPlan.Named],
                                create: (TransferPlan.Named, UUID) -> Void) -> [UUID: UUID] {
        let (matched, missing) = TransferPlan.matchByName(wanted, target: target)
        let created = missing.map { m in
            let id = TransferPlan.uuidv7()
            create(m, id)
            return id
        }
        return TransferPlan.withCreated(wanted, matched: matched, missing: missing, created: created)
    }

    /// «Moved 3 recipes to “Family book”» / «Copied…».
    static func doneMessage(_ mode: TransferMode, count: Int, space: SpaceInfo) -> String {
        switch mode {
        case .move: String(localized: "\(count) recetas movidas a «\(space.displayName)»", comment: "tras mover recetas a otro espacio")
        case .copy: String(localized: "\(count) recetas copiadas a «\(space.displayName)»", comment: "tras copiar recetas a otro espacio")
        }
    }
}

/// Picks the space to move or copy recipes to, then does it.
struct RecipeTransferSheet: View {
    let mode: TransferMode
    let recipes: [Recipe]
    var onDone: (TransferMode) -> Void = { _ in }
    @Environment(\.dismiss) private var dismiss
    @Environment(\.modelContext) private var context
    @State private var targets: [SpaceInfo] = []
    @State private var dest: String?
    @State private var busy = false
    @State private var error: String?

    var body: some View {
        NavigationStack {
            Form {
                Section {
                    ForEach(targets) { space in
                        Button { dest = space.id } label: {
                            HStack {
                                Label(space.displayName, systemImage: space.isPersonal ? "person.fill" : "person.2.fill")
                                    .foregroundStyle(.primary)
                                Spacer()
                                if dest == space.id {
                                    Image(systemName: "checkmark").fontWeight(.semibold).foregroundStyle(.tint)
                                }
                            }
                            .contentShape(Rectangle())
                        }
                        .buttonStyle(.plain)
                        .accessibilityAddTraits(dest == space.id ? .isSelected : [])
                    }
                } header: {
                    Text("Espacio")
                } footer: {
                    hint
                }
            }
            .disabled(busy)
            .navigationTitle(mode == .move ? Text("Mover a otro espacio") : Text("Copiar a otro espacio"))
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Group { Button("Cancelar") { dismiss() } }.tint(.primary) }
                ToolbarItem(placement: .confirmationAction) {
                    if busy {
                        ProgressView()
                    } else {
                        Button(mode == .move ? "Mover" : "Copiar", action: run)
                            .fontWeight(.semibold)
                            .disabled(dest == nil)
                    }
                }
            }
            .alert(error ?? "", isPresented: Binding(get: { error != nil }, set: { if !$0 { error = nil } })) {
                Button("OK", role: .cancel) {}
            }
        }
        .interactiveDismissDisabled(busy)
        .presentationDetents([.medium, .large])
        .onAppear {
            targets = RecipeTransfer.targets(for: recipes)
            if dest == nil { dest = targets.first?.id }
        }
    }

    private var hint: Text {
        let n = recipes.count
        return mode == .move
            ? Text("Las \(n) recetas pasan al espacio que elijas, con sus fotos, carpetas y etiquetas, y salen de este. Su historial de cocina y su plan se quedan aquí.")
            : Text("Se crea una copia de cada una de las \(n) recetas en el espacio que elijas, con sus fotos, carpetas y etiquetas. Las recetas siguen aquí tal cual.")
    }

    private func run() {
        guard let target = targets.first(where: { $0.id == dest }) else { return }
        busy = true
        Task {
            defer { busy = false }
            do {
                try await RecipeTransfer.run(recipes, to: target, mode: mode, in: context)
                AppRouter.shared.toast = RecipeTransfer.doneMessage(mode, count: recipes.count, space: target)
                dismiss()
                onDone(mode)
            } catch {
                self.error = error.localizedDescription
            }
        }
    }
}
