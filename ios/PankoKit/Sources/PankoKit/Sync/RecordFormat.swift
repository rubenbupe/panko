import Foundation

// Text ⇄ sections, ISO durations, URL normalization and local model ⇄ record values (AR §4.2, §8.3).
// Vectors: sections.json, durations.json.

public enum Sections {
    public enum Kind: String, Sendable { case ingredients, steps }

    /// Structured fields of an ingredient from its text (`parseIngredient`).
    public static func ingredientItem(_ text: String) -> JSONValue {
        let p = IngredientParser.parse(text)
        return .object([
            "text": .string(p.original),
            "quantity": .from(p.quantity),
            "quantityMax": .from(p.quantityMax),
            "unit": .from(p.unit),
            "name": p.name.isEmpty ? .null : .string(p.name),
        ])
    }

    /// Text lines (trailing `:` or leading `#` = header) → `{name, items}` sections.
    public static func toSections(_ lines: [String], kind: Kind) -> [JSONValue] {
        var sections: [(name: String?, items: [JSONValue])] = []
        for raw in lines {
            let line = raw.trimmingCharacters(in: .whitespacesAndNewlines)
            if line.isEmpty { continue }
            if IngredientParser.isSection(line) {
                sections.append((IngredientParser.sectionTitle(line), []))
                continue
            }
            if sections.isEmpty { sections.append((nil, [])) }
            sections[sections.count - 1].items.append(kind == .ingredients ? ingredientItem(line) : .object(["text": .string(line)]))
        }
        return sections.map { .object(["name": .from($0.name), "items": .array($0.items)]) }
    }

    /// Inverse: header `"<name>:"` and items by their `text` (trimmed, no empty ones).
    public static func fromSections(_ sections: [JSONValue]) -> [String] {
        var out: [String] = []
        for s in sections {
            if let name = s["name"]?.string?.trimmingCharacters(in: .whitespacesAndNewlines), !name.isEmpty {
                out.append("\(name):")
            }
            for item in s["items"]?.array ?? [] {
                let t = (item["text"]?.string ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
                if !t.isEmpty { out.append(t) }
            }
        }
        return out
    }

    /// Text editor rule (AR §4.2 rule 1): lines whose text matches an existing item keep that item.
    public static func mergeEdited(_ lines: [String], kind: Kind, previous: [JSONValue]) -> [JSONValue] {
        var pool: [String: [JSONValue]] = [:]
        for s in previous {
            for item in s["items"]?.array ?? [] {
                if let t = item["text"]?.string { pool[t, default: []].append(item) }
            }
        }
        return toSections(lines, kind: kind).map { section in
            guard case .object(var o) = section else { return section }
            o["items"] = .array((o["items"]?.array ?? []).map { item in
                guard let t = item["text"]?.string, var list = pool[t], !list.isEmpty else { return item }
                let kept = list.removeFirst()
                pool[t] = list
                return kept
            })
            return .object(o)
        }
    }

    public static func splitLines(_ text: String) -> [String] {
        text.components(separatedBy: CharacterSet.newlines)
    }
}

public enum Durations {
    /// `PT1H30M` → 90; nil if invalid. Seconds are truncated; capped at one year.
    public static func parseMinutes(_ iso: String?) -> Int? {
        guard let iso else { return nil }
        let s = iso.trimmingCharacters(in: .whitespaces).uppercased()
        let pattern = #"^P(?:(\d+)W)?(?:(\d+)D)?(?:T(?:(\d+(?:\.\d+)?)H)?(?:(\d+(?:\.\d+)?)M)?(?:(\d+(?:\.\d+)?)S)?)?$"#
        guard let re = try? NSRegularExpression(pattern: pattern),
              let m = re.firstMatch(in: s, range: NSRange(s.startIndex..., in: s)) else { return nil }
        let groups: [Double?] = (1...5).map { i in
            Range(m.range(at: i), in: s).flatMap { Double(s[$0]) }
        }
        if groups.allSatisfy({ $0 == nil }) { return nil }
        let n = { (i: Int) in groups[i] ?? 0 }
        let total = n(0) * 7 * 24 * 60 + n(1) * 24 * 60 + n(2) * 60 + n(3) + n(4) / 60
        return Int(min(total, 366 * 24 * 60).rounded(.down))
    }

    /// 90 → `PT1H30M`; 0 → `PT0M`.
    public static func formatMinutes(_ minutes: Int) -> String {
        let total = max(0, minutes)
        let h = total / 60, m = total % 60
        if h == 0 && m == 0 { return "PT0M" }
        return "PT" + (h > 0 ? "\(h)H" : "") + (m > 0 ? "\(m)M" : "")
    }

    public static func normalize(_ iso: String?) -> String? { parseMinutes(iso).map(formatMinutes) }
}

public struct NormalizedURL: Equatable, Sendable {
    public var url: String
    /// `youtube`, `tiktok`, `instagram` or nil.
    public var platform: String?
    public var videoId: String?
    public var shortLink: Bool
}

public enum URLNormalizer {
    static let tracking: Set<String> = ["fbclid", "gclid", "dclid", "msclkid", "yclid", "mc_cid", "mc_eid", "igsh", "igshid",
                                        "si", "feature", "ref", "ref_src", "_ga", "_gl"]
    static let youTubeHosts: Set<String> = ["youtube.com", "www.youtube.com", "m.youtube.com", "music.youtube.com",
                                            "youtube-nocookie.com", "www.youtube-nocookie.com", "youtu.be"]

    /// `normalizeUrl` (AR §8.3): canonical URL and video platform; nil if not http(s).
    public static func normalize(_ input: String) -> NormalizedURL? {
        var s = input.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !s.isEmpty, s.rangeOfCharacter(from: .whitespacesAndNewlines) == nil else { return nil }
        if s.range(of: #"^[a-zA-Z][a-zA-Z0-9+.-]*:"#, options: .regularExpression) == nil { s = "https://" + s }
        guard var c = URLComponents(string: s), let scheme = c.scheme?.lowercased(), scheme == "http" || scheme == "https",
              let rawHost = c.host, !rawHost.isEmpty else { return nil }
        let host = rawHost.lowercased()
        guard host.contains(".") || host == "localhost" else { return nil }
        c.fragment = nil
        let path = c.path
        if let video = videoURL(host: host, path: path, query: c.queryItems ?? []) { return video }
        var items = (c.percentEncodedQueryItems ?? []).filter {
            let k = $0.name.lowercased()
            return !k.hasPrefix("utm_") && !tracking.contains(k)
        }
        items.sort { $0.name < $1.name }
        var p = c.percentEncodedPath
        if p.count > 1, p.hasSuffix("/") {
            while p.hasSuffix("/") { p.removeLast() }
            if p.isEmpty { p = "/" }
        }
        if p.isEmpty { p = "/" }
        let query = items.isEmpty ? "" : "?" + items.map { "\($0.name)=\($0.value ?? "")" }.joined(separator: "&")
        let port = c.port.flatMap { (scheme == "https" && $0 == 443) || (scheme == "http" && $0 == 80) ? nil : ":\($0)" } ?? ""
        return NormalizedURL(url: "\(scheme)://\(host)\(port)\(p)\(query)", platform: nil, videoId: nil, shortLink: false)
    }

    private static func videoURL(host: String, path: String, query: [URLQueryItem]) -> NormalizedURL? {
        func match(_ pattern: String) -> [String]? {
            guard let re = try? NSRegularExpression(pattern: pattern),
                  let m = re.firstMatch(in: path, range: NSRange(path.startIndex..., in: path)) else { return nil }
            return (1..<m.numberOfRanges).map { Range(m.range(at: $0), in: path).map { String(path[$0]) } ?? "" }
        }
        if youTubeHosts.contains(host) {
            var id: String?
            if host == "youtu.be" { id = path.split(separator: "/").first.map(String.init) }
            else if path == "/watch" { id = query.first { $0.name == "v" }?.value }
            else if let g = match(#"^/(shorts|embed|live)/([^/?#]+)"#) { id = g[1] }
            if let id, id.range(of: #"^[A-Za-z0-9_-]{6,20}$"#, options: .regularExpression) != nil {
                return NormalizedURL(url: "https://www.youtube.com/watch?v=\(id)", platform: "youtube", videoId: id, shortLink: false)
            }
            return nil
        }
        if host == "tiktok.com" || host.hasSuffix(".tiktok.com") {
            if host == "vm.tiktok.com" || host == "vt.tiktok.com" {
                var p = path
                while p.hasSuffix("/") { p.removeLast() }
                return NormalizedURL(url: "https://\(host)\(p)", platform: "tiktok", videoId: nil, shortLink: true)
            }
            if let g = match(#"^/(@[^/]+)/video/(\d+)"#) {
                return NormalizedURL(url: "https://www.tiktok.com/\(g[0])/video/\(g[1])", platform: "tiktok", videoId: g[1], shortLink: false)
            }
            return nil
        }
        if ["instagram.com", "www.instagram.com", "m.instagram.com"].contains(host) {
            if let g = match(#"^/(?:reel|reels|tv)/([^/?#]+)"#) {
                return NormalizedURL(url: "https://www.instagram.com/reel/\(g[0])/", platform: "instagram", videoId: g[0], shortLink: false)
            }
            if let g = match(#"^/p/([^/?#]+)"#) {
                return NormalizedURL(url: "https://www.instagram.com/p/\(g[0])/", platform: "instagram", videoId: g[0], shortLink: false)
            }
            return nil
        }
        return nil
    }
}

/// Synced record types (AR §4.2).
public enum RecordKind: String, CaseIterable, Sendable {
    case recipe, collection, tag, mealPlanEntry, shoppingItem, feed, feedItemState, cookLog, mealSection

    /// Fields written by the server (`x-panko-writer: server`): never uploaded.
    public var serverFields: Set<String> {
        self == .feed ? ["feedUrl", "siteUrl", "iconUrl", "sourceId", "status"] : []
    }
}

/// Conversion between the app's local store, which stores records in the flat local shape (ingredient and step text,
/// minutes, nutrition as text…), and the record values that sync uses (SPEC.md → Mapping to the record schemas).
public enum RecordFormat {

    /// Lexicon nutrition field → schema.org key, for the labels recognized in text (labels of every lexicon:
    /// shared/data/lexicon; sodium is written as salt).
    static let nutritionKeys: [String: String] = [
        "calories": "calories", "fat": "fatContent", "saturatedFat": "saturatedFatContent", "carbs": "carbohydrateContent",
        "sugar": "sugarContent", "fiber": "fiberContent", "protein": "proteinContent", "salt": "sodiumContent",
    ]
    /// Order and lexicon nutrition field (label) of each key when converting back to text.
    static let nutritionOrder: [(key: String, field: String)] = [
        ("servingSize", "servingSize"), ("calories", "calories"), ("fatContent", "fat"), ("saturatedFatContent", "saturatedFat"),
        ("unsaturatedFatContent", "unsaturatedFat"), ("transFatContent", "transFat"), ("cholesterolContent", "cholesterol"),
        ("carbohydrateContent", "carbs"), ("sugarContent", "sugar"), ("fiberContent", "fiber"),
        ("proteinContent", "protein"), ("sodiumContent", "salt"),
    ]
    static let meals: Set<String> = ["breakfast", "lunch", "dinner", "dessert", "snack"]
    static let categories: Set<String> = ["produce", "meat", "dairy", "bakery", "pantry", "spices", "frozen", "drinks", "other"]
    static let colors: Set<String> = ["red", "orange", "yellow", "green", "teal", "blue", "indigo", "purple", "pink", "gray"]

    static func clip(_ s: String, _ max: Int) -> String { s.count > max ? String(s.prefix(max)) : s }

    /// Nutrition text → schema.org object; unrecognized lines go to `other`.
    public static func nutritionFromText(_ text: String?) -> JSONValue {
        guard let text, !text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty else { return .null }
        var out: [String: JSONValue] = [:]
        var other: [String] = []
        for raw in Sections.splitLines(text) {
            let line = raw.trimmingCharacters(in: .whitespaces)
            if line.isEmpty { continue }
            if let colon = line.firstIndex(of: ":") {
                let label = line[..<colon].trimmingCharacters(in: .whitespaces)
                let value = line[line.index(after: colon)...].trimmingCharacters(in: .whitespaces)
                if !label.isEmpty, !value.isEmpty, let field = Lexicons.nutritionField(of: label),
                   let key = nutritionKeys[field], out[key] == nil {
                    out[key] = .string(clip(value, 50))
                    continue
                }
            }
            other.append(line)
        }
        if !other.isEmpty { out["other"] = .string(clip(other.joined(separator: "\n"), 2000)) }
        return out.isEmpty ? .null : .object(out)
    }

    /// Nutrition object → text (one line per item), with the labels of `lang` (default: the default language, es).
    public static func nutritionToText(_ value: JSONValue?, lang: String = Lexicons.defaultLanguage) -> String {
        guard let o = value?.object else { return "" }
        var lines: [String] = []
        for (key, field) in nutritionOrder {
            if let v = o[key]?.string, !v.isEmpty { lines.append("\(Lexicons.nutritionLabel(field, lang: lang)): \(v)") }
        }
        if let other = o["other"]?.string, !other.isEmpty { lines.append(other) }
        return lines.joined(separator: "\n")
    }

    static func sourceFromFields(url: String?, name: String?) -> JSONValue {
        let u = url?.trimmingCharacters(in: .whitespacesAndNewlines).nilIfEmpty
        let n = name?.trimmingCharacters(in: .whitespacesAndNewlines).nilIfEmpty
        if let u {
            let norm = URLNormalizer.normalize(u)
            if let norm, let platform = norm.platform {
                return ["kind": "video", "url": .string(norm.url), "name": .from(n), "platform": .string(platform)]
            }
            return ["kind": "web", "url": .string(clip(norm?.url ?? u, 2000)), "name": .from(n.map { clip($0, 300) })]
        }
        if let n { return ["kind": "manual", "url": .null, "name": .string(clip(n, 300))] }
        return .null
    }

    static func uuidOrNull(_ v: JSONValue?) -> JSONValue {
        guard let s = v?.string?.lowercased(),
              s.range(of: #"^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$"#, options: .regularExpression) != nil
        else { return .null }
        return .string(s)
    }

    static func uuidList(_ v: JSONValue?) -> JSONValue {
        var seen = Set<String>()
        var out: [JSONValue] = []
        for x in v?.array ?? [] {
            if let s = uuidOrNull(x).string, seen.insert(s).inserted { out.append(.string(s)) }
        }
        return .array(out)
    }

    static func int(_ v: JSONValue?) -> Int {
        guard let n = v?.number, n.isFinite else { return 0 }
        return Int(n.rounded(.towardZero))
    }

    /// record values of a local record (`data` in the shape of a local record).
    public static func wireValues(_ type: RecordKind, data d: [String: JSONValue], updatedAt: Int64, deleted: Bool) -> [String: JSONValue] {
        let created: Int64 = {
            if let n = d["createdAt"]?.number, n >= 0 { return Int64(n) }
            return updatedAt
        }()
        var out: [String: JSONValue] = ["createdAt": .number(Double(created)), "deleted": .bool(deleted)]
        switch type {
        case .recipe:
            var hashes: [String] = []
            for h in [d["imageHash"]] + (d["extraImageHashes"]?.array ?? []).map(Optional.some) {
                if let s = h?.string?.lowercased(), s.range(of: "^[0-9a-f]{64}$", options: .regularExpression) != nil,
                   !hashes.contains(s) { hashes.append(s) }
            }
            let servings = int(d["servings"]), prep = int(d["prepMinutes"]), cook = int(d["cookMinutes"])
            let title = d["title"]?.string?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
            out["title"] = .string(clip(title.isEmpty ? Lexicons.untitledRecipe(lang: PankoLanguage.uiLanguage) : title, 300))
            out["summary"] = .string(clip(d["summary"]?.string ?? "", 5000))
            out["language"] = .null
            out["source"] = sourceFromFields(url: d["sourceUrl"]?.string, name: d["sourceName"]?.string)
            out["author"] = .null
            out["yield"] = servings > 0 ? ["servings": .from(min(servings, 1000)), "text": .null] : .null
            out["prepTime"] = prep > 0 ? .string(Durations.formatMinutes(prep)) : .null
            out["cookTime"] = cook > 0 ? .string(Durations.formatMinutes(cook)) : .null
            out["totalTime"] = .null
            out["ingredients"] = .array(Sections.toSections(Sections.splitLines(d["ingredientsText"]?.string ?? ""), kind: .ingredients))
            out["steps"] = .array(Sections.toSections(Sections.splitLines(d["stepsText"]?.string ?? ""), kind: .steps))
            out["notes"] = .string(clip(d["notes"]?.string ?? "", 20000))
            out["nutrition"] = nutritionFromText(d["nutrition"]?.string)
            out["images"] = .array(hashes.prefix(20).map { ["hash": .string($0)] })
            out["video"] = .null
            out["categories"] = []
            out["cuisines"] = []
            out["rating"] = .from(min(5, max(0, int(d["rating"]))))
            out["isFavorite"] = .bool(d["isFavorite"]?.bool == true)
            out["collectionIds"] = uuidList(d["collectionIds"])
            out["tagIds"] = uuidList(d["tagIds"])
            // Only once the recipe has had a cutout: older records without the field don't read as edited.
            if d["cutouts"] != nil { out["cutouts"] = Cutout.json(Cutout.entries(d["cutouts"])) }
        case .mealPlanEntry:
            let kind = d["kind"]?.string == "note" ? "note" : "recipe"
            let meal = d["meal"]?.string
            out["day"] = .string(d["day"]?.string ?? "1970-01-01")
            out["kind"] = .string(kind)
            out["meal"] = meal.map { $0.lowercased() }.flatMap { MealSections.isValidRef($0) ? JSONValue.string($0) : nil } ?? .null
            out["recipeId"] = kind == "note" ? .null : uuidOrNull(d["recipeId"])
            out["title"] = .string(clip(d["title"]?.string ?? "", 1000))
            out["servings"] = .from(min(1000, max(0, int(d["servings"]))))
            out["sortIndex"] = .from(int(d["sortIndex"]))
        case .shoppingItem:
            let name = d["name"]?.string?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
            let q = d["quantity"]?.number
            let cat = d["category"]?.string
            out["name"] = .string(clip(name.isEmpty ? "?" : name, 300))
            out["quantity"] = q.flatMap { $0 >= 0 && $0.isFinite ? JSONValue.number($0) : nil } ?? .null
            out["unit"] = d["unit"]?.string.flatMap { $0.isEmpty ? nil : JSONValue.string(clip($0, 30)) } ?? .null
            out["category"] = .string(cat.flatMap { categories.contains($0) ? $0 : nil } ?? "other")
            out["isChecked"] = .bool(d["isChecked"]?.bool == true)
            // `recipes` + the legacy pair (= its first entry); the app's SyncEngine keeps the stored value of a field the
            // local row doesn't hold yet (rows from before `recipes`: no "recipes"/"recipeId" key in `d`).
            let recipes = ShoppingRecipes.value(ShoppingRecipes.list(d["recipes"]))
            out["recipes"] = recipes
            let first = recipes.array?.first
            out["recipeId"] = first.map { $0["id"] ?? .null } ?? uuidOrNull(d["recipeId"])
            out["recipeTitle"] = first?["title"] ?? d["recipeTitle"]?.string.map { .string(clip($0, 300)) } ?? .null
        case .collection:
            let name = d["name"]?.string?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
            out["name"] = .string(clip(name.isEmpty ? Lexicons.unnamed(lang: PankoLanguage.uiLanguage) : name, 100))
            out["sortIndex"] = .from(int(d["sortIndex"]))
        case .tag:
            let name = d["name"]?.string?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
            let color = d["color"]?.string
            out["name"] = .string(clip(name.isEmpty ? Lexicons.unnamed(lang: PankoLanguage.uiLanguage) : name, 60))
            out["color"] = .string(color.flatMap { colors.contains($0) ? $0 : nil } ?? "blue")
        case .mealSection:
            let title = d["title"]?.string?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
            out["title"] = title.isEmpty ? .null : .string(clip(title, 60))
            out["sortIndex"] = .from(int(d["sortIndex"]))
        case .feed:
            out["url"] = .string(clip(d["url"]?.string ?? "", 2000))
            out["title"] = .string(clip(d["title"]?.string ?? "", 300))
        case .feedItemState:
            out["itemId"] = uuidOrNull(d["itemId"])
            out["read"] = .bool(d["read"]?.bool == true)
            out["saved"] = .bool(d["saved"]?.bool == true)
            out["hidden"] = .bool(d["hidden"]?.bool == true)
        case .cookLog:
            out["recipeId"] = uuidOrNull(d["recipeId"])
            let cooked = d["cookedAt"]?.number.map { Int64($0) } ?? created
            out["cookedAt"] = .number(Double(max(cooked, 0)))
            let servings = int(d["servings"])
            out["servings"] = (1...1000).contains(servings) ? .number(Double(servings)) : .null
            out["note"] = .string(clip(d["note"]?.string ?? "", 2000))
        }
        return out
    }

    /// Inverse for the local store: record values → data in the flat local shape (what the app's models store).
    public static func localData(_ type: RecordKind, values v: [String: JSONValue]) -> [String: JSONValue] {
        var d: [String: JSONValue] = ["createdAt": v["createdAt"] ?? .null]
        switch type {
        case .recipe:
            let hashes = (v["images"]?.array ?? []).compactMap { $0["hash"]?.string }
            d["title"] = v["title"] ?? ""
            d["summary"] = v["summary"] ?? ""
            let source = v["source"]
            d["sourceUrl"] = source?["url"] ?? .null
            d["sourceName"] = source?["name"] ?? .null
            d["imageHash"] = .from(hashes.first)
            d["extraImageHashes"] = .array(hashes.dropFirst().map(JSONValue.string))
            d["servings"] = .from(v["yield"]?["servings"]?.int ?? 0)
            d["prepMinutes"] = .from(Durations.parseMinutes(v["prepTime"]?.string) ?? 0)
            d["cookMinutes"] = .from(Durations.parseMinutes(v["cookTime"]?.string) ?? 0)
            d["ingredientsText"] = .string(Sections.fromSections(v["ingredients"]?.array ?? []).joined(separator: "\n"))
            d["stepsText"] = .string(Sections.fromSections(v["steps"]?.array ?? []).joined(separator: "\n"))
            d["notes"] = v["notes"] ?? ""
            d["nutrition"] = .string(nutritionToText(v["nutrition"]))
            d["rating"] = v["rating"] ?? 0
            d["isFavorite"] = v["isFavorite"] ?? false
            d["collectionIds"] = v["collectionIds"] ?? []
            d["tagIds"] = v["tagIds"] ?? []
            if let c = v["cutouts"] { d["cutouts"] = c }
        case .mealPlanEntry:
            for k in ["day", "kind", "recipeId", "title", "servings", "sortIndex"] { d[k] = v[k] ?? .null }
            d["meal"] = v["meal"]?.string.map(JSONValue.string) ?? ""
        case .shoppingItem:
            for k in ["name", "quantity", "unit", "category", "isChecked", "recipeTitle", "recipeId"] { d[k] = v[k] ?? .null }
            d["recipes"] = v["recipes"] ?? []
        case .collection:
            for k in ["name", "sortIndex"] { d[k] = v[k] ?? .null }
        case .tag:
            for k in ["name", "color"] { d[k] = v[k] ?? .null }
        case .mealSection:
            for k in ["title", "sortIndex"] { d[k] = v[k] ?? .null }
        case .feed:
            for k in ["url", "title"] { d[k] = v[k] ?? .null }
        case .feedItemState:
            for k in ["itemId", "read", "saved", "hidden"] { d[k] = v[k] ?? .null }
        case .cookLog:
            for k in ["recipeId", "cookedAt", "servings", "note"] { d[k] = v[k] ?? .null }
        }
        return d
    }
}

extension String {
    var nilIfEmpty: String? { isEmpty ? nil : self }
}
