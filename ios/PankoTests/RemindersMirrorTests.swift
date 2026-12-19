import XCTest
import SwiftData
@testable import Panko

/// In-memory Reminders. Two devices share one instance when iCloud has delivered everything, or use `copy()` to
/// model a device that hasn't received the other's changes yet.
final class FakeReminderStore: ReminderStore, @unchecked Sendable {
    var items: [MirrorReminder] = []
    var listID = "list"
    var failCommit = false
    private var next = 0

    func copy() -> FakeReminderStore {
        let other = FakeReminderStore()
        other.items = items
        other.next = next + 1000
        return other
    }

    @discardableResult
    func add(_ title: String, completed: Bool = false, itemID: UUID? = nil, created: Date = Date()) -> MirrorReminder {
        next += 1
        let r = MirrorReminder(id: "r\(next)", externalID: "ext-r\(next)", title: title, completed: completed, itemID: itemID,
                               created: created, modified: created)
        items.append(r)
        return r
    }

    func edit(_ id: String, _ change: (inout MirrorReminder) -> Void) {
        guard let i = items.firstIndex(where: { $0.id == id }) else { return }
        items[i].modified = Date()
        change(&items[i])
    }

    func lists() async -> [ReminderList]? { [ReminderList(id: listID, title: "Shopping")] }

    func reminders(in listID: String) async -> [MirrorReminder]? { listID == self.listID ? items : nil }

    func apply(_ changes: ReminderChanges, in listID: String) async throws {
        if failCommit { throw CocoaError(.fileWriteUnknown) }
        items.removeAll { changes.remove.contains($0.id) }
        for u in changes.update {
            edit(u.id) { r in
                if let title = u.title { r.title = title }
                if let completed = u.completed { r.completed = completed }
                if let itemID = u.itemID { r.itemID = itemID }
            }
        }
        for c in changes.create { add(c.title, completed: c.completed, itemID: c.itemID) }
    }
}

/// Reminders mirror (`RemindersMirror`, docs/FEATURES.md "Reminders mirror"): both directions, no duplicates across
/// devices, no resurrection after a delete, LWW conflicts and the right space.
@MainActor
final class RemindersMirrorTests: XCTestCase {
    private var containers: [ModelContainer] = []
    private var suites: [String] = []
    private let space = "space-a"

    override func tearDown() {
        for name in suites { UserDefaults().removePersistentDomain(forName: name) }
        super.tearDown()
    }

    private func device() -> (ModelContext, MirrorStateStore) {
        let container = PankoStore.inMemory()
        containers.append(container)
        let name = "panko.tests.reminders.\(UUID().uuidString)"
        suites.append(name)
        return (container.mainContext, MirrorStateStore(defaults: UserDefaults(suiteName: name)!))
    }

    @discardableResult
    private func run(_ reminders: FakeReminderStore, _ device: (ModelContext, MirrorStateStore),
                     hidden: Bool = false) async -> Int? {
        await RemindersMirror.mirror(reminders.listID, spaceKey: space, target: .init(spaceID: space, hidden: hidden),
                                     reminders: reminders, context: device.0, states: device.1)
    }

    private func items(_ context: ModelContext) -> [ShoppingItem] {
        (try? context.fetch(FetchDescriptor<ShoppingItem>(sortBy: [SortDescriptor(\.createdAt)]))) ?? []
    }

    private func addItem(_ name: String, id: UUID = UUID(), to context: ModelContext) -> ShoppingItem {
        let item = ShoppingItem(name: name, quantity: nil, unit: nil, category: "", recipeTitle: nil)
        item.id = id
        item.spaceID = space
        context.insert(item)
        try? context.save()
        return item
    }

    func testSiriReminderBecomesAnItemAndStaysLinked() async throws {
        let reminders = FakeReminderStore()
        let siri = reminders.add("leche")
        let phone = device()
        await run(reminders, phone)

        let item = try XCTUnwrap(items(phone.0).first)
        XCTAssertEqual(items(phone.0).count, 1)
        XCTAssertEqual(item.name, "leche")
        XCTAssertEqual(item.spaceID, space)
        XCTAssertEqual(item.id, MirrorPlan.itemID(space: space, externalID: siri.externalID))
        XCTAssertEqual(reminders.items.count, 1, "the reminder stays")
        XCTAssertEqual(reminders.items.first?.itemID, item.id)

        // Nothing left to do on the next run.
        let changes = await run(reminders, phone)
        XCTAssertEqual(changes, 0)
    }

    func testItemsLandInTheirSpaceEvenWhenItIsNotActive() async throws {
        let reminders = FakeReminderStore()
        reminders.add("pan")
        let phone = device()
        let visible = addItem("pan", id: UUID(), to: phone.0)
        visible.spaceID = "other-space"
        try phone.0.save()
        await run(reminders, phone, hidden: true)

        let imported = try XCTUnwrap(items(phone.0).first { $0.spaceID == space })
        XCTAssertTrue(imported.offSpace, "hidden from the active space's list")
        XCTAssertEqual(items(phone.0).filter { $0.spaceID == "other-space" }.count, 1, "the other space is untouched")
    }

    func testTwoDevicesImportingTheSameReminderMakeOneRecord() async throws {
        let reminders = FakeReminderStore()
        reminders.add("2 tomates")
        let phone = device(), mac = device()
        // The Mac reads Reminders before the phone's link arrives through iCloud.
        let macView = reminders.copy()
        await run(reminders, phone)
        await run(macView, mac)

        let a = try XCTUnwrap(items(phone.0).first), b = try XCTUnwrap(items(mac.0).first)
        XCTAssertEqual(a.id, b.id, "same record: Panko sync merges it")
        XCTAssertEqual(items(phone.0).count, 1)
        XCTAssertEqual(items(mac.0).count, 1)
        XCTAssertEqual(reminders.items.count, 1)
        XCTAssertEqual(macView.items.count, 1)
    }

    func testTwoDevicesCreatingRemindersForOneItemKeepTheOldest() async throws {
        let id = UUID()
        let phone = device(), mac = device()
        _ = addItem("arroz", id: id, to: phone.0)
        _ = addItem("arroz", id: id, to: mac.0)
        let phoneReminders = FakeReminderStore()
        await run(phoneReminders, phone)
        let macReminders = FakeReminderStore()
        await run(macReminders, mac)
        XCTAssertEqual(phoneReminders.items.count, 1)
        XCTAssertEqual(macReminders.items.count, 1)

        // iCloud delivers both: each device keeps the oldest and removes the other.
        let merged = FakeReminderStore()
        merged.items = phoneReminders.items + macReminders.items.map {
            MirrorReminder(id: "mac-" + $0.id, title: $0.title, itemID: $0.itemID,
                           created: ($0.created ?? Date()).addingTimeInterval(5), modified: $0.modified)
        }
        await run(merged, mac)
        await run(merged, phone)
        XCTAssertEqual(merged.items.count, 1)
        XCTAssertEqual(merged.items.first?.id, phoneReminders.items.first?.id)
        XCTAssertEqual(items(phone.0).filter { !$0.trashed }.count, 1)
        XCTAssertEqual(items(mac.0).filter { !$0.trashed }.count, 1)
    }

    func testDeletingInRemindersTrashesTheItemForGood() async throws {
        let reminders = FakeReminderStore()
        let siri = reminders.add("huevos")
        let phone = device()
        await run(reminders, phone)
        reminders.items.removeAll { $0.id == siri.id }
        await run(reminders, phone)

        let item = try XCTUnwrap(items(phone.0).first)
        XCTAssertTrue(item.trashed)
        await run(reminders, phone)
        XCTAssertTrue(reminders.items.isEmpty, "a trashed item doesn't get a new reminder")
        XCTAssertEqual(items(phone.0).count, 1)
        XCTAssertTrue(items(phone.0)[0].trashed)
    }

    func testDeletingInPankoRemovesTheReminderForGood() async throws {
        let reminders = FakeReminderStore()
        reminders.add("harina")
        let phone = device(), mac = device()
        await run(reminders, phone)
        let item = try XCTUnwrap(items(phone.0).first)
        item.trashed = true
        item.touch()
        try phone.0.save()
        await run(reminders, phone)
        XCTAssertTrue(reminders.items.isEmpty)

        // Another device that still had the reminder (iCloud lag) and receives the tombstone through Panko sync
        // removes it instead of importing it again.
        let stale = FakeReminderStore()
        stale.items = [MirrorReminder(id: "x", externalID: nil, title: "harina", itemID: item.id)]
        let tombstone = addItem("harina", id: item.id, to: mac.0)
        tombstone.trashed = true
        try mac.0.save()
        await run(stale, mac)
        XCTAssertTrue(stale.items.isEmpty)
        XCTAssertEqual(items(mac.0).filter { !$0.trashed }.count, 0)
    }

    func testAReminderForAnItemNotSyncedYetIsLeftAlone() async throws {
        let reminders = FakeReminderStore()
        let future = UUID()
        reminders.add("sal", itemID: future)
        let phone = device()
        await run(reminders, phone)
        XCTAssertEqual(reminders.items.count, 1, "not deleted while the item hasn't arrived")
        XCTAssertTrue(items(phone.0).isEmpty, "and not imported as a new item")

        // The item arrives: now they're linked.
        _ = addItem("sal", id: future, to: phone.0)
        let changes = await run(reminders, phone)
        XCTAssertEqual(changes, 0)
        XCTAssertEqual(reminders.items.count, 1)
    }

    func testCheckAndUncheckBothWays() async throws {
        let reminders = FakeReminderStore()
        let r = reminders.add("aceite")
        let phone = device()
        await run(reminders, phone)
        let item = try XCTUnwrap(items(phone.0).first)

        reminders.edit(r.id) { $0.completed = true }
        await run(reminders, phone)
        XCTAssertTrue(item.isChecked)

        item.isChecked = false
        item.touch()
        try phone.0.save()
        await run(reminders, phone)
        XCTAssertEqual(reminders.items.first?.completed, false)

        // A new unchecked item in Panko gets a reminder.
        _ = addItem("vinagre", to: phone.0)
        await run(reminders, phone)
        XCTAssertEqual(Set(reminders.items.map(\.title)), ["aceite", "vinagre"])
    }

    func testConflictGoesToTheLaterChange() async throws {
        let reminders = FakeReminderStore()
        let r = reminders.add("queso")
        let phone = device()
        await run(reminders, phone)
        let item = try XCTUnwrap(items(phone.0).first)

        // Both renamed; Reminders is later.
        item.name = "queso rallado"
        item.updatedAt = Date().addingTimeInterval(-60)
        try phone.0.save()
        reminders.edit(r.id) { $0.title = "queso fresco"; $0.modified = Date() }
        await run(reminders, phone)
        XCTAssertEqual(item.name, "queso fresco")
        XCTAssertEqual(reminders.items.first?.title, "queso fresco")

        // Both renamed again; Panko is later.
        reminders.edit(r.id) { $0.title = "queso azul"; $0.modified = Date().addingTimeInterval(-60) }
        item.name = "queso curado"
        item.updatedAt = Date()
        try phone.0.save()
        await run(reminders, phone)
        XCTAssertEqual(item.name, "queso curado")
        XCTAssertEqual(reminders.items.first?.title, "queso curado")
    }

    func testFailedRemindersCommitKeepsTheOldState() async throws {
        let reminders = FakeReminderStore()
        let phone = device()
        _ = addItem("cebolla", to: phone.0)
        reminders.failCommit = true
        let failed = await run(reminders, phone)
        XCTAssertNil(failed)
        XCTAssertTrue(phone.1.load(space).isEmpty, "no state for a reminder that wasn't created")

        reminders.failCommit = false
        await run(reminders, phone)
        XCTAssertEqual(reminders.items.count, 1)
        XCTAssertFalse(try XCTUnwrap(items(phone.0).first).trashed)
    }

    func testOneListPerSpaceAndReconcile() {
        var links = RemindersLinks.linking([:], space: "a", to: "list1")
        links = RemindersLinks.linking(links, space: "b", to: "list1")
        XCTAssertEqual(links, ["b": "list1"], "a list mirrors one space at most")
        links = RemindersLinks.linking(links, space: "a", to: "list2")
        links = RemindersLinks.linking(links, space: "b", to: nil)
        XCTAssertEqual(links, ["a": "list2"])

        XCTAssertEqual(RemindersLinks.reconciled(["a": "l1", "gone": "l2"], spaces: ["a"], personal: nil, lists: nil), ["a": "l1"])
        XCTAssertEqual(RemindersLinks.reconciled(["a": "l1", "b": "deleted"], spaces: nil, personal: nil, lists: ["l1"]), ["a": "l1"])
        XCTAssertEqual(RemindersLinks.reconciled([RemindersLinks.local: "l1"], spaces: ["me"], personal: "me", lists: nil), ["me": "l1"])
    }
}
