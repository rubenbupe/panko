import XCTest
import SwiftData
import PankoKit
@testable import Panko

/// `SyncEngine.applyPage` applies a large page in slices with pauses for the UI. A local edit made during a pause
/// (not yet stamped) must survive: neither overwritten by the remote change nor lost from the pending upload.
@MainActor
final class SyncApplyTests: XCTestCase {
    private let space = "space-apply-tests"
    private let remoteNode = "0123456789abcdef"
    private var engine: SyncEngine!
    private var context: ModelContext!

    override func setUp() async throws {
        let suite = "sync-apply-tests.\(UUID().uuidString)"
        let defaults = UserDefaults(suiteName: suite)!
        addTeardownBlock { defaults.removePersistentDomain(forName: suite) }
        let container = PankoStore.inMemory()
        engine = SyncEngine(defaults: defaults)
        engine.attach(container, observeSaves: false)
        context = container.mainContext
    }

    func testBackgroundScanFindsSavedAndUnsavedEdits() async throws {
        context.autosaveEnabled = false
        let book = (0..<90).map { Recipe(title: "Recipe \($0)") }
        for recipe in book { context.insert(recipe) }
        try context.save()
        let initial = await engine.stampAllYielding()
        XCTAssertEqual(initial, book.count)
        SyncTrace.reset()
        let unchanged = await engine.stampAllYielding()
        XCTAssertEqual(unchanged, 0)
        XCTAssertNil(SyncTrace.phases["stampFetch"], "An unchanged book needs no main-context fetch")

        book[0].title = "Saved edit"
        book[1].softDelete()
        try context.save()
        book[2].notes = "Unsaved edit"
        let tag = Tag(name: "New tag")
        context.insert(tag)
        let changed = await engine.stampAllYielding()
        XCTAssertEqual(changed, 4)
        XCTAssertTrue(book[0].fieldValues.contains("Saved edit"))
        XCTAssertTrue(book[2].fieldValues.contains("Unsaved edit"))
        XCTAssertTrue(tag.pendingSync)
        XCTAssertEqual(engine.stampAll(), 0)
    }

    /// `StoreScan` reads in pieces by id: every matching record exactly once, across piece boundaries, and a record
    /// deleted after the ids were listed is skipped.
    func testStoreScanVisitsEveryRecordOnce() throws {
        let book = (0..<137).map { Recipe(title: "Recipe \($0)") }
        for recipe in book { context.insert(recipe) }
        for i in [3, 10, 11, 136] { book[i].trashed = true }
        try context.save()
        let container = context.container

        var all: [UUID] = []
        try StoreScan.forEach(Recipe.self, container: container, chunk: 10) { all += $0.map(\.id) }
        XCTAssertEqual(all.count, book.count)
        XCTAssertEqual(Set(all), Set(book.map(\.id)))

        var alive: [UUID] = []
        try StoreScan.forEach(Recipe.self, container: container, predicate: #Predicate { !$0.trashed }, chunk: 10) {
            alive += $0.map(\.id)
        }
        XCTAssertEqual(alive.count, book.count - 4)
        XCTAssertEqual(Set(alive), Set(book.filter { !$0.trashed }.map(\.id)))

        let ids = try StoreScan.ids(Recipe.self, container: container)
        XCTAssertEqual(ids.count, book.count)
        let gone = book[42].persistentModelID
        context.delete(book[42])
        try context.save()
        var seen: [PersistentIdentifier] = []
        try StoreScan.forEach(ids, of: Recipe.self, container: container, chunk: 10) { seen += $0.map(\.persistentModelID) }
        XCTAssertEqual(seen, ids.filter { $0 != gone }, "Every record still there, once, in the order listed")
    }

    /// The launch stamp pass finds saved local edits in pieces: none is missed at the edges of a piece.
    func testChunkedStampScanFindsEveryLocalEdit() async throws {
        context.autosaveEnabled = false
        let book = (0..<230).map { Recipe(title: "Recipe \($0)") }
        for recipe in book { context.insert(recipe) }
        try context.save()
        let initial = await engine.stampAllYielding()
        XCTAssertEqual(initial, book.count)
        let container = context.container
        let none = try SyncEngine.stampCandidates(Recipe.self, container: container, assignLocal: false, chunk: 10)
        XCTAssertEqual(none, [])

        let edited = [0, 9, 10, 49, 50, 51, 99, 100, 228, 229]
        for i in edited { book[i].title = "Edited \(i)" }
        book[120].softDelete()
        try context.save()
        let found = try SyncEngine.stampCandidates(Recipe.self, container: container, assignLocal: false, chunk: 10)
        XCTAssertEqual(Set(found), Set((edited + [120]).map { book[$0].id }))
        XCTAssertEqual(found.count, edited.count + 1)
        let changed = await engine.stampAllYielding()
        XCTAssertEqual(changed, edited.count + 1)
    }

    /// The sync's lookup of records to upload, done off the main thread, finds what a main-context fetch finds:
    /// saved and unsaved pending records of the space, not those of another space or no longer pending or deleted.
    func testPendingLookupOffTheMainThreadMatchesTheMainContext() async throws {
        context.autosaveEnabled = false
        let book = (0..<12).map { Recipe(title: "Recipe \($0)") }
        for recipe in book { context.insert(recipe) }
        let tag = Tag(name: "Tag")
        context.insert(tag)
        for r in book { r.spaceID = space; r.pendingSync = false }
        tag.spaceID = space
        tag.pendingSync = true
        book[0].pendingSync = true
        book[1].pendingSync = true
        book[2].pendingSync = true
        book[3].pendingSync = true
        book[3].spaceID = "another-space"
        try context.save()
        // Unsaved: one more becomes pending, one stops being pending, one is deleted, one is inserted.
        book[4].pendingSync = true
        book[1].pendingSync = false
        context.delete(book[2])
        let fresh = Recipe(title: "Unsaved")
        fresh.spaceID = space
        fresh.pendingSync = true
        context.insert(fresh)

        let ids: ([any SyncRecord]) -> Set<UUID> = { Set($0.map(\.id)) }
        let expected: Set<UUID> = [book[0].id, book[4].id, fresh.id, tag.id]
        XCTAssertEqual(ids(engine.collectDirty(space)), expected)
        let offMain = await engine.collectDirtyOffMain(space)
        XCTAssertEqual(ids(offMain), expected)
        XCTAssertEqual(offMain.count, expected.count)
    }

    private func nowMs() -> Int64 { Int64(Date().timeIntervalSince1970 * 1000) }
    private func hlc(_ ms: Int64) -> String { Hlc.fromMs(ms, node: remoteNode) }

    /// A remote recipe change; `only` limits it to those fields (an edit), otherwise the whole record (a create).
    private func change(_ id: UUID, title: String, notes: String = "", hlc: String, only: Set<String>? = nil) -> JSONValue {
        let values = RecordFormat.wireValues(.recipe, data: ["title": .string(title), "notes": .string(notes), "createdAt": 1000],
                                             updatedAt: 1000, deleted: false)
        var fields: [String: JSONValue] = [:]
        for (k, v) in values where !RecordKind.recipe.serverFields.contains(k) && (only?.contains(k) ?? true) {
            fields[k] = ["v": v, "t": .string(hlc)]
        }
        return ["type": "recipe", "id": .string(id.uuidString.lowercased()), "fields": .object(fields)]
    }

    private func recipe(_ id: UUID) throws -> Recipe {
        try XCTUnwrap(try context.fetch(FetchDescriptor<Recipe>(predicate: #Predicate { $0.id == id })).first)
    }

    private func dirty(_ r: Recipe) -> Set<String> {
        Set((JSONValue.parse(r.dirtyFields)?.array ?? []).compactMap(\.string))
    }

    private func knownValue(_ r: Recipe, _ key: String) -> JSONValue? { JSONValue.parse(r.fieldValues)?[key] }

    /// The record arrives from the server first (synced, nothing pending).
    private func existingRemoteRecipe(title: String) async throws -> UUID {
        let id = UUID()
        var received = Set<String>()
        _ = try await engine.applyPage(["changes": [change(id, title: title, hlc: hlc(nowMs() - 120_000))]], space: space,
                                       received: &received)
        try context.save()
        XCTAssertEqual(dirty(try recipe(id)), [])
        return id
    }

    func testEditDuringAPauseSurvivesALaterSliceOfTheSamePage() async throws {
        let id = try await existingRemoteRecipe(title: "Original")
        // Two slices of other records, then a remote edit of our recipe (older than the local edit to come).
        var changes = (0..<(SyncEngine.applySlice * 2)).map { i in change(UUID(), title: "Filler \(i)", hlc: hlc(nowMs() - 60_000)) }
        changes.append(change(id, title: "Remote title", notes: "Remote notes", hlc: hlc(nowMs() - 60_000), only: ["title", "notes"]))

        var pauses = 0
        engine.applyPauseHook = { [unowned self] in
            pauses += 1
            // First pause: the user renames the recipe (the edit isn't saved or stamped yet).
            if pauses == 1 { try? self.recipe(id).title = "Local title" }
        }
        var received = Set<String>()
        _ = try await engine.applyPage(["changes": .array(changes)], space: space, received: &received)
        engine.applyPauseHook = nil

        XCTAssertGreaterThanOrEqual(pauses, 2)
        let r = try recipe(id)
        XCTAssertEqual(r.title, "Local title", "the newer local edit wins the merge")
        XCTAssertEqual(r.notes, "Remote notes", "the untouched field takes the remote value")
        XCTAssertEqual(knownValue(r, "title"), "Local title")
        XCTAssertTrue(dirty(r).contains("title"), "the local edit is pending upload")
        XCTAssertFalse(dirty(r).contains("notes"))
        XCTAssertTrue(r.pendingSync)
        XCTAssertEqual(try context.fetchCount(FetchDescriptor<Recipe>()), SyncEngine.applySlice * 2 + 1)
        XCTAssertEqual(received.count, SyncEngine.applySlice * 2 + 1)
    }

    func testEditDuringAPauseOfASentFieldStaysPending() async throws {
        let id = try await existingRemoteRecipe(title: "Original")
        // Local edit, stamped and "sent" with its HLC.
        let r = try recipe(id)
        r.title = "Sent title"
        engine.stampAll()
        let sentHlc = try XCTUnwrap(JSONValue.parse(r.fieldClocks)?["title"]?.string)
        XCTAssertTrue(dirty(r).contains("title"))
        let key = "recipe|\(id.uuidString.lowercased())"

        // The server acknowledges it in a page of other records; during a pause the user edits the title again.
        let changes = (0..<(SyncEngine.applySlice * 2)).map { i in change(UUID(), title: "Filler \(i)", hlc: hlc(nowMs() - 60_000)) }
        var edited = false
        engine.applyPauseHook = {
            guard !edited else { return }
            edited = true
            r.title = "Edited again"
        }
        var received = Set<String>()
        _ = try await engine.applyPage(["changes": .array(changes)], space: space, sent: [(key, "title", sentHlc)],
                                       received: &received)
        engine.applyPauseHook = nil
        XCTAssertTrue(edited)

        // The acknowledged value is no longer pending, but the newer edit is still in the model and the next stamp
        // picks it up with a newer HLC.
        XCTAssertEqual(r.title, "Edited again")
        engine.stampAll()
        XCTAssertTrue(dirty(r).contains("title"))
        XCTAssertEqual(knownValue(r, "title"), "Edited again")
        let newHlc = try XCTUnwrap(JSONValue.parse(r.fieldClocks)?["title"]?.string)
        XCTAssertGreaterThan(newHlc, sentHlc)
    }

    func testAcknowledgedFieldIsClearedWhenUnchanged() async throws {
        let id = try await existingRemoteRecipe(title: "Original")
        let r = try recipe(id)
        r.title = "Sent title"
        engine.stampAll()
        let sentHlc = try XCTUnwrap(JSONValue.parse(r.fieldClocks)?["title"]?.string)
        var received = Set<String>()
        _ = try await engine.applyPage(["changes": []], space: space, sent: [("recipe|\(id.uuidString.lowercased())", "title", sentHlc)],
                                       received: &received)
        XCTAssertFalse(dirty(r).contains("title"))
        XCTAssertEqual(engine.stampAll(), 0, "nothing left to stamp")
    }

    func testRejectionMarksTheRecord() async throws {
        let id = try await existingRemoteRecipe(title: "Original")
        let r = try recipe(id)
        r.title = "Bad"
        engine.stampAll()
        let sentHlc = try XCTUnwrap(JSONValue.parse(r.fieldClocks)?["title"]?.string)
        let key = "recipe|\(id.uuidString.lowercased())"
        var received = Set<String>()
        let resp: JSONValue = ["changes": [], "rejected": [["type": "recipe", "id": .string(id.uuidString.lowercased()),
                                                            "reason": "invalid_record", "detail": "nope"]]]
        _ = try await engine.applyPage(resp, space: space, sent: [(key, "title", sentHlc)], received: &received)
        XCTAssertEqual(r.syncIssue, "invalid_record: nope")
        XCTAssertEqual(dirty(r), [])
    }

    func testLargePageAppliesEveryRecordOnce() async throws {
        let ids = (0..<(SyncEngine.applySlice * 4 + 3)).map { _ in UUID() }
        var received = Set<String>()
        let page: JSONValue = ["changes": .array(ids.map { change($0, title: "R", hlc: hlc(nowMs() - 1000)) })]
        let first = try await engine.applyPage(page, space: space, received: &received)
        XCTAssertTrue(first.changed)
        XCTAssertEqual(try context.fetchCount(FetchDescriptor<Recipe>()), ids.count)
        // Applying the same page again (the cursor wasn't saved) changes nothing.
        let again = try await engine.applyPage(page, space: space, received: &received)
        XCTAssertFalse(again.changed)
        XCTAssertEqual(try context.fetchCount(FetchDescriptor<Recipe>()), ids.count)
        XCTAssertEqual(try context.fetchCount(FetchDescriptor<Recipe>(predicate: #Predicate { $0.pendingSync })), 0)
    }
}
