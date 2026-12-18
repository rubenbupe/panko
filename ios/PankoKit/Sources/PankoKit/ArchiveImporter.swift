import Foundation

/// Other apps' export formats that Panko can import (docs/IMPORTERS.md §3).
public enum ImportFormat: String, Sendable, CaseIterable {
    case crouton, paprika, mela, recipekeeper, schemaorg, mealie, unknown

    /// App or format name for the UI.
    public var displayName: String {
        switch self {
        case .crouton: "Crouton"
        case .paprika: "Paprika"
        case .mela: "Mela"
        case .recipekeeper: "Recipe Keeper"
        case .schemaorg: "schema.org"
        case .mealie: "Mealie"
        case .unknown: ""
        }
    }
}

public enum ImportContainer: String, Sendable { case zip, file }

public struct DetectedFormat: Equatable, Sendable {
    public var format: ImportFormat
    public var container: ImportContainer
}

/// Result of a read recipe: the recipe or the name of the entry that failed (§4.1).
public enum ImportOutcome: Sendable {
    case recipe(ArchiveRecipe)
    case failure(String)
}

/// A unit of work (a zip entry or a recipe from a file with several). They're read in order, one at a time,
/// so as not to hold the whole converted file in memory.
public struct ImportUnit: @unchecked Sendable {
    public let name: String
    let produce: () -> [ImportOutcome]
    public func read() -> [ImportOutcome] { produce() }
}

public struct ImportPlan: @unchecked Sendable {
    public let format: ImportFormat
    public let container: ImportContainer
    public let units: [ImportUnit]
}

/// Deterministic importers for other apps' exports: detection (§4.2) and per-format reading (§5–§9).
public enum ArchiveImporter {
    public enum Failure: Error { case unreadableFile, unknownFormat, notARecipe }

    // MARK: - Detection (§4.2)

    public static func detect(fileName: String, data: Data) -> DetectedFormat {
        let b = [UInt8](data.prefix(4))
        if b.count >= 4, b[0] == 0x50, b[1] == 0x4B, [(3, 4), (5, 6), (7, 8)].contains(where: { b[2] == $0.0 && b[3] == $0.1 }) {
            guard let zip = try? ZipReader(data: data) else { return DetectedFormat(format: .unknown, container: .zip) }
            return DetectedFormat(format: detectZip(zip), container: .zip)
        }
        if Gzip.isGzip(data) { return DetectedFormat(format: .paprika, container: .file) }
        return DetectedFormat(format: detectText(fileName: fileName, data: data), container: .file)
    }

    static func stripBOM(_ data: Data) -> Data {
        data.starts(with: [0xEF, 0xBB, 0xBF]) ? Data(data.dropFirst(3)) : data
    }

    static func detectText(fileName: String, data: Data) -> ImportFormat {
        let body = stripBOM(data)
        guard let first = body.first(where: { ![0x20, 0x09, 0x0A, 0x0D, 0x0C].contains($0) }) else { return .unknown }
        switch first {
        case UInt8(ascii: "{"), UInt8(ascii: "["):
            guard let json = parseJSON(body) else { return .unknown }
            switch ext(fileName) {
            case "crumb": return .crouton
            case "melarecipe": return .mela
            case "paprikarecipe": return .paprika
            default: return classify(json)
            }
        case UInt8(ascii: "<"):
            let html = String(decoding: body, as: UTF8.self)
            if html.range(of: #"itemprop\s*=\s*["']?recipeId\b"#, options: [.regularExpression, .caseInsensitive]) != nil {
                return .recipekeeper
            }
            if html.range(of: #"application/ld\+json|itemtype\s*=\s*["']?https?://schema\.org/Recipe"#,
                          options: [.regularExpression, .caseInsensitive]) != nil {
                return .schemaorg
            }
            return .unknown
        default:
            return .unknown
        }
    }

    /// C rules on the root object or the first object of an array.
    static func classify(_ json: Any) -> ImportFormat {
        let v: [String: Any]
        if let o = json as? [String: Any] { v = o }
        else if let a = json as? [Any], let o = a.lazy.compactMap({ $0 as? [String: Any] }).first { v = o }
        else { return .unknown }
        func has(_ k: String) -> Bool { v[k] != nil }
        if has("@context") || has("@type") || has("@graph") { return .schemaorg }
        if has("recipe_ingredient") || has("recipe_instructions")
            || ((v["recipeIngredient"] as? [Any])?.first is [String: Any]) { return .mealie }
        if has("uid") && (has("directions") || has("ingredients")) { return .paprika }
        if has("title") && (has("ingredients") || has("instructions")) && !has("name") { return .mela }
        if has("uuid") && (has("ingredients") || has("steps")) { return .crouton }
        if has("name") && (has("recipeIngredient") || has("recipeInstructions")) { return .schemaorg }
        return .unknown
    }

    static func isIgnored(_ path: String) -> Bool {
        let base = (path as NSString).lastPathComponent
        return path.hasSuffix("/") || path.hasPrefix("__MACOSX/") || path.contains("/__MACOSX/") || base.hasPrefix("._")
            || base == ".DS_Store" || base == "Thumbs.db"
    }

    static func ext(_ path: String) -> String { (path as NSString).pathExtension.lowercased() }

    /// `name` at the root or inside a single folder.
    static func isShallow(_ path: String, named name: String) -> Bool {
        let parts = path.split(separator: "/", omittingEmptySubsequences: false)
        return parts.last?.lowercased() == name && parts.count <= 2
    }

    static func detectZip(_ zip: ZipReader) -> ImportFormat {
        let entries = zip.entries.filter { !isIgnored($0.name) }
        if entries.contains(where: { ext($0.name) == "crumb" }) { return .crouton }
        if entries.contains(where: { ext($0.name) == "paprikarecipe" }) { return .paprika }
        if entries.contains(where: { ext($0.name) == "melarecipe" }) { return .mela }
        if entries.contains(where: { isShallow($0.name, named: "recipes.html") }) { return .recipekeeper }
        if entries.contains(where: { isShallow($0.name, named: "database.json") }) { return .mealie }
        for entry in entries.filter({ ext($0.name) == "json" }).prefix(5) {
            guard entry.uncompressedSize <= ImportCommon.maxEntryBytes, let data = try? zip.extract(entry),
                  let json = parseJSON(stripBOM(data)) else { continue }
            let f = classify(json)
            if f == .mealie || f == .schemaorg { return f }
        }
        return .unknown
    }

    static func parseJSON(_ data: Data) -> Any? {
        try? JSONSerialization.jsonObject(with: stripBOM(data), options: [.fragmentsAllowed])
    }

    // MARK: - Import plan

    /// Detects the format and prepares the units to read. `unknownFormat` if not recognized; `unreadableFile` if the
    /// container can't be read.
    public static func plan(fileName: String, data: Data) throws -> ImportPlan {
        let detected = detect(fileName: fileName, data: data)
        guard detected.format != .unknown else { throw Failure.unknownFormat }
        let context = ImportContext(format: detected.format)
        let units: [ImportUnit]
        switch detected.container {
        case .zip:
            guard let zip = try? ZipReader(data: data) else { throw Failure.unreadableFile }
            units = try zipUnits(zip, context: context)
        case .file:
            units = try fileUnits(fileName: fileName, data: data, context: context)
        }
        return ImportPlan(format: detected.format, container: detected.container, units: units)
    }

    static func read(_ zip: ZipReader, _ entry: ZipReader.Entry) throws -> Data {
        guard entry.uncompressedSize <= ImportCommon.maxEntryBytes else { throw Failure.unreadableFile }
        return try zip.extract(entry)
    }

    /// A unit that converts an entry; any error → failure with the entry's name.
    static func unit(_ name: String, _ body: @escaping () throws -> ArchiveRecipe) -> ImportUnit {
        ImportUnit(name: name) {
            do { return [.recipe(try body())] } catch { return [.failure(name)] }
        }
    }

    static func zipUnits(_ zip: ZipReader, context: ImportContext) throws -> [ImportUnit] {
        let entries = zip.entries.filter { !isIgnored($0.name) }
        var byPath: [String: ZipReader.Entry] = [:]
        for e in entries where byPath[e.name] == nil { byPath[e.name] = e }
        let photo: (String) -> Data? = { path in
            guard let e = byPath[path], e.uncompressedSize <= ImportCommon.maxEntryBytes,
                  let d = try? zip.extract(e), ImportCommon.isImage(d) else { return nil }
            return d
        }
        switch context.format {
        case .crouton:
            return entries.filter { ext($0.name) == "crumb" }.map { e in
                unit(e.name) { try CroutonImporter.parse(try read(zip, e)) }
            }
        case .paprika:
            return entries.filter { ext($0.name) == "paprikarecipe" }.map { e in
                unit(e.name) {
                    let raw = try read(zip, e)
                    guard Gzip.isGzip(raw) else { throw Failure.unreadableFile }
                    return try paprika(try object(try Gzip.decompress(raw)), context)
                }
            }
        case .mela:
            return entries.filter { ext($0.name) == "melarecipe" }.map { e in
                unit(e.name) { try mela(try object(try read(zip, e)), context) }
            }
        case .recipekeeper:
            guard let e = entries.first(where: { isShallow($0.name, named: "recipes.html") }),
                  let data = try? read(zip, e) else { throw Failure.unreadableFile }
            let dir = (e.name as NSString).deletingLastPathComponent
            return recipeKeeper(html: String(decoding: stripBOM(data), as: UTF8.self), entryName: e.name, context: context) { src in
                guard let path = resolve(src, in: dir) else { return nil }
                return photo(path)
            }
        case .mealie:
            if let e = entries.first(where: { isShallow($0.name, named: "database.json") }) {
                guard let data = try? read(zip, e), let db = parseJSON(data) as? [String: Any] else { throw Failure.unreadableFile }
                let dir = (e.name as NSString).deletingLastPathComponent
                return mealieBackup(db, entryName: e.name, context: context) { id in
                    let dashed = ImportCommon.sourceUuid(id) ?? id
                    for folder in [dashed, ImportCommon.idKey(id)] {
                        if let d = mealiePhoto(in: join(dir, "data/recipes/\(folder)/images"), photo) { return d }
                    }
                    return nil
                }
            }
            return entries.filter { ext($0.name) == "json" }.map { e in
                ImportUnit(name: e.name) {
                    guard let data = try? read(zip, e), let json = parseJSON(data) else { return [.failure(e.name)] }
                    let dir = (e.name as NSString).deletingLastPathComponent
                    let image = mealiePhoto(in: join(dir, "images"), photo) ?? mealiePhoto(in: dir, photo)
                    let objects = (json as? [Any])?.compactMap { $0 as? [String: Any] } ?? [json as? [String: Any]].compactMap { $0 }
                    if objects.isEmpty { return [.failure(e.name)] }
                    return objects.enumerated().map { n, o in
                        let name = json is [Any] ? "\(e.name)#\(n)" : e.name
                        return outcome(name) { try mealie(o, context, photo: image) }
                    }
                }
            }
        case .schemaorg:
            return entries.filter { ext($0.name) == "json" }.map { e in
                ImportUnit(name: e.name) {
                    guard let data = try? read(zip, e), let json = parseJSON(data) else { return [.failure(e.name)] }
                    let dir = (e.name as NSString).deletingLastPathComponent
                    let full = ["jpg", "jpeg", "png", "webp"].lazy.compactMap { photo(join(dir, "full.\($0)")) }.first
                    return schemaRecipes(in: json).enumerated().map { n, o in
                        outcome("\(e.name)#\(n)") { try schemaOrg(o, context, firstPhoto: full) }
                    }
                }
            }
        case .unknown:
            throw Failure.unknownFormat
        }
    }

    static func fileUnits(fileName: String, data: Data, context: ImportContext) throws -> [ImportUnit] {
        switch context.format {
        case .crouton:
            return [unit(fileName) { try CroutonImporter.parse(stripBOM(data)) }]
        case .paprika:
            return [unit(fileName) {
                let json = Gzip.isGzip(data) ? try Gzip.decompress(data) : data
                return try paprika(try object(json), context)
            }]
        case .mela:
            return [unit(fileName) { try mela(try object(data), context) }]
        case .recipekeeper:
            return recipeKeeper(html: String(decoding: stripBOM(data), as: UTF8.self), entryName: fileName, context: context) { _ in nil }
        case .schemaorg:
            let body = stripBOM(data)
            let objects: [[String: Any]]
            if body.first(where: { ![0x20, 0x09, 0x0A, 0x0D, 0x0C].contains($0) }) == UInt8(ascii: "<") {
                let html = String(decoding: body, as: UTF8.self)
                objects = RecipeImporter.jsonLDObjects(in: html).flatMap(schemaRecipes(in:))
                if objects.isEmpty {
                    guard let r = Microdata.recipe(in: html, url: URL(string: "about:blank")!) else { return [] }
                    return [unit("\(fileName)#0") { try microdata(r, context) }]
                }
            } else {
                guard let json = parseJSON(body) else { throw Failure.unreadableFile }
                objects = schemaRecipes(in: json)
            }
            return objects.enumerated().map { n, o in
                ImportUnit(name: "\(fileName)#\(n)") { [outcome("\(fileName)#\(n)") { try schemaOrg(o, context, firstPhoto: nil) }] }
            }
        case .mealie:
            guard let json = parseJSON(data) else { throw Failure.unreadableFile }
            if let a = json as? [Any] {
                return a.compactMap { $0 as? [String: Any] }.enumerated().map { n, o in
                    unit("\(fileName)#\(n)") { try mealie(o, context, photo: nil) }
                }
            }
            guard let o = json as? [String: Any] else { throw Failure.unreadableFile }
            return [unit(fileName) { try mealie(o, context, photo: nil) }]
        case .unknown:
            throw Failure.unknownFormat
        }
    }

    static func outcome(_ name: String, _ body: () throws -> ArchiveRecipe) -> ImportOutcome {
        do { return .recipe(try body()) } catch { return .failure(name) }
    }

    static func object(_ data: Data) throws -> [String: Any] {
        guard let o = parseJSON(data) as? [String: Any] else { throw Failure.notARecipe }
        return o
    }

    static func join(_ dir: String, _ name: String) -> String { dir.isEmpty ? name : dir + "/" + name }

    /// Relative path inside the `recipes.html` folder, without leaving it.
    static func resolve(_ src: String, in dir: String) -> String? {
        let clean = (src.removingPercentEncoding ?? src).trimmingCharacters(in: .whitespaces)
        guard !clean.isEmpty, !clean.hasPrefix("/"), !clean.contains("://") else { return nil }
        let parts = clean.split(separator: "/").filter { $0 != "." }
        guard !parts.contains("..") else { return nil }
        return join(dir, parts.joined(separator: "/"))
    }

    static func mealiePhoto(in dir: String, _ photo: (String) -> Data?) -> Data? {
        for name in ["original", "min-original", "tiny-original"] {
            for e in ["webp", "jpg", "jpeg", "png"] {
                if let d = photo(join(dir, "\(name).\(e)")) { return d }
            }
        }
        return nil
    }

    // MARK: - Conversion helpers

    static func str(_ any: Any?) -> String? { any as? String }

    static func trimmed(_ any: Any?) -> String { (any as? String)?.trimmingCharacters(in: .whitespacesAndNewlines) ?? "" }

    static func number(_ any: Any?) -> Double? {
        guard let n = any as? NSNumber, !n.isBool, n.doubleValue.isFinite else { return nil }
        return n.doubleValue
    }

    static func truthy(_ any: Any?) -> Bool {
        if let n = any as? NSNumber { return n.isBool ? n.boolValue : n.doubleValue == 1 }
        if let s = any as? String { return ["1", "true"].contains(s.trimmingCharacters(in: .whitespaces).lowercased()) }
        return false
    }

    static func strings(_ any: Any?) -> [String] {
        if let s = any as? String { return [s] }
        return ((any as? [Any]) ?? []).compactMap { $0 as? String }
    }

    static func date(_ ms: Int64?) -> Date? { ms.map { Date(timeIntervalSince1970: Double($0) / 1000) } }

    /// Fills in the id and validates it isn't empty (`not_a_recipe`).
    static func finish(_ r: inout ArchiveRecipe, _ context: ImportContext, uuid: String?, native: String?) throws {
        if r.title.isEmpty && r.ingredientsText.isEmpty && r.stepsText.isEmpty { throw Failure.notARecipe }
        r.id = context.id(uuid: uuid, native: native, title: r.title, sourceURL: r.sourceURL)
    }

    static func blank() -> ArchiveRecipe {
        ArchiveRecipe(id: nil, title: "", servings: 0, prepMinutes: 0, cookMinutes: 0, sourceURL: nil, sourceName: nil,
                      notes: "", nutrition: "", isFavorite: false, tags: [], ingredientsText: "", stepsText: "")
    }

    // MARK: - Paprika (§5)

    static func paprika(_ o: [String: Any], _ context: ImportContext) throws -> ArchiveRecipe {
        var r = blank()
        r.title = ImportCommon.oneLine(trimmed(o["name"]))
        r.summary = trimmed(o["description"])
        r.ingredientsText = ImportCommon.ingredientsText(str(o["ingredients"]))
        r.stepsText = ImportCommon.stepsText(str(o["directions"]))
        r.notes = ImportCommon.notes(str(o["notes"]))
        r.nutrition = trimmed(o["nutritional_info"])
        r.servings = ImportCommon.parseServingsText(o["servings"])
        (r.prepMinutes, r.cookMinutes) = ImportCommon.times(prep: str(o["prep_time"]), cook: str(o["cook_time"]), total: str(o["total_time"]))
        (r.sourceURL, r.sourceName) = ImportCommon.source([str(o["source_url"]), str(o["source"])], str(o["source"]))
        r.rating = ImportCommon.rating(o["rating"])
        r.tags = ImportCommon.tags(strings(o["categories"]))
        r.isFavorite = truthy(o["on_favorites"])
        var photos = [ImportCommon.base64(str(o["photo_data"]))].compactMap { $0 }
        for p in (o["photos"] as? [Any]) ?? [] {
            if let d = ImportCommon.base64(str((p as? [String: Any])?["data"])) { photos.append(d) }
        }
        r.photos = ImportCommon.photos(photos)
        r.createdAt = date(ImportCommon.parseDate(str(o["created"])))
        let uid = trimmed(o["uid"])
        try finish(&r, context, uuid: uid, native: uid)
        return r
    }

    // MARK: - Mela (§6)

    static func mela(_ o: [String: Any], _ context: ImportContext) throws -> ArchiveRecipe {
        var r = blank()
        r.title = ImportCommon.oneLine(trimmed(o["title"]))
        r.summary = ImportCommon.stripMarkdown(trimmed(o["text"])).trimmingCharacters(in: .whitespacesAndNewlines)
        r.ingredientsText = ImportCommon.ingredientsText(str(o["ingredients"]))
        r.stepsText = ImportCommon.stepsText(str(o["instructions"]))
        r.notes = ImportCommon.notes(ImportCommon.stripMarkdown(str(o["notes"]) ?? ""))
        r.nutrition = ImportCommon.stripMarkdown(trimmed(o["nutrition"])).trimmingCharacters(in: .whitespacesAndNewlines)
        r.servings = ImportCommon.parseServingsText(o["yield"])
        (r.prepMinutes, r.cookMinutes) = ImportCommon.times(prep: str(o["prepTime"]), cook: str(o["cookTime"]), total: str(o["totalTime"]))
        (r.sourceURL, r.sourceName) = ImportCommon.source([str(o["link"])], str(o["link"]))
        var tags = strings(o["categories"])
        if (o["wantToCook"] as? NSNumber)?.boolValue == true { tags.append("Por probar") }
        r.tags = ImportCommon.tags(tags)
        r.isFavorite = truthy(o["favorite"])
        r.createdAt = date(ImportCommon.melaDate(o["date"]))
        r.photos = ImportCommon.photos(strings(o["images"]).compactMap(ImportCommon.base64))
        let id = trimmed(o["id"])
        try finish(&r, context, uuid: id, native: id)
        return r
    }

    // MARK: - Recipe Keeper (§7)

    static let rkNutrition: [(key: String, unit: String)] = [
        ("recipeNutServingSize", ""), ("recipeNutCalories", ""), ("recipeNutTotalFat", "g"), ("recipeNutSaturatedFat", "g"),
        ("recipeNutTotalCarbohydrate", "g"), ("recipeNutSugars", "g"), ("recipeNutDietaryFiber", "g"),
        ("recipeNutProtein", "g"), ("recipeNutSodium", "mg"), ("recipeNutCholesterol", "mg"),
    ]

    static func recipeKeeper(html: String, entryName: String, context: ImportContext,
                             photo: @escaping (String) -> Data?) -> [ImportUnit] {
        let root = TolerantHTML.parse(html)
        let blocks = root.descendants { $0.name == "div" && ($0.attribute("class") ?? "").contains("recipe-details") }
        return blocks.enumerated().map { n, block in
            let name = "\(entryName)#\(n)"
            return ImportUnit(name: name) { [outcome(name) { try recipeKeeperRecipe(block, context, photo: photo) }] }
        }
    }

    static func recipeKeeperRecipe(_ block: HTMLNode, _ context: ImportContext, photo: (String) -> Data?) throws -> ArchiveRecipe {
        var props: [String: [HTMLNode]] = [:]
        for node in block.descendants(where: { $0.attribute("itemprop") != nil }) {
            for p in node.attribute("itemprop")!.split(whereSeparator: { $0.isWhitespace }) {
                props[String(p), default: []].append(node)
            }
        }
        func value(_ node: HTMLNode) -> String {
            ImportCommon.oneLine(node.name == "meta" ? (node.attribute("content") ?? "") : node.textContent)
        }
        func first(_ key: String) -> String? { props[key]?.first.map(value) }
        func all(_ key: String) -> [String] { (props[key] ?? []).map(value).filter { !$0.isEmpty } }
        func lines(_ key: String, step: Bool) -> String {
            guard let container = props[key]?.first else { return "" }
            return container.descendants(where: { $0.name == "p" }).compactMap { p -> String? in
                let text = ImportCommon.oneLine(p.textContent)
                guard !text.isEmpty else { return nil }
                if ImportCommon.oneLine(p.textOutsideBold).isEmpty {
                    return ImportCommon.cleanIngredientLine("# " + text)
                }
                return step ? ImportCommon.cleanStepLine(text) : ImportCommon.cleanIngredientLine(text)
            }.joined(separator: "\n")
        }

        var r = blank()
        r.title = first("name") ?? ""
        r.isFavorite = first("recipeIsFavourite")?.lowercased() == "true"
        r.rating = ImportCommon.rating(first("recipeRating"))
        r.tags = ImportCommon.tags(all("recipeCourse") + all("recipeCategory"))
        var folders: [String] = []
        for f in all("recipeCollection") where !folders.contains(where: { ImportRules.normalized($0) == ImportRules.normalized(f) }) {
            folders.append(f)
        }
        r.folders = folders
        let source = first("recipeSource")
        (r.sourceURL, r.sourceName) = ImportCommon.source([source], source)
        r.servings = ImportCommon.parseServingsText(first("recipeYield"))
        (r.prepMinutes, r.cookMinutes) = ImportCommon.times(prep: first("prepTime"), cook: first("cookTime"), total: nil)
        r.ingredientsText = lines("recipeIngredients", step: false)
        r.stepsText = lines("recipeDirections", step: true)
        if let notes = props["recipeNotes"]?.first {
            let ps = notes.descendants(where: { $0.name == "p" })
            r.notes = ps.isEmpty
                ? ImportCommon.notes(notes.textContent)
                : ps.map { ImportCommon.oneLine($0.textContent) }.filter { !$0.isEmpty }.joined(separator: "\n")
        }
        r.nutrition = ImportCommon.nutrition(rkNutrition.map { field in
            guard let v = first(field.key), !v.isEmpty else { return nil }
            let pure = v.range(of: #"^\d+([.,]\d+)?$"#, options: .regularExpression) != nil
            return pure && !field.unit.isEmpty ? "\(v) \(field.unit)" : v
        })
        // Photos: photo0, photo1… by number; if none, the `recipe-photo`.
        var numbered: [(Int, String)] = []
        for (key, nodes) in props {
            guard key.hasPrefix("photo"), let n = Int(key.dropFirst(5)) else { continue }
            for node in nodes { if let src = node.attribute("src") { numbered.append((n, src)) } }
        }
        var sources = numbered.sorted { $0.0 < $1.0 }.map(\.1)
        if sources.isEmpty {
            sources = block.descendants { $0.name == "img" && $0.hasClass("recipe-photo") }.compactMap { $0.attribute("src") }
        }
        r.photos = ImportCommon.photos(sources.compactMap(photo))
        let id = first("recipeId")
        try finish(&r, context, uuid: id, native: id)
        return r
    }

    // MARK: - schema.org (§8)

    static func isRecipeType(_ type: Any?) -> Bool {
        for t in strings(type) {
            let s = t.trimmingCharacters(in: .whitespaces)
            if s == "Recipe" || s.range(of: #"^https?://schema\.org/Recipe$"#, options: .regularExpression) != nil { return true }
        }
        return false
    }

    /// All recipes in order (depth-first; doesn't descend into a recipe).
    static func schemaRecipes(in json: Any) -> [[String: Any]] {
        var out: [[String: Any]] = []
        func walk(_ any: Any, root: Bool) {
            if let a = any as? [Any] { a.forEach { walk($0, root: root) }; return }
            guard let o = any as? [String: Any] else { return }
            if isRecipeType(o["@type"]) || (root && o["@type"] == nil && (o["recipeIngredient"] != nil || o["recipeInstructions"] != nil)) {
                out.append(o)
                return
            }
            for key in ["@graph", "mainEntity", "mainEntityOfPage", "itemListElement", "hasPart", "item"] {
                if let child = o[key], child is [Any] || child is [String: Any] { walk(child, root: false) }
            }
        }
        walk(json, root: true)
        return out
    }

    static let schemaNutritionKeys = ["servingSize", "calories", "fatContent", "saturatedFatContent", "carbohydrateContent",
                                      "sugarContent", "fiberContent", "proteinContent", "sodiumContent", "cholesterolContent"]

    static func schemaInstructions(_ any: Any?) -> [String] {
        if let s = any as? String {
            return ImportCommon.lines(HTMLText.clean(s, keepNewlines: true)).compactMap(ImportCommon.cleanStepLine)
        }
        if let a = any as? [Any] { return a.flatMap(schemaInstructions) }
        guard let d = any as? [String: Any] else { return [] }
        let types = strings(d["@type"])
        if types.contains(where: { $0.hasSuffix("HowToSection") }) {
            let name = HTMLText.clean(str(d["name"]) ?? "")
            let header = name.isEmpty ? [] : [ImportCommon.cleanStepLine("# " + name)].compactMap { $0 }
            return header + schemaInstructions(d["itemListElement"])
        }
        if let text = str(d["text"]) ?? str(d["name"]) {
            return [ImportCommon.cleanStepLine(HTMLText.clean(text))].compactMap { $0 }
        }
        if let items = d["itemListElement"] { return schemaInstructions(items) }
        return []
    }

    static func schemaOrg(_ o: [String: Any], _ context: ImportContext, firstPhoto: Data?) throws -> ArchiveRecipe {
        var r = blank()
        r.title = HTMLText.clean(str(o["name"]) ?? str(o["headline"]) ?? "")
        r.summary = HTMLText.clean(str(o["description"]) ?? "")
        r.servings = ImportCommon.parseServingsText(o["recipeYield"] ?? o["yield"])
        (r.prepMinutes, r.cookMinutes) = ImportCommon.times(prep: str(o["prepTime"]), cook: str(o["cookTime"]), total: str(o["totalTime"]))
        r.ingredientsText = strings(o["recipeIngredient"] ?? o["ingredients"])
            .flatMap { ImportCommon.lines(HTMLText.clean($0, keepNewlines: true)) }
            .compactMap(ImportCommon.cleanIngredientLine).joined(separator: "\n")
        r.stepsText = schemaInstructions(o["recipeInstructions"]).joined(separator: "\n")
        func ref(_ any: Any?) -> String? { str(any) ?? str((any as? [String: Any])?["@id"]) ?? str((any as? [String: Any])?["url"]) }
        var publisher = o["publisher"]
        if let a = publisher as? [Any] { publisher = a.first }
        let publisherName = str(publisher) ?? str((publisher as? [String: Any])?["name"])
        (r.sourceURL, r.sourceName) = ImportCommon.source([ref(o["url"]), ref(o["mainEntityOfPage"])], publisherName)
        var tags: [String] = []
        for key in ["recipeCategory", "recipeCuisine", "keywords"] {
            if let s = o[key] as? String { tags += s.split(separator: ",").map(String.init) } else { tags += strings(o[key]) }
        }
        r.tags = ImportCommon.tags(tags.map { HTMLText.clean($0) })
        var nutrition = o["nutrition"]
        if let a = nutrition as? [Any] { nutrition = a.first }
        if let n = nutrition as? [String: Any] {
            r.nutrition = ImportCommon.nutrition(schemaNutritionKeys.map { ImportCommon.nutritionValue(n[$0], html: true) })
        }
        var photos = [firstPhoto].compactMap { $0 }
        func images(_ any: Any?) -> [String] {
            if let s = any as? String { return [s] }
            if let a = any as? [Any] { return a.flatMap(images) }
            if let d = any as? [String: Any] { return [str(d["url"]) ?? str(d["contentUrl"]) ?? str(d["@id"])].compactMap { $0 } }
            return []
        }
        for uri in images(o["image"]) {
            guard uri.lowercased().hasPrefix("data:image/"), let comma = uri.firstIndex(of: ","),
                  uri[..<comma].lowercased().hasSuffix(";base64") else { continue }
            if let d = ImportCommon.base64(String(uri[uri.index(after: comma)...])) { photos.append(d) }
        }
        r.photos = ImportCommon.photos(photos)
        r.createdAt = date(ImportCommon.parseDate(str(o["dateCreated"])))
        var identifier = o["identifier"]
        if let a = identifier as? [Any] { identifier = a.first }
        let ids = [str(o["@id"]), str(identifier) ?? str((identifier as? [String: Any])?["value"])]
        try finish(&r, context, uuid: ids.lazy.compactMap { ImportCommon.sourceUuid($0) }.first, native: nil)
        return r
    }

    /// Microdata recipe (HTML without JSON-LD), using the existing extractor.
    static func microdata(_ m: ImportedRecipe, _ context: ImportContext) throws -> ArchiveRecipe {
        var r = blank()
        r.title = m.title
        r.summary = m.summary
        r.servings = m.servings
        r.prepMinutes = m.prepMinutes
        r.cookMinutes = m.cookMinutes
        r.ingredientsText = ImportCommon.ingredientsText(m.ingredientsText)
        r.stepsText = ImportCommon.stepsText(m.stepsText)
        r.notes = ImportCommon.notes(m.notes)
        r.nutrition = m.nutrition
        try finish(&r, context, uuid: nil, native: nil)
        return r
    }

    // MARK: - Mealie (§9)

    /// Value of a snake_case key or its camelCase alias (without `null`).
    static func m(_ o: [String: Any], _ snake: String, _ camel: String? = nil) -> Any? {
        for key in [snake, camel ?? camelCase(snake)] {
            if let v = o[key], !(v is NSNull) { return v }
        }
        return nil
    }

    static func camelCase(_ snake: String) -> String {
        let parts = snake.split(separator: "_")
        return parts.enumerated().map { $0.offset == 0 ? String($0.element) : $0.element.capitalized }.joined()
    }

    static let mealieNutritionKeys: [String?] = [nil, "calories", "fat_content", "saturated_fat_content", "carbohydrate_content",
                                                 "sugar_content", "fiber_content", "protein_content", "sodium_content",
                                                 "cholesterol_content"]

    /// Mealie ingredient → lines (optional header + line), §9.3.
    static func mealieIngredient(_ i: [String: Any], recipeDisable: Bool) -> [String] {
        var out: [String] = []
        let title = trimmed(m(i, "title"))
        if !title.isEmpty, let h = ImportCommon.cleanIngredientLine("# " + title) { out.append(h) }
        let unit = m(i, "unit") as? [String: Any]
        let food = m(i, "food") as? [String: Any]
        let disable = truthy(m(i, "disable_amount")) || recipeDisable
        var line = ""
        if disable || (unit == nil && food == nil) {
            let reference = (m(i, "referenced_recipe") as? [String: Any]).map { trimmed($0["name"]) } ?? ""
            line = [trimmed(m(i, "note")), trimmed(m(i, "display")), trimmed(m(i, "original_text")), reference]
                .first { !$0.isEmpty } ?? ""
        } else {
            let q = number(m(i, "quantity")) ?? 0
            let plural = q > 1
            var parts: [String] = []
            if q > 0 { parts.append(ImportRules.quantity(q)) }
            if let u = unit {
                let abbreviation = trimmed(m(u, "abbreviation"))
                let text: String
                if truthy(m(u, "use_abbreviation")), !abbreviation.isEmpty {
                    let pa = trimmed(m(u, "plural_abbreviation"))
                    text = plural && !pa.isEmpty ? pa : abbreviation
                } else {
                    let pn = trimmed(m(u, "plural_name"))
                    text = plural && !pn.isEmpty ? pn : trimmed(m(u, "name"))
                }
                if !text.isEmpty { parts.append(text) }
            }
            var foodText = ""
            if let f = food {
                let pn = trimmed(m(f, "plural_name"))
                foodText = plural && !pn.isEmpty ? pn : trimmed(m(f, "name"))
                if !foodText.isEmpty { parts.append(foodText) }
            }
            line = parts.joined(separator: " ")
            let note = trimmed(m(i, "note"))
            if !note.isEmpty { line += (foodText.isEmpty ? " " : ", ") + note }
        }
        if let l = ImportCommon.cleanIngredientLine(line) { out.append(l) }
        return out
    }

    static func names(_ any: Any?) -> [String] {
        ((any as? [Any]) ?? []).compactMap { ($0 as? String) ?? (($0 as? [String: Any])?["name"] as? String) }
    }

    static func mealie(_ o: [String: Any], _ context: ImportContext, photo: Data?) throws -> ArchiveRecipe {
        var r = blank()
        r.title = ImportCommon.oneLine(trimmed(m(o, "name")))
        r.summary = trimmed(m(o, "description"))
        r.servings = {
            for key in ["recipe_servings", "recipe_yield_quantity"] {
                if let n = number(m(o, key)), n > 0 { return Int(min(1000, (n + 0.5).rounded(.down))) }
            }
            return ImportCommon.parseServingsText(m(o, "recipe_yield"))
        }()
        func minutes(_ text: String, _ seconds: String) -> Int {
            if let s = number(m(o, seconds)), s > 0 { return Int((s / 60).rounded(.down)) }
            return ImportCommon.parseDurationText(str(m(o, text))) ?? 0
        }
        let prep = minutes("prep_time", "prep_time_seconds")
        var cook = minutes("perform_time", "perform_time_seconds")
        if trimmed(m(o, "perform_time")).isEmpty && number(m(o, "perform_time_seconds")) ?? 0 <= 0 {
            cook = minutes("cook_time", "cook_time_seconds")
        }
        let total = minutes("total_time", "total_time_seconds")
        if cook == 0 && total > prep { cook = total - prep }
        (r.prepMinutes, r.cookMinutes) = (prep, cook)
        (r.sourceURL, r.sourceName) = ImportCommon.source([str(m(o, "org_url", "orgURL"))], nil)
        r.tags = ImportCommon.tags(names(m(o, "recipe_category")) + names(m(o, "tags")))
        let recipeDisable = truthy((m(o, "settings") as? [String: Any]).flatMap { m($0, "disable_amount") })
        r.ingredientsText = ((m(o, "recipe_ingredient") as? [Any]) ?? []).compactMap { $0 as? [String: Any] }
            .flatMap { mealieIngredient($0, recipeDisable: recipeDisable) }.joined(separator: "\n")
        r.stepsText = ((m(o, "recipe_instructions") as? [Any]) ?? []).compactMap { $0 as? [String: Any] }.flatMap { s -> [String] in
            let title = trimmed(m(s, "title"))
            return [title.isEmpty ? nil : ImportCommon.cleanStepLine("# " + title), ImportCommon.cleanStepLine(str(m(s, "text")) ?? "")]
                .compactMap { $0 }
        }.joined(separator: "\n")
        r.notes = ImportCommon.notes(((m(o, "notes") as? [Any]) ?? []).compactMap { $0 as? [String: Any] }.map { n in
            [trimmed(m(n, "title")), trimmed(m(n, "text"))].filter { !$0.isEmpty }.joined(separator: "\n")
        }.filter { !$0.isEmpty }.joined(separator: "\n\n"))
        if let n = m(o, "nutrition") as? [String: Any] {
            r.nutrition = ImportCommon.nutrition(mealieNutritionKeys.map { key in key.flatMap { ImportCommon.nutritionValue(m(n, $0)) } })
        }
        r.rating = ImportCommon.rating(m(o, "rating"))
        r.createdAt = date(ImportCommon.parseDate(str(m(o, "created_at"))) ?? ImportCommon.parseDate(str(m(o, "date_added"))))
        r.photos = ImportCommon.photos([photo].compactMap { $0 })
        try finish(&r, context, uuid: ImportCommon.sourceUuid(str(m(o, "id"))), native: nil)
        return r
    }

    /// Mealie backup (`database.json`), §9.2: one unit per row of `recipes`.
    static func mealieBackup(_ db: [String: Any], entryName: String, context: ImportContext,
                             photo: @escaping (String) -> Data?) -> [ImportUnit] {
        func rows(_ table: String) -> [[String: Any]] { ((db[table] as? [Any]) ?? []).compactMap { $0 as? [String: Any] } }
        func key(_ any: Any?) -> String? {
            if let s = any as? String { return ImportCommon.idKey(s) }
            if let n = any as? NSNumber { return n.stringValue }
            return nil
        }
        func index(_ table: String) -> [String: [String: Any]] {
            var out: [String: [String: Any]] = [:]
            for row in rows(table) { if let k = key(row["id"]), out[k] == nil { out[k] = row } }
            return out
        }
        func grouped(_ table: String) -> [String: [[String: Any]]] {
            var out: [String: [[String: Any]]] = [:]
            for row in rows(table) { if let k = key(row["recipe_id"]) { out[k, default: []].append(row) } }
            return out
        }
        func byPosition(_ list: [[String: Any]]) -> [[String: Any]] {
            list.enumerated().sorted { (number($0.element["position"]) ?? 0, $0.offset) < (number($1.element["position"]) ?? 0, $1.offset) }
                .map(\.element)
        }
        let recipes = rows("recipes")
        var recipeNames: [String: String] = [:]
        for r in recipes { if let k = key(r["id"]) { recipeNames[k] = r["name"] as? String } }
        let units = index("ingredient_units"), foods = index("ingredient_foods")
        let tags = index("tags"), categories = index("categories")
        let ingredients = grouped("recipes_ingredients"), instructions = grouped("recipe_instructions")
        let toTags = grouped("recipes_to_tags"), toCategories = grouped("recipes_to_categories")
        let notes = grouped("notes"), nutrition = grouped("recipe_nutrition"), settings = grouped("recipe_settings")
        let users = grouped("users_to_recipes"), favorites = grouped("users_to_favorites")

        return recipes.enumerated().map { n, row in
            let name = "\(entryName)#\(n)"
            return ImportUnit(name: name) {
                [outcome(name) {
                    guard let k = key(row["id"]) else { throw Failure.notARecipe }
                    var o = row
                    o["recipe_ingredient"] = byPosition(ingredients[k] ?? []).map { i -> [String: Any] in
                        var x = i
                        x["unit"] = key(i["unit_id"]).flatMap { units[$0] }
                        x["food"] = key(i["food_id"]).flatMap { foods[$0] }
                        if let ref = key(i["referenced_recipe_id"]), let refName = recipeNames[ref] { x["referenced_recipe"] = ["name": refName] }
                        return x
                    }
                    o["recipe_instructions"] = byPosition(instructions[k] ?? [])
                    o["recipe_category"] = (toCategories[k] ?? []).compactMap { key($0["category_id"]).flatMap { categories[$0] } }
                    o["tags"] = (toTags[k] ?? []).compactMap { key($0["tag_id"]).flatMap { tags[$0] } }
                    o["notes"] = notes[k] ?? []
                    o["nutrition"] = nutrition[k]?.first
                    if let s = settings[k]?.first { o["settings"] = ["disable_amount": s["disable_amount"] ?? false] }
                    var r = try mealie(o, context, photo: photo(str(row["id"]) ?? ""))
                    let userRows = users[k] ?? []
                    r.isFavorite = userRows.contains { truthy($0["is_favorite"]) } || !(favorites[k] ?? []).isEmpty
                    if r.rating == 0 {
                        let ratings = userRows.compactMap { number($0["rating"]) }.filter { $0 > 0 }
                        if !ratings.isEmpty { r.rating = ImportCommon.rating(ratings.reduce(0, +) / Double(ratings.count)) }
                    }
                    return r
                }]
            }
        }
    }
}

/// State shared by the units of the same import: repeated fallback ids (§4.4 step 3).
final class ImportContext: @unchecked Sendable {
    let format: ImportFormat
    private var seen: [String: Int] = [:]

    init(format: ImportFormat) { self.format = format }

    func id(uuid: String?, native: String?, title: String, sourceURL: String?) -> UUID {
        if let u = ImportCommon.sourceUuid(uuid) { return UUID(uuidString: u)! }
        if let n = native?.trimmingCharacters(in: .whitespacesAndNewlines), !n.isEmpty {
            return UUID(uuidString: ImportCommon.uuidv5("\(format.rawValue)\n\(n)"))!
        }
        var name = "\(format.rawValue)\n\(ImportRules.normalized(title))\n\(sourceURL ?? "")"
        let count = seen[name, default: 0]
        seen[name] = count + 1
        if count > 0 { name += "\n\(count)" }
        return UUID(uuidString: ImportCommon.uuidv5(name))!
    }
}
