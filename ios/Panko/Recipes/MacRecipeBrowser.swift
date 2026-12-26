import SwiftUI
import SwiftData

// Mac recipe browser: the sidebar picks a folder / tag / "Recipes", the middle column is a dense,
// sortable list (arrow keys move the selection) and the right column shows the selected recipe,
// like Notes or Mail. iPhone and iPad keep the card grid and push navigation (`RecipesStack`).

/// Middle column: recipes of a folder, tag or the whole library. List or grid, multi-select (⌘/⇧-click in the
/// list, or "Select" for clicks to toggle) with the iPhone bulk actions, and a multi-tag filter.
struct MacRecipeList: View {
    let filter: RecipeFilter
    /// Recipe shown in the detail column.
    @Binding var selection: UUID?

    @Environment(\.scopesSearch) private var scopesSearch
    @Environment(\.modelContext) private var context
    /// Visible recipes (`RecipeLibrary`: a `@Query` here fetched them all again on every redraw).
    private var recipes: [Recipe] { RecipeLibrary.shared(context).recipes }
    @Query(filter: #Predicate<RecipeCollection> { !$0.trashed && !$0.offSpace }, sort: \RecipeCollection.name)
    private var collections: [RecipeCollection]
    @Query(filter: #Predicate<Tag> { !$0.trashed && !$0.offSpace }, sort: \Tag.name) private var tags: [Tag]
    @AppStorage(LibraryPrefs.sortKey) private var sort: LibrarySort = .date
    @AppStorage(LibraryPrefs.ascendingKey) private var ascending = false
    @AppStorage(LibraryPrefs.macLayoutKey) private var layout: LibraryLayout = .list
    @State private var sheet: RecipeSheet?
    @State private var deleting: [Recipe]?
    /// Selected recipes (one → shown in the detail column; several → bulk actions).
    @State private var selected: Set<UUID> = []
    /// "Select": clicks toggle recipes instead of opening them.
    @State private var selecting = false
    @State private var tagFilter: Set<UUID> = []
    @State private var pdfExport: RecipePDFExport?
    @State private var pankoFile: PankoFile?
    @State private var pankoName = ""
    @State private var exportError: String?
    /// Bumped when the cook history changes, so "Recent" re-reads it.
    @State private var historyTick = 0
    @State private var cutoutBatch: CutoutBatchRequest?

    private var folderID: UUID? { if case .folder(let id) = filter { id } else { nil } }
    private var tagID: UUID? { if case .tag(let id) = filter { id } else { nil } }

    private var title: String {
        switch filter {
        case .all: String(localized: "Recetas")
        case .recent: String(localized: RecentRecipes.title(recipes))
        case .unsorted: String(localized: "Sin carpeta")
        case .folder(let id): collections.first { $0.id == id }?.name ?? String(localized: "Carpeta")
        case .tag(let id): tags.first { $0.id == id }?.name ?? String(localized: "Etiqueta")
        }
    }

    private var visible: [Recipe] {
        if filter == .recent {
            _ = historyTick
            return RecentRecipes.list(recipes, limit: 30).recipes.filter(matchesTags)
        }
        let list = recipes.filter { filter.matches($0) && matchesTags($0) }
        switch sort {
        case .name:
            return list.sorted {
                let order = $0.title.localizedStandardCompare($1.title)
                return ascending ? order != .orderedDescending : order == .orderedDescending
            }
        case .date:
            return list.sorted { ascending ? $0.createdAt < $1.createdAt : $0.createdAt > $1.createdAt }
        }
    }

    private func matchesTags(_ r: Recipe) -> Bool { tagFilter.allSatisfy { r.tagIDs.contains($0) } }

    private var showsBulkBar: Bool { selecting || selected.count > 1 }

    var body: some View {
        let items = visible
        Group {
            if layout == .grid { grid(items) } else { list(items) }
        }
        .overlay {
            if items.isEmpty {
                ContentUnavailableView {
                    Label("Sin recetas", systemImage: tagFilter.isEmpty ? "book.closed" : "line.3.horizontal.decrease.circle")
                } description: {
                    if !tagFilter.isEmpty {
                        Text("Ninguna receta tiene todas las etiquetas elegidas.")
                    } else if filter == .recent {
                        Text("Aquí aparecerán las recetas que cocines o abras.")
                    } else {
                        Text(filter == .all ? "Importa una receta o créala tú." : "Aquí aparecerán las recetas que añadas.")
                    }
                }
            }
        }
        .safeAreaInset(edge: .bottom) {
            if showsBulkBar { bulkBar(items) }
        }
        .safeAreaInset(edge: .top) {
            // The library's AI offer (device+ai), on the whole-library list only.
            if filter == .all { CutoutAIOfferNotice(request: $cutoutBatch).padding(.horizontal, 12).padding(.top, 6) }
        }
        .cutoutBatchConfirmation($cutoutBatch)
        .navigationTitle(title)
        .navigationSplitViewColumnWidth(min: 260, ideal: layout == .grid ? 420 : 300, max: 640)
        .toolbar { toolbar(items) }
        .recipeActionHost(sheet: $sheet, deleting: $deleting) {
            selected.removeAll()
            selecting = false
            if let selection, !recipes.contains(where: { $0.id == selection }) { self.selection = nil }
        }
        .pdfExport($pdfExport)
        .pankoFileExporter(document: $pankoFile, defaultFilename: pankoName) { exportError = $0.localizedDescription }
        .alert(exportError ?? "", isPresented: Binding(get: { exportError != nil }, set: { if !$0 { exportError = nil } })) {
            Button("OK", role: .cancel) {}
        }
        .modifier(RecipeFileImportHost())
        .onReceive(NotificationCenter.default.publisher(for: CookHistory.didChange)) { _ in historyTick += 1 }
        .onReceive(NotificationCenter.default.publisher(for: MacRecipeList.randomRecipe)) { _ in openRandom() }
        .environment(\.openRecipe) { selectOnly($0.id) }
        .onChange(of: selected) { _, ids in
            if ids.count == 1, let id = ids.first, id != selection { selection = id }
        }
        .onChange(of: selection) { _, id in
            if let id, !selected.contains(id) { selected = [id] }
        }
        .onAppear {
            if let selection { selected = [selection] }
            if scopesSearch {
                switch filter {
                case .all, .unsorted, .recent: SearchCenter.shared.setScope([])
                case .folder(let id): SearchCenter.shared.setScope([.folder(id)])
                case .tag(let id): SearchCenter.shared.setScope([.tag(id)])
                }
            }
        }
    }

    // MARK: Layouts

    private func list(_ items: [Recipe]) -> some View {
        List(selection: $selected) {
            ForEach(items) { recipe in
                // The folder is only worth showing where recipes from several folders are mixed.
                RecipeRow(recipe: recipe,
                          folderName: folderID == nil ? RecipeMeta.folderName(recipe, in: collections) : nil,
                          side: 40)
                    .tag(recipe.id)
                    .contextMenu { RecipeContextMenuItems(recipe: recipe, sheet: $sheet, deleting: $deleting) }
            }
        }
        .listStyle(.inset)
    }

    private func grid(_ items: [Recipe]) -> some View {
        ScrollView {
            LazyVGrid(columns: [GridItem(.adaptive(minimum: 170, maximum: 260), spacing: 14, alignment: .top)], spacing: cutoutRowSpacing(14)) {
                ForEach(items) { recipe in
                    Button { click(recipe.id) } label: {
                        RecipeCard(recipe: recipe, height: 170, selected: showsBulkBar ? selected.contains(recipe.id) : nil,
                                   ring: !showsBulkBar && selected.contains(recipe.id))
                    }
                    .libraryCardButtonStyle()
                    .accessibilityAddTraits(selected.contains(recipe.id) ? .isSelected : [])
                    .contextMenu { RecipeContextMenuItems(recipe: recipe, sheet: $sheet, deleting: $deleting) }
                }
            }
            .environment(\.cutoutCards, true)
            .cutoutGridRoom()
            .padding(16)
        }
        .background(Color.screenBackground)
    }

    private func click(_ id: UUID) {
        if selecting {
            if selected.contains(id) { selected.remove(id) } else { selected.insert(id) }
        } else {
            selectOnly(id)
        }
    }

    private func selectOnly(_ id: UUID) {
        selected = [id]
        selection = id
    }

    /// "Random recipe" (toolbar or Recipe menu): one of the recipes the column shows.
    private func openRandom() {
        guard let pick = visible.randomElement() else { return }
        selecting = false
        selectOnly(pick.id)
    }

    /// Posted by the Recipe menu → Random recipe.
    static let randomRecipe = Notification.Name("panko.mac.randomRecipe")

    // MARK: Toolbar

    @ToolbarContentBuilder private func toolbar(_ items: [Recipe]) -> some ToolbarContent {
        ToolbarItemGroup(placement: .primaryAction) {
            Picker("Vista", selection: $layout) {
                Label("Lista", systemImage: "list.bullet").tag(LibraryLayout.list)
                Label("Cuadrícula", systemImage: "square.grid.2x2").tag(LibraryLayout.grid)
            }
            .pickerStyle(.segmented)
            .help("Vista")
            Menu {
                sortButton(.name, "Nombre")
                sortButton(.date, "Fecha de alta")
            } label: {
                Label("Ordenar", systemImage: "arrow.up.arrow.down")
            }
            .help("Ordenar")
            Menu {
                ForEach(tags) { t in
                    Toggle(isOn: Binding(get: { tagFilter.contains(t.id) },
                                         set: { on in if on { tagFilter.insert(t.id) } else { tagFilter.remove(t.id) } })) {
                        Text(t.name)
                    }
                }
                if !tagFilter.isEmpty {
                    Divider()
                    Button("Borrar filtro") { tagFilter.removeAll() }
                }
            } label: {
                Label(tagFilter.isEmpty ? "Filtrar por etiquetas" : "Filtrar por etiquetas (\(tagFilter.count))",
                      systemImage: tagFilter.isEmpty ? "line.3.horizontal.decrease.circle" : "line.3.horizontal.decrease.circle.fill")
            }
            .disabled(tags.isEmpty)
            .help("Filtrar por etiquetas")
            Button { openRandom() } label: { Label("Receta al azar", systemImage: "dice") }
                .disabled(items.isEmpty)
                .help("Receta al azar")
            Button {
                withAnimation(.snappy) {
                    selecting.toggle()
                    if !selecting, selected.count > 1 { selected = selection.map { [$0] } ?? [] }
                }
            } label: {
                Label("Seleccionar", systemImage: selecting ? "checkmark.circle.fill" : "checkmark.circle")
            }
            .help("Seleccionar")
            if filter != .unsorted && filter != .recent {
                Menu {
                    AddRecipeMenuItems(sheet: $sheet, folder: folderID, tag: tagID)
                } label: {
                    Label("Añadir receta", systemImage: "plus")
                }
                .help("Añadir receta")
            }
        }
    }

    // MARK: Bulk actions

    private func bulkBar(_ items: [Recipe]) -> some View {
        let chosen = items.filter { selected.contains($0.id) }
        return HStack(spacing: 10) {
            Button { selected = selected.count == items.count ? [] : Set(items.map(\.id)) } label: {
                Text(selected.count == items.count && !items.isEmpty ? "Ninguna" : "Todas")
            }
            (chosen.isEmpty ? Text("Ninguna seleccionada") : Text("\(chosen.count) seleccionadas"))
                .font(.callout).foregroundStyle(.secondary)
                .lineLimit(1)
            Spacer(minLength: 4)
            Group {
            Button { sheet = .organize(chosen) } label: { Label("Carpetas y etiquetas", systemImage: "tag") }
                .help("Carpetas y etiquetas")
            Button { sheet = .planMany(chosen) } label: { Label("Añadir al plan…", systemImage: "calendar.badge.plus") }
                .help("Añadir al plan…")
            Button { sheet = .shopping(chosen.filter { !$0.ingredientLines.isEmpty }.map { ShoppingPick(recipe: $0) }) } label: {
                Label("Añadir a la compra…", systemImage: "cart.badge.plus")
            }
            .help("Añadir a la compra…")
            .disabled(chosen.allSatisfy(\.ingredientLines.isEmpty))
            Menu {
                Button {
                    pdfExport = RecipePDFExport(chosen, container: context.container)
                } label: { Label("Exportar PDF", systemImage: "doc.richtext") }
                Button {
                    pankoName = BackupService.selectionName(count: chosen.count)
                    pankoFile = PankoFile(data: BackupService.exportArchive(recipes: chosen, context: context))
                } label: { Label("Exportar archivo .panko", systemImage: "doc.zipper") }
            } label: {
                Label("Exportar", systemImage: "square.and.arrow.up")
            }
            .help("Exportar")
            RecipeTransferMenuItems(recipes: chosen, sheet: $sheet)
            Button(role: .destructive) { deleting = chosen } label: { Label("Eliminar", systemImage: "trash") }
                .help("Eliminar")
            }
            .disabled(chosen.isEmpty)
        }
        .labelStyle(.iconOnly)
        .buttonStyle(.borderless)
        .padding(.horizontal, 14)
        .padding(.vertical, 10)
        .background(.bar)
        .overlay(alignment: .top) { Divider() }
    }

    /// Choosing the current sort order reverses the direction (same as the iPhone list).
    private func sortButton(_ value: LibrarySort, _ label: LocalizedStringKey) -> some View {
        Button {
            if sort == value { ascending.toggle() } else { sort = value; ascending = value == .name }
        } label: {
            if sort == value {
                Label(label, systemImage: ascending ? "chevron.up" : "chevron.down")
            } else {
                Text(label)
            }
        }
    }
}

/// Right column: the selected recipe, or an empty state.
struct MacRecipeDetail: View {
    @Binding var selection: UUID?
    @Query private var match: [Recipe]

    init(selection: Binding<UUID?>) {
        _selection = selection
        let id = selection.wrappedValue ?? UUID()
        _match = Query(filter: #Predicate<Recipe> { $0.id == id && !$0.trashed })
    }

    var body: some View {
        NavigationStack {
            if let recipe = match.first {
                RecipeDetailView(recipe: recipe)
                    .id(recipe.id)
            } else {
                ContentUnavailableView("Ninguna receta seleccionada", systemImage: "book.closed",
                                       description: Text("Elige una receta de la lista."))
                    .frame(maxWidth: .infinity, maxHeight: .infinity)
                    .background(Color.screenBackground)
            }
        }
        // Links to other recipes (e.g. "see also") select them instead of pushing a page.
        .environment(\.openRecipe) { selection = $0.id }
    }
}
