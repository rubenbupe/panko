import SwiftUI
import SwiftData

/// "Add to plan": day, optional day section and servings. With several recipes (multi-select) they all go to
/// the same day and section, each with its own servings.
struct AddToPlanSheet: View {
    let recipes: [Recipe]
    @State private var servings: Int
    @Environment(\.modelContext) private var context
    @Environment(\.dismiss) private var dismiss
    @State private var date = Date()
    @State private var meal: String?
    @Query(PlanSections.descriptor) private var sectionRecords: [MealSection]

    init(recipe: Recipe, servings: Int) {
        recipes = [recipe]
        _servings = State(initialValue: servings)
    }

    init(recipes: [Recipe]) {
        self.recipes = recipes
        _servings = State(initialValue: max(recipes.first?.servings ?? 1, 1))
    }

    var body: some View {
        NavigationStack {
            Form {
                DatePicker("Día", selection: $date, displayedComponents: .date)
                    .datePickerStyle(.graphical)
                    .environment(\.calendar, Calendar.planner)
                Picker("Sección", selection: $meal) {
                    Text("Sin sección").tag(String?.none)
                    ForEach(PlanSections.resolve(sectionRecords)) { Label($0.name, systemImage: $0.symbol).tag(String?.some($0.ref)) }
                }
                if recipes.count == 1, let recipe = recipes.first, recipe.servings > 0 {
                    Stepper("Raciones: \(servings)", value: $servings, in: 1...99)
                }
            }
            .navigationTitle(recipes.count == 1 ? Text("Añadir al plan") : Text("Añadir \(recipes.count) recetas al plan"))
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Group { Button("Cancelar") { dismiss() } }.tint(.primary) }
                ToolbarItem(placement: .confirmationAction) {
                    Button("Añadir") {
                        for recipe in recipes {
                            PlanService.add(recipe: recipe, day: DayKey.key(date), meal: meal,
                                            servings: recipes.count == 1 ? servings : max(recipe.servings, 1), context: context)
                        }
                        dismiss()
                    }
                    .fontWeight(.semibold)
                }
            }
        }
    }
}

/// Default name of a built-in section in the app language (entries store its key, `Meal.rawValue`; a renamed
/// built-in shows its `mealSection` title instead, see `PlanSection.name`).
extension Meal {
    var planDisplayName: String {
        switch self {
        case .breakfast: String(localized: "Desayuno")
        case .lunch: String(localized: "Comida", comment: "Comida del mediodía (sección del plan)")
        case .dinner: String(localized: "Cena")
        case .dessert: String(localized: "Postre")
        case .snack: String(localized: "Snack")
        }
    }
}

enum PlanService {
    static func nextSortIndex(day: String, context: ModelContext) -> Int {
        let entries = (try? context.fetch(FetchDescriptor<MealPlanEntry>(predicate: #Predicate { $0.day == day && !$0.trashed && !$0.offSpace }))) ?? []
        return (entries.map(\.sortIndex).max() ?? -1) + 1
    }

    static func add(recipe: Recipe, day: String, meal: String?, servings: Int, context: ModelContext) {
        let entry = MealPlanEntry(day: day, meal: meal, title: recipe.title, servings: servings, recipeID: recipe.id)
        entry.sortIndex = nextSortIndex(day: day, context: context)
        context.insert(entry)
        try? context.save()
    }

    static func addNote(_ text: String, day: String, meal: String?, context: ModelContext) {
        let entry = MealPlanEntry(day: day, meal: meal, title: text, servings: 0, recipeID: nil, kind: .note)
        entry.sortIndex = nextSortIndex(day: day, context: context)
        context.insert(entry)
        try? context.save()
    }
}
