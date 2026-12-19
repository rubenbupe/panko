import Foundation
import EventKit
import SwiftData
import PankoKit

// Reminders mirror (iOS and Mac). A Reminders list linked to a space (per device, Settings › General › Shopping list ›
// Reminders) mirrors that space's shopping list both ways:
//
// - Each mirrored reminder holds its item's link in `EKReminder.url` (`panko://shopping/item/<uuid>`), so every
//   device and every person sharing the iCloud list sees which item it is. Several reminders with the same link (two
//   devices created one before iCloud delivered the other's): the oldest stays, the rest are removed.
// - A reminder without a link (Siri's "add milk to the shopping list", or typed in Reminders) becomes ONE item (the
//   reminder isn't split: "milk and bread" is one item) with a name-based id,
//   `uuidv5(NS, "reminder:<space>\n<external id>\n0")`, so two devices that both import it write the same record and
//   Panko sync merges it. The reminder then gets the link and stays.
// - Item edits, check/uncheck and deletion reach the reminder, and the reminder's title, completion and deletion reach
//   the item. Both changed since the last run: the later modification wins, per field.
// - Deletion never resurrects: this device keeps, per item, the last state it saw on each side (`MirrorStateStore`).
//   A reminder that this device had seen and that is gone was deleted in Reminders (the item is trashed); a linked
//   reminder whose item is a tombstone was deleted in Panko (the reminder is removed). A reminder whose item hasn't
//   reached this device yet is left alone, and an item whose reminder this device never saw is never trashed.
// - New reminders are only created for unchecked items (linking a list doesn't copy the bought history).

/// One reminder as the mirror sees it.
struct MirrorReminder: Equatable, Sendable {
    /// `calendarItemIdentifier` (this device).
    let id: String
    /// `calendarItemExternalIdentifier`, the same on every device sharing the list; `id` when missing.
    let externalID: String
    var title: String
    var completed: Bool
    /// The Panko item in the reminder's link.
    var itemID: UUID?
    var created: Date?
    var modified: Date?

    init(id: String, externalID: String? = nil, title: String, completed: Bool = false, itemID: UUID? = nil,
         created: Date? = nil, modified: Date? = nil) {
        self.id = id
        self.externalID = externalID.flatMap { $0.isEmpty ? nil : $0 } ?? id
        self.title = title
        self.completed = completed
        self.itemID = itemID
        self.created = created
        self.modified = modified
    }

    static let linkPrefix = "panko://shopping/item/"
    static func link(_ itemID: UUID) -> URL { URL(string: linkPrefix + itemID.uuidString.lowercased())! }
    static func itemID(from url: URL?) -> UUID? {
        guard let s = url?.absoluteString, s.lowercased().hasPrefix(linkPrefix) else { return nil }
        return UUID(uuidString: String(s.dropFirst(linkPrefix.count)))
    }
}

/// One shopping item of the space (also tombstones).
struct MirrorItem: Equatable {
    let id: UUID
    var text: String
    var checked: Bool
    var trashed: Bool
    var modified: Date
}

/// What this device last saw on each side for an item (both sides agree after a run).
struct MirrorFingerprint: Codable, Equatable {
    var itemText: String
    var reminderTitle: String
    var checked: Bool
    var completed: Bool
}

struct ReminderList: Identifiable, Equatable, Sendable {
    let id: String
    let title: String
}

struct ReminderUpdate: Equatable, Sendable {
    let id: String
    var title: String?
    var completed: Bool?
    var itemID: UUID?
}

struct ReminderCreate: Equatable, Sendable {
    let itemID: UUID
    let title: String
    let completed: Bool
}

struct ReminderChanges: Equatable, Sendable {
    var remove: [String] = []
    var update: [ReminderUpdate] = []
    var create: [ReminderCreate] = []
    var isEmpty: Bool { remove.isEmpty && update.isEmpty && create.isEmpty }
}

struct ItemUpdate: Equatable {
    let id: UUID
    var line: String?
    var checked: Bool?
}

struct ItemChanges: Equatable {
    var create: [(id: UUID, line: String)] = []
    var update: [ItemUpdate] = []
    var trash: [UUID] = []
    var isEmpty: Bool { create.isEmpty && update.isEmpty && trash.isEmpty }

    static func == (a: ItemChanges, b: ItemChanges) -> Bool {
        a.create.map(\.id) == b.create.map(\.id) && a.create.map(\.line) == b.create.map(\.line)
            && a.update == b.update && a.trash == b.trash
    }
}

/// The Reminders side, behind a protocol so tests can use an in-memory fake. Async methods run off the main thread.
protocol ReminderStore: AnyObject, Sendable {
    /// Every Reminders list on the device (nil without access).
    func lists() async -> [ReminderList]?
    /// Every reminder of a list, completed ones too; nil when the list no longer exists.
    func reminders(in listID: String) async -> [MirrorReminder]?
    /// Applies the changes in one commit (nothing is kept when it throws).
    func apply(_ changes: ReminderChanges, in listID: String) async throws
}

/// EventKit implementation.
final class EventKitReminderStore: ReminderStore, @unchecked Sendable {
    let store = EKEventStore()

    static var hasAccess: Bool { EKEventStore.authorizationStatus(for: .reminder) == .fullAccess }

    func lists() async -> [ReminderList]? {
        guard Self.hasAccess else { return nil }
        return store.calendars(for: .reminder)
            .map { ReminderList(id: $0.calendarIdentifier, title: $0.title) }
            .sorted { $0.title.localizedStandardCompare($1.title) == .orderedAscending }
    }

    func reminders(in listID: String) async -> [MirrorReminder]? {
        guard Self.hasAccess, let calendar = store.calendar(withIdentifier: listID) else { return nil }
        let predicate = store.predicateForReminders(in: [calendar])
        return await withCheckedContinuation { continuation in
            store.fetchReminders(matching: predicate) { reminders in
                let items = (reminders ?? []).map {
                    MirrorReminder(id: $0.calendarItemIdentifier, externalID: $0.calendarItemExternalIdentifier,
                                   title: $0.title ?? "", completed: $0.isCompleted, itemID: MirrorReminder.itemID(from: $0.url),
                                   created: $0.creationDate, modified: $0.lastModifiedDate)
                }
                continuation.resume(returning: items)
            }
        }
    }

    func apply(_ changes: ReminderChanges, in listID: String) async throws {
        guard !changes.isEmpty else { return }
        do {
            for id in changes.remove {
                guard let reminder = store.calendarItem(withIdentifier: id) as? EKReminder else { continue }
                try store.remove(reminder, commit: false)
            }
            for change in changes.update {
                guard let reminder = store.calendarItem(withIdentifier: change.id) as? EKReminder else { continue }
                if let title = change.title { reminder.title = title }
                if let completed = change.completed { reminder.isCompleted = completed }
                if let itemID = change.itemID { reminder.url = MirrorReminder.link(itemID) }
                try store.save(reminder, commit: false)
            }
            if !changes.create.isEmpty {
                guard let calendar = store.calendar(withIdentifier: listID) else { throw CocoaError(.fileNoSuchFile) }
                for item in changes.create {
                    let reminder = EKReminder(eventStore: store)
                    reminder.calendar = calendar
                    reminder.title = item.title
                    reminder.isCompleted = item.completed
                    reminder.url = MirrorReminder.link(item.itemID)
                    try store.save(reminder, commit: false)
                }
            }
            try store.commit()
        } catch {
            store.reset()
            throw error
        }
    }
}

/// The plan of one run for one space and list: pure, so it can be tested.
struct MirrorPlan: Equatable {
    var reminders = ReminderChanges()
    var items = ItemChanges()
    var state: [UUID: MirrorFingerprint] = [:]

    static func itemID(space: String, externalID: String, index: Int = 0) -> UUID {
        UUID(uuidString: PankoIds.uuidv5(namespace: PankoIds.namespace, name: "reminder:\(space)\n\(externalID)\n\(index)"))!
    }

    /// - Parameters:
    ///   - items: every shopping item of the space this device has, tombstones included.
    ///   - state: what this device saw last time (`MirrorStateStore`).
    ///   - display: an item's text for a typed line ("" when it has no name), as the list would show it.
    static func make(space: String, reminders: [MirrorReminder], items: [UUID: MirrorItem],
                     state: [UUID: MirrorFingerprint], display: (String) -> String) -> MirrorPlan {
        var plan = MirrorPlan(state: state)

        // 1. Linked reminders, one per item: the oldest stays.
        var byItem: [UUID: MirrorReminder] = [:]
        let linked = reminders.filter { $0.itemID != nil }
            .sorted { ($0.created ?? .distantFuture, $0.id) < ($1.created ?? .distantFuture, $1.id) }
        for r in linked {
            if byItem[r.itemID!] == nil { byItem[r.itemID!] = r } else { plan.reminders.remove.append(r.id) }
        }

        // 2. Reminders without a link: new items (only incomplete ones with a name).
        var created = Set<UUID>()
        for r in reminders where r.itemID == nil && !r.completed {
            guard !display(r.title).isEmpty else { continue }
            let id = itemID(space: space, externalID: r.externalID)
            if byItem[id] != nil || created.contains(id) {
                plan.reminders.remove.append(r.id)
                continue
            }
            if let item = items[id] {
                // Another device imported it first. Deleted since: the reminder goes too.
                if item.trashed {
                    plan.reminders.remove.append(r.id)
                } else {
                    plan.reminders.update.append(ReminderUpdate(id: r.id, itemID: id))
                    var linkedNow = r
                    linkedNow.itemID = id
                    byItem[id] = linkedNow
                }
                continue
            }
            plan.items.create.append((id, r.title))
            plan.reminders.update.append(ReminderUpdate(id: r.id, itemID: id))
            plan.state[id] = MirrorFingerprint(itemText: display(r.title), reminderTitle: r.title, checked: false, completed: false)
            created.insert(id)
        }

        // 3. Linked pairs.
        for (id, r) in byItem.sorted(by: { $0.key.uuidString < $1.key.uuidString }) {
            // Not here yet (Panko sync hasn't delivered it): wait.
            guard let item = items[id] else { continue }
            if item.trashed {
                plan.reminders.remove.append(r.id)
                plan.state[id] = nil
                continue
            }
            let seen = state[id]
            let reminderWins = (r.modified ?? .distantPast) > item.modified
            var update = ReminderUpdate(id: r.id)
            var itemUpdate = ItemUpdate(id: id)
            var fp = MirrorFingerprint(itemText: item.text, reminderTitle: r.title, checked: item.checked, completed: r.completed)

            let parsedTitle = display(r.title)
            if r.title != item.text && parsedTitle != item.text {
                let itemChanged = seen.map { item.text != $0.itemText } ?? true
                let reminderChanged = seen.map { r.title != $0.reminderTitle } ?? true
                let takeReminder = !parsedTitle.isEmpty && (reminderChanged && (!itemChanged || reminderWins))
                if takeReminder {
                    itemUpdate.line = r.title
                    fp.itemText = parsedTitle
                } else if itemChanged || parsedTitle.isEmpty {
                    update.title = item.text
                    fp.reminderTitle = item.text
                }
            }
            if r.completed != item.checked {
                let itemChanged = seen.map { item.checked != $0.checked } ?? true
                let reminderChanged = seen.map { r.completed != $0.completed } ?? true
                if reminderChanged && (!itemChanged || reminderWins) {
                    itemUpdate.checked = r.completed
                    fp.checked = r.completed
                } else {
                    update.completed = item.checked
                    fp.completed = item.checked
                }
            }
            if update.title != nil || update.completed != nil {
                // The link set in step 2 and these edits go in one update.
                if let i = plan.reminders.update.firstIndex(where: { $0.id == r.id }) {
                    update.itemID = plan.reminders.update[i].itemID
                    plan.reminders.update[i] = update
                } else {
                    plan.reminders.update.append(update)
                }
            }
            if itemUpdate.line != nil || itemUpdate.checked != nil { plan.items.update.append(itemUpdate) }
            plan.state[id] = fp
        }

        // 4. Seen before and now gone from Reminders: deleted there.
        for id in state.keys.sorted(by: { $0.uuidString < $1.uuidString }) where byItem[id] == nil && !created.contains(id) {
            if let item = items[id], !item.trashed { plan.items.trash.append(id) }
            plan.state[id] = nil
        }

        // 5. Unchecked items with no reminder: create one.
        for item in items.values.sorted(by: { $0.id.uuidString < $1.id.uuidString })
        where !item.trashed && !item.checked && byItem[item.id] == nil && state[item.id] == nil && !created.contains(item.id) {
            guard !item.text.isEmpty else { continue }
            plan.reminders.create.append(ReminderCreate(itemID: item.id, title: item.text, completed: false))
            plan.state[item.id] = MirrorFingerprint(itemText: item.text, reminderTitle: item.text, checked: false, completed: false)
        }
        return plan
    }
}

/// Which Reminders list mirrors which space, per device: `spaceId → calendarIdentifier`. Without an account the key is
/// `local` (the book on this device); signing in moves it to the personal space.
enum RemindersLinks {
    static let storageKey = "shopping.remindersLinks"
    static let local = "local"

    static func load(_ defaults: UserDefaults = .standard) -> [String: String] {
        (defaults.dictionary(forKey: storageKey) as? [String: String]) ?? [:]
    }

    static func save(_ links: [String: String], _ defaults: UserDefaults = .standard) {
        if links.isEmpty { defaults.removeObject(forKey: storageKey) } else { defaults.set(links, forKey: storageKey) }
    }

    /// Links `listID` to `space` (nil = None). A list mirrors one space at most: it's unlinked from any other.
    static func linking(_ links: [String: String], space: String, to listID: String?) -> [String: String] {
        var out = links.filter { $0.value != listID || listID == nil }
        out[space] = listID
        return out
    }

    /// Drops links whose space is gone (`spaces`, nil = unknown, keep) or whose list was deleted (`lists`, nil =
    /// unknown), and moves the signed-out `local` link to the personal space when that space has none.
    static func reconciled(_ links: [String: String], spaces: Set<String>?, personal: String?, lists: Set<String>?) -> [String: String] {
        var out = links
        if let personal, let local = out[local] {
            out.removeValue(forKey: Self.local)
            if out[personal] == nil, !out.values.contains(local) { out[personal] = local }
        }
        if let spaces { out = out.filter { spaces.contains($0.key) } }
        if let lists { out = out.filter { lists.contains($0.value) } }
        return out
    }
}

/// Per-device mirror state (not synced): `space → itemId → MirrorFingerprint`.
final class MirrorStateStore {
    static let storageKey = "shopping.remindersMirror"
    private let defaults: UserDefaults

    init(defaults: UserDefaults = .standard) { self.defaults = defaults }

    private var all: [String: Data] {
        get { (defaults.dictionary(forKey: Self.storageKey) as? [String: Data]) ?? [:] }
        set { if newValue.isEmpty { defaults.removeObject(forKey: Self.storageKey) } else { defaults.set(newValue, forKey: Self.storageKey) } }
    }

    func load(_ space: String) -> [UUID: MirrorFingerprint] {
        guard let data = all[space], let decoded = try? JSONDecoder().decode([String: MirrorFingerprint].self, from: data) else { return [:] }
        return Dictionary(uniqueKeysWithValues: decoded.compactMap { key, value in UUID(uuidString: key).map { ($0, value) } })
    }

    func save(_ state: [UUID: MirrorFingerprint], for space: String) {
        var all = all
        if state.isEmpty {
            all[space] = nil
        } else {
            let plain = Dictionary(uniqueKeysWithValues: state.map { ($0.key.uuidString.lowercased(), $0.value) })
            all[space] = try? JSONEncoder().encode(plain)
        }
        self.all = all
    }

    func clear(_ space: String) { save([:], for: space) }

    /// Keeps only the spaces in `spaces` (unlinked spaces lose their state).
    func keep(_ spaces: Set<String>) {
        let all = all
        self.all = all.filter { spaces.contains($0.key) }
    }

    func move(from: String, to: String) {
        var all = all
        guard let data = all.removeValue(forKey: from) else { return }
        all[to] = data
        self.all = all
    }
}

extension ShoppingService {
    /// The list's text for an item ("2 l milk").
    static func displayText(_ item: ShoppingItem) -> String {
        item.quantityText.map { "\($0) \(item.name)" } ?? item.name
    }

    /// The text an item typed as `line` would show ("" when it has no name).
    static func displayText(line: String) -> String {
        let p = IngredientParser.parse(line)
        guard !p.isSection, !p.name.isEmpty else { return "" }
        let item = ShoppingItem(name: p.name, quantity: p.quantity.map { max($0, p.quantityMax ?? 0) }, unit: p.unit,
                                category: "", recipeTitle: nil)
        return displayText(item)
    }

    /// Every item of a space (`RemindersLinks.local`: the items without a space), tombstones included.
    static func items(space: String, in context: ModelContext) -> [ShoppingItem] {
        if space == RemindersLinks.local {
            return (try? context.fetch(FetchDescriptor<ShoppingItem>(predicate: #Predicate { $0.spaceID == nil }))) ?? []
        }
        return (try? context.fetch(FetchDescriptor<ShoppingItem>(predicate: #Predicate { $0.spaceID == space }))) ?? []
    }

    /// Applies the mirror's item changes and saves. `target` nil: local items without a space.
    @discardableResult
    static func apply(_ changes: ItemChanges, existing: [UUID: ShoppingItem], target: Target?, to context: ModelContext) -> Bool {
        guard !changes.isEmpty else { return true }
        for (id, line) in changes.create {
            guard existing[id] == nil,
                  ((try? context.fetchCount(FetchDescriptor<ShoppingItem>(predicate: #Predicate { $0.id == id }))) ?? 0) == 0 else { continue }
            let p = IngredientParser.parse(line)
            guard !p.isSection, !p.name.isEmpty else { continue }
            let item = ShoppingItem(name: p.name, quantity: p.quantity.map { max($0, p.quantityMax ?? 0) }, unit: p.unit,
                                    category: ShoppingCategorizer.categorize(p.name), recipeTitle: nil)
            item.id = id
            if let target {
                item.spaceID = target.spaceID
                item.offSpace = target.hidden
            }
            context.insert(item)
        }
        for change in changes.update {
            guard let item = existing[change.id] else { continue }
            if let line = change.line {
                let p = IngredientParser.parse(line)
                if !p.isSection, !p.name.isEmpty {
                    if p.name != item.name { item.category = ShoppingCategorizer.categorize(p.name) }
                    item.name = p.name
                    item.quantity = p.quantity.map { max($0, p.quantityMax ?? 0) }
                    item.unit = p.unit
                }
            }
            if let checked = change.checked { item.isChecked = checked }
            item.touch()
        }
        for id in changes.trash {
            guard let item = existing[id], !item.trashed else { continue }
            item.trashed = true
            item.touch()
        }
        do {
            try context.save()
            return true
        } catch {
            NSLog("[Reminders] Could not save the shopping list: \(error.localizedDescription)")
            return false
        }
    }
}

/// Runs the mirror for every linked space.
@MainActor
final class RemindersMirror {
    static let shared = RemindersMirror()

    struct SpaceResult: Equatable {
        let spaceKey: String
        /// Changes made on either side.
        let changes: Int
    }

    enum Outcome: Equatable {
        /// No list linked: the mirror is off.
        case off
        case noAccess
        case done([SpaceResult])
    }

    private lazy var reminderStore = EventKitReminderStore()
    private var current: Task<[SpaceResult], Never>?
    private var rerun = false
    private var observers: [NSObjectProtocol] = []
    private var debounce: Task<Void, Never>?

    static var isEnabled: Bool { !RemindersLinks.load().isEmpty }

    /// The shared EventKit store (Settings asks for access through it).
    var eventStore: EKEventStore { reminderStore.store }
    func lists() async -> [ReminderList]? { await reminderStore.lists() }

    /// App became active: mirror after launch work settles, and watch both sides while the app runs.
    func appDidBecomeActive() {
        guard !LaunchArgs.isUnitTesting, Self.isEnabled, EventKitReminderStore.hasAccess else { return }
        startObserving()
        schedule(after: .seconds(2))
    }

    /// Links changed in Settings: mirror now, and start or stop watching.
    func linksChanged() {
        MirrorStateStore().keep(Set(RemindersLinks.load().keys))
        guard Self.isEnabled, EventKitReminderStore.hasAccess else {
            stopObserving()
            return
        }
        startObserving()
        schedule(after: .zero)
    }

    private func startObserving() {
        guard observers.isEmpty else { return }
        // Reminders changed anywhere (Siri, the Reminders app, iCloud) while Panko runs; our own commits fire it too,
        // and that run finds nothing to do.
        observers.append(NotificationCenter.default.addObserver(forName: .EKEventStoreChanged, object: reminderStore.store, queue: .main) { _ in
            Task { @MainActor in RemindersMirror.shared.schedule(after: .seconds(1)) }
        })
        // Local edits and changes applied by Panko sync (both save the store).
        observers.append(NotificationCenter.default.addObserver(forName: ModelContext.didSave, object: nil, queue: .main) { _ in
            Task { @MainActor in RemindersMirror.shared.schedule(after: .seconds(2)) }
        })
    }

    private func stopObserving() {
        for observer in observers { NotificationCenter.default.removeObserver(observer) }
        observers = []
        debounce?.cancel()
    }

    private func schedule(after delay: Duration) {
        debounce?.cancel()
        debounce = Task {
            if delay > .zero { try? await Task.sleep(for: delay) }
            guard !Task.isCancelled else { return }
            _ = await run()
        }
    }

    /// Mirrors every linked list. One run at a time: a call during a run waits for it and makes it go round once more.
    func run() async -> Outcome {
        guard !LaunchArgs.isUnitTesting, Self.isEnabled else { return .off }
        guard EventKitReminderStore.hasAccess else { return .noAccess }
        if let current {
            rerun = true
            return .done(await current.value)
        }
        let task = Task { @MainActor in
            var totals: [String: Int] = [:]
            repeat {
                rerun = false
                for result in await runOnce() { totals[result.spaceKey, default: 0] += result.changes }
            } while rerun
            return totals.map { SpaceResult(spaceKey: $0.key, changes: $0.value) }.sorted { $0.spaceKey < $1.spaceKey }
        }
        current = task
        let results = await task.value
        current = nil
        if !Self.isEnabled { stopObserving() }
        if results.contains(where: { $0.changes > 0 }) { SyncEngine.shared.scheduleSync(delay: 0.5) }
        return .done(results)
    }

    private func runOnce() async -> [SpaceResult] {
        let account = AccountStore.shared
        let spaces: Set<String>? = account.isSignedIn
            ? (account.spacesFetchedAt == nil ? nil : Set(account.spaces.filter(\.canWrite).map(\.id)))
            : [RemindersLinks.local]
        // An empty answer is not trusted to drop links (the store may not have loaded yet).
        let lists = await reminderStore.lists().map { Set($0.map(\.id)) }.flatMap { $0.isEmpty ? nil : $0 }
        let before = RemindersLinks.load()
        let personal = account.isSignedIn ? account.personalSpaceID : nil
        let links = RemindersLinks.reconciled(before, spaces: spaces, personal: personal, lists: lists)
        let states = MirrorStateStore()
        if links != before {
            if let personal, before[RemindersLinks.local] != nil, links[personal] == before[RemindersLinks.local] {
                states.move(from: RemindersLinks.local, to: personal)
            }
            RemindersLinks.save(links)
            states.keep(Set(links.keys))
        }
        var results: [SpaceResult] = []
        for (spaceKey, listID) in links.sorted(by: { $0.key < $1.key }) {
            // Signed in, a link to a space this device doesn't list yet waits for the space list.
            if account.isSignedIn, !account.spaces.contains(where: { $0.id == spaceKey && $0.canWrite }) { continue }
            let target = spaceKey == RemindersLinks.local
                ? nil
                : ShoppingService.Target(spaceID: spaceKey, hidden: SyncEngine.shared.isOffSpace(spaceKey))
            if let n = await Self.mirror(listID, spaceKey: spaceKey, target: target, reminders: reminderStore,
                                         context: RecipeStore.context, states: states) {
                results.append(SpaceResult(spaceKey: spaceKey, changes: n))
            }
        }
        return results
    }

    /// One list against one space: read Reminders (off the main thread), plan, write the shopping list (main), then
    /// write Reminders, and only then remember the new state. Returns the number of changes, or nil when nothing
    /// could be done (list gone, save or commit failed).
    static func mirror(_ listID: String, spaceKey: String, target: ShoppingService.Target?, reminders: ReminderStore,
                       context: ModelContext, states: MirrorStateStore) async -> Int? {
        guard let fetched = await reminders.reminders(in: listID) else { return nil }
        let models = ShoppingService.items(space: spaceKey, in: context)
        var byID: [UUID: ShoppingItem] = [:]
        for item in models { byID[item.id] = item }
        let items = byID.mapValues {
            MirrorItem(id: $0.id, text: ShoppingService.displayText($0), checked: $0.isChecked, trashed: $0.trashed, modified: $0.updatedAt)
        }
        let plan = MirrorPlan.make(space: spaceKey, reminders: fetched, items: items, state: states.load(spaceKey),
                                   display: ShoppingService.displayText(line:))
        guard ShoppingService.apply(plan.items, existing: byID, target: target, to: context) else { return nil }
        do {
            try await reminders.apply(plan.reminders, in: listID)
        } catch {
            // The old state stays: the next run sees the same differences again.
            NSLog("[Reminders] Could not update Reminders: \(error.localizedDescription)")
            return nil
        }
        states.save(plan.state, for: spaceKey)
        let r = plan.reminders, i = plan.items
        let n = r.remove.count + r.update.count + r.create.count + i.create.count + i.update.count + i.trash.count
        if n > 0 { NSLog("[Reminders] \(spaceKey): \(n) changes") }
        return n
    }

    /// Name of a link's space for the UI and Siri.
    static func spaceName(_ key: String) -> String {
        if key == RemindersLinks.local { return String(localized: "Mis recetas", comment: "nombre del espacio personal") }
        return AccountStore.shared.spaces.first { $0.id == key }?.displayName ?? key
    }
}

#if DEBUG
extension RemindersMirror {
    /// `-remindersMirrorTest`: creates its own Reminders list and reminder, links the list to the active space, checks
    /// both directions and cleans up (its item trashed, the list deleted, the previous links restored).
    static func selfTest() async {
        func log(_ s: String) { NSLog("[RemindersTest] \(s)") }
        let mirror = RemindersMirror.shared
        let store = mirror.eventStore
        _ = try? await store.requestFullAccessToReminders()
        guard EventKitReminderStore.hasAccess, let source = store.defaultCalendarForNewReminders()?.source ?? store.sources.first else {
            return log("FAIL no access")
        }
        let previous = RemindersLinks.load()
        let calendar = EKCalendar(for: .reminder, eventStore: store)
        calendar.title = "Panko Mirror Test"
        calendar.source = source
        do { try store.saveCalendar(calendar, commit: true) } catch { return log("FAIL list: \(error)") }
        defer {
            RemindersLinks.save(previous)
            try? store.removeCalendar(calendar, commit: true)
            mirror.linksChanged()
            log("cleaned up")
        }
        let reminder = EKReminder(eventStore: store)
        reminder.calendar = calendar
        reminder.title = "2 mirror test apples"
        do { try store.save(reminder, commit: true) } catch { return log("FAIL reminder: \(error)") }

        let account = AccountStore.shared
        let space = account.isSignedIn ? (account.activeSpace?.id ?? RemindersLinks.local) : RemindersLinks.local
        RemindersLinks.save(RemindersLinks.linking(previous, space: space, to: calendar.calendarIdentifier))
        log("linked to \(spaceName(space)); run 1: \(await mirror.run())")
        let id = MirrorPlan.itemID(space: space, externalID: reminder.calendarItemExternalIdentifier ?? reminder.calendarItemIdentifier)
        let context = RecipeStore.context
        guard let item = try? context.fetch(FetchDescriptor<ShoppingItem>(predicate: #Predicate { $0.id == id })).first else {
            return log("FAIL no item")
        }
        store.refreshSourcesIfNecessary()
        let linked = (store.calendarItem(withIdentifier: reminder.calendarItemIdentifier) as? EKReminder)?.url
        log("item «\(ShoppingService.displayText(item))» space=\(item.spaceID ?? "nil") reminder url=\(linked?.absoluteString ?? "nil")")

        item.isChecked = true
        item.touch()
        try? context.save()
        log("run 2 (checked in Panko): \(await mirror.run())")
        let completed = (store.calendarItem(withIdentifier: reminder.calendarItemIdentifier) as? EKReminder)?.isCompleted
        log("reminder completed=\(completed.map(String.init) ?? "nil")")

        if let r = store.calendarItem(withIdentifier: reminder.calendarItemIdentifier) as? EKReminder {
            r.isCompleted = false
            r.title = "3 mirror test apples"
            try? store.save(r, commit: true)
        }
        log("run 3 (edited in Reminders): \(await mirror.run())")
        log("item «\(ShoppingService.displayText(item))» checked=\(item.isChecked)")

        item.trashed = true
        item.touch()
        try? context.save()
        log("run 4 (deleted in Panko): \(await mirror.run())")
        let gone = store.calendarItem(withIdentifier: reminder.calendarItemIdentifier) == nil
        log(gone ? "PASS reminder removed" : "FAIL reminder still there")
    }
}
#endif
