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
        // Downsampled while decoding (a full-size decode of every cover was most of the cost).
        let side: CGFloat = 120
        guard let image = ImageCache.downsample(data, maxPixel: side * 2) else { return nil }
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

/// Recipe search by name or ingredient. Off the main thread, in its own model context: the system asks for
/// suggestions at launch (`updateAppShortcutParameters`), and making 30 entities with thumbnails held the first
/// seconds of the app.
struct RecipeQuery: EntityStringQuery {
    func entities(for identifiers: [RecipeEntity.ID]) async throws -> [RecipeEntity] {
        await Self.background { context in
            ((try? context.fetch(Recipe.withIDs(identifiers))) ?? [])
                .filter { !$0.trashed && !$0.offSpace }
                .sorted { $0.title < $1.title }
                .map(RecipeEntity.init)
        }
    }

    func entities(matching string: String) async throws -> [RecipeEntity] {
        await Self.background { RecipeTextSearch.filter(RecipeStore.all(in: $0), query: string).prefix(30).map(RecipeEntity.init) }
    }

    func suggestedEntities() async throws -> [RecipeEntity] {
        // Recently viewed first; then by name. Sorted and cut by the store: reading every recipe held the shared
        // store for tens of ms at launch.
        await Self.background { context in
            var top = FetchDescriptor<Recipe>(predicate: #Predicate { !$0.trashed && !$0.offSpace },
                                              sortBy: [SortDescriptor(\.lastViewedAt, order: .reverse), SortDescriptor(\.title)])
            top.fetchLimit = 30
            return ((try? context.fetch(top)) ?? []).map(RecipeEntity.init)
        }
    }

    /// `body` with a model context of its own, off the main thread.
    private static func background(_ body: @escaping @Sendable (ModelContext) -> [RecipeEntity]) async -> [RecipeEntity] {
        let container = PankoStore.container
        return await Task.detached(priority: .userInitiated) {
            StoreTrace.span("entities") {
                let context = ModelContext(container)
                return withExtendedLifetime(context) { body(context) }
            }
        }.value
    }
}

/// SwiftData access from intents (always on the main thread, with the shared container).
@MainActor
enum RecipeStore {
    static var context: ModelContext { PankoStore.context }

    static func all() -> [Recipe] { all(in: context) }

    nonisolated static func all(in context: ModelContext) -> [Recipe] {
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
