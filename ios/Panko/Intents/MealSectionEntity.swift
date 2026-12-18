import AppIntents
import SwiftData
import PankoKit

/// A meal plan section for Shortcuts and Siri: one of the active space's live sections (built-in or custom).
///
/// The id is the section's `ref`, what plan entries store in `meal`: the built-in key ("dinner", also for a renamed
/// built-in) or the id of a custom section. So shortcuts saved with a built-in keep working across spaces.
struct MealSectionEntity: AppEntity {
    static var typeDisplayRepresentation = TypeDisplayRepresentation(name: "Comida del día")
    static var defaultQuery = MealSectionQuery()

    var id: String
    var name: String
    var symbol: String

    init(_ section: PlanSection) {
        id = section.ref
        name = section.name
        symbol = section.symbol
    }

    var displayRepresentation: DisplayRepresentation {
        DisplayRepresentation(title: "\(name)", image: .init(systemName: symbol))
    }

    /// The live sections as entities, in display order.
    static func all(in sections: [PlanSection]) -> [MealSectionEntity] { sections.map(MealSectionEntity.init) }

    /// The entities for `ids` (refs or section ids, any case), skipping the ones that aren't live.
    static func resolve(_ ids: [String], in sections: [PlanSection]) -> [MealSectionEntity] {
        ids.compactMap { PlanSections.section(of: $0, in: sections).map(MealSectionEntity.init) }
    }

    /// The sections whose name contains `text`.
    static func matching(_ text: String, in sections: [PlanSection]) -> [MealSectionEntity] {
        all(in: sections).filter { $0.name.localizedStandardContains(text) }
    }
}

struct MealSectionQuery: EntityStringQuery {
    @MainActor private var sections: [PlanSection] { PlanSections.current(in: RecipeStore.context) }

    @MainActor func entities(for identifiers: [String]) async throws -> [MealSectionEntity] {
        MealSectionEntity.resolve(identifiers, in: sections)
    }
    @MainActor func entities(matching string: String) async throws -> [MealSectionEntity] {
        MealSectionEntity.matching(string, in: sections)
    }
    @MainActor func suggestedEntities() async throws -> [MealSectionEntity] {
        MealSectionEntity.all(in: sections)
    }
}
