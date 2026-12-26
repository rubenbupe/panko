import Foundation
import UIKit
import SwiftData
import WidgetKit
import PankoKit

/// Local model syncable with sync (AR §4.4). The app's models still store the flat local shape (ingredient
/// and step text, minutes…; SPEC.md → Mapping to the record schemas); `fieldValues` keeps the last known record value of each field so as not to lose what
/// the local model doesn't represent and to detect which fields an edit has changed.
protocol SyncRecord: PersistentModel, Syncable {
    static var kind: RecordKind { get }
    var id: UUID { get set }
    var spaceID: String? { get set }
    var fieldClocks: String { get set }
    var fieldValues: String { get set }
    var dirtyFields: String { get set }
    var pendingSync: Bool { get set }
    var syncIssue: String? { get set }
    var offSpace: Bool { get set }
    var createdAt: Date { get set }
    /// Data in the shape of a local record (the same that `RecordCoding` exports).
    func localData() -> [String: JSONValue]
    func applyLocal(_ data: [String: JSONValue])
    static func makeEmpty() -> Self
    /// Records of `space` with fields pending upload. Concrete per model: SwiftData doesn't translate key paths of
    /// protocol requirements in a generic `#Predicate`.
    static func pendingIn(_ space: String) -> FetchDescriptor<Self>
    /// Records with any of these ids (every space).
    static func withIDs(_ ids: [UUID]) -> FetchDescriptor<Self>
    /// Records with any of these store identifiers (written per type: SwiftData can't read a predicate written on
    /// the protocol).
    static func withModelIDs(_ ids: [PersistentIdentifier]) -> FetchDescriptor<Self>
    /// Records whose `offSpace` is wrong for the active space `active` (nil: every record is visible): see
    /// `SyncEngine.isOffSpace`. Usually none, so refreshing visibility doesn't load every record.
    static func visibilityMismatch(_ active: String?) -> FetchDescriptor<Self>
}

private func localShape(_ d: [String: Any]) -> [String: JSONValue] {
    var o = JSONValue(any: d).object ?? [:]
    o.removeValue(forKey: "id")
    return o
}

extension Recipe: SyncRecord {
    static func pendingIn(_ space: String) -> FetchDescriptor<Recipe> {
        FetchDescriptor(predicate: #Predicate { $0.pendingSync && $0.spaceID == space })
    }
    static func withIDs(_ ids: [UUID]) -> FetchDescriptor<Recipe> { FetchDescriptor(predicate: #Predicate { ids.contains($0.id) }) }
    static func visibilityMismatch(_ active: String?) -> FetchDescriptor<Recipe> {
        guard let active else { return FetchDescriptor(predicate: #Predicate { $0.offSpace }) }
        let space: String? = active
        return FetchDescriptor(predicate: #Predicate { r in
            (r.offSpace && (r.spaceID == nil || r.spaceID == space)) || (!r.offSpace && r.spaceID != nil && r.spaceID != space)
        })
    }
    static var kind: RecordKind { .recipe }
    static func withModelIDs(_ ids: [PersistentIdentifier]) -> FetchDescriptor<Recipe> {
        FetchDescriptor(predicate: #Predicate { ids.contains($0.persistentModelID) })
    }
    func localData() -> [String: JSONValue] { localShape(RecordCoding.encode(self)) }
    func applyLocal(_ data: [String: JSONValue]) { RecordCoding.apply(data.mapValues(\.any), to: self) }
    static func makeEmpty() -> Recipe { Recipe() }
}

extension RecipeCollection: SyncRecord {
    static func pendingIn(_ space: String) -> FetchDescriptor<RecipeCollection> {
        FetchDescriptor(predicate: #Predicate { $0.pendingSync && $0.spaceID == space })
    }
    static func withIDs(_ ids: [UUID]) -> FetchDescriptor<RecipeCollection> { FetchDescriptor(predicate: #Predicate { ids.contains($0.id) }) }
    static func visibilityMismatch(_ active: String?) -> FetchDescriptor<RecipeCollection> {
        guard let active else { return FetchDescriptor(predicate: #Predicate { $0.offSpace }) }
        let space: String? = active
        return FetchDescriptor(predicate: #Predicate { r in
            (r.offSpace && (r.spaceID == nil || r.spaceID == space)) || (!r.offSpace && r.spaceID != nil && r.spaceID != space)
        })
    }
    static var kind: RecordKind { .collection }
    static func withModelIDs(_ ids: [PersistentIdentifier]) -> FetchDescriptor<RecipeCollection> {
        FetchDescriptor(predicate: #Predicate { ids.contains($0.persistentModelID) })
    }
    func localData() -> [String: JSONValue] { localShape(RecordCoding.encode(self)) }
    func applyLocal(_ data: [String: JSONValue]) { RecordCoding.apply(data.mapValues(\.any), to: self) }
    static func makeEmpty() -> RecipeCollection { RecipeCollection(name: "") }
}

extension Tag: SyncRecord {
    static func pendingIn(_ space: String) -> FetchDescriptor<Tag> {
        FetchDescriptor(predicate: #Predicate { $0.pendingSync && $0.spaceID == space })
    }
    static func withIDs(_ ids: [UUID]) -> FetchDescriptor<Tag> { FetchDescriptor(predicate: #Predicate { ids.contains($0.id) }) }
    static func visibilityMismatch(_ active: String?) -> FetchDescriptor<Tag> {
        guard let active else { return FetchDescriptor(predicate: #Predicate { $0.offSpace }) }
        let space: String? = active
        return FetchDescriptor(predicate: #Predicate { r in
            (r.offSpace && (r.spaceID == nil || r.spaceID == space)) || (!r.offSpace && r.spaceID != nil && r.spaceID != space)
        })
    }
    static var kind: RecordKind { .tag }
    static func withModelIDs(_ ids: [PersistentIdentifier]) -> FetchDescriptor<Tag> {
        FetchDescriptor(predicate: #Predicate { ids.contains($0.persistentModelID) })
    }
    func localData() -> [String: JSONValue] { localShape(RecordCoding.encode(self)) }
    func applyLocal(_ data: [String: JSONValue]) { RecordCoding.apply(data.mapValues(\.any), to: self) }
    static func makeEmpty() -> Tag { Tag(name: "") }
}

extension MealPlanEntry: SyncRecord {
    static func pendingIn(_ space: String) -> FetchDescriptor<MealPlanEntry> {
        FetchDescriptor(predicate: #Predicate { $0.pendingSync && $0.spaceID == space })
    }
    static func withIDs(_ ids: [UUID]) -> FetchDescriptor<MealPlanEntry> { FetchDescriptor(predicate: #Predicate { ids.contains($0.id) }) }
    static func visibilityMismatch(_ active: String?) -> FetchDescriptor<MealPlanEntry> {
        guard let active else { return FetchDescriptor(predicate: #Predicate { $0.offSpace }) }
        let space: String? = active
        return FetchDescriptor(predicate: #Predicate { r in
            (r.offSpace && (r.spaceID == nil || r.spaceID == space)) || (!r.offSpace && r.spaceID != nil && r.spaceID != space)
        })
    }
    static var kind: RecordKind { .mealPlanEntry }
    static func withModelIDs(_ ids: [PersistentIdentifier]) -> FetchDescriptor<MealPlanEntry> {
        FetchDescriptor(predicate: #Predicate { ids.contains($0.persistentModelID) })
    }
    func localData() -> [String: JSONValue] { localShape(RecordCoding.encode(self)) }
    func applyLocal(_ data: [String: JSONValue]) { RecordCoding.apply(data.mapValues(\.any), to: self) }
    static func makeEmpty() -> MealPlanEntry { MealPlanEntry(day: "", meal: nil, title: "", servings: 0, recipeID: nil) }
}

extension MealSection: SyncRecord {
    static func pendingIn(_ space: String) -> FetchDescriptor<MealSection> {
        FetchDescriptor(predicate: #Predicate { $0.pendingSync && $0.spaceID == space })
    }
    static func withIDs(_ ids: [UUID]) -> FetchDescriptor<MealSection> { FetchDescriptor(predicate: #Predicate { ids.contains($0.id) }) }
    static func visibilityMismatch(_ active: String?) -> FetchDescriptor<MealSection> {
        guard let active else { return FetchDescriptor(predicate: #Predicate { $0.offSpace }) }
        let space: String? = active
        return FetchDescriptor(predicate: #Predicate { r in
            (r.offSpace && (r.spaceID == nil || r.spaceID == space)) || (!r.offSpace && r.spaceID != nil && r.spaceID != space)
        })
    }
    static var kind: RecordKind { .mealSection }
    static func withModelIDs(_ ids: [PersistentIdentifier]) -> FetchDescriptor<MealSection> {
        FetchDescriptor(predicate: #Predicate { ids.contains($0.persistentModelID) })
    }
    func localData() -> [String: JSONValue] { localShape(RecordCoding.encode(self)) }
    func applyLocal(_ data: [String: JSONValue]) { RecordCoding.apply(data.mapValues(\.any), to: self) }
    static func makeEmpty() -> MealSection { MealSection(id: UUID(), title: nil, sortIndex: 0) }
}

extension ShoppingItem: SyncRecord {
    static func pendingIn(_ space: String) -> FetchDescriptor<ShoppingItem> {
        FetchDescriptor(predicate: #Predicate { $0.pendingSync && $0.spaceID == space })
    }
    static func withIDs(_ ids: [UUID]) -> FetchDescriptor<ShoppingItem> { FetchDescriptor(predicate: #Predicate { ids.contains($0.id) }) }
    static func visibilityMismatch(_ active: String?) -> FetchDescriptor<ShoppingItem> {
        guard let active else { return FetchDescriptor(predicate: #Predicate { $0.offSpace }) }
        let space: String? = active
        return FetchDescriptor(predicate: #Predicate { r in
            (r.offSpace && (r.spaceID == nil || r.spaceID == space)) || (!r.offSpace && r.spaceID != nil && r.spaceID != space)
        })
    }
    static var kind: RecordKind { .shoppingItem }
    static func withModelIDs(_ ids: [PersistentIdentifier]) -> FetchDescriptor<ShoppingItem> {
        FetchDescriptor(predicate: #Predicate { ids.contains($0.persistentModelID) })
    }
    func localData() -> [String: JSONValue] { localShape(RecordCoding.encode(self)) }
    func applyLocal(_ data: [String: JSONValue]) { RecordCoding.apply(data.mapValues(\.any), to: self) }
    static func makeEmpty() -> ShoppingItem { ShoppingItem(name: "", quantity: nil, unit: nil, category: "other") }
}

extension Feed: SyncRecord {
    static func pendingIn(_ space: String) -> FetchDescriptor<Feed> {
        FetchDescriptor(predicate: #Predicate { $0.pendingSync && $0.spaceID == space })
    }
    static func withIDs(_ ids: [UUID]) -> FetchDescriptor<Feed> { FetchDescriptor(predicate: #Predicate { ids.contains($0.id) }) }
    static func visibilityMismatch(_ active: String?) -> FetchDescriptor<Feed> {
        guard let active else { return FetchDescriptor(predicate: #Predicate { $0.offSpace }) }
        let space: String? = active
        return FetchDescriptor(predicate: #Predicate { r in
            (r.offSpace && (r.spaceID == nil || r.spaceID == space)) || (!r.offSpace && r.spaceID != nil && r.spaceID != space)
        })
    }
    static var kind: RecordKind { .feed }
    static func withModelIDs(_ ids: [PersistentIdentifier]) -> FetchDescriptor<Feed> {
        FetchDescriptor(predicate: #Predicate { ids.contains($0.persistentModelID) })
    }
    func localData() -> [String: JSONValue] { localShape(RecordCoding.encode(self)) }
    func applyLocal(_ data: [String: JSONValue]) { RecordCoding.apply(data.mapValues(\.any), to: self) }
    static func makeEmpty() -> Feed { Feed(url: "", title: "") }
}

extension FeedItemState: SyncRecord {
    static func pendingIn(_ space: String) -> FetchDescriptor<FeedItemState> {
        FetchDescriptor(predicate: #Predicate { $0.pendingSync && $0.spaceID == space })
    }
    static func withIDs(_ ids: [UUID]) -> FetchDescriptor<FeedItemState> { FetchDescriptor(predicate: #Predicate { ids.contains($0.id) }) }
    static func visibilityMismatch(_ active: String?) -> FetchDescriptor<FeedItemState> {
        guard let active else { return FetchDescriptor(predicate: #Predicate { $0.offSpace }) }
        let space: String? = active
        return FetchDescriptor(predicate: #Predicate { r in
            (r.offSpace && (r.spaceID == nil || r.spaceID == space)) || (!r.offSpace && r.spaceID != nil && r.spaceID != space)
        })
    }
    static var kind: RecordKind { .feedItemState }
    static func withModelIDs(_ ids: [PersistentIdentifier]) -> FetchDescriptor<FeedItemState> {
        FetchDescriptor(predicate: #Predicate { ids.contains($0.persistentModelID) })
    }
    func localData() -> [String: JSONValue] {
        ["itemId": .string(itemID.lowercased()), "read": .bool(read), "saved": .bool(saved), "hidden": .bool(hidden),
         "createdAt": .number(Double(RecordCoding.ms(createdAt)))]
    }
    func applyLocal(_ data: [String: JSONValue]) {
        if let v = data["itemId"]?.string { itemID = v.lowercased() }
        read = data["read"]?.bool == true
        saved = data["saved"]?.bool == true
        hidden = data["hidden"]?.bool == true
        if let n = data["createdAt"]?.number { createdAt = Date(timeIntervalSince1970: n / 1000) }
    }
    static func makeEmpty() -> FeedItemState { FeedItemState(itemID: "") }
}

extension CookLog: SyncRecord {
    static func pendingIn(_ space: String) -> FetchDescriptor<CookLog> {
        FetchDescriptor(predicate: #Predicate { $0.pendingSync && $0.spaceID == space })
    }
    static func withIDs(_ ids: [UUID]) -> FetchDescriptor<CookLog> { FetchDescriptor(predicate: #Predicate { ids.contains($0.id) }) }
    static func visibilityMismatch(_ active: String?) -> FetchDescriptor<CookLog> {
        guard let active else { return FetchDescriptor(predicate: #Predicate { $0.offSpace }) }
        let space: String? = active
        return FetchDescriptor(predicate: #Predicate { r in
            (r.offSpace && (r.spaceID == nil || r.spaceID == space)) || (!r.offSpace && r.spaceID != nil && r.spaceID != space)
        })
    }
    static var kind: RecordKind { .cookLog }
    static func withModelIDs(_ ids: [PersistentIdentifier]) -> FetchDescriptor<CookLog> {
        FetchDescriptor(predicate: #Predicate { ids.contains($0.persistentModelID) })
    }
    func localData() -> [String: JSONValue] { localShape(RecordCoding.encode(self)) }
    func applyLocal(_ data: [String: JSONValue]) { RecordCoding.apply(data.mapValues(\.any), to: self) }
    static func makeEmpty() -> CookLog { CookLog(recipeID: nil) }
}

/// Sync (AR §5): per-field HLC, per-field LWW merge, `POST /v1/spaces/{id}/sync` per space.
@MainActor
@Observable
final class SyncEngine {
    static let shared = SyncEngine()

    enum Status: Equatable {
        case idle, syncing, offline, failed(String)
    }

    private(set) var status: Status = .idle
    private(set) var lastSyncAt: Date?
    private(set) var issues: [String] = []
    private(set) var pendingCount = 0

    nonisolated static let types: [any SyncRecord.Type] = [Recipe.self, RecipeCollection.self, Tag.self, MealPlanEntry.self,
                                               ShoppingItem.self, Feed.self, FeedItemState.self, CookLog.self,
                                               MealSection.self]

    private struct SpaceState: Codable { var cursor: Int = 0; var epoch: String? }
    private struct RecState { var values: [String: JSONValue]; var clocks: [String: String]; var dirty: Set<String> }

    private let defaults: UserDefaults
    private var container: ModelContainer?
    private var clock: Hlc
    private var clockOffsetMs: Int64
    private var states: [String: SpaceState]
    private var valueCache: [UUID: CachedValues] = [:]
    /// Parsed `fieldValues` of a record and, once needed, the flat local shape they map to (what stamping compares
    /// the model against): both are reused until `fieldValues` changes.
    private struct CachedValues { var raw: String; var values: [String: JSONValue]; var base: [String: JSONValue]? }
    /// Bumped when local data of a space goes away under a running sync (sign-out, space removed): an apply that
    /// yields between chunks stops instead of writing records back.
    private var generation = 0
    /// A save happened while a sync was running: stamp once it ends (the sync stamps what it touches itself).
    private var stampAfterSync = false
    /// Spaces whose extra photos were all in the photo store after the last check (`downloadBlobs`).
    private var extrasComplete: Set<String> = []
    /// Tests: runs during each pause of `applyPage` (to edit records while a page is half applied).
    @ObservationIgnored var applyPauseHook: (() -> Void)?
    /// Blobs we already know are on the server (`spaceId|hash`).
    private var uploaded: Set<String> = []
    private var stampTask: Task<Void, Never>?
    private var syncTask: Task<Void, Never>?
    private var running = false
    private var rerun = false
    /// Recipe id (lowercase) → revision id it was restored from, sent with the next push of that record.
    private var restoredFrom: [String: String]

    // The `sync2.*` UserDefaults keys are stored names from an earlier build: kept as they are so existing installs
    // keep their clock, cursors and pending state.
    /// `defaults`: where the clock, cursors and pending state live (the tests pass their own suite).
    init(defaults: UserDefaults = .standard) {
        self.defaults = defaults
        let node: String
        if let n = defaults.string(forKey: "sync2.node"), n.count == 16 { node = n } else {
            node = Hlc.randomNode()
            defaults.set(node, forKey: "sync2.node")
        }
        if let data = defaults.data(forKey: "sync2.clock"), var c = try? JSONDecoder().decode(Hlc.self, from: data) {
            c.node = node
            clock = c
        } else {
            clock = Hlc(node: node)
        }
        clockOffsetMs = Int64(defaults.integer(forKey: "sync2.offset"))
        var loaded = (defaults.data(forKey: "sync2.spaces").flatMap { try? JSONDecoder().decode([String: SpaceState].self, from: $0) }) ?? [:]
        // Cook log records used to be skipped on pull: pull every space from the start once to get them.
        if !defaults.bool(forKey: "sync2.cookLogBackfill") {
            for key in loaded.keys { loaded[key]?.cursor = 0 }
            defaults.set(try? JSONEncoder().encode(loaded), forKey: "sync2.spaces")
            defaults.set(true, forKey: "sync2.cookLogBackfill")
        }
        states = loaded
        lastSyncAt = defaults.object(forKey: "sync2.lastAt") as? Date
        restoredFrom = (defaults.dictionary(forKey: "sync2.restoredFrom") as? [String: String]) ?? [:]
    }

    private func persistRestoredFrom() { defaults.set(restoredFrom, forKey: "sync2.restoredFrom") }

    // MARK: Restoring a revision (record history)

    /// Applies a past version of a recipe (`fields` of `GET …/revisions/{id}`) as a new local edit: the record values
    /// replace the known ones (keeping what the local model doesn't represent), the changed fields get a new HLC
    /// and the next push carries `restoredFrom`.
    enum RestoreResult { case restored, unchanged, failed }

    @discardableResult
    func restore(_ recipe: Recipe, fields: [String: JSONValue], revisionID: String) -> RestoreResult {
        guard container != nil else { return .failed }
        stampAll()
        var st = state(recipe)
        // Fields that never travel in a revision (view state, bookkeeping, tombstone).
        let skip: Set<String> = ["deleted", "isFavorite", "createdAt"]
        let t = clock.now(nowMs())
        var changed: [String] = []
        for (k, v) in fields where !skip.contains(k) && !RecordKind.recipe.serverFields.contains(k) {
            if st.values[k]?.canon == v.canon { continue }
            st.values[k] = v
            st.clocks[k] = t
            st.dirty.insert(k)
            changed.append(k)
        }
        // Same content as now: nothing to restore (no edit is made).
        if changed.isEmpty && !recipe.trashed { return .unchanged }
        if recipe.trashed {
            st.values["deleted"] = .bool(false)
            st.clocks["deleted"] = t
            st.dirty.insert("deleted")
        }
        recipe.syncIssue = nil
        write(st, to: recipe)
        let oldHash = recipe.imageHash
        recipe.applyLocal(RecordFormat.localData(.recipe, values: st.values))
        recipe.trashed = false
        recipe.updatedAt = Date()
        fixMainImage(recipe, oldHash: oldHash)
        restoredFrom[Self.idString(recipe.id)] = revisionID.lowercased()
        persistRestoredFrom()
        persistClock()
        try? context.save()
        updateCounts()
        scheduleSync(delay: 0)
        return .restored
    }

    var nodeID: String { clock.node }

    /// Local recipes (without a space) have already been uploaded to the current account (AR §5.9).
    var adoptedLocal: Bool {
        get { defaults.bool(forKey: "sync2.adopted") }
        set { defaults.set(newValue, forKey: "sync2.adopted") }
    }

    private var context: ModelContext { container!.mainContext }
    private var account: AccountStore { .shared }

    // MARK: Startup

    func attach(_ container: ModelContainer, observeSaves: Bool = true) {
        self.container = container
        guard observeSaves else {
            stampAll()
            activeSpaceChanged()
            return
        }
        activeSpaceChanged()
        updateCounts()
        NotificationCenter.default.addObserver(forName: ModelContext.didSave, object: nil, queue: .main) { [weak self] _ in
            Task { @MainActor in self?.scheduleStamp() }
        }
        // Edits saved but not stamped in an earlier run are stamped after launch, in slices (a walk over every
        // record held the first frame). Signed in, the launch sync does it: it stamps before collecting the upload.
        if !account.isSignedIn { scheduleStamp() }
    }

    private func scheduleStamp() {
        stampTask?.cancel()
        stampTask = Task {
            try? await Task.sleep(for: .milliseconds(400))
            guard !Task.isCancelled else { return }
            // The running sync stamps the records it applies; the rest waits until it ends (`syncAll`).
            if running { stampAfterSync = true; return }
            if await stampAllYielding() > 0 { scheduleSync() }
        }
    }

    // MARK: Clock

    private func rawNowMs() -> Int64 { Int64((Date().timeIntervalSince1970 * 1000).rounded()) }
    private func nowMs() -> Int64 { rawNowMs() + clockOffsetMs }
    private func persistClock() { defaults.set(try? JSONEncoder().encode(clock), forKey: "sync2.clock") }
    private func persistStates() { defaults.set(try? JSONEncoder().encode(states), forKey: "sync2.spaces") }
    private static func ms(_ d: Date) -> Int64 { Int64((d.timeIntervalSince1970 * 1000).rounded()) }

    // MARK: Per-record state

    private func values<T: SyncRecord>(_ r: T) -> [String: JSONValue] {
        let raw = r.fieldValues
        if let c = valueCache[r.id], c.raw == raw { return c.values }
        let values = JSONValue.parse(raw)?.object ?? [:]
        valueCache[r.id] = CachedValues(raw: raw, values: values)
        return values
    }

    /// `RecordFormat.localData` of the record's known values (`values(r)`), cached with them.
    private func baseLocal<T: SyncRecord>(_ r: T, _ values: [String: JSONValue]) -> [String: JSONValue] {
        if let c = valueCache[r.id], c.raw == r.fieldValues, let base = c.base { return base }
        let base = RecordFormat.localData(T.kind, values: values)
        valueCache[r.id]?.base = base
        return base
    }

    private func state<T: SyncRecord>(_ r: T) -> RecState {
        let values = values(r)
        let clocks = (JSONValue.parse(r.fieldClocks)?.object ?? [:]).compactMapValues(\.string)
        let dirty = Set((JSONValue.parse(r.dirtyFields)?.array ?? []).compactMap(\.string))
        return RecState(values: values, clocks: clocks, dirty: dirty)
    }

    private func write<T: SyncRecord>(_ s: RecState, to r: T) {
        let raw = JSONValue.object(s.values).canon
        if r.fieldValues != raw { r.fieldValues = raw }
        if valueCache[r.id]?.raw != raw { valueCache[r.id] = CachedValues(raw: raw, values: s.values) }
        let clocks = JSONValue.object(s.clocks.mapValues(JSONValue.string)).canon
        if r.fieldClocks != clocks { r.fieldClocks = clocks }
        let dirty = JSONValue.array(s.dirty.sorted().map(JSONValue.string)).canon
        if r.dirtyFields != dirty { r.dirtyFields = dirty }
        if r.pendingSync != !s.dirty.isEmpty { r.pendingSync = !s.dirty.isEmpty }
    }

    private func currentValues<T: SyncRecord>(_ r: T, _ data: [String: JSONValue]) -> [String: JSONValue] {
        var v = RecordFormat.wireValues(T.kind, data: data, updatedAt: Self.ms(r.updatedAt), deleted: r.trashed)
        for k in T.kind.serverFields { v.removeValue(forKey: k) }
        return v
    }

    // MARK: Stamping local edits (AR §5.2: one HLC per edit for the fields that change)

    /// Walks all records, detects fields edited since the last known state and gives them a new HLC.
    @discardableResult
    func stampAll() -> Int {
        guard container != nil else { return 0 }
        let pt = nowMs()
        let assign = assignTarget
        var changed = 0
        SyncTrace.measure("stampAll") { for type in Self.types { changed += stamp(type, pt: pt, assign: assign) } }
        if changed > 0 {
            persistClock()
            SyncTrace.measure("save") { try? context.save() }
        }
        updateCounts()
        return changed
    }

    /// `stampAll` in slices of `stampSlice` records with a pause for the UI between them. Each record is stamped in one
    /// go, so an edit made during a pause is either seen later in this pass or by the next one.
    @discardableResult
    func stampAllYielding() async -> Int {
        guard container != nil else { return 0 }
        var changed = 0
        for type in Self.types { changed += await stampYielding(type) }
        if changed > 0 {
            persistClock()
            SyncTrace.measure("save") { try? context.save() }
        }
        updateCounts()
        return changed
    }

    /// Small enough that a slice stays well under a frame budget on a phone with a cold value cache (the first pass
    /// after launch parses every record's known values).
    static let stampSlice = 40

    /// Compare saved records in private contexts. Only IDs cross contexts, and stampRecord
    /// always checks the live model again before changing its clocks or pending fields.
    /// Read in short pieces by id (`StoreScan`): one fetch of every record held the shared store for tens of ms on a
    /// large book, and any main-thread read in that time waited. A record saved after the ids are listed is left to
    /// the stamp pass that its save schedules, as a record saved after the single fetch was before.
    nonisolated static func stampCandidates<T: SyncRecord>(
        _ type: T.Type, container: ModelContainer, assignLocal: Bool, chunk: Int = StoreScan.chunk
    ) throws -> [UUID] {
        try StoreTrace.span("stampCandidates") {
            var ids: [UUID] = []
            try StoreScan.forEach(type, container: container, chunk: chunk) { records in
                for record in records {
                    if assignLocal && record.spaceID == nil {
                        ids.append(record.id)
                        continue
                    }
                    let known = JSONValue.parse(record.fieldValues)?.object ?? [:]
                    if known.isEmpty || record.trashed != (known["deleted"]?.bool ?? false)
                        || !quickEqual(record.localData(), RecordFormat.localData(T.kind, values: known)) {
                        ids.append(record.id)
                    }
                }
            }
            return ids
        }
    }

    private func stampYielding<T: SyncRecord>(_ type: T.Type) async -> Int {
        guard let container else { return 0 }
        let assignLocal = type == FeedItemState.self
            ? account.isSignedIn && account.personalSpaceID != nil
            : assignTarget != nil
        let candidates = await Task.detached(priority: .utility) {
            try? Self.stampCandidates(type, container: container, assignLocal: assignLocal)
        }.value
        // A private context cannot see edits that are still in the editor's context.
        // Fall back to the original scan if the background read failed.
        var records: [T]
        if let candidates {
            records = (context.insertedModelsArray + context.changedModelsArray).compactMap { $0 as? T }
            for start in stride(from: 0, to: candidates.count, by: Self.stampSlice) {
                if start > 0 { await Self.breathe() }
                let ids = Array(candidates[start...].prefix(Self.stampSlice))
                records += SyncTrace.measure("stampFetch") { (try? context.fetch(T.withIDs(ids))) ?? [] }
            }
        } else {
            records = (try? context.fetch(FetchDescriptor<T>())) ?? []
        }
        var n = 0
        for start in stride(from: 0, to: records.count, by: Self.stampSlice) {
            if start > 0 { await Self.breathe() }
            SyncTrace.measure("stampAll") {
                let pt = nowMs()
                let assign = assignTarget
                for r in records[start...].prefix(Self.stampSlice) where Self.isAlive(r) && stampRecord(r, pt: pt, assign: assign) { n += 1 }
            }
        }
        return n
    }

    /// Lets the run loop handle input and drawing between slices of sync work on the main actor (a plain
    /// `Task.yield()` can resume before the run loop turns).
    static func breathe() async { try? await Task.sleep(for: .milliseconds(1)) }

    /// Not deleted from its context (a record fetched before a pause may be gone after it).
    private static func isAlive(_ r: some PersistentModel) -> Bool { !r.isDeleted && r.modelContext != nil }

    /// Space that local records without one move to (nil = they stay local).
    private var assignTarget: String? {
        guard account.isSignedIn, adoptedLocal else { return nil }
        if let active = account.activeSpace, active.canWrite { return active.id }
        return account.personalSpaceID
    }

    private func stamp<T: SyncRecord>(_ type: T.Type, pt: Int64, assign: String?) -> Int {
        let all = (try? context.fetch(FetchDescriptor<T>())) ?? []
        var n = 0
        for r in all where stampRecord(r, pt: pt, assign: assign) { n += 1 }
        return n
    }

    @discardableResult
    private func stampRecord<T: SyncRecord>(_ r: T, pt: Int64, assign: String?) -> Bool {
        var touched = false
        // feedItemState always lives in the personal space (AR §4.1).
        let target = r is FeedItemState ? (account.isSignedIn ? account.personalSpaceID : nil) : assign
        if r.spaceID == nil, let target {
            r.spaceID = target
            touched = true
        }
        let known = values(r)
        let curLocal = r.localData()
        if known.isEmpty {
            var st = state(r)
            let cur = currentValues(r, curLocal)
            let t = clock.now(pt)
            st.values = cur
            st.clocks = cur.mapValues { _ in t }
            st.dirty = Set(cur.keys)
            write(st, to: r)
            return true
        }
        let deleted = known["deleted"]?.bool ?? false
        let baseLocal = baseLocal(r, known)
        if r.trashed == deleted, Self.quickEqual(curLocal, baseLocal) { return touched }
        var st = state(r)
        let cur = currentValues(r, curLocal)
        let base = RecordFormat.wireValues(T.kind, data: baseLocal, updatedAt: 0, deleted: deleted)
        let changed = cur.keys.filter { base[$0]?.canon != cur[$0]?.canon }.sorted()
        guard !changed.isEmpty else { return touched }
        let t = clock.now(pt)
        for k in changed {
            st.values[k] = preserve(k, new: cur[k]!, previous: st.values[k], local: curLocal)
            st.clocks[k] = t
            st.dirty.insert(k)
        }
        r.syncIssue = nil
        write(st, to: r)
        return true
    }

    /// Cheap comparison against the flat local shape (only the local model's keys), normalizing text.
    nonisolated private static func quickEqual(_ cur: [String: JSONValue], _ base: [String: JSONValue]) -> Bool {
        for (k, v) in cur {
            let b = base[k] ?? .null
            if v == b { continue }
            switch k {
            case "ingredientsText", "stepsText":
                if normalizedLines(v.string) != normalizedLines(b.string) { return false }
            case "nutrition":
                if RecordFormat.nutritionFromText(v.string) != RecordFormat.nutritionFromText(b.string) { return false }
            case "meal", "sourceUrl", "sourceName", "unit", "recipeTitle":
                if (v.string ?? "") != (b.string ?? "") { return false }
            case "title", "name":
                if (v.string ?? "").trimmingCharacters(in: .whitespacesAndNewlines) != (b.string ?? "").trimmingCharacters(in: .whitespacesAndNewlines) { return false }
            default:
                if v.canon != b.canon { return false }
            }
        }
        return true
    }

    nonisolated private static func normalizedLines(_ text: String?) -> [String] {
        Sections.splitLines(text ?? "").compactMap { raw in
            let line = raw.trimmingCharacters(in: .whitespacesAndNewlines)
            if line.isEmpty { return nil }
            if IngredientParser.isSection(line) {
                let t = IngredientParser.sectionTitle(line)
                return t.isEmpty ? nil : t + ":"
            }
            return line
        }
    }

    /// Keeps the structured parts of the previous value (AR §4.2 rule 1; images by hash with their url/alt).
    private func preserve(_ key: String, new: JSONValue, previous: JSONValue?, local: [String: JSONValue]) -> JSONValue {
        switch key {
        case "ingredients", "steps":
            let lines = Sections.splitLines(local[key == "ingredients" ? "ingredientsText" : "stepsText"]?.string ?? "")
            return .array(Sections.mergeEdited(lines, kind: key == "ingredients" ? .ingredients : .steps, previous: previous?.array ?? []))
        case "images":
            let old = previous?.array ?? []
            return .array((new.array ?? []).map { item in
                old.first { $0["hash"] == item["hash"] } ?? item
            })
        case "recipes", "recipeId":
            // Shopping rows from before `recipes`/`recipeID` existed don't hold them: keep the stored value.
            return local[key] == nil ? (previous ?? new) : new
        default:
            return new
        }
    }

    // MARK: Triggers (AR §5.8: 2 s debounce)

    func scheduleSync(delay: Double = 2) {
        guard account.isSignedIn else { return }
        // Only the wait is cancelled; a running sync is never interrupted (it repeats when done).
        syncTask?.cancel()
        syncTask = Task {
            if delay > 0 { try? await Task.sleep(for: .seconds(delay)) }
            guard !Task.isCancelled else { return }
            Task { await self.syncAll() }
        }
    }

    func syncAll() async {
        guard container != nil, account.isSignedIn, let api = account.api else { return }
        if running { rerun = true; return }
        running = true
        status = .syncing
        defer {
            running = false
            if stampAfterSync {
                stampAfterSync = false
                scheduleStamp()
            }
        }
        await account.refreshSpaces()
        guard account.isSignedIn else { status = .idle; return }
        var ordered = account.spaces
        if let active = account.activeSpace?.id, let i = ordered.firstIndex(where: { $0.id == active }) {
            ordered.insert(ordered.remove(at: i), at: 0)
        }
        var failure: Error?
        for space in ordered {
            do { try await syncSpace(space, api: api) } catch is CancellationError {
                break // signed out or the space went away mid-sync (`applyPage`)
            } catch {
                failure = error
                if let e = error as? PankoAPIError, e.status == 401 { break }
            }
        }
        updateCounts()
        if let failure {
            let e = failure as? PankoAPIError
            status = e?.isNetwork == true ? .offline : .failed(failure.localizedDescription)
        } else {
            status = .idle
            lastSyncAt = Date()
            defaults.set(lastSyncAt, forKey: "sync2.lastAt")
        }
        CutoutService.shared.kick()
        if rerun {
            rerun = false
            scheduleSync(delay: 0.3)
        }
    }

    /// Syncs a space if the server has new changes (SSE `hello`/`space` events).
    func remoteAdvanced(spaceID: String, seq: Int, epoch: String?) {
        let st = states[spaceID]
        if st == nil || seq > (st?.cursor ?? 0) || (epoch != nil && st?.epoch != nil && st?.epoch != epoch) {
            scheduleSync(delay: 0.3)
        }
    }

    // MARK: A single space (AR §5.8)

    func syncSpace(_ space: SpaceInfo, api: PankoAPI) async throws {
        var st = states[space.id] ?? SpaceState()
        var pushAllowed = space.canWrite
        var reconcile = false
        var received = Set<String>()
        var changedAny = false
        let generation = self.generation
        #if DEBUG
        SyncTrace.reset()
        let started = Date()
        defer { NSLog("[Sync] \(space.name) in \(Int(Date().timeIntervalSince(started) * 1000)) ms; main thread: \(SyncTrace.summary)") }
        #endif

        for _ in 0..<50 {
            await stampAllYielding()
            let dirty = pushAllowed ? await collectDirtyOffMain(space.id) : []
            guard generation == self.generation else { throw CancellationError() }
            // If any photo has been downscaled (422 photo_too_large), its hash has changed: re-stamp before sending.
            if await uploadBlobs(dirty.compactMap { $0 as? Recipe }, space: space.id, api: api) { stampAll() }

            var changes: [JSONValue] = []
            var sent: [(key: String, field: String, hlc: String)] = []
            SyncTrace.measure("encodePush") {
                for r in dirty where Self.isAlive(r) {
                    let s = state(r)
                    var fields: [String: JSONValue] = [:]
                    for f in s.dirty {
                        guard let v = s.values[f], let t = s.clocks[f] else { continue }
                        fields[f] = ["v": v, "t": .string(t)]
                        sent.append((Self.key(type(of: r).kind.rawValue, r.id), f, t))
                    }
                    if fields.isEmpty { continue }
                    var change: [String: JSONValue] = ["type": .string(type(of: r).kind.rawValue), "id": .string(Self.idString(r.id)),
                                                       "fields": .object(fields)]
                    // Edit that restores a revision of the history: the server links the new revision to it.
                    if let from = restoredFrom[Self.idString(r.id)] { change["restoredFrom"] = .string(from) }
                    changes.append(.object(change))
                }
            }
            let body: JSONValue = ["cursor": .from(st.cursor), "epoch": .from(st.epoch), "limit": 500, "changes": .array(changes)]
            let t0 = rawNowMs()
            let resp: JSONValue
            do {
                resp = try await api.sync(spaceId: space.id, body: body)
            } catch let e as PankoAPIError {
                switch (e.status, e.code) {
                case (409, _):
                    // epoch_mismatch / cursor_ahead → "upload everything" resync.
                    NSLog("[Sync] \(e.code) in \(space.name): upload everything")
                    markAllDirty(space.id)
                    st = SpaceState()
                    states[space.id] = st
                    continue
                case (410, _):
                    // cursor_expired → "reconcile" resync.
                    NSLog("[Sync] cursor_expired in \(space.name): reconcile")
                    reconcile = true
                    received = []
                    st = SpaceState()
                    continue
                case (403, _) where pushAllowed:
                    pushAllowed = false
                    await account.refreshSpaces(force: true)
                    continue
                case (404, _):
                    removeLocalData(spaceID: space.id)
                    await account.refreshSpaces(force: true)
                    return
                case (401, _):
                    account.handle(e)
                    throw e
                default:
                    throw e
                }
            }
            let t1 = rawNowMs()
            let serverTime = Int64(resp["serverTime"]?.number ?? 0)
            if serverTime > 0 {
                let measured = serverTime - (t0 + t1) / 2
                clockOffsetMs = abs(measured) > 30_000 ? measured : 0
                defaults.set(Int(clockOffsetMs), forKey: "sync2.offset")
            }

            let page = try await applyPage(resp, space: space.id, changes: changes, sent: sent, received: &received,
                                           generation: generation)
            if page.changed { changedAny = true }
            // The cursor only moves once the whole page is applied: if the app stops halfway, the page comes again
            // (applying it twice changes nothing).
            st.cursor = resp["cursor"]?.int ?? st.cursor
            st.epoch = resp["epoch"]?.string ?? st.epoch
            states[space.id] = st
            persistStates()
            persistClock()
            SyncTrace.measure("save") { try? context.save() }

            if resp["hasMore"]?.bool != true, !page.skew, await collectDirtyOffMain(space.id).isEmpty { break }
            if !pushAllowed && resp["hasMore"]?.bool != true { break }
        }

        if reconcile {
            // Purged tombstones: delete local non-dirty records the server no longer has.
            for type in Self.types { purge(type, space: space.id, keep: received) }
            try? context.save()
        }
        if changedAny { afterRemoteChanges() }
        await downloadBlobs(space: space.id, api: api, recordsChanged: changedAny)
    }

    /// Changes applied per slice of `applyPage` (the UI gets a turn between slices).
    static let applySlice = 25

    /// Applies a sync response: remote changes (merged per field), sent fields no longer dirty, rejections and clock
    /// skew. Remote changes go in slices of `applySlice` with a pause for the UI between them. What keeps a local
    /// edit made during a pause (or while waiting for the server) from being overwritten: right before a slice is
    /// merged, the records it touches are stamped, so the edit already has its HLC and stays dirty, and the merge
    /// keeps a dirty field that is newer than the remote one (AR §5.4). Sent fields are cleared only if their HLC is
    /// still the one sent, so an edit made after sending stays pending. Nothing else awaits between a slice's
    /// stamp and its merge.
    func applyPage(_ resp: JSONValue, space: String, changes: [JSONValue] = [],
                   sent: [(key: String, field: String, hlc: String)] = [],
                   received: inout Set<String>, generation: Int? = nil) async throws -> (changed: Bool, skew: Bool) {
        var changedAny = false
        let remote = resp["changes"]?.array ?? []
        var start = 0
        while start < remote.count {
            if start > 0 {
                SyncTrace.measure("save") { try? context.save() }
                await Self.breathe()
                applyPauseHook?()
                // Signed out or the space went away during the pause: its records are gone, don't write them back.
                if let generation, generation != self.generation { throw CancellationError() }
            }
            let end = min(start + Self.applySlice, remote.count)
            SyncTrace.measure("apply") {
                var slice: [(kind: RecordKind, id: UUID, key: String, fields: FieldMap)] = []
                for change in remote[start..<end] {
                    guard let typeRaw = change["type"]?.string, let kind = RecordKind(rawValue: typeRaw),
                          let idRaw = change["id"]?.string, let id = UUID(uuidString: idRaw) else { continue }
                    let key = Self.key(typeRaw, idRaw)
                    received.insert(key)
                    var fields: FieldMap = [:]
                    for (k, f) in change["fields"]?.object ?? [:] {
                        if let t = f["t"]?.string { fields[k] = FieldValue(v: f["v"] ?? .null, t: t) }
                    }
                    slice.append((kind, id, key, fields))
                }
                var index = records(Set(slice.map(\.key)), space: space)
                let pt = nowMs()
                let assign = assignTarget
                var stamped = false
                for r in index.values where stampRecord(r, pt: pt, assign: assign) { stamped = true }
                if stamped { persistClock() }
                for c in slice where applyRemote(c.kind, id: c.id, fields: c.fields, spaceID: space, index: &index) {
                    changedAny = true
                }
            }
            start = end
        }

        var skew = false
        SyncTrace.measure("acks") {
            var rejected: [String: JSONValue] = [:]
            for rj in resp["rejected"]?.array ?? [] {
                rejected[Self.key(rj["type"]?.string ?? "", rj["id"]?.string ?? "")] = rj
            }
            let index = records(Set(sent.map(\.key)).union(rejected.keys), space: space)
            for s in sent where rejected[s.key] == nil {
                guard let r = index[s.key] else { continue }
                clearSent(r, field: s.field, hlc: s.hlc)
            }
            for change in changes {
                guard let id = change["id"]?.string, change["restoredFrom"] != nil else { continue }
                restoredFrom.removeValue(forKey: id)
            }
            persistRestoredFrom()
            for (key, rj) in rejected {
                guard let r = index[key] else { continue }
                let reason = rj["reason"]?.string ?? "invalid_record"
                if reason == "clock_skew" { skew = true; continue }
                handleRejection(r, reason: reason, fields: rj["fields"]?.array?.compactMap(\.string), detail: rj["detail"]?.string)
            }
        }
        if skew {
            // AR §5.8: correct the clock and re-stamp dirty fields that are ahead.
            let serverTime = Int64(resp["serverTime"]?.number ?? 0)
            clockOffsetMs = serverTime - rawNowMs()
            defaults.set(Int(clockOffsetMs), forKey: "sync2.offset")
            clock.reset(nowMs())
            resealAhead(space, limit: serverTime + 150_000)
        }
        return (changedAny, skew)
    }

    private static func key(_ type: String, _ id: UUID) -> String { "\(type)|\(idString(id))" }
    private static func key(_ type: String, _ id: String) -> String { "\(type)|\(id.lowercased())" }
    static func idString(_ id: UUID) -> String { id.uuidString.lowercased() }

    /// The local records with these `type|id` keys, fetched by id. Built-in meal sections have the same fixed id in
    /// every space (AR §4.5), so for `mealSection` only the records of the space being synced (or not yet assigned)
    /// are indexed: each space keeps its own copy.
    private func records(_ keys: Set<String>, space: String) -> [String: any SyncRecord] {
        var ids: [String: [UUID]] = [:]
        for key in keys {
            guard let bar = key.firstIndex(of: "|"), let id = UUID(uuidString: String(key[key.index(after: bar)...])) else { continue }
            ids[String(key[..<bar]), default: []].append(id)
        }
        var index: [String: any SyncRecord] = [:]
        func add<T: SyncRecord>(_ type: T.Type) {
            guard let wanted = ids[T.kind.rawValue], !wanted.isEmpty else { return }
            for r in (try? context.fetch(T.withIDs(wanted))) ?? [] {
                if T.kind == .mealSection, let other = r.spaceID, other != space { continue }
                index[Self.key(T.kind.rawValue, r.id)] = r
            }
        }
        for type in Self.types { add(type) }
        return index
    }

    func collectDirty(_ spaceID: String) -> [any SyncRecord] {
        var out: [any SyncRecord] = []
        func collect<T: SyncRecord>(_ type: T.Type) {
            out.append(contentsOf: ((try? context.fetch(T.pendingIn(spaceID))) ?? []) as [any SyncRecord])
        }
        SyncTrace.measure("collectDirty") { for type in Self.types { collect(type) } }
        return Array(out.prefix(1000))
    }

    /// `collectDirty` without its scan on the main thread. Finding the pending records reads every row of each
    /// table (tens of ms for a large book when the store's cache is cold), so the saved ones are looked up in a
    /// context of their own and only they are fetched here, with this context's unsaved changes, as a fetch here
    /// would have included them.
    func collectDirtyOffMain(_ spaceID: String) async -> [any SyncRecord] {
        guard let container else { return [] }
        let saved = await Task.detached(priority: .userInitiated) { () -> [[PersistentIdentifier]]? in
            let reader = ModelContext(container)
            func pending<T: SyncRecord>(_ type: T.Type) throws -> [PersistentIdentifier] {
                try reader.fetchIdentifiers(T.pendingIn(spaceID))
            }
            return try? StoreTrace.span("pendingIDs") { try Self.types.map { try pending($0) } }
        }.value
        guard let saved else { return collectDirty(spaceID) }
        var out: [any SyncRecord] = []
        func collect<T: SyncRecord>(_ type: T.Type, _ ids: [PersistentIdentifier]) {
            var found: [PersistentIdentifier: T] = [:]
            if !ids.isEmpty {
                for r in (try? context.fetch(T.withModelIDs(ids))) ?? [] { found[r.persistentModelID] = r }
            }
            for case let r as T in context.insertedModelsArray + context.changedModelsArray { found[r.persistentModelID] = r }
            out.append(contentsOf: found.values.filter { Self.isAlive($0) && $0.pendingSync && $0.spaceID == spaceID } as [any SyncRecord])
        }
        SyncTrace.measure("collectDirty") { for (type, ids) in zip(Self.types, saved) { collect(type, ids) } }
        return Array(out.prefix(1000))
    }

    private func clearSent(_ r: any SyncRecord, field: String, hlc: String) {
        func open<T: SyncRecord>(_ r: T) {
            var s = state(r)
            if s.clocks[field] == hlc, s.dirty.remove(field) != nil { write(s, to: r) }
        }
        open(r)
    }

    private func handleRejection(_ r: any SyncRecord, reason: String, fields: [String]?, detail: String?) {
        func open<T: SyncRecord>(_ r: T) {
            var s = state(r)
            switch reason {
            case "incomplete_record":
                s.dirty = Set(s.values.keys)
            default:
                // invalid_record, unknown_field, read_only_field, unknown_type, wrong_space, forbidden.
                if let fields, !fields.isEmpty { s.dirty.subtract(fields) } else { s.dirty = [] }
                r.syncIssue = [reason, detail].compactMap { $0 }.joined(separator: ": ")
                NSLog("[Sync] Rejected \(T.kind.rawValue) \(r.id): \(r.syncIssue ?? "")")
                if reason == "forbidden" { Task { await account.refreshSpaces(force: true) } }
            }
            write(s, to: r)
        }
        open(r)
    }

    private func resealAhead(_ spaceID: String, limit: Int64) {
        for r in collectDirty(spaceID) {
            func open<T: SyncRecord>(_ r: T) {
                var s = state(r)
                let ahead = s.dirty.filter { Hlc.wallOf(s.clocks[$0] ?? Hlc.zero) > limit }
                guard !ahead.isEmpty else { return }
                let t = clock.now(nowMs())
                for f in ahead { s.clocks[f] = t }
                write(s, to: r)
            }
            open(r)
        }
    }

    private func markAllDirty(_ spaceID: String) {
        for type in Self.types { markAll(type, spaceID) }
        try? context.save()
    }

    private func markAll<T: SyncRecord>(_ type: T.Type, _ spaceID: String) {
        for r in (try? context.fetch(FetchDescriptor<T>())) ?? [] where r.spaceID == spaceID {
            var s = state(r)
            s.dirty = Set(s.values.keys)
            write(s, to: r)
        }
    }

    private func purge<T: SyncRecord>(_ type: T.Type, space: String, keep: Set<String>) {
        for r in (try? context.fetch(FetchDescriptor<T>())) ?? [] where r.spaceID == space && !r.pendingSync {
            if !keep.contains(Self.key(T.kind.rawValue, r.id)) { context.delete(r) }
        }
    }

    /// Merges a remote record (AR §5.4). Returns true if anything changed locally.
    private func applyRemote(_ kind: RecordKind, id: UUID, fields: FieldMap, spaceID: String,
                             index: inout [String: any SyncRecord]) -> Bool {
        guard let type = Self.types.first(where: { $0.kind == kind }) else { return false }
        func open<T: SyncRecord>(_ type: T.Type) -> Bool {
            let key = Self.key(kind.rawValue, id)
            var isNew = false
            let r: T
            if let existing = index[key] as? T {
                r = existing
                if let other = r.spaceID, other != spaceID {
                    NSLog("[Sync] \(kind.rawValue) \(id) already exists in another space; ignored")
                    return false
                }
            } else {
                r = T.makeEmpty()
                r.id = id
                context.insert(r)
                index[key] = r
                isNew = true
            }
            var s = state(r)
            let local: FieldMap? = isNew ? nil : s.values.reduce(into: FieldMap()) { m, kv in
                m[kv.key] = FieldValue(v: kv.value, t: s.clocks[kv.key] ?? Hlc.zero)
            }
            let m = RecordMerge.merge(local: local, localDirty: Array(s.dirty), remote: fields)
            for f in fields.values { clock.observe(f.t) }
            if r.spaceID != spaceID { r.spaceID = spaceID }
            guard isNew || !m.changed.isEmpty else { return false }
            s.values = m.fields.mapValues(\.v)
            s.clocks = m.fields.mapValues(\.t)
            s.dirty = Set(m.dirty)
            write(s, to: r)
            let oldHash = (r as? Recipe)?.imageHash
            r.applyLocal(RecordFormat.localData(T.kind, values: s.values))
            r.trashed = s.values["deleted"]?.bool ?? false
            r.updatedAt = Date(timeIntervalSince1970: Double(RecordMerge.maxWall(m.fields)) / 1000)
            r.offSpace = isOffSpace(spaceID)
            if let recipe = r as? Recipe { fixMainImage(recipe, oldHash: oldHash) }
            return true
        }
        return open(type)
    }

    private func fixMainImage(_ r: Recipe, oldHash: String?) {
        guard let hash = r.imageHash else { r.imageData = nil; return }
        if hash == oldHash, r.imageData != nil { return }
        if let data = r.imageData, Hashing.sha256(data) == hash { return }
        r.imageData = PhotoStore.data(hash).flatMap { Hashing.sha256($0) == hash ? $0 : nil }
    }

    private func afterRemoteChanges() {
        WidgetCenter.shared.reloadAllTimelines()
    }

    // MARK: Blobs (AR §5.6)

    static func contentType(_ data: Data) -> String {
        let b = [UInt8](data.prefix(12))
        if b.count >= 3, b[0] == 0xff, b[1] == 0xd8 { return "image/jpeg" }
        if b.count >= 4, b[0] == 0x89, b[1] == 0x50 { return "image/png" }
        if b.count >= 12, b[0] == 0x52, b[8] == 0x57 { return "image/webp" }
        if b.count >= 12, b[4] == 0x66, b[5] == 0x74, b[6] == 0x79, b[7] == 0x70 { return "image/heic" }
        return "image/jpeg"
    }

    func localBytes(_ hash: String, recipe: Recipe?) -> Data? {
        if let recipe, recipe.imageHash == hash, let d = recipe.imageData, Hashing.sha256(d) == hash { return d }
        if let d = PhotoStore.data(hash), Hashing.sha256(d) == hash { return d }
        return nil
    }

    /// Display text for a `syncIssue` (photo ones carry the server message after the prefix).
    static func issueText(_ issue: String?) -> String {
        guard let issue else { return "" }
        let prefix = photoIssuePrefix + ": "
        return issue.hasPrefix(prefix) ? String(issue.dropFirst(prefix.count)) : issue
    }

    /// `syncIssue` prefix for photo problems (cleared only when the photo uploads).
    static let photoIssuePrefix = "photo_too_large"

    /// Uploads missing photos. Returns true if any recipe changed (downscaled photo with another hash).
    /// A rejected photo never blocks the sync: the recipe is uploaded anyway with its `syncIssue`.
    private func uploadBlobs(_ recipes: [Recipe], space: String, api: PankoAPI) async -> Bool {
        var changed = false
        for r in recipes where !r.trashed {
            var photoIssue: String?
            for hash in r.allImageHashes where !uploaded.contains("\(space)|\(hash)") {
                guard let data = localBytes(hash, recipe: r) else { continue }
                do {
                    if try await !api.hasBlob(spaceId: space, hash: hash) {
                        try await api.putBlob(spaceId: space, hash: hash, data: data, contentType: Self.contentType(data))
                    }
                    uploaded.insert("\(space)|\(hash)")
                } catch let e as PankoAPIError where e.status == 422 || e.status == 413 {
                    // Photo over the limit (AR §5.6): it's downscaled with the shared rule, the hash changes and it's retried.
                    NSLog("[Sync] Photo \(hash) rejected (\(e.code)); downscaling and retrying")
                    guard let smaller = Self.reduced(data), Hashing.sha256(smaller) != hash else {
                        uploaded.insert("\(space)|\(hash)")
                        photoIssue = e.message
                        continue
                    }
                    let newHash = Hashing.sha256(smaller)
                    do {
                        if try await !api.hasBlob(spaceId: space, hash: newHash) {
                            try await api.putBlob(spaceId: space, hash: newHash, data: smaller, contentType: "image/jpeg")
                        }
                        uploaded.insert("\(space)|\(newHash)")
                        replacePhoto(r, old: hash, new: newHash, data: smaller)
                        changed = true
                    } catch let e2 as PankoAPIError where e2.status == 400 || e2.status == 413 || e2.status == 415 || e2.status == 422 {
                        uploaded.insert("\(space)|\(hash)")
                        photoIssue = e2.message.isEmpty ? e.message : e2.message
                    } catch {
                        NSLog("[Sync] Could not upload the downscaled photo \(newHash): \(error.localizedDescription)")
                    }
                } catch let e as PankoAPIError where e.status == 400 || e.status == 415 {
                    uploaded.insert("\(space)|\(hash)") // rejected photo: the recipe is uploaded anyway
                    photoIssue = e.message
                } catch {
                    NSLog("[Sync] Could not upload photo \(hash): \(error.localizedDescription)")
                }
            }
            // Cutout PNGs (≤ 768 px, far under the limits): uploaded as they are, never downscaled.
            for hash in RecipeCutouts.readyHashes(r) where !uploaded.contains("\(space)|\(hash)") {
                guard let data = localBytes(hash, recipe: nil) else { continue }
                do {
                    if try await !api.hasBlob(spaceId: space, hash: hash) {
                        try await api.putBlob(spaceId: space, hash: hash, data: data, contentType: "image/png")
                    }
                    uploaded.insert("\(space)|\(hash)")
                } catch {
                    NSLog("[Sync] Could not upload cutout \(hash): \(error.localizedDescription)")
                }
            }
            if let photoIssue {
                let issue = "\(Self.photoIssuePrefix): \(photoIssue)"
                if r.syncIssue != issue { r.syncIssue = issue; changed = true }
            } else if r.syncIssue?.hasPrefix(Self.photoIssuePrefix) == true,
                      r.allImageHashes.allSatisfy({ uploaded.contains("\(space)|\($0)") }) {
                r.syncIssue = nil
                changed = true
            }
        }
        if changed { try? context.save() }
        return changed
    }

    /// Photo downscaled with the shared rule (`PhotoLimits`: JPEG ≤ 1600 px, quality 0.82); if it still exceeds 2 MB,
    /// size and quality are lowered until it fits.
    nonisolated static func reduced(_ data: Data) -> Data? {
        if let jpeg = PhotoLimits.storageJPEG(data), jpeg.count <= 1_900_000 { return jpeg }
        return UIImage(data: data)?.jpegUnder(bytes: 1_900_000)
    }

    /// Changes a photo's hash in the recipe (cover, extra photos and, in the record values, step and ingredient
    /// photos) and marks those fields for syncing.
    private func replacePhoto(_ r: Recipe, old: String, new: String, data: Data) {
        PhotoStore.save(data, hash: new)
        var st = state(r)
        let t = clock.now(nowMs())
        for key in ["images", "steps", "ingredients"] {
            guard let v = st.values[key] else { continue }
            let replaced = Self.replacingHash(v, old: old, new: new)
            if replaced.canon != v.canon {
                st.values[key] = replaced
                st.clocks[key] = t
                st.dirty.insert(key)
            }
        }
        write(st, to: r)
        if r.imageHash == old {
            r.imageHash = new
            r.imageData = data
        }
        if r.extraImageHashes.contains(old) {
            r.extraImageHashes = r.extraImageHashes.map { $0 == old ? new : $0 }
        }
        r.updatedAt = Date()
        persistClock()
        NSLog("[Sync] Photo \(old) downscaled to \(new) (\(data.count) bytes) in \"\(r.title)\"")
    }

    /// Replaces `hash`/`imageHash` equal to `old` at any level of the value.
    private static func replacingHash(_ v: JSONValue, old: String, new: String) -> JSONValue {
        switch v {
        case .array(let items): return .array(items.map { replacingHash($0, old: old, new: new) })
        case .object(let o):
            var out: [String: JSONValue] = [:]
            for (k, x) in o {
                if k == "hash" || k == "imageHash", x.string == old {
                    out[k] = .string(new)
                } else {
                    out[k] = replacingHash(x, old: old, new: new)
                }
            }
            // The stored dimensions no longer apply to the new photo.
            if o["hash"]?.string == old { out.removeValue(forKey: "width"); out.removeValue(forKey: "height") }
            return .object(out)
        default: return v
        }
    }

    /// Covers saved per batch of this many (each save writes the photo files on the main thread).
    static let coverBatch = 10

    private func downloadBlobs(space: String, api: PankoAPI, recordsChanged: Bool) async {
        // Only recipes still missing their cover: reading `imageData` of every recipe would load each photo from disk.
        let missing: [Recipe] = SyncTrace.measure("coverCheck") {
            let query = FetchDescriptor<Recipe>(predicate: #Predicate {
                !$0.trashed && $0.spaceID == space && $0.imageHash != nil && $0.imageData == nil
            })
            if let found = try? context.fetch(query) { return found }
            return ((try? context.fetch(FetchDescriptor<Recipe>(predicate: #Predicate { !$0.trashed }))) ?? [])
                .filter { $0.spaceID == space && $0.imageHash != nil && $0.imageData == nil }
        }
        // Covers first: fetched (or read from the photo store) and checked off the main thread, a few at a time;
        // assigned and saved here in batches with a pause for the UI between them.
        let jobs = missing.compactMap { r in r.imageHash.map { (recipe: r, hash: $0) } }
        var assigned = 0
        await withTaskGroup(of: (Int, Data?, Bool).self) { group in
            var next = 0
            func enqueue() {
                guard next < jobs.count else { return }
                let i = next, hash = jobs[i].hash
                next += 1
                group.addTask { await Self.coverBytes(hash, space: space, api: api).map { (i, $0.data, $0.remote) } ?? (i, nil, false) }
            }
            for _ in 0..<4 { enqueue() }
            while let (i, data, remote) = await group.next() {
                enqueue()
                guard let data else { continue }
                let (r, hash) = jobs[i]
                if remote { uploaded.insert("\(space)|\(hash)") }
                guard Self.isAlive(r), r.imageHash == hash, !r.trashed else { continue }
                SyncTrace.measure("coverAssign") { r.imageData = data }
                assigned += 1
                if assigned % Self.coverBatch == 0 {
                    SyncTrace.measure("coverSave") { try? context.save() }
                    NotificationCenter.default.post(name: .pankoPhotosChanged, object: nil)
                    await Self.breathe()
                }
            }
        }
        if assigned % Self.coverBatch != 0 {
            SyncTrace.measure("coverSave") { try? context.save() }
            NotificationCenter.default.post(name: .pankoPhotosChanged, object: nil)
        }

        // Extra photos: only looked for when something may be missing (records changed, or not all of them came
        // down last time); walking every recipe on each sync isn't free.
        if recordsChanged { extrasComplete.remove(space) }
        guard !extrasComplete.contains(space) else { return }
        // Read from what's saved (the applied pages are), in a context of its own off the main thread.
        guard let container else { return }
        let extras: Set<String> = await Task.detached(priority: .utility) {
            StoreTrace.span("extras") {
                // In short pieces (`StoreScan`): one fetch of the whole space held the shared store.
                var hashes = Set<String>()
                try? StoreScan.forEach(Recipe.self, container: container, predicate: #Predicate { !$0.trashed && $0.spaceID == space }) {
                    for recipe in $0 where !recipe.trashed && recipe.spaceID == space {
                        hashes.formUnion(recipe.extraImageHashes)
                        hashes.formUnion(RecipeCutouts.readyHashes(recipe))
                    }
                }
                return hashes
            }
        }.value
        let result = await Self.downloadExtras(extras, space: space, api: api)
        if !result.fetched.isEmpty { NotificationCenter.default.post(name: .pankoPhotosChanged, object: nil) }
        for hash in result.fetched { uploaded.insert("\(space)|\(hash)") }
        if result.complete { extrasComplete.insert(space) }
    }

    /// Cover bytes for `hash`: from the photo store if it has them, else from the server; nil if neither has the
    /// right bytes. `remote`: they came from the server.
    nonisolated private static func coverBytes(_ hash: String, space: String, api: PankoAPI) async -> (data: Data, remote: Bool)? {
        if let d = PhotoStore.data(hash), Hashing.sha256(d) == hash { return (d, false) }
        guard let d = try? await api.getBlob(spaceId: space, hash: hash), Hashing.sha256(d) == hash else { return nil }
        return (d, true)
    }

    /// Extra photos missing from the photo store, downloaded into it (off the main thread). Returns the hashes fetched.
    /// `complete`: every wanted photo is now in the store.
    nonisolated private static func downloadExtras(_ hashes: Set<String>, space: String,
                                                   api: PankoAPI) async -> (fetched: [String], complete: Bool) {
        let wanted = hashes.filter { !PhotoStore.has($0) }
        guard !wanted.isEmpty else { return ([], true) }
        let fetched = await withTaskGroup(of: String?.self) { group in
            var pending = wanted.makeIterator()
            var fetched: [String] = []
            func enqueue() {
                guard let hash = pending.next() else { return }
                group.addTask {
                    guard let data = try? await api.getBlob(spaceId: space, hash: hash), Hashing.sha256(data) == hash else { return nil }
                    PhotoStore.save(data, hash: hash)
                    return hash
                }
            }
            for _ in 0..<4 { enqueue() }
            while let result = await group.next() {
                enqueue()
                if let result { fetched.append(result) }
            }
            return fetched
        }
        return (fetched, fetched.count == wanted.count)
    }

    // MARK: Backup (`.panko`, AR §15.4)

    /// Record types a `panko.export` document carries (feedItemState is per-account view state).
    static let exportKinds: [RecordKind] = [.recipe, .collection, .tag, .mealPlanEntry, .shoppingItem, .feed, .cookLog, .mealSection]

    /// Full record values of every visible record (not deleted, not off-space) in `context`, by type and sorted by
    /// id, for the export document. Local edits are stamped first, so the values reflect them; this works without an
    /// account too (local-only records keep their own sync state).
    func exportValues(in context: ModelContext) -> [RecordKind: [(id: String, values: [String: JSONValue])]] {
        let pt = nowMs()
        let assign = assignTarget
        var stamped = false
        var out: [RecordKind: [(id: String, values: [String: JSONValue])]] = [:]
        func collect<T: SyncRecord>(_ type: T.Type) {
            var rows: [(id: String, values: [String: JSONValue])] = []
            for r in (try? context.fetch(FetchDescriptor<T>())) ?? [] {
                if stampRecord(r, pt: pt, assign: assign) { stamped = true }
                guard !r.trashed, !r.offSpace else { continue }
                var values = state(r).values
                if values.isEmpty { values = currentValues(r, r.localData()) }
                values["deleted"] = .bool(false)
                rows.append((Self.idString(r.id), values))
            }
            out[T.kind] = rows.sorted { $0.id < $1.id }
        }
        for type in Self.types where Self.exportKinds.contains(type.kind) { collect(type) }
        if stamped {
            persistClock()
            try? context.save()
        }
        return out
    }

    /// Writes an imported record (`.panko`) into `r`, new or a restored tombstone: the values are kept whole
    /// (missing fields take their defaults), every client field gets a fresh HLC and is dirty so it uploads, and
    /// the local model is updated from them as a remote merge does. Server-written fields are kept for display
    /// but never uploaded.
    func importRecord<T: SyncRecord>(_ r: T, values: [String: JSONValue]) {
        var v = RecordFormat.wireValues(T.kind, data: [:], updatedAt: rawNowMs(), deleted: false)
        for k in T.kind.serverFields { v.removeValue(forKey: k) }
        // `cutouts` is only written once a recipe has one, so it isn't among the defaults.
        let known = Set(v.keys).union(T.kind.serverFields).union(T.kind == .recipe ? ["cutouts"] : [])
        for (k, value) in values where known.contains(k) { v[k] = value }
        v["deleted"] = .bool(false)
        let t = clock.now(nowMs())
        var st = state(r)
        st.values = v
        st.clocks = [:]
        st.dirty = []
        for k in v.keys where !T.kind.serverFields.contains(k) {
            st.clocks[k] = t
            st.dirty.insert(k)
        }
        write(st, to: r)
        let oldHash = (r as? Recipe)?.imageHash
        r.applyLocal(RecordFormat.localData(T.kind, values: v))
        r.trashed = false
        r.syncIssue = nil
        r.updatedAt = Date()
        if let recipe = r as? Recipe { fixMainImage(recipe, oldHash: oldHash) }
        persistClock()
    }

    // MARK: Records in another space (move/copy recipes, AR §5.10)

    /// The record values of `r` as they are now (local edits stamped first): everything the record holds, also what
    /// the flat local model doesn't represent (structured ingredients, step photos, language, author, video…).
    func recordValues<T: SyncRecord>(_ r: T) -> [String: JSONValue] {
        if stampRecord(r, pt: nowMs(), assign: assignTarget) { persistClock() }
        let values = state(r).values
        return values.isEmpty ? currentValues(r, r.localData()) : values
    }

    /// Inserts a new record into `spaceID`, which may be any space of the account (every space is kept locally, the
    /// non-active ones hidden with `offSpace`): fresh HLCs for every field, all dirty, so the next sync of that space
    /// uploads it like any other create. The caller saves the context.
    @discardableResult
    func insertRecord<T: SyncRecord>(_ type: T.Type, id: UUID, values: [String: JSONValue], spaceID: String,
                                     in context: ModelContext) -> T {
        let r = T.makeEmpty()
        r.id = id
        r.spaceID = spaceID
        context.insert(r)
        importRecord(r, values: values)
        r.offSpace = isOffSpace(spaceID)
        return r
    }

    // MARK: Account and spaces (AR §5.9, §5.10)

    func hasUnassignedLocalRecords() -> Bool {
        stampAll()
        return ((try? context.fetchCount(FetchDescriptor<Recipe>(predicate: #Predicate { $0.spaceID == nil && !$0.trashed }))) ?? 0) > 0
    }

    /// First sign-in: records without a space move to the destination with all their fields dirty.
    func adoptLocalRecords(into spaceID: String?) {
        guard container != nil, let spaceID else { return }
        stampAll()
        var n = 0
        for type in Self.types { n += adopt(type, spaceID) }
        adoptedLocal = true
        try? context.save()
        NSLog("[Sync] \(n) local records assigned to \(spaceID)")
        activeSpaceChanged()
        scheduleSync(delay: 0)
    }

    private func adopt<T: SyncRecord>(_ type: T.Type, _ spaceID: String) -> Int {
        var n = 0
        for r in (try? context.fetch(FetchDescriptor<T>())) ?? [] where r.spaceID == nil && !(r is FeedItemState) {
            r.spaceID = spaceID
            var s = state(r)
            s.dirty = Set(s.values.keys)
            write(s, to: r)
            n += 1
        }
        return n
    }

    /// Sign out: `keepPersonal` = space whose records stay local without an account; the rest is deleted.
    func detachAccount(keepPersonal: String?) {
        guard container != nil else { return }
        stampAll()
        generation += 1
        for type in Self.types { detach(type, keep: keepPersonal) }
        adoptedLocal = false
        states = [:]
        persistStates()
        restoredFrom = [:]
        persistRestoredFrom()
        uploaded = []
        extrasComplete = []
        try? context.save()
        activeSpaceChanged()
    }

    private func detach<T: SyncRecord>(_ type: T.Type, keep: String?) {
        for r in (try? context.fetch(FetchDescriptor<T>())) ?? [] {
            // Discover state belongs to the account: without an account it isn't used.
            if r is FeedItemState { context.delete(r); continue }
            guard let space = r.spaceID else { continue }
            if space == keep {
                r.spaceID = nil
                r.offSpace = false
            } else {
                context.delete(r)
            }
        }
    }

    /// Space that disappears (kicked out, left, deleted): its local records are deleted.
    func removeLocalData(spaceID: String) {
        guard container != nil else { return }
        generation += 1
        for type in Self.types { remove(type, spaceID) }
        states.removeValue(forKey: spaceID)
        persistStates()
        try? context.save()
    }

    private func remove<T: SyncRecord>(_ type: T.Type, _ spaceID: String) {
        for r in (try? context.fetch(FetchDescriptor<T>())) ?? [] where r.spaceID == spaceID { context.delete(r) }
    }

    /// Whether records of `spaceID` are hidden from the UI (not the active space).
    func isOffSpace(_ spaceID: String?) -> Bool {
        guard let spaceID, let active = account.activeSpaceID ?? account.personalSpaceID else { return false }
        return spaceID != active
    }

    /// Recomputes which records the UI sees (only those of the active space and local ones).
    func activeSpaceChanged() {
        guard container != nil else { return }
        for type in Self.types { refreshVisibility(type) }
        try? context.save()
    }

    private func refreshVisibility<T: SyncRecord>(_ type: T.Type) {
        // Only the records whose flag is wrong (the query matches `isOffSpace`); checked again here all the same.
        let active = account.activeSpaceID ?? account.personalSpaceID
        for r in (try? context.fetch(T.visibilityMismatch(active))) ?? [] {
            let off = isOffSpace(r.spaceID)
            if r.offSpace != off { r.offSpace = off }
        }
    }

    func accountChanged() {
        activeSpaceChanged()
        if account.isSignedIn {
            RealtimeClient.shared.start()
            scheduleSync(delay: 0)
        } else {
            RealtimeClient.shared.stop()
            status = .idle
        }
    }

    private func updateCounts() {
        guard container != nil else { return }
        let r = (try? context.fetch(FetchDescriptor<Recipe>(predicate: #Predicate { $0.syncIssue != nil }))) ?? []
        issues = r.map { "\($0.title): \(Self.issueText($0.syncIssue))" }
        let c = context
        var n = 0
        n += (try? c.fetchCount(FetchDescriptor<Recipe>(predicate: #Predicate { $0.pendingSync }))) ?? 0
        n += (try? c.fetchCount(FetchDescriptor<RecipeCollection>(predicate: #Predicate { $0.pendingSync }))) ?? 0
        n += (try? c.fetchCount(FetchDescriptor<Tag>(predicate: #Predicate { $0.pendingSync }))) ?? 0
        n += (try? c.fetchCount(FetchDescriptor<MealPlanEntry>(predicate: #Predicate { $0.pendingSync }))) ?? 0
        n += (try? c.fetchCount(FetchDescriptor<ShoppingItem>(predicate: #Predicate { $0.pendingSync }))) ?? 0
        n += (try? c.fetchCount(FetchDescriptor<Feed>(predicate: #Predicate { $0.pendingSync }))) ?? 0
        n += (try? c.fetchCount(FetchDescriptor<FeedItemState>(predicate: #Predicate { $0.pendingSync }))) ?? 0
        n += (try? c.fetchCount(FetchDescriptor<CookLog>(predicate: #Predicate { $0.pendingSync }))) ?? 0
        n += (try? c.fetchCount(FetchDescriptor<MealSection>(predicate: #Predicate { $0.pendingSync }))) ?? 0
        pendingCount = n
    }
}
