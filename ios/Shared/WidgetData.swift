import Foundation
import Security
import AppIntents
#if canImport(WidgetKit)
import WidgetKit
#endif

// Home Screen widget data, shared between the app and the extension (`Shared/` folder).
//
// The app does NOT share its SwiftData store (it stays in its Application Support, where the user's recipes
// live): it writes to the shared store (`WidgetStore`: shared keychain or App Group) a compact JSON
// snapshot (plan for the coming days + pending shopping) and ~160 px JPEG thumbnails, and asks
// WidgetKit to reload. The extension only reads. The only thing the extension writes is the queue of items
// checked off from the shopping widget, which the app applies to its store (and syncs) as soon as it runs.

/// Snapshot read by the widgets. Everything comes already resolved and formatted by the app.
struct WidgetSnapshot: Codable, Sendable {
    var generatedAt: Date
    /// App accent (light / dark), 0xRRGGBB.
    var accentLight: UInt32
    var accentDark: UInt32
    /// Plan per day (`yyyy-MM-dd`), from today plus a few more days so the widget stays current without opening the app.
    var plan: [String: [WidgetPlanItem]]
    /// First unchecked items, in aisle order (like the app's list).
    var shopping: [WidgetShoppingItem]
    /// Total unchecked items (may be greater than `shopping.count`).
    var shoppingCount: Int

    static let empty = WidgetSnapshot(generatedAt: .distantPast, accentLight: 0xFFC67A, accentDark: 0xFFC67A,
                                      plan: [:], shopping: [], shoppingCount: 0)
}

struct WidgetPlanItem: Codable, Hashable, Identifiable, Sendable {
    var id: String
    /// Linked recipe (`nil` for notes or deleted recipes).
    var recipeID: String?
    var title: String
    var isNote: Bool
    /// Section name ("Lunch", "Dinner"…) or `nil`.
    var meal: String?
    /// Thumbnail name in `WidgetStore` (or `nil` → monogram).
    var thumbnail: String?

    var url: URL? {
        recipeID.flatMap { URL(string: "panko://recipe/\($0)") }
    }
}

struct WidgetShoppingItem: Codable, Hashable, Identifiable, Sendable {
    var id: String
    var name: String
    /// "2 kg", "3"… already formatted, or `nil`.
    var quantity: String?
}

/// Item checked off from the widget, pending to be applied to the app's store.
struct WidgetPendingToggle: Codable, Hashable, Sendable {
    var id: String
    var at: Date
}

/// Shared app ↔ extension store, with two transports:
/// - **App Group** (`PankoAppGroup` in Info.plist + `application-groups` entitlement): files in the
///     group container. The primary transport; needs a paid team (`PANKO_PAID_TEAM = YES`, ios/README.md).
/// - **Shared keychain** (`PankoKeychainGroup` + `keychain-access-groups` entitlement), which does sign with the
///     free personal team: each item is a `kSecClassGenericPassword` (service `panko.widgets`, account
///     `snapshot` / `pending-toggles` / `thumb.<file>`) accessible after first unlock, so the
///     widget works with the phone locked.
/// The App Group is used if configured and available; otherwise (free-team builds) the keychain. Everything is fault tolerant: with
/// neither, the widgets show their empty state and the app keeps working the same.
enum WidgetStore {
    static let planKind = "PankoMealPlanWidget"
    static let shoppingKind = "PankoShoppingWidget"
    /// Darwin notification from the extension to the app (if open) so it applies the queue right away.
    static let togglesNotification = "panko.widgets.pendingToggles"

    private static let snapshotName = "snapshot"
    private static let pendingName = "pending-toggles"
    private static let thumbPrefix = "thumb."

    private enum Backend {
        case files(URL)
        case keychain(String)
    }

    private static let backend: Backend? = {
        let info = Bundle.main.infoDictionary ?? [:]
        if let group = info["PankoAppGroup"] as? String, !group.isEmpty,
           let url = FileManager.default.containerURL(forSecurityApplicationGroupIdentifier: group) {
            let dir = url.appendingPathComponent("Widgets", isDirectory: true)
            try? FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
            return .files(dir)
        }
        if let group = info["PankoKeychainGroup"] as? String, !group.isEmpty, !group.hasPrefix("$(") {
            return .keychain(group)
        }
        return nil
    }()

    static var isAvailable: Bool { backend != nil }

    // MARK: Primitives (file or keychain item by name)

    private static func read(_ name: String) -> Data? {
        switch backend {
        case .files(let dir): return try? Data(contentsOf: dir.appendingPathComponent(name))
        case .keychain(let group): return SharedKeychain.read(name, group: group)
        case nil: return nil
        }
    }

    @discardableResult
    private static func write(_ name: String, _ data: Data) -> Bool {
        switch backend {
        case .files(let dir): return (try? data.write(to: dir.appendingPathComponent(name), options: .atomic)) != nil
        case .keychain(let group): return SharedKeychain.write(name, data, group: group)
        case nil: return false
        }
    }

    private static func delete(_ name: String) {
        switch backend {
        case .files(let dir): try? FileManager.default.removeItem(at: dir.appendingPathComponent(name))
        case .keychain(let group): SharedKeychain.delete(name, group: group)
        case nil: break
        }
    }

    private static func exists(_ name: String) -> Bool {
        switch backend {
        case .files(let dir): return FileManager.default.fileExists(atPath: dir.appendingPathComponent(name).path)
        case .keychain(let group): return SharedKeychain.exists(name, group: group)
        case nil: return false
        }
    }

    private static func names() -> [String] {
        switch backend {
        case .files(let dir): return (try? FileManager.default.contentsOfDirectory(atPath: dir.path)) ?? []
        case .keychain(let group): return SharedKeychain.accounts(group: group)
        case nil: return []
        }
    }

    // MARK: Snapshot and thumbnails

    static let encoder: JSONEncoder = {
        let e = JSONEncoder()
        e.dateEncodingStrategy = .millisecondsSince1970
        e.outputFormatting = [.sortedKeys]
        return e
    }()

    static let decoder: JSONDecoder = {
        let d = JSONDecoder()
        d.dateDecodingStrategy = .millisecondsSince1970
        return d
    }()

    static func loadSnapshot() -> WidgetSnapshot? {
        read(snapshotName).flatMap { try? decoder.decode(WidgetSnapshot.self, from: $0) }
    }

    @discardableResult
    static func saveSnapshot(_ data: Data) -> Bool { write(snapshotName, data) }

    static var hasSnapshot: Bool { exists(snapshotName) }

    static func thumbnailData(_ name: String) -> Data? { read(thumbPrefix + name) }
    static func hasThumbnail(_ name: String) -> Bool { exists(thumbPrefix + name) }
    @discardableResult
    static func saveThumbnail(_ name: String, _ data: Data) -> Bool { write(thumbPrefix + name, data) }

    /// Deletes thumbnails no longer used by any recipe in the plan.
    static func removeThumbnails(except keep: Set<String>) {
        for name in names() where name.hasPrefix(thumbPrefix) && !keep.contains(String(name.dropFirst(thumbPrefix.count))) {
            delete(name)
        }
    }

    // MARK: Queue of checked-off items

    /// Reads and rewrites the queue. With files, access is coordinated (app and extension may touch it at once);
    /// in the keychain each operation is atomic and the race window (two taps at the same instant in
    /// the app and in the widget) is negligible for a shopping list.
    @discardableResult
    static func updatePending(_ change: (inout [WidgetPendingToggle]) -> Void) -> [WidgetPendingToggle] {
        func apply(_ data: Data?) -> (list: [WidgetPendingToggle], encoded: Data?) {
            var list = data.flatMap { try? decoder.decode([WidgetPendingToggle].self, from: $0) } ?? []
            change(&list)
            return (list, list.isEmpty ? nil : try? encoder.encode(list))
        }
        switch backend {
        case .files(let dir):
            var result: [WidgetPendingToggle] = []
            var error: NSError?
            NSFileCoordinator().coordinate(writingItemAt: dir.appendingPathComponent(pendingName), options: [], error: &error) { target in
                let (list, encoded) = apply(try? Data(contentsOf: target))
                if let encoded { try? encoded.write(to: target, options: .atomic) } else { try? FileManager.default.removeItem(at: target) }
                result = list
            }
            return result
        case .keychain:
            let (list, encoded) = apply(read(pendingName))
            if let encoded { write(pendingName, encoded) } else { delete(pendingName) }
            return list
        case nil:
            return []
        }
    }

    static func pendingToggles() -> [WidgetPendingToggle] {
        read(pendingName).flatMap { try? decoder.decode([WidgetPendingToggle].self, from: $0) } ?? []
    }

    static func postTogglesNotification() {
        CFNotificationCenterPostNotification(CFNotificationCenterGetDarwinNotifyCenter(),
                                             CFNotificationName(togglesNotification as CFString), nil, nil, true)
    }
}

/// `kSecClassGenericPassword` items of the keychain group shared with the extension.
enum SharedKeychain {
    static let service = "panko.widgets"

    private static func query(_ account: String?, group: String) -> [String: Any] {
        var q: [String: Any] = [
            kSecClass as String: kSecClassGenericPassword,
            kSecAttrService as String: service,
            kSecAttrAccessGroup as String: group,
        ]
        if let account { q[kSecAttrAccount as String] = account }
        return q
    }

    static func read(_ account: String, group: String) -> Data? {
        var q = query(account, group: group)
        q[kSecReturnData as String] = true
        q[kSecMatchLimit as String] = kSecMatchLimitOne
        var result: CFTypeRef?
        guard SecItemCopyMatching(q as CFDictionary, &result) == errSecSuccess else { return nil }
        return result as? Data
    }

    /// Adds or replaces.
    @discardableResult
    static func write(_ account: String, _ data: Data, group: String) -> Bool {
        let attributes: [String: Any] = [
            kSecValueData as String: data,
            kSecAttrAccessible as String: kSecAttrAccessibleAfterFirstUnlock,
        ]
        var status = SecItemUpdate(query(account, group: group) as CFDictionary, attributes as CFDictionary)
        if status == errSecItemNotFound {
            let add = query(account, group: group).merging(attributes) { _, new in new }
            status = SecItemAdd(add as CFDictionary, nil)
            if status == errSecDuplicateItem {
                status = SecItemUpdate(query(account, group: group) as CFDictionary, attributes as CFDictionary)
            }
        }
        if status != errSecSuccess { NSLog("[Widgets] Keychain: could not save \(account) (\(status))") }
        return status == errSecSuccess
    }

    static func delete(_ account: String, group: String) {
        SecItemDelete(query(account, group: group) as CFDictionary)
    }

    static func exists(_ account: String, group: String) -> Bool {
        var q = query(account, group: group)
        q[kSecMatchLimit as String] = kSecMatchLimitOne
        return SecItemCopyMatching(q as CFDictionary, nil) == errSecSuccess
    }

    static func accounts(group: String) -> [String] {
        var q = query(nil, group: group)
        q[kSecReturnAttributes as String] = true
        q[kSecMatchLimit as String] = kSecMatchLimitAll
        var result: CFTypeRef?
        guard SecItemCopyMatching(q as CFDictionary, &result) == errSecSuccess,
              let items = result as? [[String: Any]] else { return [] }
        return items.compactMap { $0[kSecAttrAccount as String] as? String }
    }
}

/// Widget dates: `yyyy-MM-dd` keys (same format as `MealPlanEntry.day`) and text in the system
/// language.
enum WidgetDates {
    static var calendar: Calendar {
        var c = Calendar(identifier: .gregorian)
        c.locale = .current
        c.timeZone = .current
        return c
    }

    private static let keyFormatter: DateFormatter = {
        let f = DateFormatter()
        f.calendar = Calendar(identifier: .gregorian)
        f.locale = Locale(identifier: "en_US_POSIX")
        f.dateFormat = "yyyy-MM-dd"
        return f
    }()

    /// Localized format from a template (order and punctuation are set by the system language).
    private static func localized(_ template: String) -> DateFormatter {
        let f = DateFormatter()
        f.calendar = calendar
        f.locale = .current
        f.setLocalizedDateFormatFromTemplate(template)
        return f
    }

    private static let headerFormatter = localized("EEEdMMM")
    private static let weekdayFormatter = localized("EEE")
    private static let longFormatter = localized("EEEEd")

    static func key(_ date: Date) -> String {
        keyFormatter.timeZone = .current
        return keyFormatter.string(from: date)
    }

    /// "Sáb, 5 dic" / "Sat, Dec 5".
    static func header(_ date: Date) -> String { capitalized(clean(headerFormatter.string(from: date))) }
    /// "Sáb".
    static func weekday(_ date: Date) -> String { capitalized(clean(weekdayFormatter.string(from: date))) }
    /// "Sábado 5" / "5 Saturday".
    static func long(_ date: Date) -> String { capitalized(longFormatter.string(from: date)) }

    /// Without the abbreviation dots that some ICU versions add ("sáb.", "dic.").
    private static func clean(_ text: String) -> String { text.replacingOccurrences(of: ".", with: "") }

    private static func capitalized(_ text: String) -> String {
        guard let first = text.first else { return text }
        return first.uppercased() + text.dropFirst()
    }
}

// MARK: - Shopping widget interactive button

/// Checks off a shopping item from the widget. In the extension it is recorded in the shared queue (the
/// widget hides it instantly) and the app is notified; the app applies it to its store just like checking it off in
/// the list (`ShoppingService.markBought`) and syncs it. If the system runs it in the app's
/// process, it is applied directly.
struct ToggleShoppingItemIntent: AppIntent {
    static var title: LocalizedStringResource = "Marcar artículo de la compra"
    static var isDiscoverable: Bool = false

    @Parameter(title: "Artículo") var itemID: String

    init() {}

    init(itemID: String) {
        self.itemID = itemID
    }

    func perform() async throws -> some IntentResult {
        let id = itemID
        WidgetStore.updatePending { list in
            guard !list.contains(where: { $0.id == id }) else { return }
            list.append(WidgetPendingToggle(id: id, at: Date()))
        }
        #if WIDGET_EXTENSION
        WidgetStore.postTogglesNotification()
        #else
        await WidgetSnapshotWriter.shared.refreshNow()
        #endif
        #if canImport(WidgetKit)
        WidgetCenter.shared.reloadTimelines(ofKind: WidgetStore.shoppingKind)
        #endif
        return .result()
    }
}
