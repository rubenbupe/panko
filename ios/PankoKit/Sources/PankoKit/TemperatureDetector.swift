import Foundation

public struct DetectedTemperature: Equatable, Sendable {
    public var value: Double
    /// `C` or `F`.
    public var unit: String
    /// Exact text found ("180 ºC").
    public var match: String
    public var range: Range<String.Index>
}

/// Detects temperatures in a step's text (see SPEC → Temperatures).
public enum TemperatureDetector {
    // 180 ºC · 200°C · 350 °F · 425 F (whole word) · 220 grados (a temperature word of a lexicon = °C)
    private static let regex = try! NSRegularExpression(
        pattern: #"(?<![\d.,])(\d+(?:[.,]\d+)?)\s?(?:[º°]\s?([CFcf])(?![\p{L}\p{N}_])|([CF])(?![\p{L}\p{N}_])|(\p{L}+)(?![\p{L}\p{N}_]))"#,
        options: []
    )

    public static func detect(_ text: String) -> [DetectedTemperature] {
        let ns = text as NSString
        let words = Lexicons.merged.temperatureWords
        return regex.matches(in: text, range: NSRange(location: 0, length: ns.length)).compactMap { m in
            if m.range(at: 4).location != NSNotFound, !words.contains(TextNormalizer.fold(ns.substring(with: m.range(at: 4)))) {
                return nil
            }
            guard let range = Range(m.range, in: text),
                  let value = Double(ns.substring(with: m.range(at: 1)).replacingOccurrences(of: ",", with: ".")) else { return nil }
            var unit = "C"
            for group in [2, 3] where m.range(at: group).location != NSNotFound {
                unit = ns.substring(with: m.range(at: group)).uppercased()
            }
            return DetectedTemperature(value: value, unit: unit, match: String(text[range]), range: range)
        }
    }
}

public struct DetectedDuration: Equatable, Sendable {
    public var seconds: Int
    public var range: Range<String.Index>
}

public extension TimerDetector {
    /// Like `detect`, but with the text range of each duration (to highlight it).
    static func matches(_ step: String) -> [DetectedDuration] {
        let ns = step as NSString
        return regex.matches(in: step, range: NSRange(location: 0, length: ns.length)).compactMap { m in
            guard let range = Range(m.range, in: step), let seconds = seconds(m, ns) else { return nil }
            return DetectedDuration(seconds: seconds, range: range)
        }
    }
}
