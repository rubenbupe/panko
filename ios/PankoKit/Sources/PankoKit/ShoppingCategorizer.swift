import Foundation

public struct ShoppingCategory: Identifiable, Hashable, Sendable {
    public let id: String
    public let title: String
    public let symbol: String
}

public enum ShoppingCategorizer {
    public static let categories: [ShoppingCategory] = [
        .init(id: "produce", title: String(localized: "Frutas y verduras", comment: "pasillo de la compra"), symbol: "carrot"),
        .init(id: "meat", title: String(localized: "Carne y pescado", comment: "pasillo de la compra"), symbol: "fish"),
        .init(id: "dairy", title: String(localized: "Lácteos y huevos", comment: "pasillo de la compra"), symbol: "oval.portrait"),
        .init(id: "bakery", title: String(localized: "Panadería", comment: "pasillo de la compra"), symbol: "birthday.cake"),
        .init(id: "pantry", title: String(localized: "Despensa", comment: "pasillo de la compra"), symbol: "cabinet"),
        .init(id: "spices", title: String(localized: "Especias", comment: "pasillo de la compra"), symbol: "leaf"),
        .init(id: "frozen", title: String(localized: "Congelados", comment: "pasillo de la compra"), symbol: "snowflake"),
        .init(id: "drinks", title: String(localized: "Bebidas", comment: "pasillo de la compra"), symbol: "wineglass"),
        .init(id: "other", title: String(localized: "Otros", comment: "pasillo de la compra"), symbol: "basket"),
    ]

    public static func category(id: String) -> ShoppingCategory {
        categories.first { $0.id == id } ?? categories.last!
    }

    struct Term {
        let words: [String]
        let length: Int
        let category: String
    }

    /// One-word terms of a language that glues words (compounds, inflections), for matching inside a word.
    typealias MorphologyIndex = [(lang: String, terms: [String: String])]

    struct AisleIndex {
        /// Terms indexed by their first word.
        let regular: [String: [Term]]
        let forced: [String: [Term]]
        var regularParts: MorphologyIndex = []
        var forcedParts: MorphologyIndex = []
    }

    /// Aisle dictionary generated from the Open Food Facts ingredients taxonomy (shared/data/aisles.json, ODbL 1.0;
    /// regenerate with shared/aisles/build_aisles.py), every language merged. Terms are already normalized like
    /// `TextNormalizer.words`.
    static let dictionary: AisleIndex = {
        guard let root = (try? JSONSerialization.jsonObject(with: Data(AisleData.json.utf8))) as? [String: Any] else {
            assertionFailure("Invalid AisleData.json")
            return AisleIndex(regular: [:], forced: [:])
        }
        let languages = root["languages"] as? [String] ?? []
        /// Terms of every language merged by aisle (each language's terms are in root[key][lang]).
        func index(_ key: String) -> [String: [Term]] {
            let byLanguage = root[key] as? [String: [String: [String]]] ?? [:]
            var result: [String: [Term]] = [:]
            var seen = Set<String>()
            let ordered = languages.filter { byLanguage[$0] != nil } + byLanguage.keys.filter { !languages.contains($0) }.sorted()
            for language in ordered {
                for (category, terms) in byLanguage[language] ?? [:] {
                    for term in terms where seen.insert(category + "|" + term).inserted {
                        let words = term.split(separator: " ").map(String.init)
                        guard let first = words.first else { continue }
                        result[first, default: []].append(Term(words: words, length: term.count, category: category))
                    }
                }
            }
            return result
        }
        /// One-word terms of each morphology language (first aisle wins, in aisle order as in aisles.json).
        func parts(_ key: String) -> MorphologyIndex {
            let byLanguage = root[key] as? [String: [String: [String]]] ?? [:]
            let aisleOrder = categories.map(\.id)
            return Lexicons.morphologyLanguages.compactMap { lang in
                guard let byAisle = byLanguage[lang] else { return nil }
                var terms: [String: String] = [:]
                let aisles = aisleOrder.filter { byAisle[$0] != nil } + byAisle.keys.filter { !aisleOrder.contains($0) }.sorted()
                for aisle in aisles {
                    for t in byAisle[aisle] ?? [] where !t.contains(" ") && terms[t] == nil { terms[t] = aisle }
                }
                return (lang, terms)
            }
        }
        return AisleIndex(regular: index("aisles"), forced: index("forced"),
                          regularParts: parts("aisles"), forcedParts: parts("forced"))
    }()

    /// A word matches a term word as is or with a plural suffix of any lexicon ("tomates" → "tomate").
    static func wordMatches(_ word: String, _ term: String) -> Bool {
        word == term || Lexicons.merged.pluralSuffixes.contains { word == term + $0 }
    }

    /// Longest term that appears as whole words (each word may carry a plural -s/-es) or, for a language that glues
    /// words, as part of one word (Knoblauchzehen ⊃ knoblauch, tipularekin ⊃ tipula); ties go to the earliest.
    static func longestMatch(_ words: [String], in index: [String: [Term]], parts: MorphologyIndex = []) -> String? {
        var best: (category: String, length: Int)?
        for start in words.indices {
            let word = words[start]
            for (lang, terms) in parts {
                for part in Lexicons.keywordCandidates(word, lang: lang) {
                    if let category = terms[part], part.count > (best?.length ?? 0) { best = (category, part.count) }
                }
            }
            var keys: Set<String> = [word]
            for suffix in Lexicons.merged.pluralSuffixes where word.hasSuffix(suffix) {
                keys.insert(String(word.dropLast(suffix.count)))
            }
            for key in keys {
                for term in index[key] ?? [] where term.length > (best?.length ?? 0) && start + term.words.count <= words.count {
                    if term.words.indices.allSatisfy({ wordMatches(words[start + $0], term.words[$0]) }) {
                        best = (term.category, term.length)
                    }
                }
            }
        }
        return best?.category
    }

    /// Aisle of an item: a forced term wins; otherwise the longest dictionary term found; otherwise "other".
    public static func categorize(_ name: String) -> String {
        let words = TextNormalizer.words(name)
        return longestMatch(words, in: dictionary.forced, parts: dictionary.forcedParts)
            ?? longestMatch(words, in: dictionary.regular, parts: dictionary.regularParts) ?? "other"
    }

    /// Grouping key to merge equal items.
    public static func mergeKey(name: String) -> String {
        TextNormalizer.words(name).joined(separator: " ")
    }
}

/// Shopping list text to copy or share (see SPEC → Shopping text to copy).
public enum ShoppingText {
    public struct Item: Sendable {
        public var name: String
        public var quantity: Double?
        public var unit: String?
        public var category: String
        public var isChecked: Bool

        public init(name: String, quantity: Double?, unit: String?, category: String, isChecked: Bool) {
            self.name = name
            self.quantity = quantity
            self.unit = unit
            self.category = category
            self.isChecked = isChecked
        }
    }

    /// `"200 g harina"`, `"2 tazas leche"` or just `"sal"`.
    public static func line(name: String, quantity: Double?, unit: String?) -> String {
        guard let quantity else { return name }
        var parts = [QuantityFormatter.format(quantity, unit: unit)]
        if let display = ParsedIngredient.displayUnit(unit, quantity: quantity) { parts.append(display) }
        parts.append(name)
        return parts.joined(separator: " ")
    }

    /// Unchecked items grouped by aisle (in aisle order), with the title as header.
    public static func copyText(_ items: [Item]) -> String {
        let known = Set(ShoppingCategorizer.categories.map(\.id))
        return ShoppingCategorizer.categories.compactMap { category -> String? in
            let lines = items.filter {
                !$0.isChecked && ($0.category == category.id || (category.id == "other" && !known.contains($0.category)))
            }
                .map { line(name: $0.name, quantity: $0.quantity, unit: $0.unit) }
            guard !lines.isEmpty else { return nil }
            return ([category.title] + lines).joined(separator: "\n")
        }
        .joined(separator: "\n\n")
    }
}

/// A recipe a shopping item is for (AR §4.2 “Shopping items and their recipes”); `id` nil = a recipe that is not saved.
public struct ShoppingRecipeRef: Hashable, Sendable, Codable {
    public var id: String?
    public var title: String

    public init(id: String?, title: String) {
        self.id = id
        self.title = title
    }
}

/// The recipe list of a shopping item: reading (with the legacy `recipeId`/`recipeTitle` fallback), deduplicated
/// appends and the record value. Same rules as `@panko/core` (`shoppingItemRecipes`, `withShoppingRecipe`).
public enum ShoppingRecipes {
    /// `recipes` when it has any, else the legacy pair.
    public static func effective(_ recipes: [ShoppingRecipeRef], legacyID: String?, legacyTitle: String?) -> [ShoppingRecipeRef] {
        let list = recipes.filter { !$0.title.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty }
        if !list.isEmpty { return list }
        guard let t = legacyTitle?.trimmingCharacters(in: .whitespacesAndNewlines), !t.isEmpty else { return [] }
        return [ShoppingRecipeRef(id: legacyID, title: t)]
    }

    /// Same recipe: equal ids when both have one, else equal folded titles.
    public static func same(_ a: ShoppingRecipeRef, _ b: ShoppingRecipeRef) -> Bool {
        if let x = a.id, let y = b.id { return x.lowercased() == y.lowercased() }
        return ShoppingCategorizer.mergeKey(name: a.title) == ShoppingCategorizer.mergeKey(name: b.title)
    }

    /// `list` with `recipe` appended unless it's already there.
    public static func adding(_ recipe: ShoppingRecipeRef?, to list: [ShoppingRecipeRef]) -> [ShoppingRecipeRef] {
        guard let recipe else { return list }
        let title = recipe.title.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !title.isEmpty, !list.contains(where: { same($0, recipe) }) else { return list }
        return Array((list + [ShoppingRecipeRef(id: recipe.id?.lowercased(), title: String(title.prefix(300)))]).prefix(50))
    }

    /// Record value `[{id, title}]` (invalid entries dropped).
    public static func value(_ list: [ShoppingRecipeRef]) -> JSONValue {
        .array(list.compactMap { r in
            let title = r.title.trimmingCharacters(in: .whitespacesAndNewlines)
            guard !title.isEmpty else { return nil }
            let id = r.id?.lowercased()
            let valid = id.map { $0.range(of: "^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$", options: .regularExpression) != nil } ?? false
            return .object(["id": valid ? .string(id!) : .null, "title": .string(String(title.prefix(300)))])
        }.prefix(50).map { $0 })
    }

    /// The list from a record value (anything else → empty).
    public static func list(_ value: JSONValue?) -> [ShoppingRecipeRef] {
        (value?.array ?? []).compactMap { v in
            guard let t = v["title"]?.string, !t.isEmpty else { return nil }
            return ShoppingRecipeRef(id: v["id"]?.string, title: t)
        }
    }
}
