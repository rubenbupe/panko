import SwiftUI
import PankoKit

/// Recipe scaling shared by the recipe page and cook mode: a big servings counter with − / + (or the multiplier
/// when the recipe has no servings) and quick multiplier tiles. Scaling to one ingredient's amount lives in that
/// ingredient's menu ("Adjust"), see `ingredientAdjustAlert`.
struct ScaleControls: View {
    let recipe: Recipe
    @Binding var factor: Double

    private static let multipliers: [Double] = [0.5, 1, 2, 3]

    private var byServings: Bool { recipe.servings > 0 }
    private var servings: Int { RecipeActions.scaledServings(recipe, factor: factor) }

    /// True when the factor doesn't come from the counter or a tile (e.g. scaled to an ingredient).
    private var isCustom: Bool {
        if Self.multipliers.contains(where: { abs($0 - factor) < 0.001 }) { return false }
        if byServings { return abs(Double(recipe.servings) * factor - Double(servings)) > 0.001 }
        return (factor / 0.25).rounded() * 0.25 != factor
    }

    var body: some View {
        VStack(spacing: 14) {
            counter
            HStack(spacing: 8) {
                ForEach(Self.multipliers, id: \.self) { multiplier in
                    let selected = abs(multiplier - factor) < 0.001
                    Button { withAnimation(.snappy) { factor = multiplier } } label: {
                        Text(verbatim: "×" + QuantityFormatter.format(multiplier, unit: nil))
                            .font(.system(.headline, design: .rounded, weight: .bold).monospacedDigit())
                            .foregroundStyle(selected ? AnyShapeStyle(.tint) : AnyShapeStyle(.primary))
                            .frame(maxWidth: .infinity, minHeight: 44)
                            .background(Color.primary.opacity(0.06), in: RoundedRectangle(cornerRadius: 14, style: .continuous))
                            .overlay {
                                RoundedRectangle(cornerRadius: 14, style: .continuous)
                                    .strokeBorder(selected ? AnyShapeStyle(.tint) : AnyShapeStyle(Color.clear), lineWidth: 2)
                            }
                            .contentShape(RoundedRectangle(cornerRadius: 14, style: .continuous))
                    }
                    .buttonStyle(.plain)
                    .accessibilityLabel(Text("Multiplicar por \(QuantityFormatter.format(multiplier, unit: nil))"))
                    .accessibilityAddTraits(selected ? .isSelected : [])
                }
            }
            if isCustom {
                HStack(spacing: 6) {
                    Text(verbatim: "× " + QuantityFormatter.format(factor, unit: nil))
                        .monospacedDigit()
                    Text("ajustado a un ingrediente")
                    Spacer(minLength: 4)
                    Button("Restablecer") { withAnimation(.snappy) { factor = 1 } }
                        .fontWeight(.semibold)
                }
                .font(.footnote)
                .foregroundStyle(.secondary)
                .transition(.opacity)
            }
        }
        .animation(.snappy(duration: 0.25), value: factor)
    }

    private var counter: some View {
        HStack {
            roundButton("minus", label: "Menos") { change(-1) }
                .disabled(byServings ? servings <= 1 : factor <= 0.25)
            Spacer(minLength: 8)
            VStack(spacing: 0) {
                Text(verbatim: byServings ? "\(servings)" : "×" + QuantityFormatter.format(factor, unit: nil))
                    .font(.system(size: 40, weight: .bold, design: .rounded).monospacedDigit())
                    .contentTransition(.numericText(value: byServings ? Double(servings) : factor))
                Text(byServings ? (servings == 1 ? "ración" : "raciones") : "cantidad")
                    .font(.subheadline.weight(.medium))
                    .foregroundStyle(.secondary)
            }
            .accessibilityElement(children: .combine)
            Spacer(minLength: 8)
            roundButton("plus", label: "Más") { change(1) }
                .disabled(byServings ? servings >= 99 : factor >= 10)
        }
    }

    private func roundButton(_ systemImage: String, label: LocalizedStringKey, action: @escaping () -> Void) -> some View {
        Button(action: action) {
            Image(systemName: systemImage)
                .font(.system(size: 20, weight: .bold))
                .frame(width: 52, height: 52)
                .background(Color.primary.opacity(0.07), in: Circle())
                .foregroundStyle(.primary)
                .contentShape(Circle())
        }
        .buttonStyle(.plain)
        .buttonRepeatBehavior(.enabled)
        .accessibilityLabel(label)
    }

    private func change(_ delta: Int) {
        withAnimation(.snappy) {
            if byServings {
                factor = Scaling.factor(original: recipe.servings, selected: min(99, max(1, servings + delta)))
            } else {
                let next = ((factor / 0.25).rounded() + Double(delta)) * 0.25
                factor = min(10, max(0.25, next))
            }
        }
    }
}

// MARK: - Scale to one ingredient

extension View {
    /// Alert that asks how much of ingredient `index` there is and scales the whole recipe to match.
    func ingredientAdjustAlert(recipe: Recipe, index: Binding<Int?>, factor: Binding<Double>,
                               onAdjusted: @escaping () -> Void = {}) -> some View {
        modifier(IngredientAdjustAlert(recipe: recipe, index: index, factor: factor, onAdjusted: onAdjusted))
    }
}

private struct IngredientAdjustAlert: ViewModifier {
    let recipe: Recipe
    @Binding var index: Int?
    @Binding var factor: Double
    let onAdjusted: () -> Void
    @State private var text = ""

    private var parsed: ParsedIngredient? {
        guard let index, recipe.ingredientLines.indices.contains(index) else { return nil }
        let p = IngredientParser.parse(recipe.ingredientLines[index])
        guard let q = p.quantity, q > 0 else { return nil }
        return p
    }

    private var name: String {
        guard let index, let parsed else { return "" }
        return parsed.name.isEmpty ? recipe.ingredientLines[index] : parsed.name
    }

    func body(content: Content) -> some View {
        content
            .alert("Ajustar a \(name)", isPresented: Binding(get: { parsed != nil }, set: { if !$0 { index = nil } })) {
                TextField("Cantidad", text: $text)
                    .keyboardType(.decimalPad)
                Button("Cancelar", role: .cancel) { index = nil }
                Button("Ajustar") { apply() }
            } message: {
                let unit = parsed.flatMap { ParsedIngredient.displayUnit($0.unit, quantity: 2) }
                Text(unit.map { String(localized: "¿Cuánto tienes (\($0))? Las demás cantidades se ajustan en proporción.") }
                     ?? String(localized: "¿Cuánto tienes? Las demás cantidades se ajustan en proporción."))
            }
            .onChange(of: index) { _, _ in
                if let parsed, let q = parsed.quantity { text = QuantityFormatter.format(q * factor, unit: parsed.unit) }
            }
    }

    private func apply() {
        defer { index = nil }
        guard let original = parsed?.quantity, original > 0 else { return }
        let value = IngredientParser.parse(text + " x").quantity ?? Double(text.replacingOccurrences(of: ",", with: "."))
        guard let value, value.isFinite, value > 0 else { return }
        withAnimation(.snappy) { factor = min(max(value / original, 0.01), 1000) }
        onAdjusted()
    }
}
