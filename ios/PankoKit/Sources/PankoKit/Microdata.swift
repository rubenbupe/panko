import Foundation

/// Minimal reader for recipes marked up with schema.org microdata (`itemscope itemtype=".../Recipe"`),
/// like those of the Jetpack recipe plugin. Only used if the page has no JSON-LD.
enum Microdata {
    static func recipe(in html: String, url: URL) -> ImportedRecipe? {
        guard let start = html.range(of: #"itemtype\s*=\s*["']https?://schema\.org/Recipe["']"#,
                                     options: [.regularExpression, .caseInsensitive]) else { return nil }
        // Approximate scope: from the recipe tag up to 200 KB after it.
        let tagStart = html[..<start.lowerBound].lastIndex(of: "<") ?? start.lowerBound
        let scope = String(html[tagStart...].prefix(200_000))

        var r = ImportedRecipe()
        r.title = props("name", in: scope).first.map(HTMLText.clean) ?? ""
        guard !r.title.isEmpty else { return nil }
        r.summary = props("description", in: scope).first.map(HTMLText.clean) ?? ""
        r.servings = RecipeImporter.servings(props("recipeYield", in: scope).first.map(HTMLText.clean))
        r.prepMinutes = ISODuration.minutes(props("prepTime", in: scope).first)
        r.cookMinutes = ISODuration.minutes(props("cookTime", in: scope).first)
        if r.prepMinutes == 0 && r.cookMinutes == 0 {
            r.cookMinutes = ISODuration.minutes(props("totalTime", in: scope).first)
        }
        let ingredients = props("recipeIngredient", in: scope) + props("ingredients", in: scope)
        r.ingredientsText = ingredients.map(HTMLText.clean).filter { !$0.isEmpty }.joined(separator: "\n")

        var steps = props("recipeInstructions", in: scope).flatMap { RecipeImporter.instructions($0) }
        if steps.isEmpty, let directions = divContent(classContaining: "jetpack-recipe-directions", in: scope) {
            steps = RecipeImporter.instructions(directions)
        }
        r.stepsText = steps.joined(separator: "\n")
        if let notes = divContent(classContaining: "jetpack-recipe-notes", in: scope) {
            r.notes = HTMLText.clean(notes)
        }
        guard !r.ingredientsText.isEmpty || !r.stepsText.isEmpty else { return nil }
        if let image = props("image", in: scope).first, let imageURL = URL(string: image, relativeTo: url)?.absoluteURL {
            r.imageURL = RecipeImporter.secure(imageURL)
        }
        r.sourceURL = url
        r.sourceName = url.host.map { $0.hasPrefix("www.") ? String($0.dropFirst(4)) : $0 }
        return r
    }

    /// `itemprop="name"` values: `content`/`datetime`/`src`/`href` attribute, or the inner HTML.
    static func props(_ name: String, in html: String) -> [String] {
        let pattern = #"<([a-zA-Z0-9]+)([^>]*\bitemprop\s*=\s*["'](?:[^"']*\s)?"# + name + #"(?:\s[^"']*)?["'][^>]*)>"#
        guard let regex = try? NSRegularExpression(pattern: pattern, options: [.caseInsensitive]) else { return [] }
        let ns = html as NSString
        return regex.matches(in: html, range: NSRange(location: 0, length: ns.length)).compactMap { m in
            let tag = ns.substring(with: m.range(at: 1)).lowercased()
            let attrs = ns.substring(with: m.range(at: 2))
            for attr in ["content", "datetime", "src", "href"] {
                if let value = attribute(attr, in: attrs) {
                    if attr == "href" && tag != "link" { continue }
                    return HTMLText.decodeEntities(value)
                }
            }
            if ["img", "meta", "link"].contains(tag) { return nil }
            let after = m.range.location + m.range.length
            let rest = ns.substring(from: after) as NSString
            let close = rest.range(of: "</\(tag)>", options: .caseInsensitive)
            guard close.location != NSNotFound else { return nil }
            return rest.substring(to: close.location)
        }
    }

    static func attribute(_ name: String, in attrs: String) -> String? {
        let pattern = #"\b"# + name + #"\s*=\s*(?:"([^"]*)"|'([^']*)')"#
        guard let regex = try? NSRegularExpression(pattern: pattern, options: [.caseInsensitive]),
              let m = regex.firstMatch(in: attrs, range: NSRange(attrs.startIndex..., in: attrs)) else { return nil }
        for i in 1...2 {
            if let r = Range(m.range(at: i), in: attrs) { return String(attrs[r]) }
        }
        return nil
    }

    /// Inner HTML of the first `<div class="… name …">` (up to its first `</div>`).
    static func divContent(classContaining name: String, in html: String) -> String? {
        let pattern = #"<div[^>]*class\s*=\s*["'][^"']*"# + name + #"[^"']*["'][^>]*>(.*?)</div>"#
        guard let regex = try? NSRegularExpression(pattern: pattern, options: [.caseInsensitive, .dotMatchesLineSeparators]),
              let m = regex.firstMatch(in: html, range: NSRange(html.startIndex..., in: html)),
              let r = Range(m.range(at: 1), in: html) else { return nil }
        return String(html[r])
    }
}
