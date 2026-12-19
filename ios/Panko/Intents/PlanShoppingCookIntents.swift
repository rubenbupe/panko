import AppIntents
import SwiftData
import PankoKit

// MARK: - Plan

/// Spoken list for a plan day: "lunch: Lentils; dinner: Omelette".
@MainActor
private func spokenPlan(_ items: [(entry: MealPlanEntry, recipe: Recipe)]) -> String {
    let sections = PlanSections.current(in: RecipeStore.context)
    return items.map { item in
        if let meal = PlanSections.name(of: item.entry.meal, in: sections) { "\(meal.lowercased()): \(item.recipe.title)" } else { item.recipe.title }
    }.joined(separator: "; ")
}

struct TodayRecipesIntent: AppIntent {
    static var title: LocalizedStringResource = "Recetas de hoy"
    static var description = IntentDescription("Devuelve las recetas planificadas para hoy.", categoryName: "Plan")

    @MainActor
    func perform() async throws -> some IntentResult & ReturnsValue<[RecipeEntity]> & ProvidesDialog {
        let items = RecipeStore.planned(on: Date())
        let dialog: IntentDialog = items.isEmpty ? "No hay recetas en el plan de hoy." : "Hoy tienes \(spokenPlan(items))."
        return .result(value: items.map { RecipeEntity(recipe: $0.recipe) }, dialog: dialog)
    }
}

struct WhatsForDinnerIntent: AppIntent {
    static var title: LocalizedStringResource = "¿Qué hay para cenar?"
    static var description = IntentDescription("Dice qué hay planificado para cenar hoy.", categoryName: "Plan")

    @MainActor
    func perform() async throws -> some IntentResult & ReturnsValue<[RecipeEntity]> & ProvidesDialog {
        let dinner = RecipeStore.planned(on: Date(), meal: Meal.dinner.rawValue)
        if !dinner.isEmpty {
            let names = SearchRecipesIntent.list(dinner.map(\.recipe.title))
            return .result(value: dinner.map { RecipeEntity(recipe: $0.recipe) }, dialog: "Para cenar hoy hay \(names).")
        }
        // No "Dinner" section: whatever has no section that day.
        let sections = PlanSections.current(in: RecipeStore.context)
        let unsorted = RecipeStore.planned(on: Date()).filter { PlanSections.effective($0.entry.meal, in: sections) == nil }
        if !unsorted.isEmpty {
            let names = SearchRecipesIntent.list(unsorted.map(\.recipe.title))
            return .result(value: unsorted.map { RecipeEntity(recipe: $0.recipe) }, dialog: "Hoy tienes planificado \(names).")
        }
        return .result(value: [], dialog: "No hay nada planificado para cenar hoy.")
    }
}

struct RecipesForDateIntent: AppIntent {
    static var title: LocalizedStringResource = "Recetas para una fecha"
    static var description = IntentDescription("Devuelve las recetas del plan de un día.", categoryName: "Plan")

    @Parameter(title: "Fecha", kind: .date, requestValueDialog: "¿De qué día?")
    var date: Date

    static var parameterSummary: some ParameterSummary {
        Summary("Recetas del \(\.$date)")
    }

    @MainActor
    func perform() async throws -> some IntentResult & ReturnsValue<[RecipeEntity]> & ProvidesDialog {
        let items = RecipeStore.planned(on: date)
        let day = date.formatted(.dateTime.weekday(.wide).day().month(.wide))
        let dialog: IntentDialog = items.isEmpty ? "No hay recetas para el \(day)." : "El \(day) tienes \(spokenPlan(items))."
        return .result(value: items.map { RecipeEntity(recipe: $0.recipe) }, dialog: dialog)
    }
}

struct AddRecipeToPlanIntent: AppIntent {
    static var title: LocalizedStringResource = "Añadir receta al plan"
    static var description = IntentDescription("Añade una receta al plan de comidas.", categoryName: "Plan")

    @Parameter(title: "Receta", requestValueDialog: "¿Qué receta?")
    var recipe: RecipeEntity

    @Parameter(title: "Fecha", kind: .date)
    var date: Date?

    @Parameter(title: "Comida del día")
    var meal: MealSectionEntity?

    static var parameterSummary: some ParameterSummary {
        Summary("Añadir \(\.$recipe) al plan del \(\.$date)") {
            \.$meal
        }
    }

    @MainActor
    func perform() async throws -> some IntentResult & ProvidesDialog {
        guard let stored = RecipeStore.recipe(recipe.id) else { throw PankoIntentError.recipeNotFound }
        let day = date ?? Date()
        PlanService.add(recipe: stored, day: DayKey.key(day), meal: meal?.id, servings: stored.servings, context: RecipeStore.context)
        if Calendar.planner.isDateInToday(day) {
            return .result(dialog: "He añadido «\(stored.title)» al plan de hoy.")
        }
        let label = day.formatted(.dateTime.weekday(.wide).day())
        return .result(dialog: "He añadido «\(stored.title)» al plan del \(label).")
    }
}

struct GeneratePlanIntent: AppIntent {
    static var title: LocalizedStringResource = "Generar plan"
    static var description = IntentDescription("Rellena el plan con recetas al azar durante varios días.", categoryName: "Plan")

    @Parameter(title: "Días", default: 7, inclusiveRange: (1, 31))
    var days: Int

    @Parameter(title: "Desde", kind: .date)
    var start: Date?

    /// Empty = dinner (when the space still has it), else no section.
    @Parameter(title: "Comida del día")
    var meal: MealSectionEntity?

    @Parameter(title: "Solo días sin receta", default: true)
    var onlyEmpty: Bool

    static var parameterSummary: some ParameterSummary {
        Summary("Planificar \(\.$days) días desde \(\.$start)") {
            \.$meal
            \.$onlyEmpty
        }
    }

    @MainActor
    func perform() async throws -> some IntentResult & ReturnsValue<[RecipeEntity]> & ProvidesDialog {
        let pool = RecipeStore.all()
        guard !pool.isEmpty else { throw PankoIntentError.noRecipes }
        let calendar = Calendar.planner
        let first = calendar.startOfDay(for: start ?? Date())
        let dates = (0..<max(1, days)).compactMap { calendar.date(byAdding: .day, value: $0, to: first) }
        let targets = dates.filter { !onlyEmpty || RecipeStore.planned(on: $0).isEmpty }
        let planned = Set(dates.flatMap { RecipeStore.planned(on: $0).map(\.recipe.id) })
        var bag = pool.filter { !planned.contains($0.id) }.shuffled()
        let section = meal?.id ?? PlanSections.effective(Meal.dinner.rawValue, in: PlanSections.current(in: RecipeStore.context))
        var added: [Recipe] = []
        for day in targets {
            if bag.isEmpty { bag = pool.shuffled() }
            guard let recipe = bag.popLast() else { break }
            PlanService.add(recipe: recipe, day: DayKey.key(day), meal: section, servings: recipe.servings, context: RecipeStore.context)
            added.append(recipe)
        }
        let dialog: IntentDialog = added.isEmpty
            ? "No había días libres que rellenar."
            : "He añadido \(added.count) recetas al plan."
        return .result(value: added.map(RecipeEntity.init), dialog: dialog)
    }
}

// MARK: - Shopping

struct AddToShoppingListIntent: AppIntent {
    static var title: LocalizedStringResource = "Añadir a la lista de la compra"
    static var description = IntentDescription("Añade artículos a la compra («2 tomates, leche y pan»).", categoryName: "Compra")

    @Parameter(title: "Artículos", requestValueDialog: "¿Qué añado a la compra?")
    var item: String

    static var parameterSummary: some ParameterSummary {
        Summary("Añadir \(\.$item) a la compra")
    }

    @MainActor
    func perform() async throws -> some IntentResult & ProvidesDialog {
        let lines = ShoppingTextInput.lines(item)
        guard !lines.isEmpty else { throw $item.needsValueError("¿Qué añado a la compra?") }
        ShoppingService.addLines(lines, recipeTitle: nil, to: RecipeStore.context)
        return .result(dialog: "He añadido \(SearchRecipesIntent.list(lines)) a la compra.")
    }
}

struct OpenShoppingListIntent: AppIntent {
    static var title: LocalizedStringResource = "Abrir la lista de la compra"
    static var description = IntentDescription("Abre la lista de la compra en Panko.", categoryName: "Compra")
    static var openAppWhenRun: Bool = true

    @MainActor
    func perform() async throws -> some IntentResult {
        AppRouter.shared.open(.section(.shopping))
        return .result()
    }
}

struct ShowShoppingListIntent: AppIntent {
    static var title: LocalizedStringResource = "Ver lista de la compra"
    static var description = IntentDescription("Devuelve lo que queda por comprar.", categoryName: "Compra")

    @MainActor
    func perform() async throws -> some IntentResult & ReturnsValue<[String]> & ProvidesDialog {
        let items = (try? RecipeStore.context.fetch(FetchDescriptor<ShoppingItem>(
            predicate: #Predicate { !$0.isChecked && !$0.trashed && !$0.offSpace }, sortBy: [SortDescriptor(\.createdAt)]))) ?? []
        let lines = items.map { item in item.quantityText.map { "\($0) \(item.name)" } ?? item.name }
        let dialog: IntentDialog = lines.isEmpty
            ? "Tu lista de la compra está vacía."
            : "Te quedan \(lines.count) artículos: \(SearchRecipesIntent.list(Array(lines.prefix(12))))."
        return .result(value: lines, dialog: dialog)
    }
}

/// Runs the Reminders mirror (Settings › General › Shopping list › Reminders) without opening the app, for Shortcuts
/// automations. Not an App Shortcut: the provider is at its limit of ten.
struct SyncWithRemindersIntent: AppIntent {
    static var title: LocalizedStringResource = "Sincronizar con Recordatorios"
    static var description = IntentDescription("Pone al día la lista de la compra y las listas de Recordatorios enlazadas en Ajustes, en los dos sentidos.", categoryName: "Compra")

    @MainActor
    func perform() async throws -> some IntentResult & ReturnsValue<Int> & ProvidesDialog {
        switch await RemindersMirror.shared.run() {
        case .off:
            return .result(value: 0, dialog: "No hay ninguna lista de Recordatorios enlazada. Elígela en Ajustes › General › Lista de la compra › Recordatorios.")
        case .noAccess:
            return .result(value: 0, dialog: "Panko no tiene acceso a Recordatorios. Permítelo en la app Ajustes.")
        case .done(let results):
            let total = results.reduce(0) { $0 + $1.changes }
            guard total > 0 else { return .result(value: 0, dialog: "La compra y Recordatorios ya estaban al día.") }
            let summary = results.filter { $0.changes > 0 }
                .map { "\(RemindersMirror.spaceName($0.spaceKey)): \($0.changes)" }
                .joined(separator: "; ")
            return .result(value: total, dialog: "Cambios sincronizados con Recordatorios: \(summary).")
        }
    }
}

// MARK: - Cook

struct NextStepIntent: AppIntent {
    static var title: LocalizedStringResource = "Paso siguiente"
    static var description = IntentDescription("Pasa al siguiente paso del modo cocina.", categoryName: "Cocinar")

    @MainActor
    func perform() async throws -> some IntentResult & ReturnsValue<Bool> & ProvidesDialog {
        let session = CookSessionCenter.shared
        guard session.isActive else { return .result(value: false, dialog: "No estás cocinando nada ahora mismo.") }
        guard session.next() else { return .result(value: false, dialog: "Ya estás en el último paso.") }
        return .result(value: true, dialog: "\(session.currentStepDescription ?? "")")
    }
}

struct PreviousStepIntent: AppIntent {
    static var title: LocalizedStringResource = "Paso anterior"
    static var description = IntentDescription("Vuelve al paso anterior del modo cocina.", categoryName: "Cocinar")

    @MainActor
    func perform() async throws -> some IntentResult & ReturnsValue<Bool> & ProvidesDialog {
        let session = CookSessionCenter.shared
        guard session.isActive else { return .result(value: false, dialog: "No estás cocinando nada ahora mismo.") }
        guard session.previous() else { return .result(value: false, dialog: "Ya estás en el primer paso.") }
        return .result(value: true, dialog: "\(session.currentStepDescription ?? "")")
    }
}

struct EndCookingIntent: AppIntent {
    static var title: LocalizedStringResource = "Terminar de cocinar"
    static var description = IntentDescription("Cierra el modo cocina.", categoryName: "Cocinar")

    @MainActor
    func perform() async throws -> some IntentResult & ProvidesDialog {
        let session = CookSessionCenter.shared
        guard session.isActive else { return .result(dialog: "No estás cocinando nada ahora mismo.") }
        session.finish()
        return .result(dialog: "¡Buen provecho!")
    }
}

struct StartTimerIntent: AppIntent {
    static var title: LocalizedStringResource = "Iniciar temporizador"
    static var description = IntentDescription("Pone un temporizador de cocina.", categoryName: "Cocinar")

    @Parameter(title: "Minutos", inclusiveRange: (1, 1440), requestValueDialog: "¿De cuántos minutos?")
    var minutes: Int

    @Parameter(title: "Nombre")
    var label: String?

    static var parameterSummary: some ParameterSummary {
        Summary("Temporizador de \(\.$minutes) minutos") {
            \.$label
        }
    }

    @MainActor
    func perform() async throws -> some IntentResult & ProvidesDialog {
        let trimmed = label?.trimmingCharacters(in: .whitespacesAndNewlines)
        TimerCenter.shared.start(seconds: minutes * 60, recipeID: nil, title: trimmed?.isEmpty == false ? trimmed : nil, step: nil, thumbnail: nil)
        return .result(dialog: "Temporizador de \(TimerDetector.label(seconds: minutes * 60)) en marcha.")
    }
}

// MARK: - App Shortcuts (Siri)

struct PankoShortcuts: AppShortcutsProvider {
    static var shortcutTileColor: ShortcutTileColor = .orange

    static var appShortcuts: [AppShortcut] {
        AppShortcut(intent: WhatsForDinnerIntent(), phrases: [
            "¿Qué hay para cenar en \(.applicationName)?",
            "Qué cenamos hoy en \(.applicationName)",
            "Qué hay de cena en \(.applicationName)",
        ], shortTitle: "¿Qué hay para cenar?", systemImageName: "fork.knife")
        AppShortcut(intent: TodayRecipesIntent(), phrases: [
            "Recetas de hoy en \(.applicationName)",
            "Qué comemos hoy en \(.applicationName)",
            "Qué hay hoy en el plan de \(.applicationName)",
        ], shortTitle: "Recetas de hoy", systemImageName: "calendar")
        AppShortcut(intent: AddToShoppingListIntent(), phrases: [
            "Añade algo a la compra de \(.applicationName)",
            "Añadir a la lista de la compra de \(.applicationName)",
            "Apunta en la compra de \(.applicationName)",
        ], shortTitle: "Añadir a la compra", systemImageName: "cart.badge.plus")
        AppShortcut(intent: StartCookingIntent(), phrases: [
            "Empieza a cocinar con \(.applicationName)",
            "Empieza a cocinar \(\.$recipe) con \(.applicationName)",
            "Cocina \(\.$recipe) con \(.applicationName)",
        ], shortTitle: "Empezar a cocinar", systemImageName: "frying.pan")
        AppShortcut(intent: NextStepIntent(), phrases: [
            "Siguiente paso en \(.applicationName)",
            "Paso siguiente en \(.applicationName)",
        ], shortTitle: "Paso siguiente", systemImageName: "arrow.forward")
        AppShortcut(intent: PreviousStepIntent(), phrases: [
            "Paso anterior en \(.applicationName)",
            "Vuelve al paso anterior en \(.applicationName)",
        ], shortTitle: "Paso anterior", systemImageName: "arrow.backward")
        AppShortcut(intent: StartTimerIntent(), phrases: [
            "Pon un temporizador en \(.applicationName)",
            "Inicia un temporizador de \(.applicationName)",
        ], shortTitle: "Temporizador", systemImageName: "timer")
        AppShortcut(intent: CreateRecipeIntent(), phrases: [
            "Crear una receta en \(.applicationName)",
            "Nueva receta en \(.applicationName)",
        ], shortTitle: "Crear receta", systemImageName: "plus")
        AppShortcut(intent: ImportRecipeFromURLIntent(), phrases: [
            "Importar receta desde enlace en \(.applicationName)",
            "Guarda una receta de una web en \(.applicationName)",
        ], shortTitle: "Desde enlace", systemImageName: "link")
        AppShortcut(intent: GeneratePlanIntent(), phrases: [
            "Planifica la semana en \(.applicationName)",
            "Genera un plan en \(.applicationName)",
        ], shortTitle: "Generar plan", systemImageName: "calendar.badge.plus")
    }
}
