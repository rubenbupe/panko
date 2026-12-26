import Foundation
import SwiftData
import PankoKit

enum ShoppingService {
    /// Adds a recipe's (scaled) ingredients to the list, merging duplicates.
    static func add(recipe: Recipe, servings: Int, to context: ModelContext) {
        add(recipe: recipe, factor: Scaling.factor(original: recipe.servings, selected: servings), to: context)
    }

    static func add(recipe: Recipe, factor: Double, to context: ModelContext) {
        addLines(recipe.ingredientLines, factor: factor, recipe: ref(recipe), to: context)
    }

    /// The reference a shopping item keeps to `recipe`.
    static func ref(_ recipe: Recipe) -> ShoppingRecipeRef {
        ShoppingRecipeRef(id: RecordCoding.id(recipe.id), title: recipe.title)
    }

    /// Marks an item as purchased: it moves to "Purchased" or, with "Hide when checked" (Settings), it's deleted.
    /// Used by the list and the shopping widget; the record stays pending sync.
    static func markBought(_ item: ShoppingItem) {
        item.isChecked = true
        if UserDefaults.standard.bool(forKey: Prefs.autoHideChecked) { item.trashed = true }
        item.touch()
    }

    /// Text to copy or share (unchecked items grouped by aisle).
    static func copyText(_ items: [ShoppingItem]) -> String {
        ShoppingText.copyText(items.map {
            ShoppingText.Item(name: $0.name, quantity: $0.quantity, unit: $0.unit, category: $0.category, isChecked: $0.isChecked)
        })
    }

    /// Space a new item goes to when it isn't necessarily the one the UI shows (Reminders import): `hidden` is
    /// whether that space is not the active one (`SyncEngine.isOffSpace`), so the item stays out of the visible list
    /// and is compared only with that space's items. The space's next sync uploads it like any other new item.
    struct Target: Equatable {
        let spaceID: String
        let hidden: Bool
    }

    /// Adds lines scaled by `factor`, attributed to `recipe` (nil = by hand). A line that matches an unchecked item
    /// (same name and unit) sums into it and appends the recipe to its recipes (AR §4.2, same as `@panko/core`).
    static func addLines(_ lines: [String], factor: Double = 1, recipe: ShoppingRecipeRef?, to context: ModelContext) {
        let existing = (try? context.fetch(FetchDescriptor<ShoppingItem>(
            predicate: #Predicate { !$0.isChecked && !$0.trashed && !$0.offSpace }))) ?? []
        var byKey: [String: ShoppingItem] = [:]
        for item in existing { byKey[key(item.name, item.unit)] = item }

        for line in lines {
            let p = IngredientParser.parse(line)
            guard !p.isSection, !p.name.isEmpty else { continue }
            // For ranges ("2-3 dientes") we buy the maximum.
            let quantity = p.quantity.map { max($0, p.quantityMax ?? 0) * factor }
            let k = key(p.name, p.unit)
            if let item = byKey[k] {
                if let quantity { item.quantity = (item.quantity ?? 0) + quantity }
                let current = item.recipes
                let next = ShoppingRecipes.adding(recipe, to: current)
                if next != current { item.setRecipes(next) }
                item.touch()
            } else {
                let item = ShoppingItem(name: p.name, quantity: quantity, unit: p.unit,
                                        category: ShoppingCategorizer.categorize(p.name),
                                        recipes: ShoppingRecipes.adding(recipe, to: []))
                context.insert(item)
                byKey[k] = item
            }
        }
        try? context.save()
    }

    private static func key(_ name: String, _ unit: String?) -> String {
        ShoppingCategorizer.mergeKey(name: name) + "|" + (unit ?? "")
    }
}

// MARK: - Record encoding (sync and export share the format)

enum RecordType: String, CaseIterable {
    case recipe, collection, tag, mealPlanEntry, shoppingItem, feed
}

enum RecordCoding {
    static func ms(_ date: Date) -> Int64 { Int64((date.timeIntervalSince1970 * 1000).rounded()) }
    static func date(_ any: Any?) -> Date {
        guard let n = any as? NSNumber, n.doubleValue.isFinite else { return Date() }
        return Date(timeIntervalSince1970: n.doubleValue / 1000)
    }
    static func uuid(_ any: Any?) -> UUID? { (any as? String).flatMap(UUID.init(uuidString:)) }
    static func id(_ uuid: UUID) -> String { uuid.uuidString.lowercased() }
    static func opt(_ v: Any?) -> Any { v ?? NSNull() }
    static func str(_ any: Any?) -> String? { any as? String }
    static func int(_ any: Any?) -> Int {
        guard let n = any as? NSNumber, n.doubleValue.isFinite, abs(n.doubleValue) < 1e9 else { return 0 }
        return n.intValue
    }
    static func bool(_ any: Any?) -> Bool { (any as? Bool) ?? ((any as? NSNumber)?.boolValue ?? false) }
    static func uuids(_ any: Any?) -> [UUID] { (any as? [Any] ?? []).compactMap(uuid) }
    static func strings(_ any: Any?) -> [String] { (any as? [Any] ?? []).compactMap { $0 as? String } }

    static func encode(_ r: Recipe) -> [String: Any] {
        [
            "id": id(r.id), "title": r.title, "summary": r.summary, "sourceUrl": opt(r.sourceURL),
            "sourceName": opt(r.sourceName), "imageHash": opt(r.imageHash), "servings": r.servings,
            "prepMinutes": r.prepMinutes, "cookMinutes": r.cookMinutes, "ingredientsText": r.ingredientsText,
            "stepsText": r.stepsText, "notes": r.notes, "nutrition": r.nutrition, "rating": r.rating,
            "isFavorite": r.isFavorite, "collectionIds": r.collectionIDs.map(id), "tagIds": r.tagIDs.map(id),
            "extraImageHashes": r.extraImageHashes, "createdAt": ms(r.createdAt),
        ].merging(r.cutoutsData.isEmpty ? [:] : ["cutouts": (JSONValue.parse(r.cutoutsData) ?? .array([])).any]) { a, _ in a }
    }

    /// Runs `body` only if the remote record carries `key` (even if `null`). A missing field (record from
    /// an earlier version or a tombstone without data) keeps the local value instead of erasing it; on a new
    /// record that's equivalent to the model's default value.
    private static func field(_ d: [String: Any], _ key: String, _ body: (Any) -> Void) {
        if let value = d[key] { body(value) }
    }

    /// Applies the synced fields. `lastViewedAt` (local only) isn't touched.
    static func apply(_ d: [String: Any], to r: Recipe) {
        field(d, "title") { r.title = str($0) ?? "" }
        field(d, "summary") { r.summary = str($0) ?? "" }
        field(d, "sourceUrl") { r.sourceURL = str($0) }
        field(d, "sourceName") { r.sourceName = str($0) }
        field(d, "imageHash") { r.imageHash = str($0) }
        field(d, "servings") { r.servings = int($0) }
        field(d, "prepMinutes") { r.prepMinutes = int($0) }
        field(d, "cookMinutes") { r.cookMinutes = int($0) }
        field(d, "ingredientsText") { r.ingredientsText = str($0) ?? "" }
        field(d, "stepsText") { r.stepsText = str($0) ?? "" }
        field(d, "notes") { r.notes = str($0) ?? "" }
        field(d, "nutrition") { r.nutrition = str($0) ?? "" }
        field(d, "rating") { r.rating = min(max(int($0), 0), 5) }
        field(d, "isFavorite") { r.isFavorite = bool($0) }
        field(d, "collectionIds") { r.collectionIDs = uuids($0) }
        field(d, "tagIds") { r.tagIDs = uuids($0) }
        field(d, "extraImageHashes") { r.extraImageHashes = strings($0) }
        field(d, "cutouts") {
            let v = JSONValue(any: $0)
            // "" = the record has no `cutouts` field (older records); "[]" = it has one, now empty.
            let canon = v.array == nil ? "" : v.canon
            if r.cutoutsData != canon { r.cutoutsData = canon }
        }
        field(d, "createdAt") { r.createdAt = date($0) }
    }

    static func encode(_ c: RecipeCollection) -> [String: Any] {
        ["id": id(c.id), "name": c.name, "createdAt": ms(c.createdAt)]
    }

    static func apply(_ d: [String: Any], to c: RecipeCollection) {
        field(d, "name") { c.name = str($0) ?? "" }
        field(d, "createdAt") { c.createdAt = date($0) }
    }

    static func encode(_ t: Tag) -> [String: Any] {
        ["id": id(t.id), "name": t.name, "color": t.color, "createdAt": ms(t.createdAt)]
    }

    static func apply(_ d: [String: Any], to t: Tag) {
        field(d, "name") { t.name = str($0) ?? "" }
        field(d, "color") { t.color = str($0) ?? TagColor.blue.rawValue }
        field(d, "createdAt") { t.createdAt = date($0) }
    }

    static func encode(_ f: Feed) -> [String: Any] {
        ["id": id(f.id), "url": f.url, "title": f.title, "createdAt": ms(f.createdAt)]
    }

    static func apply(_ d: [String: Any], to f: Feed) {
        field(d, "url") { f.url = str($0) ?? "" }
        field(d, "title") { f.title = str($0) ?? "" }
        field(d, "createdAt") { f.createdAt = date($0) }
    }

    static func encode(_ c: CookLog) -> [String: Any] {
        ["id": id(c.id), "recipeId": opt(c.recipeID.map(id)), "cookedAt": ms(c.cookedAt),
         "servings": c.servings > 0 ? c.servings : NSNull(), "note": c.note, "createdAt": ms(c.createdAt)]
    }

    static func apply(_ d: [String: Any], to c: CookLog) {
        field(d, "recipeId") { c.recipeID = uuid($0) }
        field(d, "cookedAt") { c.cookedAt = date($0) }
        field(d, "servings") { c.servings = max(int($0), 0) }
        field(d, "note") { c.note = str($0) ?? "" }
        field(d, "createdAt") { c.createdAt = date($0) }
    }

    static func encode(_ e: MealPlanEntry) -> [String: Any] {
        ["id": id(e.id), "day": e.day, "kind": e.kind.rawValue, "meal": opt(e.meal),
         "recipeId": opt(e.recipeID.map(id)), "title": e.title, "servings": e.servings,
         "sortIndex": e.sortIndex, "createdAt": ms(e.createdAt)]
    }

    static func apply(_ d: [String: Any], to e: MealPlanEntry) {
        field(d, "day") { e.day = str($0) ?? "" }
        field(d, "kind") { e.kindRaw = str($0).flatMap(PlanEntryKind.init(rawValue:))?.rawValue ?? PlanEntryKind.recipe.rawValue }
        field(d, "meal") { e.mealRaw = str($0).map { $0.lowercased() }.flatMap { MealSections.isValidRef($0) ? $0 : nil } ?? "" }
        field(d, "recipeId") { e.recipeID = uuid($0) }
        field(d, "title") { e.title = str($0) ?? "" }
        field(d, "servings") { e.servings = int($0) }
        field(d, "sortIndex") { e.sortIndex = int($0) }
        field(d, "createdAt") { e.createdAt = date($0) }
    }

    static func encode(_ m: MealSection) -> [String: Any] {
        ["id": id(m.id), "title": opt(m.title), "sortIndex": m.sortIndex, "createdAt": ms(m.createdAt)]
    }

    static func apply(_ d: [String: Any], to m: MealSection) {
        field(d, "title") { m.title = str($0).flatMap { $0.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty ? nil : $0 } }
        field(d, "sortIndex") { m.sortIndex = int($0) }
        field(d, "createdAt") { m.createdAt = date($0) }
    }

    static func encode(_ s: ShoppingItem) -> [String: Any] {
        var d: [String: Any] = ["id": id(s.id), "name": s.name, "quantity": opt(s.quantity), "unit": opt(s.unit), "category": s.category,
                                "isChecked": s.isChecked, "recipeTitle": opt(s.recipeTitle), "createdAt": ms(s.createdAt)]
        // Only when the row holds them: rows from before `recipes` leave the stored values alone (SyncEngine.preserve).
        if !s.recipesData.isEmpty { d["recipes"] = (JSONValue.parse(s.recipesData) ?? .array([])).any }
        if let rid = s.recipeID { d["recipeId"] = rid }
        return d
    }

    static func apply(_ d: [String: Any], to s: ShoppingItem) {
        field(d, "name") { s.name = str($0) ?? "" }
        field(d, "quantity") { s.quantity = ($0 as? NSNumber)?.doubleValue }
        field(d, "unit") { s.unit = str($0) }
        field(d, "category") { s.category = str($0) ?? "other" }
        field(d, "isChecked") { s.isChecked = bool($0) }
        field(d, "recipeTitle") { s.recipeTitle = str($0) }
        field(d, "recipeId") { s.recipeID = str($0) }
        field(d, "recipes") { s.recipesData = ShoppingRecipes.value(ShoppingRecipes.list(JSONValue(any: $0))).canon }
        field(d, "createdAt") { s.createdAt = date($0) }
    }
}

// MARK: - .panko export / import

/// `.panko` files (docs/ARCHITECTURE.md §15.4). Export = ZIP archive with the `panko.export` v1 document
/// (`panko.json`, the same document the web and Android write) and the photos (`photos/<sha256>.<ext>`). Import
/// accepts that archive from any platform (a single recipe export is the same archive with one recipe) and a single
/// recipe document (`panko.recipe`, plain JSON, import only, without photos).
@MainActor
enum BackupService {
    /// The `panko.export` v1 document of the visible records and the photos they reference that exist locally.
    /// `recipeIDs`: only those recipes, with their folders, tags and cook logs (a selection export).
    static func exportDocument(context: ModelContext, spaceName: String, exportedAt: Date = Date(),
                               recipeIDs: Set<UUID>? = nil) -> (document: JSONValue, photos: [(hash: String, data: Data)]) {
        let sync = SyncEngine.shared
        var values = sync.exportValues(in: context)
        if let recipeIDs { values = selection(values, recipeIDs: Set(recipeIDs.map(SyncEngine.idString))) }
        var records: [String: JSONValue] = [:]
        for kind in SyncEngine.exportKinds {
            records[kind.rawValue] = .array((values[kind] ?? []).map { row in
                var o = row.values
                o["id"] = .string(row.id)
                return .object(o)
            })
        }
        let recipes = Dictionary(((try? context.fetch(FetchDescriptor<Recipe>())) ?? []).map { (SyncEngine.idString($0.id), $0) },
                                 uniquingKeysWith: { a, _ in a })
        var photos: [(hash: String, data: Data)] = []
        var seen = Set<String>()
        for row in values[.recipe] ?? [] {
            for hash in photoHashes(row.values) where seen.insert(hash).inserted {
                if let data = sync.localBytes(hash, recipe: recipes[row.id]) { photos.append((hash, data)) }
            }
        }
        let document: JSONValue = [
            "format": "panko.export", "version": 1, "exportedAt": .from(Int(RecordCoding.ms(exportedAt))),
            "spaceName": .string(spaceName), "records": .object(records),
        ]
        return (document, photos)
    }

    /// Keeps the chosen recipes and what belongs to them: their folders, tags and cook logs.
    private static func selection(_ values: [RecordKind: [(id: String, values: [String: JSONValue])]],
                                  recipeIDs: Set<String>) -> [RecordKind: [(id: String, values: [String: JSONValue])]] {
        let recipes = (values[.recipe] ?? []).filter { recipeIDs.contains($0.id) }
        func ids(_ key: String) -> Set<String> {
            Set(recipes.flatMap { ($0.values[key]?.array ?? []).compactMap { $0.string?.lowercased() } })
        }
        let folders = ids("collectionIds"), tags = ids("tagIds")
        var out: [RecordKind: [(id: String, values: [String: JSONValue])]] = [:]
        out[.recipe] = recipes
        out[.collection] = (values[.collection] ?? []).filter { folders.contains($0.id) }
        out[.tag] = (values[.tag] ?? []).filter { tags.contains($0.id) }
        out[.cookLog] = (values[.cookLog] ?? []).filter { recipeIDs.contains($0.values["recipeId"]?.string?.lowercased() ?? "") }
        return out
    }

    /// `.panko` archive with only the chosen recipes (and their folders, tags, cook logs and photos).
    static func exportArchive(recipes: [Recipe], context: ModelContext, exportedAt: Date = Date()) -> Data {
        let account = AccountStore.shared
        let spaceName = account.isSignedIn ? account.activeSpace?.name ?? "" : ""
        let (document, photos) = exportDocument(context: context, spaceName: spaceName, exportedAt: exportedAt,
                                                recipeIDs: Set(recipes.map(\.id)))
        return PankoArchive.pack(document: document.data, photos: photos, date: exportedAt)
    }

    /// File name of a selection export: `panko-<n>-recipes-<date>` (localized).
    static func selectionName(count: Int, date: Date = Date()) -> String {
        let day = String(PankoArchive.defaultName(date).dropFirst("panko-".count))
        return String(localized: "panko-\(count)-recetas-\(day)", comment: "file name of a .panko export of selected recipes")
    }

    /// Single recipe `.panko`: an archive like the backup's with just that recipe, its folders, tags, cook logs
    /// and photos (docs/PANKO-FORMAT.md §1).
    static func exportRecipe(_ recipe: Recipe, context: ModelContext, exportedAt: Date = Date()) -> Data {
        exportArchive(recipes: [recipe], context: context, exportedAt: exportedAt)
    }

    /// File name of a single recipe export: its title, without characters file systems reject.
    static func recipeFileName(_ recipe: Recipe) -> String {
        let bad = CharacterSet(charactersIn: "/\\?%*|\"<>:").union(.newlines).union(.controlCharacters)
        let name = recipe.title.components(separatedBy: bad).joined(separator: " ")
            .trimmingCharacters(in: .whitespacesAndNewlines)
        return name.isEmpty ? "panko-recipe" : String(name.prefix(80))
    }

    static func export(context: ModelContext) throws -> Data {
        let account = AccountStore.shared
        let spaceName = account.isSignedIn ? account.activeSpace?.name ?? "" : ""
        return exportArchive(context: context, spaceName: spaceName)
    }

    /// The `.panko` archive: `manifest.json`, `panko.json` and the photos.
    static func exportArchive(context: ModelContext, spaceName: String, exportedAt: Date = Date()) -> Data {
        let (document, photos) = exportDocument(context: context, spaceName: spaceName, exportedAt: exportedAt)
        return PankoArchive.pack(document: document.data, photos: photos, date: exportedAt)
    }

    /// Photo hashes a recipe references: `images[].hash`, the steps' `imageHash` and its cutouts (`cutouts[].hash`/`raw`).
    static func photoHashes(_ recipe: [String: JSONValue]) -> [String] {
        var out = (recipe["images"]?.array ?? []).compactMap { $0["hash"]?.string?.lowercased() }
        out += Cutout.blobs(recipe["cutouts"]).map { $0.lowercased() }
        for section in recipe["steps"]?.array ?? [] {
            for step in section["items"]?.array ?? [] {
                if let h = step["imageHash"]?.string?.lowercased() { out.append(h) }
            }
        }
        return out
    }

    /// Imports by adding; items whose id already exists are ignored, except deleted ones (tombstones), which are
    /// restored with the backup's data. Returns the number of recipes imported. Everything imported stays pending sync.
    @discardableResult
    static func importData(_ data: Data, into context: ModelContext) throws -> Int {
        let contents = try PankoArchive.unpack(data)
        guard let root = try? JSONSerialization.jsonObject(with: contents.document) as? [String: Any] else {
            throw PankoArchive.Failure.notPankoFile
        }
        switch (contents.isArchive, root["format"] as? String, RecordCoding.int(root["version"])) {
        case (true, "panko.export", 1):
            // Photos only come from the archive's `photos/` entries.
            let doc = JSONValue(any: root)
            var rows: [RecordKind: [[String: JSONValue]]] = [:]
            for kind in SyncEngine.exportKinds {
                rows[kind] = (doc["records"]?[kind.rawValue]?.array ?? []).compactMap(\.object).filter { $0["deleted"]?.bool != true }
            }
            return try importRecords(rows, photos: contents.photos, into: context)
        case (false, "panko.recipe", _):
            var recipe = JSONValue(any: root["recipe"] ?? root).object ?? [:]
            // A recipe from elsewhere: new id; folders and tags belong to another library; images need a hash.
            recipe["id"] = .string(SyncEngine.idString(UUID()))
            recipe["collectionIds"] = []
            recipe["tagIds"] = []
            // No photos travel in this document (docs/PANKO-FORMAT.md §2): only hash references are kept.
            recipe["images"] = .array((recipe["images"]?.array ?? []).compactMap { image -> JSONValue? in
                guard var o = image.object, o["hash"]?.string != nil else { return nil }
                o["url"] = nil
                return .object(o)
            })
            recipe["tags"] = nil
            return try importRecords([.recipe: [recipe]], photos: [:], into: context)
        default:
            throw PankoArchive.Failure.notPankoFile
        }
    }

    /// Records to create (existing == nil) or restore (existing deleted); existing live ids are skipped.
    private static func pending<T: PersistentModel & Syncable>(_ type: T.Type, ids: [UUID?], in context: ModelContext) throws -> [(index: Int, id: UUID, existing: T?)] {
        var existing: [UUID: T] = [:]
        // Built-in meal sections share their fixed id across spaces: only the active space's copy counts.
        for item in try context.fetch(FetchDescriptor<T>()) where existing[item.id] == nil || !item.trashed {
            if let section = item as? MealSection, section.offSpace { continue }
            existing[item.id] = item
        }
        var seen = Set<UUID>()
        return ids.enumerated().compactMap { index, id in
            guard let id, seen.insert(id).inserted else { return nil }
            if let current = existing[id] { return current.trashed ? (index, id, current) : nil }
            return (index, id, nil)
        }
    }

    /// records keep every field: the sync state is seeded with the document's values (fresh clocks, all dirty)
    /// and the local model is updated from them.
    private static func importRecords(_ rows: [RecordKind: [[String: JSONValue]]], photos: [String: Data], into context: ModelContext) throws -> Int {
        var count = 0
        func load<T: SyncRecord>(_ type: T.Type) throws {
            let list = rows[T.kind] ?? []
            for (index, id, existing) in try pending(T.self, ids: list.map { $0["id"]?.string.flatMap(UUID.init(uuidString:)) }, in: context) {
                let values = list[index]
                let r: T
                if let existing { r = existing } else {
                    r = T.makeEmpty()
                    r.id = id
                    context.insert(r)
                }
                if T.kind == .recipe {
                    // Photos first, so the cover is loaded with the record.
                    for hash in photoHashes(values) where !PhotoStore.has(hash) {
                        if let bytes = photos[hash], Hashing.sha256(bytes) == hash { PhotoStore.save(bytes, hash: hash) }
                    }
                    count += 1
                }
                SyncEngine.shared.importRecord(r, values: values)
            }
        }
        for type in SyncEngine.types where SyncEngine.exportKinds.contains(type.kind) { try load(type) }
        try context.save()
        return count
    }
}
