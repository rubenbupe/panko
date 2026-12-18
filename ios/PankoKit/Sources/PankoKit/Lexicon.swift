import Foundation

// Language data for recipe text (docs/I18N.md "Recipe-text languages"); port of core/src/domain/lexicon.ts.
// Detection merges the lexicons of every language (a recipe's language is not the UI's); display (unit names,
// decimal separator) uses the display locale (`PankoLanguage.displayLocale`).
//
// Data: shared/data/lexicon/<lang>.json, units.json and languages.json, embedded in Lexicon.generated.swift by
// shared/lexicon/build_lexicon.py and decoded here once, on first use.

/// CLDR plural category.
public enum PluralCategory: String, Sendable, CaseIterable {
    case zero, one, two, few, many, other
}

/// Duration units of shared/data/units.json.
public enum DurationUnit: String, Sendable, CaseIterable, Decodable {
    case day, hour, minute, second
}

/// One language's lexicon (shared/data/lexicon/<lang>.json, schema shared/schema/lexicon.schema.json).
public struct Lexicon: Decodable, Sendable {
    public struct UnitEntry: Decodable, Sendable {
        public var aliases: [String]
        /// Display name by plural category (`other` always present).
        public var display: [String: String]?
    }

    public struct StemRule: Decodable, Sendable, Equatable {
        public var suffix: String
        public var minLength: Int
    }

    public struct TextImport: Decodable, Sendable {
        public var ingredientHeaders: [String]
        public var stepHeaders: [String]
        public var noteHeaders: [String]
        public var notInlineHeaders: [String]
        public var servingsNouns: [String]
        public var servingsPrefixes: [String]
        public var yieldNouns: [String]
        public var stepWords: [String]
    }

    public struct NutritionEntry: Decodable, Sendable {
        public var label: String
        public var aliases: [String]
    }

    /// Compound nouns written as one word (de, nl): keywords match at the start or end of a longer word.
    public struct Compounds: Decodable, Sendable {
        public var minKeywordLength: Int
        public var minRestLength: Int
        public var linkingElements: [String]?
    }

    /// Endings glued to nouns (eu): a keyword matches keyword + ending.
    public struct InflectionSuffixes: Decodable, Sendable {
        public var suffixes: [String]
        public var minStemLength: Int
    }

    public var language: String
    /// CLDR plural rules by category (`other` implied).
    public var pluralRules: [String: String]
    public var units: [String: UnitEntry]
    public var caseSensitiveUnitAliases: [String: String]
    public var articles: [String]
    public var rangeWords: [String]
    public var ofWords: [String]
    public var durations: [String: [String]]
    public var temperatureWords: [String]
    public var stopwords: [String]
    public var ignoredWords: [String]
    public var clauseWords: [String]
    public var qualifierWords: [String]
    public var stemRules: [StemRule]
    public var pluralSuffixes: [String]
    public var addVerbs: [String]
    public var listConjunctions: [String]
    public var textImport: TextImport
    /// Nutrition field (`calories`, `carbs`…) → label and aliases.
    public var nutrition: [String: NutritionEntry]
    /// Plural rules of a regional variant (`pt-PT`) that differs from `pluralRules`.
    public var regionalPluralRules: [String: [String: String]]?
    public var compounds: Compounds?
    public var inflectionSuffixes: InflectionSuffixes?
    /// Names written when the person left one empty ("Sin título").
    public var defaultNames: DefaultNames?

    public struct DefaultNames: Decodable, Sendable {
        public var untitledRecipe: String
        public var unnamed: String
    }
    // `conversionText` (the TS import-time measurement converter) is not used here: the decoder ignores it.
}

/// shared/data/units.json (schema shared/schema/units.schema.json).
public struct UnitsData: Decodable, Sendable {
    public struct Format: Decodable, Sendable {
        public var maxFractionDigits: Int
        public var wholeFrom: Double?
    }

    public struct Unit: Decodable, Sendable {
        public var dimension: String
        public var system: String
        public var toBase: Double?
        public var symbols: [String]
        public var format: Format?
    }

    public struct ConversionCandidate: Decodable, Sendable {
        public var unit: String
        public var multiply: Double?
        public var divide: [Double]?
        /// Inclusive lower bound of the converted value.
        public var min: Double?
        /// Exclusive upper bound of the converted value.
        public var below: Double?

        /// quantity × multiply ÷ divide[0] ÷ divide[1]…
        public func apply(_ value: Double) -> Double {
            var v = multiply.map { value * $0 } ?? value
            for d in divide ?? [] { v /= d }
            return v
        }
    }

    public struct Duration: Decodable, Sendable {
        public var seconds: Double
        public var inSteps: Bool
        public var symbols: [String]
        public var stepSymbols: [String]
    }

    public var units: [String: Unit]
    /// Target system (`metric`, `imperial`) → source unit → candidates (the first that applies wins).
    public var conversions: [String: [String: [ConversionCandidate]]]
    public var durations: [String: Duration]
}

/// shared/data/languages.json.
public struct LanguagesData: Decodable, Sendable {
    public struct UILanguage: Decodable, Sendable {
        public var code: String
        public var region: String
        /// The language's name in itself (`Español`), for pickers.
        public var name: String
    }

    public var ui: [UILanguage]
    public var `default`: String
    public var fallback: String
}

/// Every lexicon merged (detection uses all languages). Words are folded (lowercase, no diacritics).
public struct MergedLexicon: Sendable {
    /// Folded word → canonical unit (units.json symbols and lexicon aliases).
    public var unitAliases: [String: String] = [:]
    /// Exact-case word → canonical unit ("T" → tbsp).
    public var caseSensitiveUnitAliases: [String: String] = [:]
    public var articles: Set<String> = []
    public var rangeWords: Set<String> = []
    public var ofWords: Set<String> = []
    /// Folded word → duration unit (lexicon words; symbols are in units.json).
    public var durationWords: [String: DurationUnit] = [:]
    public var temperatureWords: Set<String> = []
    public var stopwords: Set<String> = []
    /// stopwords + ignoredWords.
    public var ignoredWords: Set<String> = []
    public var clauseWords: [String] = []
    public var qualifierWords: [String] = []
    public var stemRules: [Lexicon.StemRule] = []
    public var pluralSuffixes: [String] = []
    public var addVerbs: Set<String> = []
    public var listConjunctions: [String] = []
    public var ingredientHeaders: Set<String> = []
    public var stepHeaders: Set<String> = []
    public var noteHeaders: Set<String> = []
    public var notInlineHeaders: Set<String> = []
    public var servingsNouns: [String] = []
    public var servingsPrefixes: [String] = []
    public var yieldNouns: [String] = []
    public var stepWords: Set<String> = []
    /// Folded label or alias → nutrition field.
    public var nutritionLabels: [String: String] = [:]
}

/// Words that decide an ingredient's keywords and how step words match them (highlights, tabular view):
/// `Lexicons.keywordWords(_:)`.
public final class KeywordWords: Sendable {
    public let stopwords: Set<String>
    /// stopwords + ignoredWords.
    public let ignoredWords: Set<String>
    public let clauseWords: [String]
    public let stemRules: [Lexicon.StemRule]
    /// Cuts a clarification clause ("…, para pincelar", "… for frying") at one of `clauseWords`.
    let clauseRegex: NSRegularExpression

    /// Words of the base languages (`default`, `fallback`) plus `extra`, in that order, without repeats.
    init(languages extra: [String]) {
        var langs: [String] = []
        for l in [Lexicons.primaryLanguage(Lexicons.defaultLanguage), Lexicons.primaryLanguage(Lexicons.fallbackLanguage)] + extra
        where !langs.contains(l) && Lexicons.byLanguage[l] != nil { langs.append(l) }
        let lexs = langs.map { Lexicons.byLanguage[$0]! }
        var rules: [Lexicon.StemRule] = []
        for lex in lexs { for r in lex.stemRules where !rules.contains(r) { rules.append(r) } }
        var seen = Set<String>()
        stopwords = Set(lexs.flatMap(\.stopwords))
        ignoredWords = stopwords.union(lexs.flatMap(\.ignoredWords))
        clauseWords = lexs.flatMap(\.clauseWords).filter { seen.insert($0).inserted }
        stemRules = rules
        clauseRegex = try! NSRegularExpression(
            pattern: #"(?<![\p{L}\p{N}_])(?:"# + Lexicons.alternation(clauseWords) + #")(?![\p{L}\p{N}_])"#,
            options: [.caseInsensitive])
    }
}

public enum Lexicons {
    private static func decode<T: Decodable>(_ type: T.Type, _ json: String) -> T {
        do {
            return try JSONDecoder().decode(type, from: Data(json.utf8))
        } catch {
            fatalError("Invalid embedded language data (Lexicon.generated.swift): \(error)")
        }
    }

    /// Lexicons in merge order (shared/data/lexicon/index.json).
    public static let all: [Lexicon] = LexiconData.lexicons.map { decode(Lexicon.self, $0.json) }
    /// Lexicon by language code.
    public static let byLanguage: [String: Lexicon] = Dictionary(all.map { ($0.language, $0) }, uniquingKeysWith: { a, _ in a })
    /// shared/data/units.json.
    public static let units: UnitsData = decode(UnitsData.self, LexiconData.units)
    /// shared/data/languages.json.
    public static let languages: LanguagesData = decode(LanguagesData.self, LexiconData.languages)

    /// Languages with a lexicon (detection uses all of them).
    public static var lexiconLanguages: [String] { all.map(\.language) }
    /// Languages of the apps' interface.
    public static var uiLanguages: [String] { languages.ui.map(\.code) }
    /// Language when nothing is known.
    public static var defaultLanguage: String { languages.default }
    /// Language for an unsupported one.
    public static var fallbackLanguage: String { languages.fallback }

    /// Primary language subtag of a BCP 47 tag, lowercase (`es-MX` → `es`, `pt_BR` → `pt`); "" if none.
    public static func primaryLanguage(_ tag: String?) -> String {
        let t = (tag ?? "").trimmingCharacters(in: .whitespaces).lowercased()
        return t.split(whereSeparator: { $0 == "-" || $0 == "_" }).first.map(String.init) ?? ""
    }

    /// Normalized BCP 47 tag: `pt_br` → `pt-BR`, `ES` → `es`.
    static func normalizeTag(_ tag: String) -> String {
        let parts = tag.trimmingCharacters(in: .whitespaces)
            .split(separator: /[-_]/, omittingEmptySubsequences: false).map(String.init)
        let lang = (parts.first ?? "").lowercased()
        guard parts.count > 1 else { return lang }
        let region = parts[1]
        let isAlpha2 = region.unicodeScalars.count == 2
            && region.unicodeScalars.allSatisfy { ("a"..."z").contains($0) || ("A"..."Z").contains($0) }
        return isAlpha2 ? "\(lang)-\(region.uppercased())" : lang
    }

    /// UI language for a tag: the entry with the same code (`pt-BR`), else the first entry of its language
    /// (`pt-AO` → `pt-PT`, `es-MX` → `es`), else the fallback; nil if the tag is empty.
    public static func uiLanguage(of tag: String?) -> String? {
        let lang = primaryLanguage(tag)
        if lang.isEmpty { return nil }
        let full = normalizeTag(tag ?? "")
        if let exact = languages.ui.first(where: { $0.code == full }) { return exact.code }
        return languages.ui.first(where: { primaryLanguage($0.code) == lang })?.code ?? fallbackLanguage
    }

    /// Name of a UI language in itself (`Español`), for pickers.
    public static func languageName(_ code: String) -> String {
        languages.ui.first(where: { $0.code == code })?.name ?? code
    }

    /// BCP 47 tag for a UI language without a region (`es` → `es-ES`).
    public static func defaultRegion(_ lang: String) -> String {
        languages.ui.first { $0.code == lang }?.region ?? lang
    }

    /// Lexicon of a language, or of the fallback language if there is none.
    public static func lexicon(for lang: String?) -> Lexicon {
        byLanguage[primaryLanguage(lang)] ?? byLanguage[fallbackLanguage]!
    }

    /// Display language: the locale's language if it has a lexicon (its UI variant when it has several: `pt-PT`),
    /// else the fallback language.
    public static func displayLanguage(_ locale: String) -> String {
        let lang = primaryLanguage(locale)
        guard byLanguage[lang] != nil else { return fallbackLanguage }
        if let ui = uiLanguage(of: locale), ui != lang, primaryLanguage(ui) == lang { return ui }
        return lang
    }

    // MARK: Decimal separator

    nonisolated(unsafe) private static var separators: [String: String] = [:]
    private static let separatorsLock = NSLock()

    /// Decimal separator of a locale ("," for es, "." for en).
    public static func decimalSeparator(_ locale: String) -> String {
        separatorsLock.lock()
        defer { separatorsLock.unlock() }
        if let sep = separators[locale] { return sep }
        let sep = Locale(identifier: locale.replacingOccurrences(of: "-", with: "_")).decimalSeparator ?? "."
        separators[locale] = sep
        return sep
    }

    // MARK: CLDR plural rules (from the lexicons, so every platform picks the same form)

    struct PluralOperands {
        var n, i, v, w, f, t, e: Double

        subscript(_ name: String) -> Double? {
            switch name {
            case "n": n
            case "i": i
            case "v": v
            case "w": w
            case "f": f
            case "t": t
            case "e": e
            default: nil
            }
        }
    }

    /// CLDR operands of a non-negative number written in plain decimal notation (up to 6 decimals).
    static func pluralOperands(_ value: Double) -> PluralOperands {
        let n = abs(value)
        var s = String(format: "%.6f", n)
        if let r = s.range(of: #"\.?0+$"#, options: .regularExpression) { s.removeSubrange(r) }
        let parts = s.split(separator: ".", omittingEmptySubsequences: false)
        let int = parts.first.map(String.init) ?? "0"
        let frac = parts.count > 1 ? String(parts[1]) : ""
        var fracTrimmed = frac
        while fracTrimmed.hasSuffix("0") { fracTrimmed.removeLast() }
        return PluralOperands(n: n, i: Double(int) ?? 0, v: Double(frac.count), w: Double(fracTrimmed.count),
                              f: frac.isEmpty ? 0 : Double(frac) ?? 0, t: fracTrimmed.isEmpty ? 0 : Double(fracTrimmed) ?? 0,
                              e: 0)
    }

    private static let relationRegex = try! NSRegularExpression(
        pattern: #"^\s*([niwvfte])\s*(?:%\s*(\d+))?\s*(!?=)\s*([\d.,\s]+?)\s*$"#)

    /// Does a CLDR rule ("i = 1 and v = 0", "n % 10 = 2..4 and n % 100 != 12..14") hold for these operands?
    static func pluralRuleMatches(_ rule: String, _ ops: PluralOperands) -> Bool {
        rule.split(separator: /\s+or\s+/).contains { and in
            and.split(separator: /\s+and\s+/).allSatisfy { relation in
                let rel = String(relation)
                let ns = rel as NSString
                guard let m = relationRegex.firstMatch(in: rel, range: NSRange(location: 0, length: ns.length)) else {
                    preconditionFailure("unsupported plural rule: \(rel)")
                }
                func group(_ i: Int) -> String? {
                    m.range(at: i).location == NSNotFound ? nil : ns.substring(with: m.range(at: i))
                }
                let operand = ops[group(1)!] ?? 0
                let x = group(2).flatMap(Double.init).map { operand.truncatingRemainder(dividingBy: $0) } ?? operand
                let inList = group(4)!.split(separator: ",").contains { item in
                    let bounds = item.trimmingCharacters(in: .whitespaces).components(separatedBy: "..").map { Double($0) ?? .nan }
                    if bounds.count < 2 { return x == bounds[0] }
                    return x == x.rounded() && x >= bounds[0] && x <= bounds[1]
                }
                return group(3) == "=" ? inList : !inList
            }
        }
    }

    private static let pluralOrder: [PluralCategory] = [.zero, .one, .two, .few, .many]

    /// CLDR plural category of a quantity in a language (its lexicon's `pluralRules`). The quantity is rounded to 3
    /// decimals (as displayed), and a fraction below one reads like one unit ("½ taza", "½ cup").
    public static func pluralCategory(_ quantity: Double?, lang: String) -> PluralCategory {
        var n = (abs(quantity ?? 1) * 1000).rounded() / 1000
        if n > 0 && n < 1 { n = 1 }
        let lexicon = lexicon(for: lang)
        let rules = lexicon.regionalPluralRules?[normalizeTag(lang)] ?? lexicon.pluralRules
        let ops = pluralOperands(n)
        for category in pluralOrder {
            if let rule = rules[category.rawValue], pluralRuleMatches(rule, ops) { return category }
        }
        return .other
    }

    // MARK: Merged lexicon (detection)

    /// Every lexicon merged (built once).
    public static let merged: MergedLexicon = buildMerged()

    private static func buildMerged() -> MergedLexicon {
        func flat(_ pick: (Lexicon) -> [String]) -> [String] {
            var seen = Set<String>()
            return all.flatMap(pick).filter { seen.insert($0).inserted }
        }
        var m = MergedLexicon()
        for (unit, info) in units.units {
            for s in info.symbols where m.unitAliases[s.lowercased()] == nil { m.unitAliases[s.lowercased()] = unit }
        }
        for lex in all {
            for (unit, entry) in lex.units {
                for a in entry.aliases where m.unitAliases[a] == nil { m.unitAliases[a] = unit }
            }
            for (word, unit) in lex.caseSensitiveUnitAliases where m.caseSensitiveUnitAliases[word] == nil {
                m.caseSensitiveUnitAliases[word] = unit
            }
            for (unit, words) in lex.durations {
                guard let u = DurationUnit(rawValue: unit) else { continue }
                for w in words where m.durationWords[w] == nil { m.durationWords[w] = u }
            }
            for (field, entry) in lex.nutrition {
                for w in [TextNormalizer.foldWord(entry.label)] + entry.aliases where m.nutritionLabels[w] == nil {
                    m.nutritionLabels[w] = field
                }
            }
            for r in lex.stemRules where !m.stemRules.contains(r) { m.stemRules.append(r) }
        }
        m.articles = Set(flat(\.articles))
        m.rangeWords = Set(flat(\.rangeWords))
        m.ofWords = Set(flat(\.ofWords))
        m.temperatureWords = Set(flat(\.temperatureWords))
        m.stopwords = Set(flat(\.stopwords))
        m.ignoredWords = m.stopwords.union(flat(\.ignoredWords))
        m.clauseWords = flat(\.clauseWords)
        m.qualifierWords = flat(\.qualifierWords)
        m.pluralSuffixes = flat(\.pluralSuffixes)
        m.addVerbs = Set(flat(\.addVerbs))
        m.listConjunctions = flat(\.listConjunctions)
        m.ingredientHeaders = Set(flat(\.textImport.ingredientHeaders))
        m.stepHeaders = Set(flat(\.textImport.stepHeaders))
        m.noteHeaders = Set(flat(\.textImport.noteHeaders))
        m.notInlineHeaders = Set(flat(\.textImport.notInlineHeaders))
        m.servingsNouns = flat(\.textImport.servingsNouns)
        m.servingsPrefixes = flat(\.textImport.servingsPrefixes)
        m.yieldNouns = flat(\.textImport.yieldNouns)
        m.stepWords = Set(flat(\.textImport.stepWords))
        return m
    }

    /// Regex alternation of words, longest first (so a prefix never shadows a longer word), escaped.
    public static func alternation<S: Sequence>(_ words: S) -> String where S.Element == String {
        Set(words).sorted { $0.count != $1.count ? $0.count > $1.count : $0 < $1 }
            .map(NSRegularExpression.escapedPattern(for:))
            .joined(separator: "|")
    }

    // MARK: Keyword words (highlights, tabular view)

    /// Keyword words per recipe language ("" = base languages only), built once for every lexicon language.
    private static let keywordWordsByLanguage: [String: KeywordWords] = {
        var out: [String: KeywordWords] = ["": KeywordWords(languages: [])]
        for lang in lexiconLanguages where out[lang] == nil { out[lang] = KeywordWords(languages: [lang]) }
        return out
    }()

    /// Keyword words for a recipe language: those of the base languages (languages.json `default` and `fallback`),
    /// which always apply, plus those of `lang` (the recipe's guessed language) if it has a lexicon. Other lexicons
    /// don't take part, so one language's stopwords or stem rules never change matching in another ("allo" is a
    /// stopword in Italian and garlic in Galician; an Italian -o rule would make "pimiento" and "pimienta" one stem).
    public static func keywordWords(_ lang: String?) -> KeywordWords {
        keywordWordsByLanguage[lang ?? ""] ?? keywordWordsByLanguage[""]!
    }

    // MARK: Display

    /// Display name of a unit in a language ("tazas"), or nil if the unit is shown as its symbol.
    public static func unitDisplayName(_ unit: String, quantity: Double?, lang: String) -> String? {
        guard let display = lexicon(for: lang).units[unit]?.display ?? byLanguage[fallbackLanguage]?.units[unit]?.display
        else { return nil }
        return display[pluralCategory(quantity, lang: lang).rawValue] ?? display["other"]
    }

    /// Label of a nutrition field (`calories`, `carbs`…) in a language ("Calorías").
    public static func nutritionLabel(_ field: String, lang: String) -> String {
        lexicon(for: lang).nutrition[field]?.label ?? field
    }

    /// Title written for a recipe without one, in a language ("Sin título"); the fallback language's if it has none.
    public static func untitledRecipe(lang: String) -> String {
        lexicon(for: lang).defaultNames?.untitledRecipe ?? byLanguage[fallbackLanguage]!.defaultNames!.untitledRecipe
    }

    /// Name written for a folder or tag without one, in a language ("Sin nombre").
    public static func unnamed(lang: String) -> String {
        lexicon(for: lang).defaultNames?.unnamed ?? byLanguage[fallbackLanguage]!.defaultNames!.unnamed
    }

    /// Nutrition field of a label ("Hidratos de carbono" → carbs), in any language; nil if unknown.
    public static func nutritionField(of label: String) -> String? {
        merged.nutritionLabels[TextNormalizer.foldWord(label)]
    }

    // MARK: Compounds and inflections (languages that glue words or endings: de, nl, eu)

    /// Languages whose lexicon has `compounds` or `inflectionSuffixes`, in lexicon order.
    public static let morphologyLanguages: [String] =
        all.filter { $0.compounds != nil || $0.inflectionSuffixes != nil }.map(\.language)

    /// Whether the folded `word` contains the folded `keyword` under language `lang`'s rules: as the start or the end
    /// of a compound (Knoblauchzehe ⊃ knoblauch, Bratkartoffeln ⊃ kartoffel + plural), or followed by an inflection
    /// ending (tipularekin ⊃ tipula). Equal words are not "contained" (callers compare those first).
    /// Lengths are in characters (words are folded, so one character is one code point, as in TS).
    public static func containsKeyword(_ word: String, _ keyword: String, lang: String) -> Bool {
        guard let lex = byLanguage[primaryLanguage(lang)], word != keyword else { return false }
        let wl = word.count
        let kl = keyword.count
        if let c = lex.compounds, kl >= c.minKeywordLength, wl > kl {
            if word.hasPrefix(keyword), wl - kl >= c.minRestLength { return true }
            for suffix in [""] + lex.pluralSuffixes {
                let tail = keyword + suffix
                if word.hasSuffix(tail), wl - tail.count >= c.minRestLength { return true }
            }
        }
        if let inf = lex.inflectionSuffixes, kl >= inf.minStemLength, word.hasPrefix(keyword),
           inf.suffixes.contains(String(word.dropFirst(kl))) {
            return true
        }
        return false
    }

    /// The parts of a folded word that may be keywords under `lang`'s rules: compound starts and ends (with or
    /// without a plural ending) and the stem left by an inflection ending. For dictionary lookups.
    public static func keywordCandidates(_ word: String, lang: String) -> [String] {
        guard let lex = byLanguage[primaryLanguage(lang)] else { return [] }
        let chars = Array(word)
        var out: [String] = []
        var seen = Set<String>()
        func add(_ s: String) { if seen.insert(s).inserted { out.append(s) } }
        if let c = lex.compounds {
            if c.minKeywordLength <= chars.count - c.minRestLength {
                for i in c.minKeywordLength...(chars.count - c.minRestLength) { add(String(chars[0..<i])) }
            }
            for suffix in [""] + lex.pluralSuffixes where word.hasSuffix(suffix) {
                let body = Array(chars[0..<(chars.count - suffix.count)])
                if c.minRestLength <= body.count - c.minKeywordLength {
                    for j in c.minRestLength...(body.count - c.minKeywordLength) { add(String(body[j...])) }
                }
            }
        }
        if let inf = lex.inflectionSuffixes {
            for suffix in inf.suffixes where word.hasSuffix(suffix) {
                let stem = chars[0..<(chars.count - suffix.count)]
                if stem.count >= inf.minStemLength { add(String(stem)) }
            }
        }
        return out.filter { $0 != word && containsKeyword(word, $0, lang: lang) }
    }

    /// Function words of each lexicon (stopwords, articles, of/range/clause words, list conjunctions), lexicon order.
    private static let functionWords: [(lang: String, words: Set<String>)] = all.map { l in
        (l.language, Set(l.stopwords + l.articles + l.ofWords + l.rangeWords + l.clauseWords + l.listConjunctions))
    }

    /// Language of a text from its folded words, by each lexicon's function words: the language with the most hits,
    /// at least 2 and more than any other; nil if unclear.
    public static func guessLanguage<S: Sequence>(_ foldedWords: S) -> String? where S.Element == String {
        var counts = Array(repeating: 0, count: functionWords.count)
        for w in foldedWords {
            for (i, f) in functionWords.enumerated() where f.words.contains(w) { counts[i] += 1 }
        }
        var best = -1
        var second = 0
        for (i, n) in counts.enumerated() {
            if best < 0 || n > counts[best] {
                if best >= 0 { second = max(second, counts[best]) }
                best = i
            } else {
                second = max(second, n)
            }
        }
        return best >= 0 && counts[best] >= 2 && counts[best] > second ? functionWords[best].lang : nil
    }
}

/// Display locale of the shared logic (unit names, decimal separator): the app's UI locale. Tests pin it with
/// `override`.
public enum PankoLanguage {
    /// BCP 47 tag that replaces the UI locale (tests); nil = the app's UI locale.
    nonisolated(unsafe) public static var override: String?

    /// UI language (docs/I18N.md §2): the app's localization per the system (including the per-app language in
    /// Settings), one of languages.json `ui` (any other → the fallback).
    public static var uiLanguage: String {
        Lexicons.uiLanguage(of: Bundle.main.preferredLocalizations.first) ?? Lexicons.fallbackLanguage
    }

    /// BCP 47 tag of the UI: the system's preferred locale if it's of the UI language (`es-MX`, `en-GB`…);
    /// otherwise the UI language with the system region, or its default region (`es-ES` / `en-US`).
    public static var uiLocale: String {
        let lang = uiLanguage
        if let first = Locale.preferredLanguages.first, first.lowercased().hasPrefix(lang.lowercased()) {
            let tag = first.replacingOccurrences(of: "_", with: "-")
            if tag.contains("-") { return tag }
            // Language without a region (`en`): the system region.
            // A regional UI language (`pt-PT`) already has its region.
            if lang.contains("-") { return lang }
            if let region = Locale.current.region?.identifier, region.count == 2 { return "\(lang)-\(region)" }
        }
        return Lexicons.defaultRegion(lang)
    }

    /// Locale of what the shared code writes: `override` or the UI locale.
    public static var displayLocale: String {
        if let o = override?.trimmingCharacters(in: .whitespaces), !o.isEmpty { return o }
        return uiLocale
    }

    /// Language of unit names: the display locale's if it has a lexicon, else the fallback language.
    public static var displayLanguage: String { Lexicons.displayLanguage(displayLocale) }

    /// Decimal separator of the display locale.
    public static var decimalSeparator: String { Lexicons.decimalSeparator(displayLocale) }
}
