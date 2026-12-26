import Foundation
import SwiftData
import PankoKit

// Flat records (no relationships) so sync is trivial.
// Sync fields on all of them: updatedAt, trashed (tombstone; "deleted" in the protocol), dirty (pending upload).

/// CAREFUL: the tombstone can NOT be called `deleted` in the model: Core Data resolves that key via KVC with
/// `NSManagedObject.isDeleted`, so reading it always returned `false` (even though SQLite stored it fine)
/// and sync resurrected deleted items. It's called `trashed` and migrates the old column with `originalName`.
protocol Syncable: AnyObject {
    var id: UUID { get }
    var updatedAt: Date { get set }
    var trashed: Bool { get set }
    var dirty: Bool { get set }
}

extension Syncable {
    /// Call after any local change.
    func touch() {
        updatedAt = Date()
        dirty = true
    }

    func softDelete() {
        trashed = true
        touch()
    }
}

@Model
final class Recipe: Syncable {
    var id: UUID = UUID()
    var title: String = ""
    var summary: String = ""
    var sourceURL: String?
    var sourceName: String?
    @Attribute(.externalStorage) var imageData: Data?
    var imageHash: String?
    var servings: Int = 0
    var prepMinutes: Int = 0
    var cookMinutes: Int = 0
    var ingredientsText: String = ""
    var stepsText: String = ""
    var notes: String = ""
    /// Free text, one line per item ("Calorías: 320 kcal").
    var nutrition: String = ""
    var rating: Int = 0
    var isFavorite: Bool = false
    var collectionIDs: [UUID] = []
    var tagIDs: [UUID] = []
    /// Additional photos (sha256); the bytes live in `PhotoStore`.
    var extraImageHashes: [String] = []
    /// Record field `cutouts` (docs/ARCHITECTURE.md §4.6) as canonical JSON; "" = none. See `RecipeCutouts`.
    var cutoutsData: String = ""
    /// Local only: not synced and doesn't mark the recipe as modified.
    var lastViewedAt: Date?
    var createdAt: Date = Date()
    var updatedAt: Date = Date()
    @Attribute(originalName: "deleted") var trashed: Bool = false
    var dirty: Bool = true
    // Sync (AR §4.4): per-field clocks. `dirty` is no longer read (kept so the existing store opens unchanged).
    /// Record's space; nil = local only (no account or not yet assigned).
    var spaceID: String?
    /// JSON `{field: hlc}`.
    var fieldClocks: String = ""
    /// JSON `{field: record value}`: last known state of each field (to detect edits and keep what the
    /// local model doesn't represent: structured ingredients, language, author, video…).
    var fieldValues: String = ""
    /// JSON `[field]` pending upload.
    var dirtyFields: String = ""
    var pendingSync: Bool = false
    var syncIssue: String?
    /// Outside the active space: the UI doesn't show it (local only, not synced).
    var offSpace: Bool = false

    init(title: String = "") {
        self.title = title
    }

    var totalMinutes: Int { prepMinutes + cookMinutes }
    var ingredientLines: [String] { Self.lines(ingredientsText) }
    var stepLines: [String] { Self.lines(stepsText) }
    /// Steps without section headers (what gets numbered).
    var numberedSteps: [String] { stepLines.filter { !IngredientParser.isSection($0) } }
    var nutritionLines: [String] { Self.lines(nutrition) }
    /// All photos (main + additional) as hashes, in order.
    var allImageHashes: [String] { (imageHash.map { [$0] } ?? []) + extraImageHashes }

    func setImage(_ data: Data?) {
        imageData = data
        imageHash = data.map(Hashing.sha256)
    }

    static func lines(_ text: String) -> [String] {
        text.components(separatedBy: .newlines)
            .map { $0.trimmingCharacters(in: .whitespaces) }
            .filter { !$0.isEmpty }
    }
}

/// Tag colors (palette key shared with Android).
enum TagColor: String, CaseIterable, Identifiable {
    case red, orange, yellow, green, teal, blue, indigo, purple, pink, gray
    var id: String { rawValue }
}

@Model
final class Tag: Syncable {
    var id: UUID = UUID()
    var name: String = ""
    var color: String = TagColor.blue.rawValue
    var createdAt: Date = Date()
    var updatedAt: Date = Date()
    @Attribute(originalName: "deleted") var trashed: Bool = false
    var dirty: Bool = true
    // Sync (AR §4.4): per-field clocks. `dirty` is no longer read (kept so the existing store opens unchanged).
    /// Record's space; nil = local only (no account or not yet assigned).
    var spaceID: String?
    /// JSON `{field: hlc}`.
    var fieldClocks: String = ""
    /// JSON `{field: record value}`: last known state of each field (to detect edits and keep what the
    /// local model doesn't represent: structured ingredients, language, author, video…).
    var fieldValues: String = ""
    /// JSON `[field]` pending upload.
    var dirtyFields: String = ""
    var pendingSync: Bool = false
    var syncIssue: String?
    /// Outside the active space: the UI doesn't show it (local only, not synced).
    var offSpace: Bool = false

    init(name: String, color: TagColor = .blue) {
        self.name = name
        self.color = color.rawValue
    }

    var tagColor: TagColor { TagColor(rawValue: color) ?? .blue }
}

@Model
final class Feed: Syncable {
    var id: UUID = UUID()
    var url: String = ""
    var title: String = ""
    var createdAt: Date = Date()
    var updatedAt: Date = Date()
    @Attribute(originalName: "deleted") var trashed: Bool = false
    var dirty: Bool = true
    // Sync (AR §4.4): per-field clocks. `dirty` is no longer read (kept so the existing store opens unchanged).
    /// Record's space; nil = local only (no account or not yet assigned).
    var spaceID: String?
    /// JSON `{field: hlc}`.
    var fieldClocks: String = ""
    /// JSON `{field: record value}`: last known state of each field (to detect edits and keep what the
    /// local model doesn't represent: structured ingredients, language, author, video…).
    var fieldValues: String = ""
    /// JSON `[field]` pending upload.
    var dirtyFields: String = ""
    var pendingSync: Bool = false
    var syncIssue: String?
    /// Outside the active space: the UI doesn't show it (local only, not synced).
    var offSpace: Bool = false

    init(url: String, title: String) {
        self.url = url
        self.title = title
    }

    /// Fields written by the server after resolving the feed (`feedUrl`, `siteUrl`, `sourceId`, `status`…), stored
    /// in `fieldValues` by sync. Without an account they're empty.
    func serverField(_ key: String) -> String? {
        guard !fieldValues.isEmpty, let data = fieldValues.data(using: .utf8),
              let obj = try? JSONSerialization.jsonObject(with: data) as? [String: Any] else { return nil }
        return obj[key] as? String
    }

    /// `pending` | `ok` | `error` (AR §10); nil if the feed is local only.
    var serverStatus: String? { serverField("status") }
}

/// Read/saved/hidden state of a Discover entry (`feedItemState` record in the personal space, AR §10).
/// Only exists with an account; `id = uuidv5(NS_PANKO, itemId)`.
@Model
final class FeedItemState: Syncable {
    var id: UUID = UUID()
    /// Entry id on the server (`feed_items.id`, lowercase).
    var itemID: String = ""
    var read: Bool = false
    var saved: Bool = false
    var hidden: Bool = false
    var createdAt: Date = Date()
    var updatedAt: Date = Date()
    @Attribute(originalName: "deleted") var trashed: Bool = false
    var dirty: Bool = true
    var spaceID: String?
    var fieldClocks: String = ""
    var fieldValues: String = ""
    var dirtyFields: String = ""
    var pendingSync: Bool = false
    var syncIssue: String?
    var offSpace: Bool = false

    init(itemID: String) {
        self.itemID = itemID
    }
}

/// A "cooked" event (`cookLog` record): when a recipe was cooked, for how many and the note for next time.
@Model
final class CookLog: Syncable {
    var id: UUID = UUID()
    var recipeID: UUID?
    var cookedAt: Date = Date()
    /// 0 = unknown.
    var servings: Int = 0
    var note: String = ""
    var createdAt: Date = Date()
    var updatedAt: Date = Date()
    @Attribute(originalName: "deleted") var trashed: Bool = false
    var dirty: Bool = true
    var spaceID: String?
    var fieldClocks: String = ""
    var fieldValues: String = ""
    var dirtyFields: String = ""
    var pendingSync: Bool = false
    var syncIssue: String?
    var offSpace: Bool = false

    init(recipeID: UUID?, cookedAt: Date = Date(), servings: Int = 0, note: String = "") {
        self.recipeID = recipeID
        self.cookedAt = cookedAt
        self.servings = servings
        self.note = note
    }
}

@Model
final class RecipeCollection: Syncable {
    var id: UUID = UUID()
    var name: String = ""
    var createdAt: Date = Date()
    var updatedAt: Date = Date()
    @Attribute(originalName: "deleted") var trashed: Bool = false
    var dirty: Bool = true
    // Sync (AR §4.4): per-field clocks. `dirty` is no longer read (kept so the existing store opens unchanged).
    /// Record's space; nil = local only (no account or not yet assigned).
    var spaceID: String?
    /// JSON `{field: hlc}`.
    var fieldClocks: String = ""
    /// JSON `{field: record value}`: last known state of each field (to detect edits and keep what the
    /// local model doesn't represent: structured ingredients, language, author, video…).
    var fieldValues: String = ""
    /// JSON `[field]` pending upload.
    var dirtyFields: String = ""
    var pendingSync: Bool = false
    var syncIssue: String?
    /// Outside the active space: the UI doesn't show it (local only, not synced).
    var offSpace: Bool = false

    init(name: String) {
        self.name = name
    }
}

enum Meal: String, CaseIterable, Identifiable, Codable {
    case breakfast, lunch, dinner, dessert, snack
    var id: String { rawValue }
    var title: String {
        switch self {
        case .breakfast: String(localized: "Desayuno", comment: "sección del plan")
        case .lunch: String(localized: "Comida", comment: "sección del plan: comida del mediodía")
        case .dinner: String(localized: "Cena", comment: "sección del plan")
        case .dessert: String(localized: "Postre", comment: "sección del plan")
        case .snack: String(localized: "Snack", comment: "sección del plan")
        }
    }
    var symbol: String {
        switch self {
        case .breakfast: "sun.horizon.fill"
        case .lunch: "sun.max"
        case .dinner: "fork.knife"
        case .dessert: "birthday.cake"
        case .snack: "carrot"
        }
    }
    var order: Int { Meal.allCases.firstIndex(of: self)! }
}

/// Plan section shared by the space (`mealSection` record, docs/ARCHITECTURE.md §4.5). Only sections someone edited
/// have a record: custom ones and built-ins (fixed id) that were renamed, moved or deleted. The UI never reads these
/// directly: `PlanSections.resolve` turns them into the live list.
@Model
final class MealSection: Syncable {
    var id: UUID = UUID()
    /// User's name; nil = the localized default name of a built-in.
    var title: String?
    var sortIndex: Int = 0
    var createdAt: Date = Date()
    var updatedAt: Date = Date()
    @Attribute(originalName: "deleted") var trashed: Bool = false
    var dirty: Bool = true
    // Sync (AR §4.4): per-field clocks.
    /// Record's space; nil = local only (no account or not yet assigned).
    var spaceID: String?
    /// JSON `{field: hlc}`.
    var fieldClocks: String = ""
    /// JSON `{field: record value}`: last known state of each field.
    var fieldValues: String = ""
    /// JSON `[field]` pending upload.
    var dirtyFields: String = ""
    var pendingSync: Bool = false
    var syncIssue: String?
    /// Outside the active space: the UI doesn't show it (local only, not synced).
    var offSpace: Bool = false

    init(id: UUID, title: String?, sortIndex: Int) {
        self.id = id
        self.title = title
        self.sortIndex = sortIndex
    }
}

enum PlanEntryKind: String, Codable {
    case recipe, note
}

@Model
final class MealPlanEntry: Syncable {
    var id: UUID = UUID()
    /// `yyyy-MM-dd`
    var day: String = ""
    /// Day section ("" = no section): a built-in key or a custom section's id (lowercase).
    var mealRaw: String = ""
    var kindRaw: String = PlanEntryKind.recipe.rawValue
    var recipeID: UUID?
    var title: String = ""
    var servings: Int = 0
    var sortIndex: Int = 0
    var createdAt: Date = Date()
    var updatedAt: Date = Date()
    @Attribute(originalName: "deleted") var trashed: Bool = false
    var dirty: Bool = true
    // Sync (AR §4.4): per-field clocks. `dirty` is no longer read (kept so the existing store opens unchanged).
    /// Record's space; nil = local only (no account or not yet assigned).
    var spaceID: String?
    /// JSON `{field: hlc}`.
    var fieldClocks: String = ""
    /// JSON `{field: record value}`: last known state of each field (to detect edits and keep what the
    /// local model doesn't represent: structured ingredients, language, author, video…).
    var fieldValues: String = ""
    /// JSON `[field]` pending upload.
    var dirtyFields: String = ""
    var pendingSync: Bool = false
    var syncIssue: String?
    /// Outside the active space: the UI doesn't show it (local only, not synced).
    var offSpace: Bool = false

    init(day: String, meal: String?, title: String, servings: Int, recipeID: UUID?, kind: PlanEntryKind = .recipe) {
        self.day = day
        self.mealRaw = meal ?? ""
        self.kindRaw = kind.rawValue
        self.title = title
        self.servings = servings
        self.recipeID = recipeID
    }

    /// Section reference as stored (`meal` in the record): a built-in key, a custom section's id, or nil. It may
    /// point to a section that no longer exists: show it through `PlanSections.effective`.
    var meal: String? {
        get { mealRaw.isEmpty ? nil : mealRaw }
        set { mealRaw = newValue ?? "" }
    }
    var kind: PlanEntryKind { PlanEntryKind(rawValue: kindRaw) ?? .recipe }
    var isNote: Bool { kind == .note }
}

@Model
final class ShoppingItem: Syncable {
    var id: UUID = UUID()
    var name: String = ""
    var quantity: Double?
    var unit: String?
    var category: String = "other"
    var isChecked: Bool = false
    /// Legacy single recipe (= the first of `recipes`); older clients read only this pair.
    var recipeTitle: String?
    var recipeID: String?
    /// JSON `[{id, title}]`: the recipes the item is for (AR §4.2). "" = not known yet (rows from before the field:
    /// sync keeps the stored value and `recipes` falls back to the legacy pair).
    var recipesData: String = ""
    var createdAt: Date = Date()
    var updatedAt: Date = Date()
    @Attribute(originalName: "deleted") var trashed: Bool = false
    var dirty: Bool = true
    // Sync (AR §4.4): per-field clocks. `dirty` is no longer read (kept so the existing store opens unchanged).
    /// Record's space; nil = local only (no account or not yet assigned).
    var spaceID: String?
    /// JSON `{field: hlc}`.
    var fieldClocks: String = ""
    /// JSON `{field: record value}`: last known state of each field (to detect edits and keep what the
    /// local model doesn't represent: structured ingredients, language, author, video…).
    var fieldValues: String = ""
    /// JSON `[field]` pending upload.
    var dirtyFields: String = ""
    var pendingSync: Bool = false
    var syncIssue: String?
    /// Outside the active space: the UI doesn't show it (local only, not synced).
    var offSpace: Bool = false

    init(name: String, quantity: Double?, unit: String?, category: String, recipes: [ShoppingRecipeRef] = []) {
        self.name = name
        self.quantity = quantity
        self.unit = unit
        self.category = category
        setRecipes(recipes)
    }

    /// The recipes the item is for (`recipesData`, or the legacy pair for rows from before it).
    var recipes: [ShoppingRecipeRef] {
        let stored = recipesData.isEmpty ? [] : ShoppingRecipes.list(JSONValue.parse(recipesData))
        return ShoppingRecipes.effective(stored, legacyID: recipeID ?? legacyRecipeIDFromSync, legacyTitle: recipeTitle)
    }

    /// Sets `recipes` and the legacy pair (its first entry).
    func setRecipes(_ list: [ShoppingRecipeRef]) {
        recipesData = ShoppingRecipes.value(list).canon
        recipeID = list.first?.id
        recipeTitle = list.first?.title
    }

    /// Rows synced before the model held `recipeID` keep it only in the sync state.
    private var legacyRecipeIDFromSync: String? {
        guard recipeTitle != nil, !fieldValues.isEmpty else { return nil }
        return JSONValue.parse(fieldValues)?["recipeId"]?.string
    }

    var quantityText: String? {
        guard let quantity else { return nil }
        let q = QuantityFormatter.format(quantity, unit: unit)
        if let u = ParsedIngredient.displayUnit(unit, quantity: quantity) { return "\(q) \(u)" }
        return q
    }
}

enum DayKey {
    static let formatter: DateFormatter = {
        let f = DateFormatter()
        f.calendar = Calendar(identifier: .gregorian)
        f.locale = Locale(identifier: "en_US_POSIX")
        f.dateFormat = "yyyy-MM-dd"
        return f
    }()

    static func key(_ date: Date) -> String { formatter.string(from: date) }
    static func date(_ key: String) -> Date? { formatter.date(from: key) }
}

import CryptoKit

enum Hashing {
    static func sha256(_ data: Data) -> String {
        SHA256.hash(data: data).map { String(format: "%02x", $0) }.joined()
    }
}
