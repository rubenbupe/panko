import Foundation

public enum ISODuration {
    /// `PT1H30M` → 90. Returns 0 if it can't be parsed.
    public static func minutes(_ iso: String?) -> Int {
        guard let iso = iso?.trimmingCharacters(in: .whitespaces).uppercased(), iso.hasPrefix("P") else { return 0 }
        let pattern = #"^P(?:(\d+)W)?(?:(\d+)D)?(?:T(?:(\d+(?:\.\d+)?)H)?(?:(\d+(?:\.\d+)?)M)?(?:(\d+(?:\.\d+)?)S)?)?$"#
        guard let regex = try? NSRegularExpression(pattern: pattern),
              let m = regex.firstMatch(in: iso, range: NSRange(iso.startIndex..., in: iso)) else { return 0 }
        func group(_ i: Int) -> Double {
            guard let r = Range(m.range(at: i), in: iso) else { return 0 }
            return Double(iso[r]) ?? 0
        }
        let total = group(1) * 7 * 24 * 60 + group(2) * 24 * 60 + group(3) * 60 + group(4) + group(5) / 60
        // Absurd durations from a website ("P99999999999D") must not break `Int(...)`: capped at one year.
        return Int(min(total, 366 * 24 * 60).rounded(.down))
    }
}

public enum TimerDetector {
    /// Number, optional range ("1-2", "1 a 2", "1 to 2") and a word; the word must be a step duration (checked after).
    static let regex = try! NSRegularExpression(
        pattern: #"(\d+(?:[.,]\d+)?)(?:\s*(?:-|–|"# + Lexicons.alternation(Lexicons.merged.rangeWords)
            + #")\s*(\d+(?:[.,]\d+)?))?\s*(\p{L}+)(?![\p{L}\p{N}_])"#,
        options: [.caseInsensitive]
    )

    /// Folded duration word or step symbol → seconds, for the units detected in steps (units.json `inSteps`).
    static let stepDurationSeconds: [String: Double] = {
        var result: [String: Double] = [:]
        for (word, unit) in Lexicons.merged.durationWords {
            if let info = Lexicons.units.durations[unit.rawValue], info.inSteps { result[word] = info.seconds }
        }
        for info in Lexicons.units.durations.values where info.inSteps {
            for s in info.stepSymbols { result[s.lowercased()] = info.seconds }
        }
        return result
    }()

    /// Seconds of each timer mentioned in a step's text.
    public static func detect(_ step: String) -> [Int] {
        let ns = step as NSString
        return regex.matches(in: step, range: NSRange(location: 0, length: ns.length)).compactMap { seconds($0, ns) }
    }

    static func seconds(_ m: NSTextCheckingResult, _ ns: NSString) -> Int? {
        let first = ns.substring(with: m.range(at: 1))
        let second = m.range(at: 2).location != NSNotFound ? ns.substring(with: m.range(at: 2)) : nil
        let word = TextNormalizer.fold(ns.substring(with: m.range(at: 3)))
        guard let multiplier = stepDurationSeconds[word],
              let value = Double((second ?? first).replacingOccurrences(of: ",", with: ".")) else { return nil }
        // Up to 7 days (marinades, fermentation); absurd numbers aren't timers (and don't break `Int`).
        let total = value * multiplier
        guard total.isFinite, total <= 7 * 24 * 3600 else { return nil }
        let seconds = Int(total)
        return seconds > 0 ? seconds : nil
    }

    public static func label(seconds: Int) -> String {
        let h = seconds / 3600, m = (seconds % 3600) / 60, s = seconds % 60
        if h > 0 { return m > 0 ? "\(h) h \(m) min" : "\(h) h" }
        if m > 0 { return s > 0 ? "\(m) min \(s) s" : "\(m) min" }
        return "\(s) s"
    }

    public static func clock(seconds: Int) -> String {
        let h = seconds / 3600, m = (seconds % 3600) / 60, s = seconds % 60
        return h > 0 ? String(format: "%d:%02d:%02d", h, m, s) : String(format: "%d:%02d", m, s)
    }
}

public enum TextNormalizer {
    /// Lowercased and without accents.
    public static func fold(_ s: String) -> String {
        s.folding(options: [.caseInsensitive, .diacriticInsensitive], locale: Locale(identifier: "es_ES")).lowercased()
    }

    /// Lowercase, without diacritics (NFD without marks) and with whitespace collapsed, like the lexicon words.
    public static func foldWord(_ s: String) -> String {
        let scalars = s.decomposedStringWithCanonicalMapping.unicodeScalars.filter {
            $0.properties.generalCategory != .nonspacingMark && $0.properties.generalCategory != .enclosingMark
                && $0.properties.generalCategory != .spacingMark
        }
        return String(String.UnicodeScalarView(scalars)).lowercased()
            .split(whereSeparator: \.isWhitespace).joined(separator: " ")
    }

    /// Words like `words()` in core (NFD without marks, lowercase, split on anything but letters and digits); unlike
    /// `fold`, "ß" stays "ß" as in the lexicons and aisle terms.
    public static func words(_ s: String) -> [String] {
        foldWord(s).split { !$0.isLetter && !$0.isNumber }.map(String.init)
    }
}

/// Finds which ingredients a step mentions (for cook mode).
public enum StepIngredientMatcher {
    public static func ingredients(in step: String, from lines: [String]) -> [String] {
        indices(in: step, from: lines).map { lines[$0] }
    }

    /// Indices (in `lines`) of the ingredients mentioned in the step. Section headers never match.
    public static func indices(in step: String, from lines: [String]) -> [Int] {
        // Same criterion as step highlighting: ingredient name and singular/plural, without prefixes.
        let (kw, lang) = StepHighlighter.recipeContext([step] + lines)
        let stepWords = TextNormalizer.words(step).map { (folded: $0, stemmed: StepHighlighter.stem($0, kw)) }
        let exact = Set(stepWords.map(\.stemmed))
        // Words a compound / inflection may contain (languages that glue words: de, nl, eu).
        let candidates = lang == nil ? [] : stepWords.filter {
            $0.folded.count >= 3 && !kw.ignoredWords.contains($0.folded)
        }
        return lines.indices.filter { index in
            let keys = StepHighlighter.keywords(lines[index], kw)
            if keys.contains(where: { exact.contains($0) }) { return true }
            guard let lang else { return false }
            return keys.contains { k in
                candidates.contains { StepHighlighter.keywordMatches($0.folded, $0.stemmed, k, lang: lang) }
            }
        }
    }
}
