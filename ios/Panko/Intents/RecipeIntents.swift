import AppIntents
import UIKit
import SwiftData
import UniformTypeIdentifiers
import PankoKit

// MARK: - Recipes

struct CreateRecipeIntent: AppIntent {
    static var title: LocalizedStringResource = "Crear receta"
    static var description = IntentDescription(
        "Crea una receta con los mismos campos que el editor. Una línea que acabe en «:» es una sección.",
        categoryName: "Recetas")

    @Parameter(title: "Nombre", requestValueDialog: "¿Cómo se llama la receta?")
    var name: String

    @Parameter(title: "Descripción", inputOptions: String.IntentInputOptions(multiline: true))
    var summary: String?

    @Parameter(title: "Foto principal", supportedTypeIdentifiers: ["public.image"])
    var image: IntentFile?

    @Parameter(title: "Más fotos", supportedTypeIdentifiers: ["public.image"])
    var extraImages: [IntentFile]?

    @Parameter(title: "Raciones")
    var servings: Int?

    @Parameter(title: "Minutos de preparación")
    var prepMinutes: Int?

    @Parameter(title: "Minutos de cocción")
    var cookMinutes: Int?

    @Parameter(title: "Web")
    var sourceURL: URL?

    @Parameter(title: "Ingredientes")
    var ingredients: [String]?

    @Parameter(title: "Pasos")
    var steps: [String]?

    @Parameter(title: "Notas", inputOptions: String.IntentInputOptions(multiline: true))
    var notes: String?

    @Parameter(title: "Información nutricional", description: "Una línea por dato, p. ej. «Calorías: 320 kcal».",
               inputOptions: String.IntentInputOptions(multiline: true))
    var nutrition: String?

    @Parameter(title: "Carpetas")
    var folders: [FolderEntity]?

    @Parameter(title: "Carpetas nuevas", description: "Nombres de carpetas; se crean si no existen.")
    var newFolders: [String]?

    @Parameter(title: "Etiquetas")
    var tags: [TagEntity]?

    @Parameter(title: "Etiquetas nuevas", description: "Nombres de etiquetas; se crean si no existen.")
    var newTags: [String]?

    static var parameterSummary: some ParameterSummary {
        Summary("Crear la receta \(\.$name)") {
            \.$summary
            \.$image
            \.$extraImages
            \.$servings
            \.$prepMinutes
            \.$cookMinutes
            \.$sourceURL
            \.$ingredients
            \.$steps
            \.$notes
            \.$nutrition
            \.$folders
            \.$newFolders
            \.$tags
            \.$newTags
        }
    }

    @MainActor
    func perform() async throws -> some IntentResult & ReturnsValue<RecipeEntity> & ProvidesDialog {
        let title = name.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !title.isEmpty else { throw $name.needsValueError("¿Cómo se llama la receta?") }
        var draft = RecipeDraft()
        draft.title = title
        draft.summary = summary ?? ""
        draft.servings = max(servings ?? 0, 0)
        draft.prepMinutes = max(prepMinutes ?? 0, 0)
        draft.cookMinutes = max(cookMinutes ?? 0, 0)
        draft.sourceURL = sourceURL?.absoluteString ?? ""
        draft.ingredientsText = Self.lines(ingredients)
        draft.stepsText = Self.lines(steps)
        draft.notes = notes ?? ""
        draft.nutrition = nutrition ?? ""
        draft.imageData = image.flatMap { Self.photo($0) }
        draft.extraImageHashes = (extraImages ?? []).compactMap { Self.photo($0) }.map { PhotoStore.save($0) }
        var folderIDs = (folders ?? []).map(\.id) + OrganizerStore.folderIDs(named: newFolders ?? [])
        var tagIDs = (tags ?? []).map(\.id) + OrganizerStore.tagIDs(named: newTags ?? [])
        folderIDs = folderIDs.reduce(into: []) { if !$0.contains($1) { $0.append($1) } }
        tagIDs = tagIDs.reduce(into: []) { if !$0.contains($1) { $0.append($1) } }
        draft.collectionIDs = folderIDs
        draft.tagIDs = tagIDs

        let recipe = Recipe(title: title)
        RecipeStore.context.insert(recipe)
        draft.apply(to: recipe)
        try RecipeStore.context.save()
        return .result(value: RecipeEntity(recipe: recipe), dialog: "He creado «\(title)».")
    }

    /// Each item may carry several lines (e.g. pasted text); they're flattened and empty ones removed.
    private static func lines(_ items: [String]?) -> String {
        (items ?? []).flatMap { $0.components(separatedBy: .newlines) }
            .map { $0.trimmingCharacters(in: .whitespaces) }
            .filter { !$0.isEmpty }
            .joined(separator: "\n")
    }

    /// Same as the editor: JPEG downscaled to 1600 px.
    private static func photo(_ file: IntentFile) -> Data? {
        let data = file.data
        guard !data.isEmpty else { return nil }
        return UIImage(data: data)?.jpegForStorage() ?? data
    }
}

struct ImportRecipeFromURLIntent: AppIntent {
    static var title: LocalizedStringResource = "Crear receta desde enlace"
    static var description = IntentDescription("Importa una receta desde la URL de una web.", categoryName: "Recetas")

    @Parameter(title: "Enlace", requestValueDialog: "¿De qué enlace importo la receta?")
    var url: URL

    @Parameter(title: "Carpetas")
    var folders: [FolderEntity]?

    @Parameter(title: "Etiquetas")
    var tags: [TagEntity]?

    static var parameterSummary: some ParameterSummary {
        Summary("Importar receta desde \(\.$url)") {
            \.$folders
            \.$tags
        }
    }

    @MainActor
    func perform() async throws -> some IntentResult & ReturnsValue<RecipeEntity> & ProvidesDialog {
        let link = url.absoluteString
        if let existing = RecipeStore.all().first(where: { $0.sourceURL == link }) {
            return .result(value: RecipeEntity(recipe: existing), dialog: "Ya tenías «\(existing.title)».")
        }
        let (imported, imageData) = try await RecipeImporter.fetch(link)
        let recipe = Recipe()
        RecipeStore.context.insert(recipe)
        var draft = RecipeDraft(imported: imported, imageData: imageData)
        draft.collectionIDs = (folders ?? []).map(\.id)
        draft.tagIDs = (tags ?? []).map(\.id)
        draft.apply(to: recipe)
        if recipe.title.isEmpty { recipe.title = url.host() ?? String(localized: "Receta", comment: "Nombre por defecto de una receta importada sin título") }
        try RecipeStore.context.save()
        return .result(value: RecipeEntity(recipe: recipe), dialog: "He importado «\(recipe.title)».")
    }
}

struct SearchRecipesIntent: AppIntent {
    static var title: LocalizedStringResource = "Buscar receta"
    static var description = IntentDescription("Busca recetas por nombre o ingrediente.", categoryName: "Recetas")

    @Parameter(title: "Nombre o ingrediente", requestValueDialog: "¿Qué receta buscas?")
    var query: String

    static var parameterSummary: some ParameterSummary {
        Summary("Buscar recetas con \(\.$query)")
    }

    @MainActor
    func perform() async throws -> some IntentResult & ReturnsValue<[RecipeEntity]> & ProvidesDialog {
        let found = RecipeTextSearch.filter(RecipeStore.all(), query: query)
        let dialog: IntentDialog = switch found.count {
        case 0: "No he encontrado recetas con «\(query)»."
        case 1: "He encontrado «\(found[0].title)»."
        default: "He encontrado \(found.count) recetas: \(Self.list(found.prefix(5).map(\.title)))."
        }
        return .result(value: found.map(RecipeEntity.init), dialog: dialog)
    }

    static func list(_ names: [String]) -> String {
        // "a, b and c" in the system language.
        ListFormatter.localizedString(byJoining: names)
    }
}

struct OpenRecipeIntent: OpenIntent {
    static var title: LocalizedStringResource = "Abrir receta"
    static var description = IntentDescription("Abre una receta en Panko.", categoryName: "Recetas")

    @Parameter(title: "Receta")
    var target: RecipeEntity

    @MainActor
    func perform() async throws -> some IntentResult {
        AppRouter.shared.open(.recipe(target.id))
        return .result()
    }
}

struct StartCookingIntent: AppIntent {
    static var title: LocalizedStringResource = "Empezar a cocinar"
    static var description = IntentDescription("Abre una receta en el modo cocina, paso a paso.", categoryName: "Cocinar")
    static var openAppWhenRun: Bool = true

    @Parameter(title: "Receta", requestValueDialog: "¿Qué quieres cocinar?")
    var recipe: RecipeEntity

    static var parameterSummary: some ParameterSummary {
        Summary("Cocinar \(\.$recipe)")
    }

    @MainActor
    func perform() async throws -> some IntentResult {
        AppRouter.shared.open(.cook(recipe.id))
        return .result()
    }
}

struct RecipeIngredientsIntent: AppIntent {
    static var title: LocalizedStringResource = "Ingredientes de la receta"
    static var description = IntentDescription("Devuelve los ingredientes de una receta.", categoryName: "Recetas")

    @Parameter(title: "Receta", requestValueDialog: "¿De qué receta?")
    var recipe: RecipeEntity

    @Parameter(title: "Añadir a la compra", default: false)
    var addToShopping: Bool

    static var parameterSummary: some ParameterSummary {
        Summary("Ingredientes de \(\.$recipe)") {
            \.$addToShopping
        }
    }

    @MainActor
    func perform() async throws -> some IntentResult & ReturnsValue<[String]> & ProvidesDialog {
        guard let stored = RecipeStore.recipe(recipe.id) else { throw PankoIntentError.recipeNotFound }
        let lines = stored.ingredientLines.filter { !IngredientParser.isSection($0) }
        if addToShopping, !lines.isEmpty {
            ShoppingService.add(recipe: stored, factor: 1, to: RecipeStore.context)
            return .result(value: lines, dialog: "He añadido \(lines.count) ingredientes de «\(stored.title)» a la compra.")
        }
        let dialog: IntentDialog = lines.isEmpty
            ? "«\(stored.title)» no tiene ingredientes."
            : "Para «\(stored.title)» necesitas: \(SearchRecipesIntent.list(lines))."
        return .result(value: lines, dialog: dialog)
    }
}

struct RandomRecipeIntent: AppIntent {
    static var title: LocalizedStringResource = "Receta aleatoria"
    static var description = IntentDescription("Elige una receta al azar de tu recetario.", categoryName: "Recetas")

    @MainActor
    func perform() async throws -> some IntentResult & ReturnsValue<RecipeEntity> & ProvidesDialog {
        guard let recipe = RecipeStore.all().randomElement() else { throw PankoIntentError.noRecipes }
        return .result(value: RecipeEntity(recipe: recipe), dialog: "¿Qué tal «\(recipe.title)»?")
    }
}

enum PankoIntentError: Error, CustomLocalizedStringResourceConvertible {
    case recipeNotFound
    case noRecipes

    var localizedStringResource: LocalizedStringResource {
        switch self {
        case .recipeNotFound: "No encuentro esa receta."
        case .noRecipes: "Aún no tienes recetas."
        }
    }
}
