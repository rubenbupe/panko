import AppIntents
import SwiftData
import CoreSpotlight
import UIKit
import PankoKit

/// Recipe for Siri, Shortcuts and Spotlight.
struct RecipeEntity: AppEntity {
    static var typeDisplayRepresentation = TypeDisplayRepresentation(name: "Receta", numericFormat: "\(placeholder: .int) recetas")
    static var defaultQuery = RecipeQuery()

    var id: UUID

    @Property(title: "Nombre")
    var name: String

    @Property(title: "Raciones")
    var servings: Int

    @Property(title: "Minutos de preparación")
    var prepMinutes: Int

    @Property(title: "Minutos de cocción")
    var cookMinutes: Int

    @Property(title: "Ingredientes")
    var ingredients: [String]

    @Property(title: "Pasos")
    var steps: [String]

    @Property(title: "Notas")
    var notes: String

    @Property(title: "Enlace")
    var sourceURL: URL?

    var detail: String?
    var thumbnail: Data?

    init(recipe: Recipe) {
        self.init(recipe: recipe, thumbnail: recipe.imageData.flatMap { RecipeEntity.smallImage($0) })
    }

    /// `thumbnail`: `smallImage` of the cover, already made (Spotlight makes them off the main thread).
    init(recipe: Recipe, thumbnail: Data?) {
        id = recipe.id
        detail = SpotlightIndexer.detail(recipe)
        self.thumbnail = thumbnail
        name = recipe.title
        servings = recipe.servings
        prepMinutes = recipe.prepMinutes
        cookMinutes = recipe.cookMinutes
        ingredients = recipe.ingredientLines.filter { !IngredientParser.isSection($0) }
        steps = recipe.numberedSteps
        notes = recipe.notes
        sourceURL = recipe.sourceURL.flatMap(URL.init(string:))
    }

    var displayRepresentation: DisplayRepresentation {
        DisplayRepresentation(
            title: "\(name)",
            subtitle: detail.map { "\($0)" },
            image: thumbnail.map { .init(data: $0) } ?? .init(systemName: "fork.knife")
        )
    }

    static func smallImage(_ data: Data) -> Data? {
        guard let image = UIImage(data: data) else { return nil }
        let side: CGFloat = 120
        let scale = max(side / image.size.width, side / image.size.height)
        let size = CGSize(width: image.size.width * scale, height: image.size.height * scale)
        let format = UIGraphicsImageRendererFormat()
        format.scale = 1
        return UIGraphicsImageRenderer(size: CGSize(width: side, height: side), format: format).image { _ in
            image.draw(in: CGRect(x: (side - size.width) / 2, y: (side - size.height) / 2, width: size.width, height: size.height))
        }.jpegData(compressionQuality: 0.7)
    }
}

@available(iOS 18.0, *)
extension RecipeEntity: IndexedEntity {}

/// Recipe search by name or ingredient.
struct RecipeQuery: EntityStringQuery {
    @MainActor
    func entities(for identifiers: [RecipeEntity.ID]) async throws -> [RecipeEntity] {
        let ids = Set(identifiers)
        return RecipeStore.all().filter { ids.contains($0.id) }.map(RecipeEntity.init)
    }

    @MainActor
    func entities(matching string: String) async throws -> [RecipeEntity] {
        RecipeTextSearch.filter(RecipeStore.all(), query: string).prefix(30).map(RecipeEntity.init)
    }

    @MainActor
    func suggestedEntities() async throws -> [RecipeEntity] {
        // Recently viewed first; then by name.
        RecipeStore.all()
            .sorted { ($0.lastViewedAt ?? .distantPast, $1.title) > ($1.lastViewedAt ?? .distantPast, $0.title) }
            .prefix(30)
            .map(RecipeEntity.init)
    }
}

/// SwiftData access from intents (always on the main thread, with the shared container).
@MainActor
enum RecipeStore {
    static var context: ModelContext { PankoStore.context }

    static func all() -> [Recipe] {
        (try? context.fetch(FetchDescriptor<Recipe>(predicate: #Predicate { !$0.trashed && !$0.offSpace }, sortBy: [SortDescriptor(\.title)]))) ?? []
    }

    static func recipe(_ id: UUID) -> Recipe? {
        try? context.fetch(FetchDescriptor<Recipe>(predicate: #Predicate { $0.id == id && !$0.trashed && !$0.offSpace })).first
    }

    /// Recipes in a day's plan (in section and position order).
    static func planned(on date: Date, meal: String? = nil) -> [(entry: MealPlanEntry, recipe: Recipe)] {
        let day = DayKey.key(date)
        let entries = (try? context.fetch(FetchDescriptor<MealPlanEntry>(predicate: #Predicate { $0.day == day && !$0.trashed && !$0.offSpace }))) ?? []
        let sections = PlanSections.current(in: context)
        func order(_ e: MealPlanEntry) -> Int {
            PlanSections.effective(e.meal, in: sections).flatMap { ref in sections.firstIndex { $0.ref == ref } } ?? -1
        }
        let sorted = entries
            .filter { !$0.isNote && (meal == nil || PlanSections.effective($0.meal, in: sections) == meal) }
            .sorted { (order($0), $0.sortIndex) < (order($1), $1.sortIndex) }
        return sorted.compactMap { entry in entry.recipeID.flatMap(recipe).map { (entry, $0) } }
    }
}
