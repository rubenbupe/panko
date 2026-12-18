import Foundation

/// Shared functions for the other-app importers (docs/IMPORTERS.md §4.3–§4.6; `import-common.json` vectors).
public enum ImportCommon {
    /// Namespace of the deterministic ids of imported recipes (§4.4).
    public static let namespace = "b3a0ab17-c776-49fb-8bb2-d7cb8ce56d52"
    /// Maximum photos per recipe (§1).
    public static let maxPhotos = 20
    /// Maximum size of a decompressed entry (§4.1).
    public static let maxEntryBytes = 100 * 1024 * 1024

    // MARK: Text

    /// Lowercased and without diacritics (NFD without marks).
    public static func fold(_ s: String) -> String {
        let scalars = s.decomposedStringWithCanonicalMapping.unicodeScalars.filter {
            $0.properties.generalCategory != .nonspacingMark && $0.properties.generalCategory != .enclosingMark
                && $0.properties.generalCategory != .spacingMark
        }
        return String(String.UnicodeScalarView(scalars)).lowercased()
    }

    public static func oneLine(_ s: String) -> String { ImportRules.oneLine(s) }

    public static func normalizeTitle(_ s: String) -> String { ImportRules.normalized(s) }

    /// Notes: trimmed, `\r\n` → `\n`, keeping internal line breaks.
    public static func notes(_ s: String?) -> String {
        (s ?? "").replacingOccurrences(of: "\r\n", with: "\n").replacingOccurrences(of: "\r", with: "\n")
            .trimmingCharacters(in: .whitespacesAndNewlines)
    }

    /// Markdown links `[text](url)` → `text` and without `**`.
    public static func stripMarkdown(_ s: String) -> String {
        s.replacingOccurrences(of: #"\[([^\]]*)\]\([^)]*\)"#, with: "$1", options: .regularExpression)
            .replacingOccurrences(of: "**", with: "")
    }

    /// Splits a block of text on line breaks (`\r\n`, `\r`, `\n`).
    public static func lines(_ s: String) -> [String] {
        s.replacingOccurrences(of: "\r\n", with: "\n").replacingOccurrences(of: "\r", with: "\n")
            .components(separatedBy: "\n")
    }

    /// `# Title` if the line starts with `#` (nil if it ends up empty); `.none` if it isn't a header.
    private static func header(_ line: String) -> String?? {
        guard line.hasPrefix("#") else { return .none }
        var text = String(line.drop { $0 == "#" })
        text = text.trimmingCharacters(in: .whitespaces)
        if text.hasSuffix(":") { text.removeLast() }
        text = text.trimmingCharacters(in: .whitespaces)
        return .some(text.isEmpty ? nil : "# " + text)
    }

    /// Ingredient line (§4.5); nil = discarded.
    public static func cleanIngredientLine(_ line: String) -> String? {
        let text = oneLine(stripMarkdown(line))
        if let h = header(text) { return h }
        let result = text.replacingOccurrences(of: #"^[-*•·]\s+"#, with: "", options: .regularExpression)
        return result.isEmpty ? nil : result
    }

    /// "Paso 3:", "Step 3." (every lexicon's step words).
    static let stepNumberingPattern = #"^(?:"# + Lexicons.alternation(Lexicons.merged.stepWords) + #")\s*\d{1,3}\s*[:.)\-–]?\s*"#

    /// Step line (§4.5); nil = discarded.
    public static func cleanStepLine(_ line: String) -> String? {
        let text = oneLine(stripMarkdown(line))
        if let h = header(text) { return h }
        var result = text
        for pattern in [stepNumberingPattern, #"^\d{1,3}\s*[.)]\s+"#, #"^[-*•·]\s+"#] {
            if let r = result.range(of: pattern, options: [.regularExpression, .caseInsensitive]) {
                result.removeSubrange(r)
                break
            }
        }
        result = result.trimmingCharacters(in: .whitespaces)
        return result.isEmpty ? nil : result
    }

    /// Block of text → clean lines joined with `\n`.
    public static func ingredientsText(_ block: String?) -> String {
        lines(block ?? "").compactMap(cleanIngredientLine).joined(separator: "\n")
    }

    public static func stepsText(_ block: String?) -> String {
        lines(block ?? "").compactMap(cleanStepLine).joined(separator: "\n")
    }

    // MARK: Times

    /// Number (optionally a range: the end counts) and a word, which must be a duration word (checked after).
    private static let durationRegex = try! NSRegularExpression(pattern:
        #"(?:\d+(?:[.,]\d+)?\s*(?:-|–|"# + Lexicons.alternation(Lexicons.merged.rangeWords)
            + #")\s*)?(\d+(?:[.,]\d+)?)\s*(\p{L}+)(?!\p{L})"#)

    /// Folded duration word or symbol (every lexicon + units.json symbols, all units) → minutes.
    private static let durationMinutes: [String: Double] = {
        var result: [String: Double] = [:]
        for (word, unit) in Lexicons.merged.durationWords {
            if let info = Lexicons.units.durations[unit.rawValue] { result[word] = info.seconds / 60 }
        }
        for info in Lexicons.units.durations.values {
            for s in info.symbols { result[s.lowercased()] = info.seconds / 60 }
        }
        return result
    }()

    /// Minutes from a duration text (ISO 8601 or free-form); nil if not understood (§4.3).
    public static func parseDurationText(_ text: String?) -> Int? {
        guard let text else { return nil }
        let t = text.trimmingCharacters(in: .whitespacesAndNewlines)
        if t.isEmpty { return nil }
        if t.first == "P" || t.first == "p", let m = Durations.parseMinutes(t) { return m }
        func number(_ s: Substring) -> Double { Double(s.replacingOccurrences(of: ",", with: ".")) ?? 0 }
        if t.range(of: #"^\d+([.,]\d+)?$"#, options: .regularExpression) != nil { return Int(number(Substring(t))) }
        if let m = t.wholeMatch(of: /([0-9]+):([0-9]{2})/) { return (Int(m.1) ?? 0) * 60 + (Int(m.2) ?? 0) }
        if let m = t.lowercased().wholeMatch(of: /([0-9]+)\s*h\s*([0-9]{1,2})/) { return (Int(m.1) ?? 0) * 60 + (Int(m.2) ?? 0) }
        let f = fold(t)
        let ns = f as NSString
        var total = 0.0
        var found = false
        for m in durationRegex.matches(in: f, range: NSRange(location: 0, length: ns.length)) {
            guard let factor = durationMinutes[ns.substring(with: m.range(at: 2))] else { continue }
            found = true
            total += number(Substring(ns.substring(with: m.range(at: 1)))) * factor
        }
        guard found else { return nil }
        return Int(min(total, 366 * 1440).rounded(.down))
    }

    /// Recipe times: `cook = total − prep` if there's no cook time (§4.3).
    public static func times(prep: String?, cook: String?, total: String?) -> (prep: Int, cook: Int) {
        let p = parseDurationText(prep) ?? 0
        var c = parseDurationText(cook) ?? 0
        let t = parseDurationText(total) ?? 0
        if c == 0 && t > p { c = t - p }
        return (p, c)
    }

    // MARK: Servings, rating, dates

    /// Servings from a number, text or array (§4.3).
    public static func parseServingsText(_ value: Any?) -> Int {
        switch value {
        case let n as NSNumber where !n.isBool:
            let d = n.doubleValue
            guard d.isFinite, d >= 1, d < 1001 else { return 0 }
            let v = Int(d)
            return (1...1000).contains(v) ? v : 0
        case let s as String:
            for m in s.matches(of: /[0-9]+/) {
                if let v = Int(m.output), (1...1000).contains(v) { return v }
            }
            return 0
        case let a as [Any]:
            for item in a {
                if let n = item as? NSNumber, !n.isBool { return parseServingsText(n) }
                if let s = item as? String, s.contains(where: { $0.isASCII && $0.isNumber }) { return parseServingsText(s) }
            }
            return 0
        default:
            return 0
        }
    }

    /// Personal rating 0–5: .5 rounds up and clamp.
    public static func rating(_ value: Any?) -> Int {
        let d: Double
        if let n = value as? NSNumber, !n.isBool { d = n.doubleValue }
        else if let s = value as? String, let v = Double(s.trimmingCharacters(in: .whitespaces)) { d = v }
        else { return 0 }
        guard d.isFinite else { return 0 }
        return Int(min(5, max(0, (d + 0.5).rounded(.down))))
    }

    /// `YYYY-MM-DD[THH:MM[:SS[.f]]][Z|±HH:MM|±HHMM]`, no zone = UTC → epoch ms (§4.3).
    public static func parseDate(_ text: String?) -> Int64? {
        guard let t = text?.trimmingCharacters(in: .whitespaces), !t.isEmpty else { return nil }
        guard let m = t.wholeMatch(of: /([0-9]{4})-([0-9]{2})-([0-9]{2})(?:[T ]([0-9]{2}):([0-9]{2})(?::([0-9]{2})(?:\.([0-9]{1,9}))?)?(Z|[+-][0-9]{2}:?[0-9]{2})?)?/) else { return nil }
        let y = Int(m.1)!, mo = Int(m.2)!, d = Int(m.3)!
        let h = m.4.flatMap { Int($0) } ?? 0, mi = m.5.flatMap { Int($0) } ?? 0, s = m.6.flatMap { Int($0) } ?? 0
        guard (1...12).contains(mo), d >= 1, d <= daysInMonth(y, mo), h < 24, mi < 60, s < 60 else { return nil }
        var ms = Int64(0)
        if let frac = m.7 { ms = Int64(String((String(frac) + "00").prefix(3)))! }
        var offset = 0
        if let zone = m.8, zone != "Z" {
            let digits = zone.dropFirst().filter(\.isNumber)
            let oh = Int(digits.prefix(2))!, om = Int(digits.suffix(2))!
            guard oh < 24, om < 60 else { return nil }
            offset = (oh * 60 + om) * (zone.first == "-" ? -1 : 1)
        }
        let days = Int64(daysFromCivil(y, mo, d))
        let seconds = days * 86400 + Int64(h * 3600 + mi * 60 + s) - Int64(offset * 60)
        return seconds * 1000 + ms
    }

    /// Mela date: seconds since 2001-01-01 UTC → epoch ms.
    public static func melaDate(_ value: Any?) -> Int64? {
        guard let n = value as? NSNumber, !n.isBool, n.doubleValue.isFinite else { return nil }
        return Int64(((n.doubleValue + 978_307_200) * 1000).rounded(.down))
    }

    private static func daysInMonth(_ y: Int, _ m: Int) -> Int {
        switch m {
        case 2: (y % 4 == 0 && y % 100 != 0) || y % 400 == 0 ? 29 : 28
        case 4, 6, 9, 11: 30
        default: 31
        }
    }

    /// Days since 1970-01-01 (H. Hinnant's algorithm).
    private static func daysFromCivil(_ y0: Int, _ m: Int, _ d: Int) -> Int {
        let y = m <= 2 ? y0 - 1 : y0
        let era = (y >= 0 ? y : y - 399) / 400
        let yoe = y - era * 400
        let doy = (153 * (m + (m > 2 ? -3 : 9)) + 2) / 5 + d - 1
        let doe = yoe * 365 + yoe / 4 - yoe / 100 + doy
        return era * 146_097 + doe - 719_468
    }

    // MARK: Source

    /// `source(urlCandidates, nameCandidate)` (§4.3).
    public static func source(_ urls: [String?], _ name: String?) -> (url: String?, name: String?) {
        let url = urls.lazy.compactMap { $0?.trimmingCharacters(in: .whitespacesAndNewlines) }.first(where: isHTTP)
        if let n = name?.trimmingCharacters(in: .whitespacesAndNewlines), !n.isEmpty, !isHTTP(n) { return (url, n) }
        return (url, url.flatMap(host))
    }

    static func isHTTP(_ s: String) -> Bool {
        let l = s.lowercased()
        return l.hasPrefix("http://") || l.hasPrefix("https://")
    }

    /// Lowercased host without `www.`.
    public static func host(_ url: String) -> String? {
        guard let host = URLComponents(string: url)?.host?.lowercased(), !host.isEmpty else { return nil }
        return host.hasPrefix("www.") ? String(host.dropFirst(4)) : host
    }

    // MARK: Ids

    /// UUID from a native id (`urn:uuid:`, braces, 32 hex…) lowercased with hyphens; nil if not a UUID or the nil UUID.
    public static func sourceUuid(_ value: String?) -> String? {
        guard var s = value?.trimmingCharacters(in: .whitespacesAndNewlines) else { return nil }
        if s.lowercased().hasPrefix("urn:uuid:") { s = String(s.dropFirst(9)) }
        if s.hasPrefix("{") && s.hasSuffix("}") && s.count >= 2 { s = String(s.dropFirst().dropLast()) }
        let hex: String
        if s.wholeMatch(of: /[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}/) != nil {
            hex = s.replacingOccurrences(of: "-", with: "")
        } else if s.wholeMatch(of: /[0-9a-fA-F]{32}/) != nil {
            hex = s
        } else {
            return nil
        }
        let h = Array(hex.lowercased())
        if h.allSatisfy({ $0 == "0" }) { return nil }
        return [String(h[0..<8]), String(h[8..<12]), String(h[12..<16]), String(h[16..<20]), String(h[20..<32])].joined(separator: "-")
    }

    /// Comparison key for ids (no hyphens, lowercase).
    public static func idKey(_ value: String) -> String { value.replacingOccurrences(of: "-", with: "").lowercased() }

    public static func uuidv5(_ name: String) -> String { PankoIds.uuidv5(namespace: namespace, name: name) }

    // MARK: Nutrition

    /// Lexicon nutrition fields in the order of §4.3 (sodium is written as salt).
    static let nutritionFields = ["servingSize", "calories", "fat", "saturatedFat", "carbs", "sugar", "fiber",
                                  "protein", "salt", "cholesterol"]

    /// One `Label: value` line per item (values in `nutritionFields` order; nil = no data), with the labels of
    /// `lang` (default: the default language, es).
    static func nutrition(_ values: [String?], lang: String = Lexicons.defaultLanguage) -> String {
        zip(nutritionFields, values).compactMap { field, value in
            guard let v = value, !v.isEmpty else { return nil }
            return "\(Lexicons.nutritionLabel(field, lang: lang)): \(v)"
        }.joined(separator: "\n")
    }

    /// JSON nutrition value: text on one line or a number without trailing zeros.
    static func nutritionValue(_ any: Any?, html: Bool = false) -> String? {
        if let n = any as? NSNumber, !n.isBool { return JSONValue.formatNumber(n.doubleValue) }
        if let s = any as? String { return html ? HTMLText.clean(s) : oneLine(s) }
        return nil
    }

    // MARK: Tags

    /// Tags without duplicates (normalized form; the first spelling wins), blue color.
    static func tags(_ names: [String]) -> [ArchiveRecipe.Tag] {
        var seen = Set<String>()
        var out: [ArchiveRecipe.Tag] = []
        for raw in names {
            let name = oneLine(raw)
            let normalized = normalizeTitle(name)
            let key = normalized.isEmpty ? name.lowercased() : normalized
            guard !name.isEmpty, seen.insert(key).inserted else { continue }
            out.append(ArchiveRecipe.Tag(name: name, color: "blue"))
        }
        return out
    }

    // MARK: Photos

    /// Do the bytes start with the signature of a supported image (JPEG, PNG, WebP, HEIC/HEIF/AVIF, GIF)?
    public static func isImage(_ data: Data) -> Bool {
        let b = [UInt8](data.prefix(12))
        if b.count >= 3, b[0] == 0xFF, b[1] == 0xD8, b[2] == 0xFF { return true }
        if b.count >= 8, b[0..<8].elementsEqual([0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A]) { return true }
        if b.count >= 6, b[0..<4].elementsEqual(Array("GIF8".utf8)) { return true }
        if b.count >= 12, b[0..<4].elementsEqual(Array("RIFF".utf8)), b[8..<12].elementsEqual(Array("WEBP".utf8)) { return true }
        if b.count >= 12, b[4..<8].elementsEqual(Array("ftyp".utf8)) {
            let brand = String(decoding: b[8..<12], as: UTF8.self)
            return ["heic", "heix", "hevc", "hevx", "heim", "heis", "mif1", "msf1", "avif"].contains(brand)
        }
        return false
    }

    /// Only valid images, no duplicates, at most `maxPhotos`.
    static func photos(_ candidates: [Data]) -> [Data] {
        var out: [Data] = []
        for d in candidates where isImage(d) && !out.contains(d) {
            out.append(d)
            if out.count == maxPhotos { break }
        }
        return out
    }

    static func base64(_ s: String?) -> Data? {
        guard let s, !s.isEmpty else { return nil }
        return Data(base64Encoded: s, options: .ignoreUnknownCharacters)
    }
}

/// Duplicate rules when importing (§1; `import-common.json#dedupe` vectors).
public struct ImportDedupe: Sendable {
    public enum Decision: String, Sendable { case `import`, skip, restore }

    private var liveIds: Set<String> = []
    private var trashedIds: Set<String> = []
    private var urls: Set<String> = []
    /// Normalized title of previous non-deleted recipes → any without a URL?
    private var titles: [String: Bool] = [:]

    public init() {}

    static func urlKey(_ url: String?) -> String? {
        guard var u = url?.trimmingCharacters(in: .whitespacesAndNewlines) else { return nil }
        while u.hasSuffix("/") { u.removeLast() }
        return u.isEmpty ? nil : u
    }

    /// Records a recipe that was already in the library before importing.
    public mutating func addExisting(id: String, title: String, sourceURL: String?, deleted: Bool) {
        let key = id.lowercased()
        if deleted { trashedIds.insert(key); return }
        liveIds.insert(key)
        let url = Self.urlKey(sourceURL)
        if let url { urls.insert(url) }
        let t = ImportRules.normalized(title)
        titles[t] = (titles[t] ?? false) || url == nil
    }

    /// Decides what to do with a read recipe and, if it gets in, remembers it (rules 1 and 2).
    public mutating func decide(id: String?, title: String, sourceURL: String?) -> Decision {
        let key = id?.lowercased()
        let url = Self.urlKey(sourceURL)
        if let key, liveIds.contains(key) { return .skip }
        if let key, trashedIds.contains(key) {
            trashedIds.remove(key)
            liveIds.insert(key)
            if let url { urls.insert(url) }
            return .restore
        }
        if let url, urls.contains(url) { return .skip }
        if let anyWithoutURL = titles[ImportRules.normalized(title)], anyWithoutURL || url == nil { return .skip }
        if let key { liveIds.insert(key) }
        if let url { urls.insert(url) }
        return .import
    }
}

extension NSNumber {
    var isBool: Bool { CFGetTypeID(self) == CFBooleanGetTypeID() }
}
