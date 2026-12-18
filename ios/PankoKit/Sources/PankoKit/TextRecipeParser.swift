import Foundation

/// Converts a recipe pasted as free text into its parts (see SPEC → Import from text).
public enum TextRecipeParser {
    enum Block { case preamble, ingredients, steps, notes }

    /// Patterns built from every lexicon's `textImport` words (shared/data/lexicon/<lang>.json).
    struct Patterns {
        let servings: [NSRegularExpression]
        let headerServings: NSRegularExpression
        let headerServingsStrip: NSRegularExpression
        let headerQualifierStrip: NSRegularExpression
    }

    static let patterns: Patterns = {
        let lex = Lexicons.merged
        let nouns = Lexicons.alternation(lex.servingsNouns)
        let prefixes = Lexicons.alternation(lex.servingsPrefixes)
        let headerNouns = Lexicons.alternation(lex.servingsNouns + lex.yieldNouns)
        let end = #"(?![\p{L}\p{N}_])"#
        func regex(_ pattern: String, _ options: NSRegularExpression.Options = []) -> NSRegularExpression {
            try! NSRegularExpression(pattern: pattern, options: options)
        }
        return Patterns(
            servings: [
                regex(#"^(\d+)\s+(?:"# + nouns + ")" + end, [.caseInsensitive]),
                regex(#"^(?:"# + prefixes + #")\s+(\d+)"# + end, [.caseInsensitive]),
            ],
            headerServings: regex(#"(?<![\p{L}\p{N}_])(?:(?:"# + prefixes + #") )?(\d+)\s*(?:"# + headerNouns + ")?$"),
            headerServingsStrip: regex(#"\s*(?:(?:"# + prefixes + #") )?\d+\s*(?:"# + headerNouns + ")?$"),
            headerQualifierStrip: regex(#"\s+(?:"# + Lexicons.alternation(lex.qualifierWords) + #")\s+.*$"#)
        )
    }()

    private static let bulletRegex = try! NSRegularExpression(pattern: #"^[-•*·▪◦‣–—]+\s*"#)
    /// Emojis and symbols at the start of the line (social media bullets: "🥔 1 kg de patatas", "✅ …").
    private static let leadingSymbolsRegex = try! NSRegularExpression(pattern: #"^[^\p{L}\p{N}¿¡("'«\[]+"#)
    private static let trailingSymbolsRegex = try! NSRegularExpression(pattern: #"[^\p{L}\p{N}).!?»"'\]]+$"#)
    /// "Paso 1:", "Step 2.", "3)" — the word must be a lexicon step word (checked in `numberingLength`).
    private static let numberingRegex = try! NSRegularExpression(
        pattern: #"^(?:(\p{L}+)\s*\d+\s*[:.)–-]?|\d+\s*[.):–-](?=\s|$))\s*"#)

    public static func parse(_ text: String) -> ImportedRecipe {
        var recipe = ImportedRecipe()
        let lines = text.components(separatedBy: .newlines).map { $0.trimmingCharacters(in: .whitespaces) }
            .filter { !isHashtagLine($0) }
        guard let titleIndex = lines.firstIndex(where: { !$0.isEmpty }) else { return recipe }
        recipe.title = cleanTitle(lines[titleIndex])
        let rest = Array(lines[(titleIndex + 1)...])
        let hasHeaders = rest.contains { header(for: $0) != nil }
        var numberedSteps = false
        var blankAfterStep = false

        var block = Block.preamble
        var summary: [String] = []
        var ingredients: [String] = []
        var steps: [String] = []
        var notes: [String] = []

        for line in rest {
            if let next = header(for: line) {
                block = next.block
                if recipe.servings == 0, let n = next.servings { recipe.servings = n }
                if let inline = next.inline {
                    // "Ingredientes: 200 g de harina, 2 huevos" on a single line.
                    let items = next.block == .ingredients && !inline.contains(".") ? inline.components(separatedBy: ", ") : [inline]
                    for item in items.map({ $0.trimmingCharacters(in: .whitespaces) }) where !item.isEmpty {
                        if next.block == .ingredients { ingredients.append(cleanIngredient(item)) }
                        else if next.block == .steps { steps.append(cleanStep(item)) }
                        else { notes.append(item) }
                    }
                }
                continue
            }
            guard !line.isEmpty else { if block == .steps && !steps.isEmpty { blankAfterStep = true }; continue }
            switch block {
            case .preamble:
                if recipe.servings == 0, let n = servings(in: line) {
                    recipe.servings = n
                } else if hasHeaders {
                    summary.append(line)
                } else {
                    steps.append(cleanStep(line))
                }
            case .ingredients:
                let cleaned = cleanIngredient(line)
                if !cleaned.isEmpty { ingredients.append(cleaned) }
            case .steps:
                let isNumbered = numberingLength(cleanIngredient(line)) > 0
                if numberedSteps && !isNumbered && blankAfterStep {
                    // Loose text after the numbered steps (sign-off, "¿Te atreves?"): goes to notes.
                    block = .notes
                    notes.append(line)
                    continue
                }
                numberedSteps = numberedSteps || isNumbered
                blankAfterStep = false
                let cleaned = cleanStep(line)
                if !cleaned.isEmpty { steps.append(cleaned) }
            case .notes:
                notes.append(line)
            }
        }
        recipe.summary = summary.joined(separator: " ")
        recipe.ingredientsText = ingredients.joined(separator: "\n")
        recipe.stepsText = steps.joined(separator: "\n")
        recipe.notes = notes.joined(separator: "\n")
        return recipe
    }

    struct Header { var block: Block; var servings: Int?; var inline: String? }

    /// Recognizes section headings with or without a colon, emojis or question marks, e.g. "✨ ¿Qué necesitamos?",
    /// "INGREDIENTES (4 personas):", "Elaboración 👇" or "Ingredientes: 200 g de harina, 2 huevos".
    static func header(for line: String) -> Header? {
        var head = line, inline: String?
        if let colon = line.firstIndex(of: ":") {
            head = String(line[..<colon])
            let after = line[line.index(after: colon)...].trimmingCharacters(in: .whitespaces)
            inline = after.isEmpty ? nil : after
        }
        let key = normalizedKey(head)
        guard !key.isEmpty, key.split(separator: " ").count <= 6 else { return nil }
        let p = patterns
        let ns = key as NSString
        var servingsFromHeader: Int?
        if let m = p.headerServings.firstMatch(in: key, range: NSRange(location: 0, length: ns.length)) {
            servingsFromHeader = Int(ns.substring(with: m.range(at: 1)))
        }
        let base = replacing(p.headerQualifierStrip, in: replacing(p.headerServingsStrip, in: key))
            .trimmingCharacters(in: .whitespaces)
        let lex = Lexicons.merged
        let block: Block
        if lex.ingredientHeaders.contains(base) { block = .ingredients }
        else if lex.stepHeaders.contains(base) { block = .steps }
        else if lex.noteHeaders.contains(base) { block = .notes }
        else { return nil }
        // A steps line that starts with "Receta:" followed by text isn't a heading.
        if inline != nil, lex.notInlineHeaders.contains(base) { return nil }
        return Header(block: block, servings: servingsFromHeader, inline: inline)
    }

    /// Lowercased, without accents, emojis or symbols, whitespace collapsed.
    static func normalizedKey(_ s: String) -> String {
        String(TextNormalizer.fold(s).map { $0.isLetter || $0.isNumber ? $0 : " " })
            .split(separator: " ").joined(separator: " ")
    }

    static func isHashtagLine(_ line: String) -> Bool {
        let tokens = line.split(whereSeparator: { $0.isWhitespace })
        return !tokens.isEmpty && tokens.allSatisfy { $0.hasPrefix("#") || $0.hasPrefix("@") }
    }

    /// Title without emojis at the ends; ALL-CAPS ones become sentence case.
    static func cleanTitle(_ line: String) -> String {
        var t = strip(trailingSymbolsRegex, strip(leadingSymbolsRegex, line))
        if t.isEmpty { t = line }
        let letters = t.filter(\.isLetter)
        if letters.count > 3, letters == letters.uppercased() {
            let lower = t.lowercased()
            t = lower.prefix(1).uppercased() + lower.dropFirst()
        }
        return t
    }

    static func cleanIngredient(_ line: String) -> String {
        strip(leadingSymbolsRegex, strip(bulletRegex, line))
    }

    static func replacing(_ regex: NSRegularExpression, in s: String) -> String {
        regex.stringByReplacingMatches(in: s, range: NSRange(location: 0, length: (s as NSString).length), withTemplate: "")
    }

    /// Length (UTF-16) of a step's numbering prefix ("Paso 1: ", "2. "), 0 if there is none.
    static func numberingLength(_ line: String) -> Int {
        let ns = line as NSString
        guard let m = numberingRegex.firstMatch(in: line, range: NSRange(location: 0, length: ns.length)) else { return 0 }
        if m.range(at: 1).location != NSNotFound,
           !Lexicons.merged.stepWords.contains(TextNormalizer.fold(ns.substring(with: m.range(at: 1)))) { return 0 }
        return m.range.length
    }

    static func servings(in line: String) -> Int? {
        let folded = TextNormalizer.fold(line)
        let ns = folded as NSString
        for regex in patterns.servings {
            if let m = regex.firstMatch(in: folded, range: NSRange(location: 0, length: ns.length)) {
                return Int(ns.substring(with: m.range(at: 1)))
            }
        }
        return nil
    }

    static func cleanStep(_ line: String) -> String {
        let s = cleanIngredient(line)
        return (s as NSString).substring(from: numberingLength(s)).trimmingCharacters(in: .whitespaces)
    }

    static func strip(_ regex: NSRegularExpression, _ line: String) -> String {
        let ns = line as NSString
        return regex.stringByReplacingMatches(in: line, range: NSRange(location: 0, length: ns.length), withTemplate: "")
            .trimmingCharacters(in: .whitespaces)
    }
}
