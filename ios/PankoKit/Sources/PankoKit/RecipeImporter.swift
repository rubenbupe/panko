import Foundation

public struct ImportedRecipe: Equatable, Sendable {
    public var title: String = ""
    public var summary: String = ""
    public var imageURL: URL?
    public var servings: Int = 0
    public var prepMinutes: Int = 0
    public var cookMinutes: Int = 0
    public var ingredientsText: String = ""
    public var stepsText: String = ""
    public var sourceURL: URL?
    public var sourceName: String?
    public var notes: String = ""
    /// Nutrition information, one line per item ("Calorías: 320 kcal").
    public var nutrition: String = ""
    /// Additional photos (besides `imageURL`), at most 4.
    public var extraImageURLs: [URL] = []

    public init() {}
}

public enum RecipeImportError: LocalizedError, Equatable {
    case invalidURL
    case download
    case noRecipe

    public var errorDescription: String? {
        switch self {
        case .invalidURL: String(localized: "La URL no es válida.")
        case .download: String(localized: "No se pudo descargar la página.")
        case .noRecipe: String(localized: "No se encontró ninguna receta en esta página.")
        }
    }
}

public enum RecipeImporter {
    static let userAgent = "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1"

    /// Downloads the page, parses it and also downloads the main image.
    public static func fetch(_ urlString: String) async throws -> (ImportedRecipe, Data?) {
        let trimmed = urlString.trimmingCharacters(in: .whitespacesAndNewlines)
        guard let url = URL(string: trimmed.hasPrefix("http") ? trimmed : "https://\(trimmed)"),
              url.host != nil else { throw RecipeImportError.invalidURL }
        var request = URLRequest(url: url)
        request.setValue(userAgent, forHTTPHeaderField: "User-Agent")
        request.setValue("text/html,application/xhtml+xml", forHTTPHeaderField: "Accept")
        let data: Data
        do { (data, _) = try await PankoHTTP.session.data(for: request) } catch { throw RecipeImportError.download }
        let html = String(data: data, encoding: .utf8) ?? String(decoding: data, as: UTF8.self)
        let recipe = try parse(html: html, url: url)

        var imageData: Data?
        if let imageURL = recipe.imageURL {
            var imageRequest = URLRequest(url: imageURL)
            imageRequest.setValue(userAgent, forHTTPHeaderField: "User-Agent")
            imageData = try? await PankoHTTP.session.data(for: imageRequest).0
        }
        return (recipe, imageData)
    }

    public static func parse(html: String, url: URL) throws -> ImportedRecipe {
        guard let node = jsonLDObjects(in: html).lazy.compactMap(findRecipe).first else {
            // No JSON-LD: some blogs (e.g. Smitten Kitchen with Jetpack) only mark the recipe up with microdata.
            if var r = Microdata.recipe(in: html, url: url) {
                if r.imageURL == nil { r.imageURL = ogImage(in: html, base: url) }
                return r
            }
            throw RecipeImportError.noRecipe
        }
        var r = ImportedRecipe()
        r.title = HTMLText.clean(node["name"] as? String ?? "")
        r.summary = HTMLText.clean(node["description"] as? String ?? "")
        let images = imageURLs(node["image"]).compactMap { URL(string: $0, relativeTo: url)?.absoluteURL }.map(secure)
        var uniqueImages: [URL] = []
        for image in images where !uniqueImages.contains(image) { uniqueImages.append(image) }
        r.imageURL = uniqueImages.first
        r.extraImageURLs = Array(uniqueImages.dropFirst().prefix(4))
        r.servings = servings(node["recipeYield"] ?? node["yield"])
        r.prepMinutes = ISODuration.minutes(node["prepTime"] as? String)
        r.cookMinutes = ISODuration.minutes(node["cookTime"] as? String)
        if r.prepMinutes == 0 && r.cookMinutes == 0 {
            r.cookMinutes = ISODuration.minutes(node["totalTime"] as? String)
        }
        let ingredients = (node["recipeIngredient"] ?? node["ingredients"]) as? [Any] ?? []
        r.ingredientsText = ingredients.compactMap { ($0 as? String).map(HTMLText.clean) }
            .filter { !$0.isEmpty }
            .joined(separator: "\n")
        r.stepsText = instructions(node["recipeInstructions"]).joined(separator: "\n")
        r.nutrition = nutrition(node["nutrition"])
        if r.imageURL == nil { r.imageURL = ogImage(in: html, base: url) }
        r.sourceURL = url
        r.sourceName = url.host.map { $0.hasPrefix("www.") ? String($0.dropFirst(4)) : $0 }
        return r
    }

    /// `http://` → `https://` (App Transport Security blocks plain-text images).
    static func secure(_ url: URL) -> URL {
        guard url.scheme?.lowercased() == "http", var c = URLComponents(url: url, resolvingAgainstBaseURL: false) else { return url }
        c.scheme = "https"
        return c.url ?? url
    }

    /// `og:image` / `twitter:image` from the page (in any attribute order).
    public static func ogImage(in html: String, base: URL) -> URL? {
        let pattern = #"<meta[^>]+(?:property|name)\s*=\s*["'](?:og:image|twitter:image)["'][^>]*content\s*=\s*["']([^"']+)["']|<meta[^>]+content\s*=\s*["']([^"']+)["'][^>]*(?:property|name)\s*=\s*["'](?:og:image|twitter:image)["']"#
        guard let regex = try? NSRegularExpression(pattern: pattern, options: [.caseInsensitive]),
              let m = regex.firstMatch(in: html, range: NSRange(html.startIndex..., in: html)) else { return nil }
        for i in 1...2 {
            if let r = Range(m.range(at: i), in: html) {
                return URL(string: HTMLText.decodeEntities(String(html[r])), relativeTo: base).map { secure($0.absoluteURL) }
            }
        }
        return nil
    }

    /// Downloads a page's HTML (with a timeout). Also returns the final URL after redirects.
    public static func fetchHTML(_ url: URL, timeout: TimeInterval = 15, maxBytes: Int = 3_000_000) async throws -> (html: String, url: URL) {
        var request = URLRequest(url: url, timeoutInterval: timeout)
        request.setValue(userAgent, forHTTPHeaderField: "User-Agent")
        request.setValue("text/html,application/xhtml+xml", forHTTPHeaderField: "Accept")
        let (data, response): (Data, URLResponse)
        do { (data, response) = try await PankoHTTP.session.data(for: request) } catch { throw RecipeImportError.download }
        if let http = response as? HTTPURLResponse, !(200..<300).contains(http.statusCode) { throw RecipeImportError.download }
        let bytes = data.prefix(maxBytes)
        let html = String(data: bytes, encoding: .utf8) ?? String(decoding: bytes, as: UTF8.self)
        return (html, response.url ?? url)
    }

    // MARK: - JSON-LD

    static func jsonLDObjects(in html: String) -> [Any] {
        let pattern = #"<script[^>]*type\s*=\s*["']?application/ld\+json["']?[^>]*>(.*?)</script>"#
        guard let regex = try? NSRegularExpression(pattern: pattern, options: [.caseInsensitive, .dotMatchesLineSeparators]) else { return [] }
        let ns = html as NSString
        return regex.matches(in: html, range: NSRange(location: 0, length: ns.length)).compactMap { m in
            let json = ns.substring(with: m.range(at: 1)).trimmingCharacters(in: .whitespacesAndNewlines)
            guard let data = json.data(using: .utf8) else { return nil }
            if let object = try? JSONSerialization.jsonObject(with: data, options: [.fragmentsAllowed]) { return object }
            // "Almost valid" JSON from some blogs: JS comments, line breaks inside strings, trailing commas.
            guard let lenient = lenientJSON(json).data(using: .utf8) else { return nil }
            return try? JSONSerialization.jsonObject(with: lenient, options: [.fragmentsAllowed])
        }
    }

    static func lenientJSON(_ json: String) -> String {
        var text = json
            .components(separatedBy: .newlines)
            .filter { !$0.trimmingCharacters(in: .whitespaces).hasPrefix("//") }
            .joined(separator: " ")
        text = text.replacingOccurrences(of: #"/\*.*?\*/"#, with: " ", options: .regularExpression)
        text = text.replacingOccurrences(of: "\t", with: " ")
        text = text.replacingOccurrences(of: #",\s*([}\]])"#, with: "$1", options: .regularExpression)
        return text
    }

    static func isRecipe(_ type: Any?) -> Bool {
        if let s = type as? String { return s == "Recipe" || s.hasSuffix("/Recipe") }
        if let a = type as? [Any] { return a.contains(where: isRecipe) }
        return false
    }

    static func findRecipe(_ any: Any) -> [String: Any]? {
        if let dict = any as? [String: Any] {
            if isRecipe(dict["@type"]) { return dict }
            for key in ["@graph", "mainEntity", "mainEntityOfPage"] {
                if let child = dict[key], let found = findRecipe(child) { return found }
            }
            return nil
        }
        if let array = any as? [Any] {
            for item in array { if let found = findRecipe(item) { return found } }
        }
        return nil
    }

    /// All image URLs in order (string | [string] | {url} | [{url}]).
    static func imageURLs(_ any: Any?) -> [String] {
        if let s = any as? String { return s.isEmpty ? [] : [s] }
        if let d = any as? [String: Any] { return imageURL(d).map { [$0] } ?? [] }
        if let a = any as? [Any] { return a.flatMap(imageURLs) }
        return []
    }

    /// schema.org NutritionInformation key → lexicon nutrition field whose label is written (sodium as salt).
    static let nutritionFields: [(key: String, field: String)] = [
        ("calories", "calories"), ("fatContent", "fat"), ("saturatedFatContent", "saturatedFat"),
        ("carbohydrateContent", "carbs"), ("sugarContent", "sugar"), ("fiberContent", "fiber"),
        ("proteinContent", "protein"), ("sodiumContent", "salt"),
    ]

    /// NutritionInformation → one line per present field ("Calorías: 320 kcal"), with the labels and decimal
    /// separator of `lang` (default: the default language, es).
    static func nutrition(_ any: Any?, lang: String = Lexicons.defaultLanguage) -> String {
        let dict = (any as? [String: Any]) ?? ((any as? [Any])?.first as? [String: Any])
        guard let dict else { return "" }
        return nutritionFields.compactMap { field -> String? in
            let raw: String?
            if let s = dict[field.key] as? String { raw = s }
            else if let n = dict[field.key] as? NSNumber { raw = QuantityFormatter.decimal(n.doubleValue, maxFractionDigits: 2, locale: lang) }
            else { raw = nil }
            guard let value = raw.map(HTMLText.clean), !value.isEmpty else { return nil }
            return "\(Lexicons.nutritionLabel(field.field, lang: lang)): \(value)"
        }
        .joined(separator: "\n")
    }

    /// Downloads several images (failed ones are skipped).
    public static func downloadImages(_ urls: [URL]) async -> [Data] {
        var result: [Data] = []
        for url in urls {
            var request = URLRequest(url: url)
            request.setValue(userAgent, forHTTPHeaderField: "User-Agent")
            if let (data, response) = try? await PankoHTTP.session.data(for: request),
               (response as? HTTPURLResponse).map({ (200..<300).contains($0.statusCode) }) ?? true, !data.isEmpty {
                result.append(data)
            }
        }
        return result
    }

    static func imageURL(_ any: Any?) -> String? {
        if let s = any as? String { return s }
        if let d = any as? [String: Any] { return (d["url"] as? String) ?? (d["@id"] as? String) }
        if let a = any as? [Any] { return a.lazy.compactMap(imageURL).first }
        return nil
    }

    static func servings(_ any: Any?) -> Int {
        if let n = any as? NSNumber { return n.intValue }
        if let s = any as? String {
            let digits = s.drop { !$0.isNumber }.prefix { $0.isNumber }
            return Int(digits) ?? 0
        }
        if let a = any as? [Any] {
            for item in a { let v = servings(item); if v > 0 { return v } }
        }
        return 0
    }

    static func instructions(_ any: Any?) -> [String] {
        if let s = any as? String {
            return HTMLText.clean(s, keepNewlines: true)
                .components(separatedBy: "\n")
                .map { $0.trimmingCharacters(in: .whitespaces) }
                .filter { !$0.isEmpty }
        }
        if let a = any as? [Any] { return a.flatMap(instructions) }
        if let d = any as? [String: Any] {
            if isType(d["@type"], "HowToSection") {
                let name = HTMLText.clean(d["name"] as? String ?? "")
                let children = instructions(d["itemListElement"])
                return (name.isEmpty ? [] : ["\(name):"]) + children
            }
            if let text = d["text"] as? String { return instructions(text) }
            if let name = d["name"] as? String { return instructions(name) }
            if let items = d["itemListElement"] { return instructions(items) }
        }
        return []
    }

    static func isType(_ type: Any?, _ name: String) -> Bool {
        if let s = type as? String { return s == name }
        if let a = type as? [Any] { return a.contains { ($0 as? String) == name } }
        return false
    }
}

public enum HTMLText {
    static let named: [String: String] = [
        "amp": "&", "lt": "<", "gt": ">", "quot": "\"", "apos": "'", "nbsp": " ",
        "aacute": "á", "eacute": "é", "iacute": "í", "oacute": "ó", "uacute": "ú",
        "Aacute": "Á", "Eacute": "É", "Iacute": "Í", "Oacute": "Ó", "Uacute": "Ú",
        "ntilde": "ñ", "Ntilde": "Ñ", "uuml": "ü", "Uuml": "Ü", "ccedil": "ç", "iexcl": "¡", "iquest": "¿",
        "agrave": "à", "egrave": "è", "ograve": "ò", "ecirc": "ê", "ouml": "ö", "auml": "ä",
        "deg": "°", "frac12": "½", "frac14": "¼", "frac34": "¾", "rsquo": "’", "lsquo": "‘",
        "ldquo": "“", "rdquo": "”", "hellip": "…", "ndash": "–", "mdash": "—", "times": "×", "middot": "·",
    ]

    /// Strips tags, decodes entities and collapses whitespace.
    public static func clean(_ s: String) -> String { clean(s, keepNewlines: false) }

    public static func clean(_ s: String, keepNewlines: Bool) -> String {
        var text = s
        if keepNewlines {
            text = text.replacingOccurrences(of: #"<br\s*/?>|</p>|</li>"#, with: "\n", options: [.regularExpression, .caseInsensitive])
        }
        text = text.replacingOccurrences(of: #"<[^>]+>"#, with: " ", options: .regularExpression)
        text = decodeEntities(text)
        // Some sites (Directo al Paladar) put Markdown bold in the JSON-LD: "**al principio**".
        text = text.replacingOccurrences(of: #"\*\*(.+?)\*\*"#, with: "$1", options: .regularExpression)
        let lines = text.components(separatedBy: .newlines).map {
            $0.replacingOccurrences(of: #"[ \t ]+"#, with: " ", options: .regularExpression)
                .trimmingCharacters(in: .whitespaces)
        }
        return keepNewlines ? lines.joined(separator: "\n") : lines.filter { !$0.isEmpty }.joined(separator: " ")
    }

    public static func decodeEntities(_ s: String) -> String {
        guard s.contains("&") else { return s }
        let regex = try! NSRegularExpression(pattern: #"&(#x[0-9a-fA-F]+|#[0-9]+|[a-zA-Z]+[0-9]*);"#)
        let ns = s as NSString
        var result = ""
        var last = 0
        for m in regex.matches(in: s, range: NSRange(location: 0, length: ns.length)) {
            result += ns.substring(with: NSRange(location: last, length: m.range.location - last))
            let entity = ns.substring(with: m.range(at: 1))
            var replacement: String?
            if entity.hasPrefix("#x") || entity.hasPrefix("#X") {
                replacement = UInt32(entity.dropFirst(2), radix: 16).flatMap(Unicode.Scalar.init).map { String(Character($0)) }
            } else if entity.hasPrefix("#") {
                replacement = UInt32(entity.dropFirst()).flatMap(Unicode.Scalar.init).map { String(Character($0)) }
            } else {
                replacement = named[entity]
            }
            result += replacement ?? ns.substring(with: m.range)
            last = m.range.location + m.range.length
        }
        result += ns.substring(from: last)
        return result
    }
}
