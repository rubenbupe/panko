import Foundation

/// An ingredient parsed from a free-text line.
public struct ParsedIngredient: Equatable, Sendable {
    public var quantity: Double?
    public var quantityMax: Double?
    /// Canonical unit (`g`, `ml`, `cup`, `tbsp`…) or `nil`.
    public var unit: String?
    public var name: String
    public var isSection: Bool
    public var original: String
    /// Range (in `original`, already trimmed) taken by the quantity text. Used when scaling.
    public var quantityRange: Range<String.Index>?
}

public enum IngredientParser {
    static let unicodeFractions: [Character: Double] = [
        "½": 0.5, "⅓": 1.0 / 3, "⅔": 2.0 / 3, "¼": 0.25, "¾": 0.75,
        "⅛": 0.125, "⅜": 0.375, "⅝": 0.625, "⅞": 0.875, "⅕": 0.2,
    ]

    public static func isSection(_ line: String) -> Bool {
        let t = line.trimmingCharacters(in: .whitespaces)
        return !t.isEmpty && (t.hasSuffix(":") || t.hasPrefix("#"))
    }

    public static func sectionTitle(_ line: String) -> String {
        var t = line.trimmingCharacters(in: .whitespaces)
        while t.hasPrefix("#") { t.removeFirst() }
        if t.hasSuffix(":") { t.removeLast() }
        return t.trimmingCharacters(in: .whitespaces)
    }

    public static func parse(_ rawLine: String) -> ParsedIngredient {
        let line = rawLine.trimmingCharacters(in: .whitespacesAndNewlines)
        if isSection(line) {
            return ParsedIngredient(quantity: nil, quantityMax: nil, unit: nil,
                                    name: sectionTitle(line), isSection: true, original: line)
        }

        var idx = line.startIndex
        var quantity: Double?
        var quantityMax: Double?
        var quantityRange: Range<String.Index>?

        if let (value, end) = parseNumber(line, from: idx) {
            quantity = value
            idx = end
            // Range: "1-2", "1 – 2", "1 a 2", "1 to 2" (every lexicon's `rangeWords`)
            var probe = skipSpaces(line, from: idx)
            var isRange = false
            if probe < line.endIndex, "-–—".contains(line[probe]) {
                probe = line.index(after: probe)
                isRange = true
            } else if let afterWord = matchWord(line, at: probe, words: Lexicons.merged.rangeWords) {
                probe = afterWord
                isRange = true
            }
            if isRange, let (maxValue, maxEnd) = parseNumber(line, from: skipSpaces(line, from: probe)) {
                quantityMax = maxValue
                idx = maxEnd
            }
            quantityRange = line.startIndex..<idx
        } else if let afterArticle = matchWord(line, at: idx, words: Lexicons.merged.articles) {
            let rest = skipSpaces(line, from: afterArticle)
            if rest < line.endIndex, rest > afterArticle {
                quantity = 1
                quantityRange = line.startIndex..<afterArticle
                idx = afterArticle
            }
        }

        guard quantity != nil else {
            return ParsedIngredient(quantity: nil, quantityMax: nil, unit: nil,
                                    name: line, isSection: false, original: line)
        }

        // Unit (may be attached: "200g")
        var unit: String?
        let unitStart = skipSpaces(line, from: idx)
        var wordEnd = unitStart
        while wordEnd < line.endIndex, line[wordEnd].isLetter { wordEnd = line.index(after: wordEnd) }
        if wordEnd > unitStart {
            let word = String(line[unitStart..<wordEnd])
            let lexicon = Lexicons.merged
            let canonical = lexicon.caseSensitiveUnitAliases[word] ?? lexicon.unitAliases[TextNormalizer.fold(word)]
            if let canonical {
                unit = canonical
                idx = wordEnd
                if idx < line.endIndex, line[idx] == "." { idx = line.index(after: idx) }
                let afterSpaces = skipSpaces(line, from: idx)
                if let afterDe = matchWord(line, at: afterSpaces, words: Lexicons.merged.ofWords) {
                    idx = afterDe
                }
            }
        }

        var name = String(line[idx...]).trimmingCharacters(in: .whitespaces)
        while name.hasPrefix(",") { name = String(name.dropFirst()).trimmingCharacters(in: .whitespaces) }

        return ParsedIngredient(quantity: quantity, quantityMax: quantityMax, unit: unit,
                                name: name, isSection: false, original: line, quantityRange: quantityRange)
    }

    // MARK: - Helpers

    static func skipSpaces(_ s: String, from i: String.Index) -> String.Index {
        var i = i
        while i < s.endIndex, s[i] == " " || s[i] == "\t" || s[i] == "\u{00A0}" { i = s.index(after: i) }
        return i
    }

    /// If one of `words` (folded) starts at `i` (whole word, folded first), returns the index after it.
    static func matchWord(_ s: String, at i: String.Index, words: Set<String>) -> String.Index? {
        var end = i
        while end < s.endIndex, s[end].isLetter { end = s.index(after: end) }
        guard end > i else { return nil }
        return words.contains(TextNormalizer.fold(String(s[i..<end]))) ? end : nil
    }

    static func readDigits(_ s: String, from i: String.Index) -> (String, String.Index)? {
        var end = i
        while end < s.endIndex, s[end].isASCII, s[end].isNumber { end = s.index(after: end) }
        return end > i ? (String(s[i..<end]), end) : nil
    }

    /// Reads a number at the start of `i`: integer, decimal (`.`/`,`), fraction, mixed or unicode fraction.
    static func parseNumber(_ s: String, from start: String.Index) -> (Double, String.Index)? {
        guard start < s.endIndex else { return nil }
        if let frac = unicodeFractions[s[start]] {
            return (frac, s.index(after: start))
        }
        guard let (intPart, afterInt) = readDigits(s, from: start), let whole = Double(intPart) else { return nil }
        var i = afterInt

        // Decimal: "1,5" / "1.5"
        if i < s.endIndex, s[i] == "," || s[i] == ".",
           let (decPart, afterDec) = readDigits(s, from: s.index(after: i)),
           let value = Double("\(intPart).\(decPart)") {
            return (value, afterDec)
        }
        // Simple fraction: "1/2"
        if i < s.endIndex, s[i] == "/",
           let (den, afterDen) = readDigits(s, from: s.index(after: i)), let d = Double(den), d != 0 {
            return (whole / d, afterDen)
        }
        // Attached unicode fraction: "1½"
        if i < s.endIndex, let frac = unicodeFractions[s[i]] {
            return (whole + frac, s.index(after: i))
        }
        // Mixed: "1 1/2" or "1 ½"
        let afterSpace = skipSpaces(s, from: i)
        if afterSpace > i, afterSpace < s.endIndex {
            if let frac = unicodeFractions[s[afterSpace]] {
                return (whole + frac, s.index(after: afterSpace))
            }
            if let (num, afterNum) = readDigits(s, from: afterSpace), afterNum < s.endIndex, s[afterNum] == "/",
               let (den, afterDen) = readDigits(s, from: s.index(after: afterNum)),
               let n = Double(num), let d = Double(den), d != 0 {
                return (whole + n / d, afterDen)
            }
        }
        i = afterInt
        return (whole, i)
    }
}

public extension ParsedIngredient {
    /// Unit for display in `lang` (default: the display language), with its CLDR plural form ("taza"/"tazas",
    /// "cup"/"cups"); symbols (g, ml…) as is.
    static func displayUnit(_ unit: String?, quantity: Double?, lang: String? = nil) -> String? {
        guard let unit else { return nil }
        return Lexicons.unitDisplayName(unit, quantity: quantity, lang: lang ?? PankoLanguage.displayLanguage) ?? unit
    }
}
