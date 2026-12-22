import SwiftUI
import SwiftData
import PankoKit

/// A recipe and the scale its ingredients are added with.
struct ShoppingPick: Identifiable {
    let id = UUID()  // the same recipe can come twice (e.g. planned on two days)
    let recipe: Recipe
    var factor: Double = 1

    init(recipe: Recipe, factor: Double = 1) {
        self.recipe = recipe
        self.factor = factor
    }

    init(recipe: Recipe, servings: Int) {
        self.init(recipe: recipe, factor: Scaling.factor(original: recipe.servings, selected: servings))
    }
}

/// A request to open `AddToShoppingSheet` with `sheet(item:)`.
struct ShoppingRequest: Identifiable {
    let id = UUID()
    let picks: [ShoppingPick]
}

/// Lets the user choose which ingredients of one or more recipes go to the shopping list (all selected at first).
struct AddToShoppingSheet: View {
    let picks: [ShoppingPick]
    /// Called with the number of ingredients added.
    var onAdded: (Int) -> Void = { _ in }

    @Environment(\.modelContext) private var context
    @Environment(\.dismiss) private var dismiss
    @AppStorage("recipe.units") private var units: UnitSystem = .original
    @State private var selected: Set<LineID>

    private struct LineID: Hashable { let pick: Int; let line: Int }

    init(picks: [ShoppingPick], onAdded: @escaping (Int) -> Void = { _ in }) {
        self.picks = picks
        self.onAdded = onAdded
        _selected = State(initialValue: Set(Self.ingredientIDs(picks)))
    }

    private static func ingredientIDs(_ picks: [ShoppingPick]) -> [LineID] {
        picks.enumerated().flatMap { p, pick in
            pick.recipe.ingredientLines.enumerated()
                .filter { !IngredientParser.isSection($0.element) }
                .map { LineID(pick: p, line: $0.offset) }
        }
    }

    private var allIDs: [LineID] { Self.ingredientIDs(picks) }

    var body: some View {
        NavigationStack {
            List {
                ForEach(Array(picks.enumerated()), id: \.element.id) { p, pick in
                    Section {
                        ForEach(Array(pick.recipe.ingredientLines.enumerated()), id: \.offset) { index, line in
                            if IngredientParser.isSection(line) {
                                Text(IngredientParser.sectionTitle(line))
                                    .font(.footnote.weight(.semibold))
                                    .foregroundStyle(.secondary)
                                    .textCase(.uppercase)
                                    .accessibilityAddTraits(.isHeader)
                            } else {
                                row(LineID(pick: p, line: index), line: line, factor: pick.factor)
                            }
                        }
                    } header: {
                        if picks.count > 1 { Text(pick.recipe.title) }
                    }
                }
            }
            .navigationTitle("Añadir a la compra")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button("Cancelar", role: .cancel) { dismiss() }
                }
                ToolbarItem(placement: .confirmationAction) {
                    Button("Añadir", action: add).disabled(selected.isEmpty)
                }
                ToolbarItem(placement: .bottomBar) {
                    Button(selected.count == allIDs.count ? "Deseleccionar todo" : "Seleccionar todo") {
                        withAnimation(.snappy(duration: 0.2)) {
                            selected = selected.count == allIDs.count ? [] : Set(allIDs)
                        }
                    }
                }
            }
        }
    }

    private func row(_ id: LineID, line: String, factor: Double) -> some View {
        let isOn = selected.contains(id)
        let parts = IngredientSplit.split(RecipeActions.displayLine(line, factor: factor, units: units))
        return Button {
            withAnimation(.snappy(duration: 0.2)) {
                if isOn { selected.remove(id) } else { selected.insert(id) }
            }
        } label: {
            HStack(alignment: .firstTextBaseline, spacing: 12) {
                Image(systemName: isOn ? "checkmark.circle.fill" : "circle")
                    .font(.title3)
                    .foregroundStyle(isOn ? AnyShapeStyle(.tint) : AnyShapeStyle(.tertiary))
                    .alignmentGuide(.firstTextBaseline) { $0[VerticalAlignment.center] + 5 }
                Text(IngredientLineText.styledRest(parts.name, font: .body))
                    .foregroundStyle(isOn ? .primary : .secondary)
                    .frame(maxWidth: .infinity, alignment: .leading)
                if let quantity = parts.quantity {
                    Text(quantity)
                        .foregroundStyle(.secondary)
                        .monospacedDigit()
                }
            }
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityAddTraits(isOn ? .isSelected : [])
    }

    private func add() {
        for (p, pick) in picks.enumerated() {
            let lines = pick.recipe.ingredientLines.indices
                .filter { selected.contains(LineID(pick: p, line: $0)) }
                .map { pick.recipe.ingredientLines[$0] }
            guard !lines.isEmpty else { continue }
            ShoppingService.addLines(lines, factor: pick.factor, recipe: ShoppingService.ref(pick.recipe), to: context)
        }
        onAdded(selected.count)
        dismiss()
    }
}
