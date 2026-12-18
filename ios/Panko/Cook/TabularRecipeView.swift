import SwiftUI
import PankoKit

/// Tabular view of a recipe (in the style of Cooking for Engineers): ingredients in rows on the left and, to the
/// right, one block per step spanning the rows of what it combines. Opened from cook mode and from the recipe page.
struct TabularRecipeView: View {
    let title: String
    let ingredientLines: [String]
    let stepLines: [String]
    /// Line already scaled and converted to the chosen units.
    let displayLine: (Int) -> String
    /// "× 2 · Metric", or nothing if there are no changes.
    var subtitle: String?

    @Environment(\.dismiss) private var dismiss
    @Environment(\.displayScale) private var displayScale
    @State private var selected: Int?
    @State private var detail: StepRef?

    @ScaledMetric(relativeTo: .subheadline) private var minRowHeight: CGFloat = 44
    @ScaledMetric(relativeTo: .footnote) private var columnWidth: CGFloat = 134
    @ScaledMetric(relativeTo: .subheadline) private var ingredientWidth: CGFloat = 128

    private var table: TabularRecipe { TabularRecipe.build(ingredients: ingredientLines, steps: stepLines) }
    private var hairline: CGFloat { 1 / displayScale }

    var body: some View {
        let table = table
        NavigationStack {
            GeometryReader { geo in
                let leftWidth = min(ingredientWidth, max(geo.size.width * 0.32, 110))
                ScrollView(.vertical) {
                    VStack(alignment: .leading, spacing: 20) {
                        if !table.unanchoredSteps.isEmpty { unanchoredSection(table) }
                        if !table.rows.isEmpty {
                            // If they fit, the step columns share the available width.
                            let fill = (geo.size.width - 32 - leftWidth) / CGFloat(max(table.columnCount, 1))
                            grid(table, leftWidth: leftWidth, columnWidth: max(columnWidth, fill))
                        } else if !table.steps.isEmpty {
                            Text("No se han encontrado ingredientes en el texto de los pasos.")
                                .font(.subheadline)
                                .foregroundStyle(.secondary)
                        }
                        if !table.unused.isEmpty { unusedSection(table) }
                        if table.steps.isEmpty && table.unused.isEmpty {
                            Text("Esta receta no tiene ingredientes ni pasos.")
                                .font(.subheadline)
                                .foregroundStyle(.secondary)
                        }
                    }
                    .padding(16)
                }
            }
            .background(Color(.systemGroupedBackground).ignoresSafeArea())
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .principal) { Group {
                    VStack(spacing: 0) {
                        Text("Vista tabular").font(.headline)
                        Text(subtitle.map { "\(title) · \($0)" } ?? title)
                            .font(.caption)
                            .foregroundStyle(.secondary)
                            .lineLimit(1)
                    }
                    .accessibilityElement(children: .combine)
                }.tint(.primary) }
                ToolbarItem(placement: .confirmationAction) {
                    Button("Listo") { dismiss() }
                }
            }
            .task {
                // Debugging: -openTableStep <n> opens step n (from 1).
                if let n = LaunchArgs.value("-openTableStep").flatMap(Int.init), n >= 1, n <= table.steps.count {
                    selected = n - 1
                    try? await Task.sleep(for: .milliseconds(500))
                    detail = StepRef(id: n - 1)
                }
            }
            .sheet(item: $detail) { ref in
                TabularStepSheet(table: table, step: ref.id, displayLine: displayLine) { selected = $0 }
                    .presentationDetents([.medium, .large])
            }
        }
    }

    // MARK: - Table

    private func grid(_ table: TabularRecipe, leftWidth: CGFloat, columnWidth: CGFloat) -> some View {
        let heights = rowHeights(table, leftWidth: leftWidth, columnWidth: columnWidth)
        var tops: [CGFloat] = [0]
        for h in heights { tops.append(tops.last! + h) }
        let height = tops.last ?? 0
        let highlighted = selected.flatMap { table.rows(forStep: $0) }
        return HStack(alignment: .top, spacing: 0) {
            // Fixed ingredients column: only the steps part scrolls.
            VStack(spacing: 0) {
                ForEach(Array(table.rows.enumerated()), id: \.offset) { index, row in
                    ingredientCell(row.ingredient, width: leftWidth, height: heights[index],
                                   highlighted: highlighted?.contains(index) == true,
                                   value: String(localized: "Se usa en el paso \(table.steps[row.step].number)"))
                }
            }
            .overlay(alignment: .trailing) {
                Rectangle().fill(Color(.separator)).frame(width: hairline * 2)
            }
            .zIndex(1)
            ScrollView(.horizontal) {
                ZStack(alignment: .topLeading) {
                    ForEach(Array(table.rows.enumerated()), id: \.offset) { index, row in
                        if row.leaderEnd > 0 {
                            leader(highlighted: highlighted?.contains(index) == true)
                                .frame(width: CGFloat(row.leaderEnd) * columnWidth, height: heights[index])
                                .offset(y: tops[index])
                        }
                    }
                    ForEach(table.blocks, id: \.step) { block in
                        stepCell(table, block)
                            .frame(width: CGFloat(block.columns.count) * columnWidth,
                                   height: tops[block.rows.upperBound + 1] - tops[block.rows.lowerBound])
                            .offset(x: CGFloat(block.columns.lowerBound - 1) * columnWidth,
                                    y: tops[block.rows.lowerBound])
                    }
                }
                .frame(width: CGFloat(table.columnCount) * columnWidth, height: height, alignment: .topLeading)
            }
            .scrollIndicators(.visible)
        }
        .background(Color(.secondarySystemGroupedBackground))
        .clipShape(RoundedRectangle(cornerRadius: 12, style: .continuous))
        .overlay(RoundedRectangle(cornerRadius: 12, style: .continuous).strokeBorder(Color(.separator), lineWidth: hairline))
        .animation(.snappy(duration: 0.2), value: selected)
    }

    /// Height of each row: what its ingredient needs and, if a step doesn't fit in the rows it spans, the missing
    /// gap is shared among them. This way each step's full text is visible without truncation.
    private func rowHeights(_ table: TabularRecipe, leftWidth: CGFloat, columnWidth: CGFloat) -> [CGFloat] {
        let ingredientFont = UIFont.preferredFont(forTextStyle: .subheadline)
        let stepFont = UIFont.preferredFont(forTextStyle: .footnote)
        var heights = table.rows.map { row in
            max(minRowHeight, Self.textHeight(displayLine(row.ingredient), font: ingredientFont, width: leftWidth - 20) + 20)
        }
        // Small blocks first, so the large ones only add what's still missing.
        for block in table.blocks.sorted(by: { $0.rows.count < $1.rows.count }) {
            let text = "\(table.steps[block.step].number)  " + table.steps[block.step].text
            let width = CGFloat(block.columns.count) * columnWidth - 20
            let needed = Self.textHeight(text, font: stepFont, width: width) + 20
            let current = block.rows.reduce(0) { $0 + heights[$1] }
            if needed > current {
                let extra = (needed - current) / CGFloat(block.rows.count)
                for r in block.rows { heights[r] += extra }
            }
        }
        return heights.map { $0.rounded(.up) }
    }

    private static func textHeight(_ text: String, font: UIFont, width: CGFloat) -> CGFloat {
        let rect = (text as NSString).boundingRect(with: CGSize(width: max(width, 20), height: .greatestFiniteMagnitude),
                                                   options: [.usesLineFragmentOrigin, .usesFontLeading],
                                                   attributes: [.font: font], context: nil)
        // Margin for the bold quantities.
        return ceil(rect.height) + 2
    }

    private func ingredientCell(_ index: Int, width: CGFloat, height: CGFloat, highlighted: Bool, value: String?) -> some View {
        let line = displayLine(index)
        return Text(Self.emphasizedQuantity(line))
            .font(.subheadline)
            .foregroundStyle(.primary)
            .multilineTextAlignment(.leading)
            .fixedSize(horizontal: false, vertical: true)
            .padding(.horizontal, 10)
            .frame(width: width, height: height, alignment: .leading)
            .background(highlighted ? AnyShapeStyle(.tint.opacity(0.14)) : AnyShapeStyle(Color.clear))
            .overlay(alignment: .bottom) { Rectangle().fill(Color(.separator)).frame(height: hairline) }
            .accessibilityElement(children: .ignore)
            .accessibilityLabel(line)
            .accessibilityValue(value ?? "")
    }

    /// Gap between an ingredient and the (rightmost) step it enters: a dotted guide.
    private func leader(highlighted: Bool) -> some View {
        Rectangle().fill(highlighted ? AnyShapeStyle(.tint.opacity(0.08)) : AnyShapeStyle(Color.clear))
            .overlay {
                Line()
                    .stroke(highlighted ? AnyShapeStyle(.tint) : AnyShapeStyle(Color(.tertiaryLabel)),
                            style: StrokeStyle(lineWidth: 1, dash: [2, 4]))
                    .frame(height: 1)
                    .padding(.horizontal, 8)
            }
            .overlay(alignment: .bottom) { Rectangle().fill(Color(.separator)).frame(height: hairline) }
            .accessibilityHidden(true)
    }

    private func stepCell(_ table: TabularRecipe, _ block: TabularRecipe.Block) -> some View {
        let step = table.steps[block.step]
        let isSelected = selected == block.step
        return Button {
            selected = block.step
            detail = StepRef(id: block.step)
        } label: {
            // Number embedded in the text (as in Cooking for Engineers) so it doesn't steal width from the column.
            (Text("\(step.number)  ").font(.footnote.weight(.heavy).monospacedDigit()).foregroundStyle(.tint)
             + Text(step.text).font(.footnote).foregroundStyle(.primary))
                .multilineTextAlignment(.leading)
                .fixedSize(horizontal: false, vertical: true)
                .frame(maxWidth: .infinity, alignment: .leading)
            .padding(10)
            .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .leading)
            .background(isSelected ? AnyShapeStyle(.tint.opacity(0.14)) : AnyShapeStyle(Color(.secondarySystemGroupedBackground)))
            .overlay {
                Rectangle().strokeBorder(isSelected ? AnyShapeStyle(.tint) : AnyShapeStyle(Color(.separator)),
                                         lineWidth: isSelected ? 1.5 : hairline)
            }
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityElement(children: .ignore)
        .accessibilityLabel("Paso \(step.number)")
        .accessibilityValue(stepAccessibilityValue(table, block))
        .accessibilityHint("Muestra el paso completo")
        .accessibilityAddTraits(.isButton)
    }

    private func stepAccessibilityValue(_ table: TabularRecipe, _ block: TabularRecipe.Block) -> String {
        let names = block.rows.map { IngredientParser.parse(displayLine(table.rows[$0].ingredient)).name }
        let summary = TabularRecipe.summary(table.steps[block.step].text, maxLength: 200)
        return names.isEmpty ? summary : String(localized: "\(summary). Con: \(ListFormatter.localizedString(byJoining: names))",
                                                       comment: "Resumen de un paso seguido de sus ingredientes (accesibilidad)")
    }

    // MARK: - Extra sections

    private func unanchoredSection(_ table: TabularRecipe) -> some View {
        VStack(alignment: .leading, spacing: 8) {
            sectionHeader("Sin ingredientes")
            VStack(spacing: 0) {
                ForEach(table.unanchoredSteps, id: \.self) { index in
                    let step = table.steps[index]
                    Button {
                        selected = index
                        detail = StepRef(id: index)
                    } label: {
                        HStack(alignment: .firstTextBaseline, spacing: 10) {
                            StepNumber(number: step.number, selected: selected == index)
                            Text(TabularRecipe.summary(step.text, maxLength: 80))
                                .font(.subheadline)
                                .foregroundStyle(.primary)
                                .multilineTextAlignment(.leading)
                            Spacer(minLength: 0)
                        }
                        .padding(10)
                        .contentShape(Rectangle())
                    }
                    .buttonStyle(.plain)
                    .accessibilityElement(children: .ignore)
                    .accessibilityLabel("Paso \(step.number)")
                    .accessibilityValue(TabularRecipe.summary(step.text, maxLength: 200))
                    .accessibilityHint("Muestra el paso completo")
                    .accessibilityAddTraits(.isButton)
                    if index != table.unanchoredSteps.last { Divider().padding(.leading, 10) }
                }
            }
            .background(Color(.secondarySystemGroupedBackground), in: RoundedRectangle(cornerRadius: 10, style: .continuous))
            .overlay(RoundedRectangle(cornerRadius: 10, style: .continuous).strokeBorder(Color(.separator), lineWidth: hairline))
        }
    }

    private func unusedSection(_ table: TabularRecipe) -> some View {
        VStack(alignment: .leading, spacing: 8) {
            sectionHeader("No aparecen en los pasos")
            VStack(spacing: 0) {
                ForEach(table.unused, id: \.self) { index in
                    Text(Self.emphasizedQuantity(displayLine(index)))
                        .font(.subheadline)
                        .frame(maxWidth: .infinity, alignment: .leading)
                        .padding(.horizontal, 10)
                        .padding(.vertical, 12)
                        .accessibilityLabel(displayLine(index))
                    if index != table.unused.last { Divider().padding(.leading, 10) }
                }
            }
            .background(Color(.secondarySystemGroupedBackground), in: RoundedRectangle(cornerRadius: 10, style: .continuous))
            .overlay(RoundedRectangle(cornerRadius: 10, style: .continuous).strokeBorder(Color(.separator), lineWidth: hairline))
        }
    }

    private func sectionHeader(_ text: LocalizedStringKey) -> some View {
        Text(text)
            .font(.footnote.weight(.semibold))
            .foregroundStyle(.secondary)
            .textCase(.uppercase)
            .padding(.leading, 4)
            .accessibilityAddTraits(.isHeader)
    }

    /// Quantity (and unit) in bold: "**600 g** de patatas".
    static func emphasizedQuantity(_ line: String) -> AttributedString {
        var text = AttributedString(line)
        let parsed = IngredientParser.parse(line)
        guard IngredientFormatStore.shared.format.boldQuantity, parsed.original == line, let range = parsed.quantityRange else { return text }
        var end = range.upperBound
        if parsed.unit != nil {
            let rest = line[end...]
            let skipped = rest.prefix { $0 == " " }
            let word = rest.dropFirst(skipped.count).prefix { !$0.isWhitespace }
            if !word.isEmpty { end = word.endIndex }
        }
        if let lower = AttributedString.Index(range.lowerBound, within: text),
           let upper = AttributedString.Index(end, within: text) {
            text[lower..<upper].font = .subheadline.weight(.semibold)
        }
        return text
    }
}

private struct StepRef: Identifiable {
    let id: Int
}

private struct Line: Shape {
    func path(in rect: CGRect) -> Path {
        Path { p in
            p.move(to: CGPoint(x: rect.minX, y: rect.midY))
            p.addLine(to: CGPoint(x: rect.maxX, y: rect.midY))
        }
    }
}

private struct StepNumber: View {
    let number: Int
    let selected: Bool
    @ScaledMetric(relativeTo: .caption) private var size: CGFloat = 22

    var body: some View {
        Text("\(number)")
            .font(.caption.weight(.bold).monospacedDigit())
            .foregroundStyle(selected ? AnyShapeStyle(Color.onBrand) : AnyShapeStyle(.secondary))
            .frame(minWidth: size, minHeight: size)
            .background(selected ? AnyShapeStyle(Color.brand) : AnyShapeStyle(Color(.tertiarySystemFill)), in: Circle())
            .accessibilityHidden(true)
    }
}

/// Full text of a step with its ingredients; arrows to go to the previous or next one.
private struct TabularStepSheet: View {
    let table: TabularRecipe
    let displayLine: (Int) -> String
    let onSelect: (Int) -> Void
    @State private var step: Int
    @Environment(\.dismiss) private var dismiss

    init(table: TabularRecipe, step: Int, displayLine: @escaping (Int) -> String, onSelect: @escaping (Int) -> Void) {
        self.table = table
        self.displayLine = displayLine
        self.onSelect = onSelect
        _step = State(initialValue: step)
    }

    private func go(_ index: Int) {
        step = index
        onSelect(index)
    }

    var body: some View {
        let s = table.steps[step]
        let rows = table.rows(forStep: step).map { range in range.map { table.rows[$0].ingredient } } ?? []
        let direct = Set(s.mentioned)
        NavigationStack {
            List {
                Section {
                    VStack(alignment: .leading, spacing: 6) {
                        if let section = s.section {
                            Text(section).font(.footnote.weight(.semibold)).foregroundStyle(.tint)
                        }
                        Text(s.text).font(.body)
                    }
                    .padding(.vertical, 4)
                }
                if !rows.isEmpty {
                    Section {
                        ForEach(rows, id: \.self) { index in
                            HStack {
                                Text(TabularRecipeView.emphasizedQuantity(displayLine(index))).font(.subheadline)
                                Spacer(minLength: 8)
                                if !direct.contains(index) {
                                    Text("De un paso anterior").font(.caption).foregroundStyle(.secondary)
                                }
                            }
                            .accessibilityElement(children: .combine)
                        }
                    } header: {
                        Text("Ingredientes")
                    }
                }
            }
            .navigationTitle("Paso \(s.number) de \(table.steps.count)")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .confirmationAction) { Button("OK") { dismiss() } }
                ToolbarItemGroup(placement: .bottomBar) { Group {
                    Button { go(step - 1) } label: { Label("Paso anterior", systemImage: "chevron.left") }
                        .disabled(step == 0)
                    Spacer()
                    Button { go(step + 1) } label: { Label("Paso siguiente", systemImage: "chevron.right") }
                        .disabled(step >= table.steps.count - 1)
                }.tint(.primary) }
            }
        }
    }
}
