import Foundation
import SwiftData
import PankoKit

/// Recipe actions shared by the library, the detail view and context menus.
enum RecipeActions {
    /// Duplicates the recipe (new id, "(copy)") with its photos, folders and tags.
    @discardableResult
    static func duplicate(_ r: Recipe, in context: ModelContext) -> Recipe {
        // The copy's name is in the UI language.
        let copy = Recipe(title: String(localized: "\(r.title) (copia)", comment: "título de una receta duplicada"))
        copy.summary = r.summary
        copy.sourceURL = r.sourceURL
        copy.sourceName = r.sourceName
        copy.imageData = r.imageData
        copy.imageHash = r.imageHash
        copy.servings = r.servings
        copy.prepMinutes = r.prepMinutes
        copy.cookMinutes = r.cookMinutes
        copy.ingredientsText = r.ingredientsText
        copy.stepsText = r.stepsText
        copy.notes = r.notes
        copy.nutrition = r.nutrition
        copy.rating = r.rating
        copy.isFavorite = r.isFavorite
        copy.collectionIDs = r.collectionIDs
        copy.tagIDs = r.tagIDs
        copy.extraImageHashes = r.extraImageHashes
        context.insert(copy)
        try? context.save()
        return copy
    }

    static func delete(_ recipes: [Recipe], in context: ModelContext) {
        for r in recipes { r.softDelete() }
        try? context.save()
    }

    /// Marks the recipe as viewed (local only: doesn't touch `updatedAt` or `dirty`).
    static func markViewed(_ r: Recipe, in context: ModelContext) {
        r.lastViewedAt = Date()
        try? context.save()
    }

    /// Adds folders and tags (without removing existing ones) to several recipes.
    static func add(collections: Set<UUID>, tags: Set<UUID>, to recipes: [Recipe], in context: ModelContext) {
        for r in recipes {
            let newCollections = collections.subtracting(r.collectionIDs)
            let newTags = tags.subtracting(r.tagIDs)
            guard !newCollections.isEmpty || !newTags.isEmpty else { continue }
            r.collectionIDs += newCollections.sorted { $0.uuidString < $1.uuidString }
            r.tagIDs += newTags.sorted { $0.uuidString < $1.uuidString }
            r.touch()
        }
        try? context.save()
    }

    /// Deletes the folder; recipes are kept (they only lose membership).
    static func deleteCollection(_ c: RecipeCollection, in context: ModelContext) {
        let id = c.id
        let all = (try? context.fetch(FetchDescriptor<Recipe>())) ?? []
        for r in all where r.collectionIDs.contains(id) {
            r.collectionIDs.removeAll { $0 == id }
            r.touch()
        }
        c.softDelete()
        try? context.save()
    }

    static func deleteTag(_ t: Tag, in context: ModelContext) {
        let id = t.id
        let all = (try? context.fetch(FetchDescriptor<Recipe>())) ?? []
        for r in all where r.tagIDs.contains(id) {
            r.tagIDs.removeAll { $0 == id }
            r.touch()
        }
        t.softDelete()
        try? context.save()
    }

    // MARK: - Share text

    static func plainText(_ r: Recipe, factor: Double = 1, units: UnitSystem = .original) -> String {
        var parts = [r.title]
        if !r.summary.isEmpty { parts.append(r.summary) }
        var meta: [String] = []
        let servings = scaledServings(r, factor: factor)
        if servings > 0 { meta.append("\(String(localized: "Raciones:")) \(servings)") }
        if r.prepMinutes > 0 { meta.append("\(String(localized: "Preparación:", comment: "tiempo de preparación")) \(Format.minutes(r.prepMinutes))") }
        if r.cookMinutes > 0 { meta.append("\(String(localized: "Cocción:", comment: "tiempo de cocción")) \(Format.minutes(r.cookMinutes))") }
        if !meta.isEmpty { parts.append(meta.joined(separator: " · ")) }
        if let url = r.sourceURL { parts.append(url) }
        if !r.ingredientLines.isEmpty {
            parts.append("\n\(String(localized: "Ingredientes")):\n" + r.ingredientLines.map { line in
                IngredientParser.isSection(line) ? "\n\(IngredientParser.sectionTitle(line)):" : "• " + displayLine(line, factor: factor, units: units, format: exportFormat)
            }.joined(separator: "\n"))
        }
        if !r.stepLines.isEmpty {
            parts.append("\n\(String(localized: "Pasos")):\n" + StepItem.items(r.stepLines).map { item in
                item.number.map { "\($0). \(item.text)" } ?? "\n\(item.text):"
            }.joined(separator: "\n"))
        }
        if !r.notes.isEmpty { parts.append("\n\(String(localized: "Notas")):\n" + r.notes) }
        if !r.nutrition.isEmpty { parts.append("\n\(String(localized: "Información nutricional")):\n" + r.nutrition) }
        return parts.joined(separator: "\n")
    }

    static func markdown(_ r: Recipe, factor: Double = 1, units: UnitSystem = .original) -> String {
        var parts = ["# \(r.title)"]
        if !r.summary.isEmpty { parts.append(r.summary) }
        var meta: [String] = []
        let servings = scaledServings(r, factor: factor)
        if servings > 0 { meta.append("**\(String(localized: "Raciones:"))** \(servings)") }
        if r.prepMinutes > 0 { meta.append("**\(String(localized: "Preparación:", comment: "tiempo de preparación"))** \(Format.minutes(r.prepMinutes))") }
        if r.cookMinutes > 0 { meta.append("**\(String(localized: "Cocción:", comment: "tiempo de cocción"))** \(Format.minutes(r.cookMinutes))") }
        if !meta.isEmpty { parts.append(meta.joined(separator: " · ")) }
        if let url = r.sourceURL { parts.append("[\(r.sourceName ?? url)](\(url))") }
        if !r.ingredientLines.isEmpty {
            parts.append("## \(String(localized: "Ingredientes"))\n\n" + r.ingredientLines.map { line in
                IngredientParser.isSection(line) ? "\n### \(IngredientParser.sectionTitle(line))\n" : "- " + displayLine(line, factor: factor, units: units, format: exportFormat)
            }.joined(separator: "\n"))
        }
        if !r.stepLines.isEmpty {
            parts.append("## \(String(localized: "Pasos"))\n\n" + StepItem.items(r.stepLines).map { item in
                item.number.map { "\($0). \(item.text)" } ?? "\n### \(item.text)\n"
            }.joined(separator: "\n"))
        }
        if !r.notes.isEmpty { parts.append("## \(String(localized: "Notas"))\n\n" + r.notes) }
        if !r.nutrition.isEmpty { parts.append("## \(String(localized: "Información nutricional"))\n\n" + r.nutritionLines.map { "- \($0)" }.joined(separator: "\n")) }
        return parts.joined(separator: "\n\n")
    }

    static func ingredientsText(_ r: Recipe, factor: Double, units: UnitSystem) -> String {
        r.ingredientLines.map { line in
            IngredientParser.isSection(line) ? IngredientParser.sectionTitle(line) + ":" : displayLine(line, factor: factor, units: units, format: exportFormat)
        }.joined(separator: "\n")
    }

    /// Format for sharing/copying: the one from Settings, but without the metric equivalent (it's only a visual aid).
    static var exportFormat: IngredientFormat {
        var f = IngredientFormatStore.shared.format
        f.metricEquivalent = false
        return f
    }

    /// Scaled and converted line (what the recipe page shows), with the Settings → Recipes format:
    /// fractions or decimals, without parenthetical notes if hidden and with the metric equivalent in gray
    /// ("2 tazas de harina (480 ml)") with "Original" units.
    static func displayLine(_ line: String, factor: Double, units: UnitSystem,
                            format: IngredientFormat = IngredientFormatStore.shared.format) -> String {
        let scaled = Scaling.scaled(line, factor: factor, style: format.style)
        var text = UnitConverter.convert(scaled, to: units, style: format.style)
        if !format.showNotes { text = IngredientFormat.removingNotes(text) }
        if format.metricEquivalent, units == .original, let metric = UnitConverter.metricEquivalent(scaled) {
            text += " (\(metric))"
        }
        return text
    }

    /// Tabular view subtitle: "× 2 · Metric" (nil if there's no scaling or conversion).
    static func tabularSubtitle(factor: Double, units: UnitSystem) -> String? {
        var parts: [String] = []
        if factor != 1 { parts.append("× " + QuantityFormatter.format(factor, unit: nil)) }
        if units != .original { parts.append(units.title) }
        return parts.isEmpty ? nil : parts.joined(separator: " · ")
    }

    static func scaledServings(_ r: Recipe, factor: Double) -> Int {
        guard r.servings > 0 else { return 0 }
        let value = (Double(r.servings) * factor).rounded()
        guard value.isFinite else { return r.servings }
        return Int(min(max(value, 1), 100_000))
    }
}

/// Numbered step or section header (number == nil).
struct StepItem {
    let text: String
    let number: Int?

    static func items(_ lines: [String]) -> [StepItem] {
        var n = 0
        return lines.map { line in
            if IngredientParser.isSection(line) { return StepItem(text: IngredientParser.sectionTitle(line), number: nil) }
            n += 1
            return StepItem(text: line, number: n)
        }
    }
}
