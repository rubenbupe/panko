import SwiftUI
import SwiftData

/// A recipe's history: when it was made (according to the plan) or cooked, when it's planned, and when it was created
/// and last edited. Opened from the recipe page's "…" menu.
struct RecipeHistorySheet: View {
    let recipe: Recipe
    @Environment(\.dismiss) private var dismiss
    @Query private var entries: [MealPlanEntry]
    @Query(PlanSections.descriptor) private var sectionRecords: [MealSection]

    init(recipe: Recipe) {
        self.recipe = recipe
        let id = recipe.id
        _entries = Query(filter: #Predicate<MealPlanEntry> { !$0.trashed && !$0.offSpace && $0.recipeID == id }, sort: \MealPlanEntry.day,
                         order: .reverse)
    }

    private struct Event: Identifiable {
        let id: String
        let date: Date
        let title: String
        let detail: String?
        let systemImage: String
    }

    private var sections: [PlanSection] { PlanSections.resolve(sectionRecords) }

    private var today: Date { Calendar.planner.startOfDay(for: Date()) }

    private var upcoming: [Event] {
        let sections = sections
        return entries.compactMap { e -> Event? in
            guard let date = DayKey.date(e.day), date >= today else { return nil }
            return Event(id: e.id.uuidString, date: date, title: Calendar.planner.isDateInToday(date) ? String(localized: "Hoy") : String(localized: "Planificada"),
                         detail: PlanSections.name(of: e.meal, in: sections), systemImage: "calendar")
        }
        .sorted { $0.date < $1.date }
    }

    private var past: [Event] {
        let sections = sections
        var events: [Event] = entries.compactMap { e in
            guard let date = DayKey.date(e.day), date < today else { return nil }
            return Event(id: e.id.uuidString, date: date, title: String(localized: "Se hizo", comment: "historial: receta hecha según el plan"), detail: PlanSections.name(of: e.meal, in: sections), systemImage: "fork.knife")
        }
        if let cooked = CookHistory.cooked[recipe.id] {
            events.append(Event(id: "cooked", date: cooked, title: String(localized: "Cocinada en el modo cocina"), detail: nil, systemImage: "frying.pan"))
        }
        if recipe.updatedAt.timeIntervalSince(recipe.createdAt) > 60 {
            events.append(Event(id: "edited", date: recipe.updatedAt, title: String(localized: "Última edición"), detail: nil, systemImage: "pencil"))
        }
        let origin = recipe.sourceName.map { String(localized: "Importada de \($0)") }
            ?? (recipe.sourceURL != nil ? String(localized: "Importada") : String(localized: "Creada"))
        events.append(Event(id: "created", date: recipe.createdAt, title: origin, detail: nil, systemImage: "plus.circle"))
        return events.sorted { $0.date > $1.date }
    }

    var body: some View {
        NavigationStack {
            List {
                let pastDays = entries.filter { DayKey.date($0.day).map { $0 < today } ?? false }.count
                if pastDays > 0 {
                    Section {
                        LabeledContent("Veces en el plan", value: "\(pastDays)")
                        if let last = past.first(where: { $0.id != "edited" && $0.id != "created" }) {
                            LabeledContent("Última vez", value: last.date.formatted(.relative(presentation: .named)))
                        }
                    }
                }
                if !upcoming.isEmpty {
                    Section("Próximamente") { ForEach(upcoming) { row($0) } }
                }
                Section("Historial") { ForEach(past) { row($0) } }
            }
            .navigationTitle("Actividad")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .confirmationAction) { Button("OK") { dismiss() } }
            }
        }
    }

    private func row(_ e: Event) -> some View {
        HStack(spacing: 12) {
            Image(systemName: e.systemImage)
                .foregroundStyle(.tint)
                .frame(width: 24)
            VStack(alignment: .leading, spacing: 2) {
                Text(e.title)
                if let detail = e.detail {
                    Text(detail).font(.footnote).foregroundStyle(.secondary)
                }
            }
            Spacer(minLength: 8)
            Text(e.date.formatted(e.id.count > 10 ? .dateTime.weekday(.abbreviated).day().month(.abbreviated).year()
                                                  : .dateTime.day().month(.abbreviated).year().hour().minute()))
                .font(.subheadline)
                .foregroundStyle(.secondary)
        }
        .accessibilityElement(children: .combine)
    }
}
