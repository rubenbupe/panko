import Foundation

/// Highlighted fragment within a step's text.
public struct StepHighlight: Equatable, Sendable {
    public enum Kind: Equatable, Sendable {
        /// Index of the ingredient line (in the received list) that is mentioned.
        case ingredient(Int)
        case duration(seconds: Int)
        case temperature
    }

    public var range: Range<String.Index>
    public var kind: Kind
}

/// "Smart highlighting" of steps: mentioned ingredients, durations and temperatures.
public enum StepHighlighter {
    public static func highlights(in step: String, ingredients lines: [String]) -> [StepHighlight] {
        var result: [StepHighlight] = []
        for t in TemperatureDetector.detect(step) {
            result.append(StepHighlight(range: t.range, kind: .temperature))
        }
        for d in TimerDetector.matches(step) where !result.contains(where: { $0.range.overlaps(d.range) }) {
            result.append(StepHighlight(range: d.range, kind: .duration(seconds: d.seconds)))
        }

        let (kw, lang) = recipeContext([step] + lines)
        // Keywords of each ingredient (only its name, without clarifications or units).
        let keys: [(index: Int, words: [String])] = lines.enumerated().compactMap { index, line in
            let words = keywords(line, kw)
            return words.isEmpty ? nil : (index, words)
        }

        var ingredientHits: [StepHighlight] = []
        // Runs of letters and digits, as TS `/[\p{L}\p{N}]+/gu`: an apostrophe splits words ("l’oignon" → "l", "oignon").
        for range in letterRuns(step) {
            guard !result.contains(where: { $0.range.overlaps(range) }) else { continue }
            let folded = TextNormalizer.fold(String(step[range]))
            guard folded.count >= 3, !kw.ignoredWords.contains(folded) else { continue }
            let stemmed = stem(folded, kw)
            let match = keys.first(where: { $0.words.contains(stemmed) })
                ?? lang.flatMap { lang in
                    keys.first { $0.words.contains { keywordMatches(folded, stemmed, $0, lang: lang) } }
                }
            if let match {
                ingredientHits.append(StepHighlight(range: range, kind: .ingredient(match.index)))
            }
        }

        // Joins "aceite de oliva" into a single fragment if the words belong to the same ingredient.
        var merged: [StepHighlight] = []
        for hit in ingredientHits {
            if let last = merged.last, last.kind == hit.kind, isJoinable(step[last.range.upperBound..<hit.range.lowerBound], kw) {
                merged[merged.count - 1].range = last.range.lowerBound..<hit.range.upperBound
            } else {
                merged.append(hit)
            }
        }
        result.append(contentsOf: merged)
        return result.sorted { $0.range.lowerBound < $1.range.lowerBound }
    }

    /// Ranges of the runs of letters and digits in a text (a character counts by its first scalar).
    static func letterRuns(_ text: String) -> [Range<String.Index>] {
        var out: [Range<String.Index>] = []
        var start: String.Index?
        var i = text.startIndex
        while i < text.endIndex {
            let isWord = text[i].unicodeScalars.first.map { scalar -> Bool in
                switch scalar.properties.generalCategory {
                case .uppercaseLetter, .lowercaseLetter, .titlecaseLetter, .modifierLetter, .otherLetter,
                     .decimalNumber, .letterNumber, .otherNumber: return true
                default: return false
                }
            } ?? false
            if isWord, start == nil { start = i }
            if !isWord, let s = start { out.append(s..<i); start = nil }
            i = text.index(after: i)
        }
        if let s = start { out.append(s..<text.endIndex) }
        return out
    }

    static func isJoinable(_ gap: Substring, _ kw: KeywordWords) -> Bool {
        let words = TextNormalizer.words(String(gap))
        let onlySpaces = gap.allSatisfy { $0 == " " || $0.isLetter }
        return onlySpaces && words.count <= 1 && words.allSatisfy { kw.stopwords.contains($0) }
    }
}

extension StepHighlighter {
    /// Approximate singular with the stem rules of the base languages and the recipe's (`Lexicons.keywordWords`):
    /// "tomates"/"tomate" → "tomat", "limones"/"limón" → "limon".
    static func stem(_ word: String, _ kw: KeywordWords = Lexicons.keywordWords(nil)) -> String {
        var w = word
        for rule in kw.stemRules where w.count >= rule.minLength && w.hasSuffix(rule.suffix) {
            w.removeLast(rule.suffix.count)
        }
        return w
    }

    /// Language context of a recipe text (step and ingredient lines): the keyword words of its guessed language
    /// (with the base languages', `Lexicons.keywordWords`) and, if that language's lexicon glues words (de, nl, eu…),
    /// the language whose compound/inflection rules apply (nil: exact word matches only).
    static func recipeContext(_ texts: [String]) -> (kw: KeywordWords, morph: String?) {
        let lang = Lexicons.guessLanguage(texts.flatMap(TextNormalizer.words))
        let morph = lang.flatMap { Lexicons.morphologyLanguages.contains($0) ? $0 : nil }
        return (Lexicons.keywordWords(lang), morph)
    }

    /// A step word (folded, and its stem) matches an ingredient keyword: equal stems, or one contains the other as a
    /// compound part / inflected form.
    static func keywordMatches(_ folded: String, _ stemmed: String, _ keyword: String, lang: String?) -> Bool {
        if stemmed == keyword { return true }
        guard let lang else { return false }
        return Lexicons.containsKeyword(folded, keyword, lang: lang) || Lexicons.containsKeyword(keyword, stemmed, lang: lang)
    }

    /// Keywords of an ingredient's **name**: without what's in parentheses, after a comma or after
    /// "para …" (clarifications like "(unos 32 cm de diámetro)" or ", para pincelar"), without units or stop words,
    /// with a recipe language's words (`Lexicons.keywordWords`).
    public static func keywords(_ line: String, _ kw: KeywordWords = Lexicons.keywordWords(nil)) -> [String] {
        let parsed = IngredientParser.parse(line)
        guard !parsed.isSection, !parsed.name.isEmpty else { return [] }
        var core = parsed.name.replacingOccurrences(of: "\\([^)]*\\)?", with: " ", options: .regularExpression)
        if let comma = core.firstIndex(where: { $0 == "," || $0 == ";" }) { core = String(core[..<comma]) }
        if let m = kw.clauseRegex.firstMatch(in: core, range: NSRange(core.startIndex..., in: core)),
           let clause = Range(m.range, in: core) {
            core = String(core[..<clause.lowerBound])
        }
        var seen = Set<String>()
        return TextNormalizer.words(core)
            .filter { $0.count >= 3 && !kw.ignoredWords.contains($0) && !$0.allSatisfy(\.isNumber) }
            .map { stem($0, kw) }
            .filter { seen.insert($0).inserted }
    }
}
