import Foundation

/// How non-metric quantities are written: fractions ("1½") or decimals ("1,5").
public enum QuantityStyle: String, CaseIterable, Identifiable, Sendable {
    case fractions, decimals
    public var id: String { rawValue }
    public var title: String {
        switch self {
        case .fractions: String(localized: "Fracciones")
        case .decimals: String(localized: "Decimales")
        }
    }
}

public enum QuantityFormatter {
    private static let fractionGlyphs: [(Double, String)] = [
        (0, ""), (0.25, "¼"), (1.0 / 3, "⅓"), (0.5, "½"), (2.0 / 3, "⅔"), (0.75, "¾"), (1, ""),
    ]

    /// Formats a quantity according to the canonical unit (see SPEC.md "Scaling and formatting"): units with a
    /// decimal `format` in shared/data/units.json (g, ml, kg, l) as decimals, the rest as fractions or two decimals by
    /// style. Decimal separator of `locale` (default: the display locale).
    public static func format(_ value: Double, unit: String?, style: QuantityStyle = .fractions, locale: String? = nil) -> String {
        // Absurd values (20-digit number, extreme scaling) must not break `Int(...)`.
        guard value.isFinite else { return "" }
        guard abs(value) < 1e12 else { return String(format: "%.0f", value) }
        if let unit, let format = Lexicons.units.units[unit]?.format {
            if let wholeFrom = format.wholeFrom, value >= wholeFrom { return String(Int(value.rounded())) }
            return decimal(value, maxFractionDigits: format.maxFractionDigits, locale: locale)
        }
        return style == .decimals ? decimal(value, maxFractionDigits: 2, locale: locale) : pretty(value, locale: locale)
    }

    static func pretty(_ value: Double, locale: String? = nil) -> String {
        let whole = value.rounded(.down)
        let frac = value - whole
        let best = fractionGlyphs.min { abs($0.0 - frac) < abs($1.0 - frac) }!
        guard abs(best.0 - frac) < 0.05 else { return decimal(value, maxFractionDigits: 2, locale: locale) }
        let wholeInt = Int(whole) + (best.0 == 1 ? 1 : 0)
        if best.1.isEmpty { return String(wholeInt) }
        return wholeInt == 0 ? best.1 : "\(wholeInt)\(best.1)"
    }

    /// Nearest nice fraction with no tolerance (4.17 → "4¼"). If it would round to 0, uses decimals.
    static func nearestFraction(_ value: Double) -> String {
        let whole = value.rounded(.down)
        let frac = value - whole
        let best = fractionGlyphs.min { abs($0.0 - frac) < abs($1.0 - frac) }!
        let wholeInt = Int(whole) + (best.0 == 1 ? 1 : 0)
        if wholeInt == 0 && best.1.isEmpty { return decimal(value, maxFractionDigits: 2) }
        if best.1.isEmpty { return String(wholeInt) }
        return wholeInt == 0 ? best.1 : "\(wholeInt)\(best.1)"
    }

    /// Decimal with the locale's separator (default: the display locale), no grouping and no trailing zeros.
    static func decimal(_ value: Double, maxFractionDigits: Int, locale: String? = nil) -> String {
        let factor = pow(10.0, Double(maxFractionDigits))
        let rounded = (value * factor).rounded() / factor
        var s = String(format: "%.\(maxFractionDigits)f", rounded)
        if s.contains(".") {
            while s.hasSuffix("0") { s.removeLast() }
            if s.hasSuffix(".") { s.removeLast() }
        }
        if s == "-0" { s = "0" }
        let separator = locale.map(Lexicons.decimalSeparator) ?? PankoLanguage.decimalSeparator
        return s.replacingOccurrences(of: ".", with: separator)
    }
}

public enum Scaling {
    /// Returns the line with the quantity multiplied by `factor`, keeping the rest of the text.
    /// With `style: .decimals` and no scaling, only quantities written as fractions ("1/2", "1½") are rewritten.
    public static func scaled(_ line: String, factor: Double, style: QuantityStyle = .fractions) -> String {
        let parsed = IngredientParser.parse(line)
        guard !parsed.isSection, let q = parsed.quantity, let range = parsed.quantityRange else {
            return parsed.original
        }
        if factor == 1 {
            let written = parsed.original[range]
            let isFraction = written.contains("/") || written.contains { "¼½¾⅓⅔⅛⅜⅝⅞⅕⅖⅗⅘⅙⅚".contains($0) }
            guard style == .decimals, isFraction else { return parsed.original }
        }
        var text = QuantityFormatter.format(q * factor, unit: parsed.unit, style: style)
        if let max = parsed.quantityMax {
            text += "–" + QuantityFormatter.format(max * factor, unit: parsed.unit, style: style)
        }
        var result = parsed.original
        result.replaceSubrange(range, with: text)
        return result
    }

    public static func factor(original: Int, selected: Int) -> Double {
        guard original > 0, selected > 0 else { return 1 }
        return Double(selected) / Double(original)
    }
}
