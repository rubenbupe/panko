import Foundation
import SwiftData
import PankoKit

/// A plan section as shown (docs/ARCHITECTURE.md §4.5): one of the space's live sections, in order.
struct PlanSection: Identifiable, Hashable {
    let section: MealSections.Section

    var id: String { section.id }
    /// What plan entries store in `meal`: the built-in key, or the id of a custom section.
    var ref: String { section.ref }
    var builtin: Meal? { section.builtin.flatMap(Meal.init(rawValue:)) }
    /// The user's name, or the built-in's localized default name.
    var name: String { section.title ?? builtin?.planDisplayName ?? "" }
    var symbol: String { builtin?.symbol ?? "fork.knife.circle" }
}

/// The space's meal sections: resolving, and the shared edits (rename, add, delete, reorder).
enum PlanSections {
    /// Every `mealSection` record of the active space, deleted ones included (a deleted built-in hides it).
    static let descriptor = FetchDescriptor<MealSection>(predicate: #Predicate { !$0.offSpace })

    static func resolve(_ records: [MealSection]) -> [PlanSection] {
        MealSections.resolve(records.filter { !$0.offSpace }.map {
            MealSections.Record(id: RecordCoding.id($0.id), title: $0.title, sortIndex: $0.sortIndex,
                                deleted: $0.trashed, createdAt: RecordCoding.ms($0.createdAt))
        }).map(PlanSection.init)
    }

    static func current(in context: ModelContext) -> [PlanSection] {
        resolve((try? context.fetch(descriptor)) ?? [])
    }

    /// The section an entry's `meal` shows under, or nil (no section, or a missing/deleted one).
    static func section(of meal: String?, in sections: [PlanSection]) -> PlanSection? {
        MealSections.section(of: meal, in: sections.map(\.section)).map(PlanSection.init)
    }

    /// An entry's `meal` as shown: the ref of a live section, or nil.
    static func effective(_ meal: String?, in sections: [PlanSection]) -> String? {
        MealSections.effectiveMeal(meal, in: sections.map(\.section))
    }

    /// Name of the section an entry is in (nil = no section).
    static func name(of meal: String?, in sections: [PlanSection]) -> String? { section(of: meal, in: sections)?.name }

    // MARK: Edits

    private static let maxTitle = 60

    /// The section's record (created with its current values the first time a built-in is edited).
    private static func record(_ s: PlanSection, in context: ModelContext) -> MealSection {
        let uuid = UUID(uuidString: s.id)!
        if let existing = try? context.fetch(FetchDescriptor<MealSection>(predicate: #Predicate { $0.id == uuid && !$0.offSpace })).first {
            return existing
        }
        let r = MealSection(id: uuid, title: s.section.title, sortIndex: s.section.sortIndex)
        r.createdAt = Date()
        context.insert(r)
        return r
    }

    static func add(_ title: String, in context: ModelContext) {
        let name = String(title.trimmingCharacters(in: .whitespacesAndNewlines).prefix(maxTitle))
        guard !name.isEmpty else { return }
        let next = MealSections.nextIndex(current(in: context).map(\.section))
        context.insert(MealSection(id: UUID(), title: name, sortIndex: next))
        try? context.save()
    }

    /// Renames a section. On a built-in, an empty name or its default name means the localized default (nil), so it
    /// keeps following the language; a custom section always keeps a name.
    static func rename(_ s: PlanSection, to title: String, in context: ModelContext) {
        let name = String(title.trimmingCharacters(in: .whitespacesAndNewlines).prefix(maxTitle))
        if name.isEmpty && s.builtin == nil { return }
        let next: String? = name.isEmpty || name == s.builtin?.planDisplayName ? nil : name
        if next == s.section.title && s.section.stored { return }
        let r = record(s, in: context)
        r.title = next
        r.touch()
        try? context.save()
    }

    /// Deletes a section for the whole space; its entries move to no section (they stay in the plan).
    static func delete(_ s: PlanSection, in context: ModelContext) {
        let r = record(s, in: context)
        r.softDelete()
        let entries = (try? context.fetch(FetchDescriptor<MealPlanEntry>(predicate: #Predicate { !$0.trashed && !$0.offSpace }))) ?? []
        for e in entries where MealSections.section(of: e.meal, in: [s.section]) != nil {
            e.meal = nil
            e.touch()
        }
        try? context.save()
    }

    /// Writes the order of `ordered` (the full list after a move): only the positions that changed.
    static func saveOrder(_ ordered: [PlanSection], in context: ModelContext) {
        let moves = MealSections.reordered(ordered.map(\.section))
        guard !moves.isEmpty else { return }
        let byId = Dictionary(uniqueKeysWithValues: ordered.map { ($0.id, $0) })
        for (section, index) in moves {
            guard let s = byId[section.id] else { continue }
            let r = record(s, in: context)
            r.sortIndex = index
            r.touch()
        }
        try? context.save()
    }
}
