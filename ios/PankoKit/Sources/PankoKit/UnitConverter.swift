import Foundation

/// Unit system in which ingredients are shown.
public enum UnitSystem: String, CaseIterable, Identifiable, Sendable {
    case original, metric, imperial

    public var id: String { rawValue }

    public var title: String {
        switch self {
        case .original: String(localized: "Original", comment: "unidades tal como están en la receta")
        case .metric: String(localized: "Métrico")
        case .imperial: String(localized: "Imperial")
        }
    }
}

/// Metric ↔ imperial conversion of ingredient lines (see SPEC → Unit conversion), with the rules of
/// shared/data/units.json `conversions`.
public enum UnitConverter {
    /// Converts the line to the given system. Returns the line unchanged if there's nothing to convert.
    public static func convert(_ line: String, to system: UnitSystem, style: QuantityStyle = .fractions) -> String {
        guard system != .original else { return line }
        let parsed = IngredientParser.parse(line)
        guard !parsed.isSection, let quantity = parsed.quantity, let unit = parsed.unit,
              let converted = convert(quantity, max: parsed.quantityMax, unit: unit, to: system) else { return line }
        var text = format(converted.value, unit: converted.unit, style: style)
        if let maxValue = converted.max { text += "–" + format(maxValue, unit: converted.unit, style: style) }
        let display = ParsedIngredient.displayUnit(converted.unit, quantity: converted.max ?? converted.value) ?? converted.unit
        return [text, display, parsed.name].filter { !$0.isEmpty }.joined(separator: " ")
    }

    /// Metric equivalent of a line with cups, ounces or pounds ("2 tazas de harina" → "480 ml");
    /// nil if the line is already metric or has no convertible unit. Same as `showMetricEquivalent` on Android.
    public static func metricEquivalent(_ line: String) -> String? {
        let parsed = IngredientParser.parse(line)
        guard !parsed.isSection, let quantity = parsed.quantity, let unit = parsed.unit,
              let converted = convert(quantity, max: parsed.quantityMax, unit: unit, to: .metric) else { return nil }
        var text = format(converted.value, unit: converted.unit)
        if let max = converted.max { text += "–" + format(max, unit: converted.unit) }
        return text + " " + converted.unit
    }

    /// First candidate of units.json `conversions` that applies to `value` (in `unit`).
    static func candidate(for value: Double, unit: String, system: UnitSystem) -> UnitsData.ConversionCandidate? {
        guard let candidates = Lexicons.units.conversions[system.rawValue]?[unit] else { return nil }
        return candidates.first { c in
            let v = c.apply(value)
            return (c.min.map { v >= $0 } ?? true) && (c.below.map { v < $0 } ?? true)
        }
    }

    /// Converts a quantity (and the maximum of a range, with the same target unit) to another system; nil if it has
    /// no rule (already in that system, spoons, countables).
    public static func convert(_ value: Double, max: Double?, unit: String, to system: UnitSystem)
        -> (value: Double, max: Double?, unit: String)? {
        guard let c = candidate(for: value, unit: unit, system: system) else { return nil }
        return (c.apply(value), max.map(c.apply), c.unit)
    }

    static func format(_ value: Double, unit: String, style: QuantityStyle = .fractions) -> String {
        QuantityFormatter.format(value, unit: unit, style: style)
    }
}
