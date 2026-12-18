import Foundation

/// A recipe read from another app's export, already converted to Panko's fields (docs/IMPORTERS.md §1).
public struct ArchiveRecipe: Sendable {
    public struct Tag: Sendable, Equatable {
        public var name: String
        /// `TagColor` name (red, orange, … gray).
        public var color: String
    }

    public var id: UUID?
    public var title: String
    public var servings: Int
    public var prepMinutes: Int
    public var cookMinutes: Int
    public var sourceURL: String?
    public var sourceName: String?
    public var notes: String
    public var nutrition: String
    public var isFavorite: Bool
    public var tags: [Tag]
    public var ingredientsText: String
    public var stepsText: String
    /// Base64 photos (Crouton; the first is the main one); decoded on save so they aren't all held in memory.
    public var imagesBase64: [String] = []
    /// When it was added in the source app, if the export includes it (`dateCreated` ISO 8601); preserves order.
    public var createdAt: Date? = nil
    /// Short description (§4.1).
    public var summary: String = ""
    /// Personal rating 0–5 (0 = unrated).
    public var rating: Int = 0
    /// Named folders (Recipe Keeper only).
    public var folders: [String] = []
    /// Photos already read (bytes with a valid image signature, in order, at most 20); added to `imagesBase64`.
    public var photos: [Data] = []
}

/// Rules shared by all importers.
public enum ImportRules {
    /// Normalized title/tag for matching duplicates: no diacritics or symbols, whitespace collapsed, lowercase.
    public static func normalized(_ s: String) -> String {
        let kept = s.decomposedStringWithCanonicalMapping.unicodeScalars.filter { u in
            switch u.properties.generalCategory {
            case .uppercaseLetter, .lowercaseLetter, .titlecaseLetter, .modifierLetter, .otherLetter,
                 .decimalNumber, .letterNumber, .otherNumber: return true
            default: return u.properties.isWhitespace
            }
        }
        return oneLine(String(String.UnicodeScalarView(kept))).lowercased()
    }

    /// Collapses any whitespace (including line breaks) into a single space.
    public static func oneLine(_ s: String) -> String {
        s.split(whereSeparator: { $0.isWhitespace }).joined(separator: " ")
    }


    /// Nearest Panko tag color by hue (§1.1).
    public static func tagColor(hex: String?) -> String {
        var h = (hex ?? "").trimmingCharacters(in: .whitespaces)
        if h.hasPrefix("#") { h.removeFirst() }
        guard h.count == 6, let v = UInt32(h, radix: 16) else { return "blue" }
        let r = Double((v >> 16) & 0xFF) / 255, g = Double((v >> 8) & 0xFF) / 255, b = Double(v & 0xFF) / 255
        let mx = max(r, g, b), mn = min(r, g, b)
        if mx == 0 || (mx - mn) / mx < 0.2 { return "gray" }
        let d = mx - mn
        var hue: Double
        if mx == r { hue = 60 * ((g - b) / d) } else if mx == g { hue = 60 * ((b - r) / d) + 120 } else { hue = 60 * ((r - g) / d) + 240 }
        hue = hue.truncatingRemainder(dividingBy: 360)
        if hue < 0 { hue += 360 }
        let hues: [(String, Double)] = [("red", 4), ("orange", 35), ("yellow", 48), ("green", 135), ("teal", 190),
                                        ("blue", 211), ("indigo", 241), ("purple", 283), ("pink", 349)]
        var best = hues[0].0, bestDistance = Double.infinity
        for (name, ref) in hues {
            let distance = min(abs(hue - ref), 360 - abs(hue - ref))
            if distance < bestDistance { best = name; bestDistance = distance }
        }
        return best
    }

    /// Quantity as text the parser understands: ½ ¼ ⅓ ⅔ ¾ (attached to the integer part) or a decimal with a comma.
    public static func quantity(_ x: Double) -> String {
        let whole = Int(x), fraction = x - Double(whole)
        let glyphs: [(Double, String)] = [(0.25, "¼"), (1.0 / 3, "⅓"), (0.5, "½"), (2.0 / 3, "⅔"), (0.75, "¾")]
        for (value, glyph) in glyphs where abs(fraction - value) < 0.01 {
            return (whole != 0 ? String(whole) : "") + glyph
        }
        if abs(fraction) < 1e-9 { return String(whole) }
        var text = String(format: "%.2f", x)
        while text.hasSuffix("0") { text.removeLast() }
        if text.hasSuffix(".") { text.removeLast() }
        return text.replacingOccurrences(of: ".", with: ",")
    }

    /// Host of a URL without `www.`.
    public static func host(_ url: String) -> String? {
        guard let host = URLComponents(string: url)?.host, !host.isEmpty else { return nil }
        return host.hasPrefix("www.") ? String(host.dropFirst(4)) : host
    }
}

/// Crouton export: one `.crumb` (JSON) per recipe (docs/IMPORTERS.md §2).
public enum CroutonImporter {
    public enum Failure: Error { case notARecipe }

    public static func parse(_ data: Data) throws -> ArchiveRecipe {
        guard let r = try JSONSerialization.jsonObject(with: data) as? [String: Any] else { throw Failure.notARecipe }
        return try convert(r)
    }

    static func int(_ any: Any?) -> Int { (any as? NSNumber)?.intValue ?? 0 }
    static func double(_ any: Any?) -> Double { (any as? NSNumber)?.doubleValue ?? 0 }
    static func string(_ any: Any?) -> String? {
        guard let s = (any as? String)?.trimmingCharacters(in: .whitespacesAndNewlines), !s.isEmpty else { return nil }
        return s
    }
    static func ordered(_ any: Any?) -> [[String: Any]] {
        ((any as? [Any]) ?? []).compactMap { $0 as? [String: Any] }
            .enumerated().sorted { (int($0.element["order"]), $0.offset) < (int($1.element["order"]), $1.offset) }
            .map(\.element)
    }

    static let units = ["GRAMS": "g", "KGS": "kg", "MILLS": "ml", "LITRES": "l", "TEASPOON": "cdta",
                        "TABLESPOON": "cda", "OUNCE": "oz", "POUND": "lb"]

    static func ingredientLine(_ i: [String: Any]) -> String {
        let name = ImportRules.oneLine((i["ingredient"] as? [String: Any])?["name"] as? String ?? "")
        let q = i["quantity"] as? [String: Any] ?? [:]
        let type = q["quantityType"] as? String
        let a = double(q["amount"])
        if type == "RECIPE" || a == 0 { return name }
        let b = double(q["secondaryAmount"])
        let isRange = b > a
        let qty = ImportRules.quantity(a) + (isRange ? "-" + ImportRules.quantity(b) : "")
        let high = isRange ? b : a
        let unit = type == "CUP" ? (high > 1 ? "tazas" : "taza") : (type.flatMap { units[$0] } ?? "")
        return [qty, unit, name].filter { !$0.isEmpty }.joined(separator: " ")
    }

    static func convert(_ r: [String: Any]) throws -> ArchiveRecipe {
        let title = ImportRules.oneLine(r["name"] as? String ?? "")
        guard r["ingredients"] != nil || r["steps"] != nil || !title.isEmpty else { throw Failure.notARecipe }
        let rawTags = ((r["tags"] as? [Any]) ?? []).compactMap { $0 as? [String: Any] }
            .compactMap { t -> (String, Any?)? in
                let name = ImportRules.oneLine(t["name"] as? String ?? "")
                return name.isEmpty ? nil : (name, t["color"])
            }
        let url = string(r["webLink"])
        let steps = ordered(r["steps"]).compactMap { s -> String? in
            let text = ImportRules.oneLine(s["step"] as? String ?? "")
            guard !text.isEmpty else { return nil }
            return ((s["isSection"] as? Bool) == true ? "# " : "") + text
        }
        var images = ((r["images"] as? [Any]) ?? []).compactMap { $0 as? String }
        if let source = r["sourceImage"] as? String, !source.isEmpty { images.append(source) }
        return ArchiveRecipe(
            id: (r["uuid"] as? String).flatMap(UUID.init(uuidString:)),
            title: title,
            servings: int(r["serves"]),
            prepMinutes: int(r["duration"]),
            cookMinutes: int(r["cookingDuration"]),
            sourceURL: url,
            sourceName: string(r["sourceName"]) ?? url.flatMap(ImportRules.host),
            notes: string(r["notes"]) ?? "",
            nutrition: string(r["neutritionalInfo"]) ?? "",
            isFavorite: false,
            tags: rawTags
                .map { ArchiveRecipe.Tag(name: $0.0, color: ImportRules.tagColor(hex: $0.1 as? String)) },
            ingredientsText: ordered(r["ingredients"]).map(ingredientLine).filter { !$0.isEmpty }.joined(separator: "\n"),
            stepsText: steps.joined(separator: "\n"),
            imagesBase64: images,
            createdAt: date(r["dateCreated"])
        )
    }

    /// `dateCreated` is optional: some exports include it.
    static func date(_ v: Any?) -> Date? {
        guard let s = v as? String else { return nil }
        let f = ISO8601DateFormatter()
        if let d = f.date(from: s) { return d }
        f.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
        return f.date(from: s)
    }
}
