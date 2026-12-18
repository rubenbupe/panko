import Foundation

/// Meal plan sections (docs/ARCHITECTURE.md §4.5; vectors shared/vectors/meal-sections.json).
///
/// The space's sections are `mealSection` records. The five built-in sections (breakfast, lunch, dinner, dessert,
/// snack) have fixed ids and exist implicitly, with their default position and localized name, until someone edits
/// them; editing one writes its record. A plan entry's `meal` is a built-in key (also for a renamed built-in), the id
/// of a custom section, or nil. An entry whose section is missing or deleted shows under "no section".
public enum MealSections {
    public static let builtins = ["breakfast", "lunch", "dinner", "dessert", "snack"]

    /// Fixed id of a built-in section: uuidv5(NS, "meal-section:<key>").
    public static func builtinId(_ key: String) -> String {
        PankoIds.uuidv5(namespace: PankoIds.namespace, name: "meal-section:\(key)")
    }

    public static let builtinIds: [String: String] = Dictionary(uniqueKeysWithValues: builtins.map { ($0, builtinId($0)) })
    private static let builtinById: [String: String] = Dictionary(uniqueKeysWithValues: builtins.map { (builtinId($0), $0) })

    /// The built-in key of a section id, or nil.
    public static func builtinOf(id: String) -> String? { builtinById[id.lowercased()] }

    public static func isBuiltin(_ key: String?) -> Bool { key.map(builtins.contains) ?? false }

    /// A `mealSection` record as stored.
    public struct Record: Sendable, Equatable {
        public var id: String
        public var title: String?
        public var sortIndex: Int
        public var deleted: Bool
        public var createdAt: Int64
        public init(id: String, title: String?, sortIndex: Int, deleted: Bool, createdAt: Int64) {
            self.id = id; self.title = title; self.sortIndex = sortIndex; self.deleted = deleted; self.createdAt = createdAt
        }
    }

    /// A section as shown.
    public struct Section: Sendable, Equatable, Identifiable, Hashable {
        public var id: String
        /// What plan entries store in `meal`: the built-in key, or the id of a custom section.
        public var ref: String
        /// The built-in key, or nil for a custom section.
        public var builtin: String?
        /// The user's name; nil = the localized default name of the built-in.
        public var title: String?
        public var sortIndex: Int
        public var createdAt: Int64
        /// False while a built-in has no record (implicit, untouched).
        public var stored: Bool
    }

    /// The live sections in display order: the built-ins without a record (default position 0–4), plus every live
    /// record. A deleted built-in is gone; a custom section without a name is ignored. Order: `sortIndex`, then
    /// built-ins (in their default order) before custom ones, then `createdAt`, then id.
    public static func resolve(_ records: [Record]) -> [Section] {
        var out: [String: Section] = [:]
        for (i, key) in builtins.enumerated() {
            let id = builtinIds[key]!
            out[id] = Section(id: id, ref: key, builtin: key, title: nil, sortIndex: i, createdAt: 0, stored: false)
        }
        for r in records {
            let id = r.id.lowercased()
            let builtin = builtinOf(id: id)
            let trimmed = r.title?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
            let title = trimmed.isEmpty ? nil : trimmed
            if r.deleted {
                if builtin != nil { out[id] = nil }
                continue
            }
            if builtin == nil && title == nil { continue }
            out[id] = Section(id: id, ref: builtin ?? id, builtin: builtin, title: title, sortIndex: r.sortIndex,
                              createdAt: r.createdAt, stored: true)
        }
        func rank(_ s: Section) -> Int { s.builtin.flatMap(builtins.firstIndex(of:)) ?? builtins.count }
        return out.values.sorted { a, b in
            if a.sortIndex != b.sortIndex { return a.sortIndex < b.sortIndex }
            if rank(a) != rank(b) { return rank(a) < rank(b) }
            if a.createdAt != b.createdAt { return a.createdAt < b.createdAt }
            return a.id < b.id
        }
    }

    /// The section an entry's `meal` points to, or nil (no section, or a missing/deleted one).
    public static func section(of meal: String?, in sections: [Section]) -> Section? {
        guard let m = meal?.lowercased(), !m.isEmpty else { return nil }
        return sections.first { $0.ref == m || $0.id == m }
    }

    /// An entry's `meal` as shown: the ref of a live section, or nil.
    public static func effectiveMeal(_ meal: String?, in sections: [Section]) -> String? { section(of: meal, in: sections)?.ref }

    /// `sortIndex` for a new section: after every other one.
    public static func nextIndex(_ sections: [Section]) -> Int { (sections.map(\.sortIndex).max() ?? -1) + 1 }

    /// The order after moving sections (indices in `sections`, already in display order), as the sections whose
    /// `sortIndex` must be written (new positions are 0…n-1).
    public static func reordered(_ ordered: [Section]) -> [(section: Section, sortIndex: Int)] {
        ordered.enumerated().compactMap { i, s in s.sortIndex == i ? nil : (s, i) }
    }

    /// Moves the section at `from` to `to` and returns the sections whose `sortIndex` must be written.
    public static func reorder(_ sections: [Section], from: Int, to: Int) -> [(section: Section, sortIndex: Int)] {
        guard sections.indices.contains(from), sections.indices.contains(to) else { return [] }
        var list = sections
        let moved = list.remove(at: from)
        list.insert(moved, at: to)
        return reordered(list)
    }

    /// Whether `meal` is a valid plan entry reference: a built-in key or a lowercase UUID.
    public static func isValidRef(_ meal: String) -> Bool {
        builtins.contains(meal)
            || meal.range(of: #"^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$"#, options: .regularExpression) != nil
    }
}
