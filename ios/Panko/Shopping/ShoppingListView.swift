import SwiftUI
import SwiftData
import PankoKit

/// How the shopping list groups pending items.
enum ShoppingGrouping: String {
    case aisle, recipe
}

/// Shopping list: aisles (or recipes), editable rows with the quantity in bold, checkboxes that send the
/// item to "Purchased" (or hide it, depending on Settings), floating card to add several in a row.
struct ShoppingListView: View {
    @Environment(\.modelContext) private var context
    @Query(filter: #Predicate<ShoppingItem> { !$0.trashed && !$0.offSpace }, sort: \ShoppingItem.createdAt)
    private var items: [ShoppingItem]
    @AppStorage(Prefs.autoHideChecked) private var autoHide = false
    @AppStorage("shopping.checkedCollapsed") private var checkedCollapsed = false
    /// "aisle" (default) or "recipe": how pending items are grouped.
    @AppStorage("shopping.groupBy") private var groupBy = ShoppingGrouping.aisle

    @State private var showEntry = LaunchArgs.has("-shoppingEntry")
    @State private var confirmClear = false
    @State private var pending: Set<UUID> = []
    /// Pending waits before moving/hiding a checked item (cancelled when unchecked).
    @State private var pendingTasks: [UUID: Task<Void, Never>] = [:]
    @State private var editing: UUID?
    @State private var toast: String?

    private var unchecked: [ShoppingItem] { items.filter { !$0.isChecked } }
    private var checked: [ShoppingItem] { items.filter(\.isChecked).sorted { $0.updatedAt > $1.updatedAt } }

    private var grouped: [(ShoppingCategory, [ShoppingItem])] {
        let open = unchecked
        return ShoppingCategorizer.categories.compactMap { category in
            let inCategory = open.filter { $0.category == category.id }
            return inCategory.isEmpty ? nil : (category, inCategory)
        } + unknownCategory(open)
    }

    /// Pending items grouped by the recipes they are for, in order of appearance (an item for several recipes is
    /// under each of them); manual ones last.
    private var groupedByRecipe: [(title: String, items: [ShoppingItem])] {
        let open = unchecked
        var refs: [ShoppingRecipeRef] = []
        for item in open {
            for r in item.recipes where !refs.contains(where: { ShoppingRecipes.same($0, r) }) { refs.append(r) }
        }
        var groups = refs.map { ref in
            (title: ref.title, items: open.filter { $0.recipes.contains { ShoppingRecipes.same($0, ref) } })
        }
        let manual = open.filter { $0.recipes.isEmpty }
        if !manual.isEmpty { groups.append((String(localized: "Añadido a mano"), manual)) }
        return groups
    }

    /// Items with an unknown aisle (e.g. from another version) go to "Other".
    private func unknownCategory(_ open: [ShoppingItem]) -> [(ShoppingCategory, [ShoppingItem])] {
        let known = Set(ShoppingCategorizer.categories.map(\.id))
        let rest = open.filter { !known.contains($0.category) }
        return rest.isEmpty ? [] : [(ShoppingCategorizer.category(id: "other"), rest)]
    }

    var body: some View {
        NavigationStack {
            Group {
                if items.isEmpty && !showEntry {
                    emptyState
                } else {
                    list
                }
            }
            .navigationTitle("Compra")
            .toolbar { toolbar }
            .safeAreaInset(edge: .bottom) {
                if showEntry {
                    ShoppingEntryCard(isPresented: $showEntry) { text in
                        ShoppingService.addLines([text], recipe: nil, to: context)
                    }
                    .transition(.move(edge: .bottom).combined(with: .opacity))
                }
            }
            .overlay(alignment: .bottom) {
                if let toast, !showEntry {
                    ToastView(text: toast, systemImage: "checkmark.circle.fill")
                        .padding(.bottom, 16)
                        .transition(.move(edge: .bottom).combined(with: .opacity))
                }
            }
            .animation(.snappy, value: showEntry)
            .confirmationDialog("¿Vaciar la lista de la compra?", isPresented: $confirmClear, titleVisibility: .visible) {
                Button("Vaciar lista", role: .destructive) {
                    withAnimation { for item in items { item.softDelete() } }
                    try? context.save()
                }
            } message: {
                Text("Se borrarán \(items.count) artículos.")
            }
        }
    }

    // MARK: - List

    private var list: some View {
        List {
            if unchecked.isEmpty && !items.isEmpty {
                Section {
                    Label("¡Todo comprado!", systemImage: "checkmark.seal.fill")
                        .foregroundStyle(.tint)
                        .font(.headline)
                }
            }
            if groupBy == .recipe {
                ForEach(Array(groupedByRecipe.enumerated()), id: \.offset) { _, group in
                    Section {
                        ForEach(group.items) { item in row(item, inRecipeGroup: true) }
                    } header: {
                        Label(group.title, systemImage: "book.closed")
                            .font(.subheadline.weight(.semibold))
                            .foregroundStyle(.tint)
                            .textCase(nil)
                    }
                }
            } else {
                ForEach(grouped, id: \.0.id) { category, items in
                    Section {
                        ForEach(items) { item in row(item) }
                    } header: {
                        Label(category.aisleDisplayName, systemImage: category.symbol)
                            .font(.subheadline.weight(.semibold))
                            .foregroundStyle(.tint)
                            .textCase(nil)
                    }
                }
            }
            if !checked.isEmpty && !autoHide {
                Section {
                    if !checkedCollapsed {
                        ForEach(checked) { item in row(item) }
                    }
                } header: {
                    Button {
                        withAnimation(.snappy) { checkedCollapsed.toggle() }
                    } label: {
                        HStack(spacing: 6) {
                            Text("Comprados")
                            Text(verbatim: "\(checked.count)").foregroundStyle(.secondary)
                            Spacer()
                            Image(systemName: "chevron.down")
                                .rotationEffect(.degrees(checkedCollapsed ? -90 : 0))
                                .foregroundStyle(.tint)
                        }
                        .font(.subheadline.weight(.semibold))
                        .textCase(nil)
                        .contentShape(Rectangle())
                    }
                    .buttonStyle(.plain)
                    .accessibilityLabel(checkedCollapsed ? "Mostrar comprados" : "Ocultar comprados")
                }
            }
        }
        .listStyle(.insetGrouped)
        .scrollDismissesKeyboard(.interactively)
        .animation(.snappy, value: items.map(\.isChecked))
    }

    private func row(_ item: ShoppingItem, inRecipeGroup: Bool = false) -> some View {
        ShoppingRow(item: item,
                    inRecipeGroup: inRecipeGroup,
                    showsChecked: item.isChecked || pending.contains(item.id),
                    isEditing: Binding(get: { editing == item.id }, set: { editing = $0 ? item.id : nil }),
                    toggle: { toggle(item) },
                    commit: { text in update(item, text) })
            .swipeActions(edge: .trailing, allowsFullSwipe: true) {
                DestructiveMenuButton(String(localized: "Eliminar"), systemImage: "trash") { delete(item) }
            }
            .neutralContextMenu {
                Button { toggle(item) } label: {
                    item.isChecked
                        ? Label("Marcar como pendiente", systemImage: "circle")
                        : Label("Marcar como comprado", systemImage: "checkmark.circle")
                }
                Button { editing = item.id } label: { Label("Editar", systemImage: "pencil") }
                Menu {
                    Picker("Pasillo", selection: Binding(get: { item.category }, set: { setCategory(item, $0) })) {
                        ForEach(ShoppingCategorizer.categories) { Label($0.aisleDisplayName, systemImage: $0.symbol).tag($0.id) }
                    }
                } label: { Label("Pasillo", systemImage: "square.grid.2x2") }
                .tint(.primary)
                Section {
                    DestructiveMenuButton(String(localized: "Eliminar"), systemImage: "trash") { delete(item) }
                }
            }
    }

    // MARK: - Bar

    @ToolbarContentBuilder private var toolbar: some ToolbarContent {
        ToolbarItemGroup(placement: .topBarTrailing) { Group {
            Button { showEntry = true } label: { NavDisc(systemImage: "plus") }
                .accessibilityLabel("Añadir artículo")
            Menu {
                ControlGroup {
                    Button {
                        UIPasteboard.general.string = ShoppingService.copyText(items)
                        flash(String(localized: "Lista copiada"))
                    } label: { Label("Copiar", systemImage: "doc.on.clipboard") }
                    ShareLink(item: ShoppingService.copyText(items)) { Label("Compartir", systemImage: "square.and.arrow.up") }
                }
                .controlGroupStyle(.compactMenu)
                .disabled(unchecked.isEmpty)
                Section {
                    Picker(selection: $groupBy) {
                        Label("Por pasillo", systemImage: "square.grid.2x2").tag(ShoppingGrouping.aisle)
                        Label("Por receta", systemImage: "book.closed").tag(ShoppingGrouping.recipe)
                    } label: {
                        Label("Agrupar", systemImage: "rectangle.3.group")
                    }
                    .pickerStyle(.menu)
                    Button { uncheckAll() } label: { Label("Desmarcar todo", systemImage: "circle") }
                        .disabled(checked.isEmpty)
                }
                Section {
                    DestructiveMenuButton(String(localized: "Quitar comprados"), systemImage: "checkmark.circle") {
                        withAnimation { for item in checked { item.softDelete() } }
                        try? context.save()
                    }
                    .disabled(checked.isEmpty)
                    DestructiveMenuButton(String(localized: "Vaciar lista"), systemImage: "trash") { confirmClear = true }
                        .disabled(items.isEmpty)
                }
            } label: { NavDisc(systemImage: "ellipsis") }
            .tint(.primary)
            .accessibilityLabel("Acciones de la compra")
        }.tint(.primary) }
    }

    private var emptyState: some View {
        VStack(spacing: 10) {
            Image(systemName: "basket")
                .font(.system(size: 46, weight: .light))
                .foregroundStyle(.secondary)
            Text("Sin compra").font(.headline)
            Text("Tu lista de la compra está vacía.\nAñade artículos o los ingredientes de una receta o del plan.")
                .font(.subheadline)
                .foregroundStyle(.secondary)
                .multilineTextAlignment(.center)
            Button { showEntry = true } label: { Label("Añadir artículo", systemImage: "plus") }
                .accentProminentButton()
                .buttonBorderShape(.capsule)
                .padding(.top, 8)
        }
        .padding(32)
        .frame(maxWidth: .infinity, maxHeight: .infinity)
    }

    // MARK: - Actions

    private func toggle(_ item: ShoppingItem) {
        if item.isChecked {
            withAnimation(.snappy) {
                item.isChecked = false
                item.touch()
            }
            try? context.save()
            return
        }
        let id = item.id
        if pending.contains(id) {
            // Unchecked before it leaves: the wait is cancelled and it stays in the list.
            pendingTasks.removeValue(forKey: id)?.cancel()
            withAnimation(.snappy(duration: 0.2)) { _ = pending.remove(id) }
            return
        }
        // It's checked in place and, after a moment, moves to "Purchased" (or disappears).
        withAnimation(.snappy(duration: 0.2)) { _ = pending.insert(id) }
        let delay: Duration = switch HideCheckedDelay.current {
        case .never: .milliseconds(700)
        case .instant: .milliseconds(1100)
        case .delayed: HideCheckedDelay.delay
        }
        pendingTasks[id] = Task {
            try? await Task.sleep(for: delay)
            guard !Task.isCancelled else { return }
            pendingTasks[id] = nil
            withAnimation(.snappy) {
                pending.remove(id)
                guard let target = items.first(where: { $0.id == id }) else { return }
                ShoppingService.markBought(target)
            }
            try? context.save()
        }
    }

    /// Every purchased item goes back to the pending list.
    private func uncheckAll() {
        for task in pendingTasks.values { task.cancel() }
        pendingTasks.removeAll()
        withAnimation(.snappy) {
            pending.removeAll()
            for item in checked {
                item.isChecked = false
                item.touch()
            }
        }
        try? context.save()
    }

    private func update(_ item: ShoppingItem, _ text: String) {
        let trimmed = text.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty else { delete(item); return }
        let p = IngredientParser.parse(trimmed)
        let name = p.name.isEmpty ? trimmed : p.name
        let quantity = p.quantity.map { max($0, p.quantityMax ?? 0) }
        guard name != item.name || quantity != item.quantity || p.unit != item.unit else { return }
        if ShoppingCategorizer.mergeKey(name: name) != ShoppingCategorizer.mergeKey(name: item.name) {
            item.category = ShoppingCategorizer.categorize(name)
        }
        item.name = name
        item.quantity = quantity
        item.unit = p.unit
        item.touch()
        try? context.save()
    }

    private func setCategory(_ item: ShoppingItem, _ category: String) {
        guard item.category != category else { return }
        withAnimation { item.category = category; item.touch() }
        try? context.save()
    }

    private func delete(_ item: ShoppingItem) {
        withAnimation { item.softDelete() }
        try? context.save()
    }

    private func flash(_ text: String) {
        withAnimation(.snappy) { toast = text }
        Task {
            try? await Task.sleep(for: .seconds(1.6))
            withAnimation(.snappy) { if toast == text { toast = nil } }
        }
    }
}

// MARK: - Aisles

extension ShoppingCategory {
    /// Aisle name in the system language. Items store the id (`produce`, `meat`…) and the
    /// PankoKit title is in Spanish, so it's translated here by id.
    var aisleDisplayName: String {
        switch id {
        case "produce": String(localized: "Frutas y verduras")
        case "meat": String(localized: "Carne y pescado")
        case "dairy": String(localized: "Lácteos y huevos")
        case "bakery": String(localized: "Panadería")
        case "pantry": String(localized: "Despensa")
        case "spices": String(localized: "Especias")
        case "frozen": String(localized: "Congelados")
        case "drinks": String(localized: "Bebidas")
        case "other": String(localized: "Otros", comment: "Pasillo de la compra para lo que no encaja en otro")
        default: title
        }
    }
}

// MARK: - Row

private struct ShoppingRow: View {
    let item: ShoppingItem
    /// Listed under one of its recipes: the recipe names show only when there are several.
    var inRecipeGroup = false
    let showsChecked: Bool
    @Binding var isEditing: Bool
    let toggle: () -> Void
    let commit: (String) -> Void

    @State private var text = ""
    @FocusState private var focused: Bool

    var body: some View {
        HStack(alignment: .firstTextBaseline, spacing: 12) {
            Button(action: toggle) {
                ZStack {
                    RoundedRectangle(cornerRadius: 7, style: .continuous)
                        .fill(showsChecked ? AnyShapeStyle(Color.brand) : AnyShapeStyle(Color.raisedSurface))
                    // Mac: a visible edge, as a native checkbox (the fill alone vanishes on the white card).
                    if ProcessInfo.isMac && !showsChecked {
                        RoundedRectangle(cornerRadius: 6, style: .continuous)
                            .strokeBorder(Color.secondary.opacity(0.45), lineWidth: 1)
                    }
                    if showsChecked {
                        Image(systemName: "checkmark")
                            .font(.system(size: 13, weight: .bold))
                            .foregroundStyle(Color.onBrand)
                            .transition(.scale.combined(with: .opacity))
                    }
                }
                .frame(width: ProcessInfo.isMac ? 18 : 24, height: ProcessInfo.isMac ? 18 : 24)
                // The check is its own target, larger than the box (the rest of the row edits the item).
                .padding(10)
                .contentShape(Rectangle())
                .padding(-10)
            }
            .buttonStyle(.plain)
            .alignmentGuide(.firstTextBaseline) { $0[VerticalAlignment.center] + 6 }
            .accessibilityLabel(showsChecked ? "Desmarcar \(item.name)" : "Marcar \(item.name)")
            .accessibilityAddTraits(.isToggle)

            VStack(alignment: .leading, spacing: 2) {
                if isEditing {
                    TextField("Artículo", text: $text)
                        .focused($focused)
                        .submitLabel(.done)
                        .onSubmit { finish() }
                        .onAppear {
                            text = [item.quantityText, item.name].compactMap { $0 }.joined(separator: " ")
                            focused = true
                        }
                        .onChange(of: focused) { _, isFocused in if !isFocused { finish() } }
                } else {
                    (item.quantityText.map { Text($0 + " ").fontWeight(.bold) } ?? Text(""))
                        .foregroundColor(showsChecked ? .secondary : .primary)
                    + Text(item.name).foregroundColor(showsChecked ? .secondary : .primary)
                }
                let recipes = item.recipes.map(\.title)
                if !recipes.isEmpty, !isEditing, !(inRecipeGroup && recipes.count < 2) {
                    ShoppingRecipesLabel(titles: recipes)
                }
            }
            .strikethrough(item.isChecked, color: .secondary)
            .frame(maxWidth: .infinity, alignment: .leading)
            .contentShape(Rectangle())
            // Tapping the text edits the item (bought ones too); checking it off is only the box's.
            .onTapGesture { if !isEditing { isEditing = true } }
            .modifier(EditRowAccessibility(active: !isEditing, name: item.name,
                                           value: ([item.quantityText] + item.recipes.map(\.title)).compactMap { $0 }.joined(separator: ", "),
                                           edit: { isEditing = true }))
        }
        .padding(.vertical, 3)
        .accessibilityAddTraits(showsChecked ? .isSelected : [])
    }

    private func finish() {
        guard isEditing else { return }
        commit(text)
        isEditing = false
    }
}

/// VoiceOver: the row's text is one button, "Edit <item>", with its quantity and recipe as the value.
private struct EditRowAccessibility: ViewModifier {
    let active: Bool
    let name: String
    let value: String
    let edit: () -> Void

    func body(content: Content) -> some View {
        if active {
            content
                .accessibilityElement(children: .ignore)
                .accessibilityLabel("Editar \(name)")
                .accessibilityValue(value)
                .accessibilityAddTraits(.isButton)
                .accessibilityAction { edit() }
        } else {
            content
        }
    }
}

// MARK: - Add card

/// Floating card above the keyboard: "Done", large field and "+" to add and keep going.
struct ShoppingEntryCard: View {
    @Binding var isPresented: Bool
    let onAdd: (String) -> Void

    @State private var text = ""
    @State private var added: [String] = []
    @FocusState private var focused: Bool

    var body: some View {
        VStack(spacing: 10) {
            HStack {
                Button("Listo") {
                    commit()
                    focused = false
                    isPresented = false
                }
                .font(.subheadline.weight(.semibold))
                .foregroundStyle(Color.onBrand)
                .padding(.horizontal, 14)
                .frame(height: 32)
                .background(Color.brand, in: Capsule())
                Spacer()
                if let last = added.last {
                    Label(added.count == 1 ? String(localized: "«\(last)» añadido") : String(localized: "\(added.count) añadidos"), systemImage: "checkmark.circle.fill")
                        .font(.footnote.weight(.semibold))
                        .foregroundStyle(.secondary)
                        .lineLimit(1)
                        .transition(.opacity)
                }
                Spacer()
                Button(action: commit) {
                    Image(systemName: "plus")
                        .font(.system(size: 16, weight: .bold))
                        .frame(width: 32, height: 32)
                        .background(Color.raisedSurface, in: Circle())
                }
                .disabled(text.trimmingCharacters(in: .whitespaces).isEmpty)
                .accessibilityLabel("Añadir y seguir")
            }
            .buttonStyle(.plain)
            .foregroundStyle(.tint)
            TextField("Artículo", text: $text)
                .font(.title2.weight(.medium))
                .multilineTextAlignment(.center)
                .focused($focused)
                .submitLabel(.next)
                .onSubmit {
                    commit()
                    focused = true
                }
                .padding(.vertical, 6)
            Text("p. ej. «2 l de leche» o «6 huevos»")
                .font(.caption)
                .foregroundStyle(.tertiary)
        }
        .padding(16)
        .background(Color.surface, in: RoundedRectangle(cornerRadius: 24, style: .continuous))
        .overlay { RoundedRectangle(cornerRadius: 24, style: .continuous).strokeBorder(Color.primary.opacity(0.06)) }
        .shadow(color: .black.opacity(0.18), radius: 16, y: 4)
        .padding(.horizontal, 12)
        .padding(.bottom, 8)
        .onAppear { focused = true }
        .animation(.snappy, value: added)
    }

    private func commit() {
        let trimmed = text.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty else { return }
        onAdd(trimmed)
        added.append(trimmed)
        text = ""
    }
}

/// The recipes an item is for, under its name (AR §4.2): one comma-separated list, up to two lines, so a long first
/// title doesn't hide the others.
struct ShoppingRecipesLabel: View {
    let titles: [String]

    var body: some View {
        HStack(alignment: .firstTextBaseline, spacing: 4) {
            Image(systemName: titles.count > 1 ? "books.vertical" : "book.closed").imageScale(.small)
            Text(titles.joined(separator: ", "))
                .lineLimit(2)
        }
        .font(.caption)
        .foregroundStyle(.secondary)
    }
}
