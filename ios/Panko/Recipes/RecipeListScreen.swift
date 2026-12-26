import SwiftUI
import SwiftData

/// Folder, tag, "All recipes" or "Unsorted": grid or list with sorting, tag filter and multiple
/// selection. Searching happens in the Search tab, which starts with this folder or tag as a token.
struct RecipeListScreen: View {
    let filter: RecipeFilter

    @Environment(\.modelContext) private var context
    @Environment(\.horizontalSizeClass) private var sizeClass
    @Environment(\.dismiss) private var dismiss
    @Environment(\.scopesSearch) private var scopesSearch
    @Environment(\.openRecipe) private var openRecipe
    @Query(filter: #Predicate<RecipeCollection> { !$0.trashed && !$0.offSpace }, sort: \RecipeCollection.name)
    private var collections: [RecipeCollection]
    @Query(filter: #Predicate<Tag> { !$0.trashed && !$0.offSpace }, sort: \Tag.name) private var tags: [Tag]

    @AppStorage(LibraryPrefs.layoutKey) private var layout: LibraryLayout = .grid
    @AppStorage(LibraryPrefs.sortKey) private var sort: LibrarySort = .date
    @AppStorage(LibraryPrefs.ascendingKey) private var ascending = false

    @State private var tagFilter: Set<UUID> = []
    @State private var showTagFilter = false
    @State private var selecting = LaunchArgs.has("-selectMode")
    @State private var selection: Set<UUID> = []
    @State private var sheet: RecipeSheet?
    @State private var deleting: [Recipe]?
    @State private var renaming: RecipeCollection?
    @State private var deletingFolder: RecipeCollection?
    @State private var deletingTag = false
    @State private var pdfExport: RecipePDFExport?
    @State private var pankoFile: PankoFile?
    @State private var pankoName = ""
    @State private var exportError: String?

    /// Visible recipes (`RecipeLibrary`: a `@Query` here fetched them all again on every redraw).
    private var recipes: [Recipe] { RecipeLibrary.shared(context).recipes }

    private var folder: RecipeCollection? {
        if case .folder(let id) = filter { return collections.first { $0.id == id } }
        return nil
    }

    private var tag: Tag? {
        if case .tag(let id) = filter { return tags.first { $0.id == id } }
        return nil
    }

    private var title: String {
        switch filter {
        case .all: String(localized: "Todas las recetas")
        case .recent: String(localized: "Recientes")
        case .unsorted: String(localized: "Sin carpeta")
        case .folder: folder?.name ?? String(localized: "Carpeta")
        case .tag: tag?.name ?? String(localized: "Etiqueta")
        }
    }

    private var visible: [Recipe] {
        let list = recipes.filter { r in
            filter.matches(r) && tagFilter.allSatisfy { r.tagIDs.contains($0) }
        }
        switch sort {
        case .name:
            return list.map { ($0.title, $0) }
                .sorted {
                    let order = $0.0.localizedStandardCompare($1.0)
                    return ascending ? order != .orderedDescending : order == .orderedDescending
                }
                .map(\.1)
        case .date:
            // Keys read once (a model property read is not free, and a sort reads them n·log n times).
            return list.map { ($0.createdAt, $0) }
                .sorted { ascending ? $0.0 < $1.0 : $0.0 > $1.0 }
                .map(\.1)
        }
    }

    private var columns: [GridItem] {
        [GridItem(.adaptive(minimum: sizeClass == .regular ? 190 : 150, maximum: 320), spacing: 16, alignment: .top)]
    }

    var body: some View {
        let items = visible
        ScrollViewReader { proxy in
        ScrollView {
            VStack(alignment: .leading, spacing: 16) {
                if !tagFilter.isEmpty { activeTagFilter }
                if items.isEmpty {
                    emptyState
                } else if layout == .grid {
                    LazyVGrid(columns: columns, spacing: cutoutRowSpacing(16)) {
                        ForEach(items) { recipe in
                            cell(recipe) {
                                RecipeCard(recipe: recipe, selected: selecting ? selection.contains(recipe.id) : nil)
                                    .recipeZoomSource(recipe)
                            }
                        }
                    }
                    .environment(\.cutoutCards, true)
                    .cutoutGridRoom()
                } else {
                    LazyVStack(spacing: 0) {
                        ForEach(items) { recipe in
                            cell(recipe) {
                                RecipeListRow(recipe: recipe, selected: selecting ? selection.contains(recipe.id) : nil)
                            }
                            if recipe.id != items.last?.id {
                                Divider().padding(.leading, selecting ? 159 : 119)
                            }
                        }
                    }
                    .padding(.horizontal, 12)
                    .cardBackground(radius: 26)
                }
            }
            .padding(.horizontal, sizeClass == .regular ? 20 : 20)
            .padding(.top, 4)
            .padding(.bottom, 24)
            .animation(.snappy, value: layout)
        }
        #if DEBUG
        // -autoScroll: scrolls the page from top to bottom, a row every two frames (scrolling measurements).
        .task {
            guard LaunchArgs.has("-autoScroll") else { return }
            try? await Task.sleep(for: .seconds(1.5))
            NSLog("[Perf] autoScroll start")
            for recipe in items {
                proxy.scrollTo(recipe.id, anchor: .top)
                try? await Task.sleep(for: .milliseconds(16))
            }
            NSLog("[Perf] autoScroll end")
        }
        #endif
        }
        .background(Color.screenBackground)
        .navigationTitle(title)
        .toolbar { toolbar(items) }
        .safeAreaInset(edge: .bottom) {
            if selecting { selectionBar(items) }
        }
        .pdfExport($pdfExport)
        .pankoFileExporter(document: $pankoFile, defaultFilename: pankoName) { exportError = $0.localizedDescription }
        .alert(exportError ?? "", isPresented: Binding(get: { exportError != nil }, set: { if !$0 { exportError = nil } })) {
            Button("OK", role: .cancel) {}
        }
        .sheet(isPresented: $showTagFilter) {
            TagFilterSheet(tags: tags, selection: $tagFilter)
        }
        .recipeActionHost(sheet: $sheet, deleting: $deleting) { selection.removeAll(); selecting = false }
            onTransferred: { _ in selection.removeAll(); selecting = false }
        .folderRenameAlert(collection: $renaming)
        .folderDeleteDialog(collection: $deletingFolder) { dismiss() }
        .confirmationDialog("¿Eliminar la etiqueta «\(tag?.name ?? "")»?", isPresented: $deletingTag, titleVisibility: .visible) {
            Button("Eliminar etiqueta", role: .destructive) {
                if let tag { RecipeActions.deleteTag(tag, in: context) }
                dismiss()
            }
        } message: {
            Text("Las recetas no se borran.")
        }
        .onAppear {
            if scopesSearch { SearchCenter.shared.setScope(searchToken) }
            if LaunchArgs.value("-recipeLayout") == "list" { layout = .list }
            if LaunchArgs.value("-recipeLayout") == "grid" { layout = .grid }
            if LaunchArgs.has("-selectMode"), selecting, selection.isEmpty { selection = Set(items.prefix(2).map(\.id)) }
            #if DEBUG
            // -tapListSearch: switches to the Search tab 1.5 s after the page appears.
            if LaunchArgs.has("-tapListSearch") {
                Task { try? await Task.sleep(for: .seconds(1.5)); AppRouter.shared.section = .search }
            }
            #endif
        }
    }

    // MARK: - Cells

    @ViewBuilder
    private func cell<Content: View>(_ recipe: Recipe, @ViewBuilder content: () -> Content) -> some View {
        if selecting {
            Button { toggle(recipe) } label: { content() }
                .cellButtonStyle(grid: layout == .grid)
                .accessibilityAddTraits(selection.contains(recipe.id) ? .isSelected : [])
        } else {
            NavigationLink(value: recipe) { content() }
                .cellButtonStyle(grid: layout == .grid)
                .neutralContextMenu { RecipeContextMenuItems(recipe: recipe, sheet: $sheet, deleting: $deleting) } preview: { RecipeMenuPreview(recipe: recipe) }
        }
    }

    private func toggle(_ recipe: Recipe) {
        if selection.contains(recipe.id) { selection.remove(recipe.id) } else { selection.insert(recipe.id) }
    }

    // MARK: - Toolbar

    /// Tokens the Search tab starts with while this page is on screen ("All" and "Unsorted" have none).
    private var searchToken: [SearchToken] {
        switch filter {
        case .all, .unsorted, .recent: []
        case .folder(let id): [.folder(id)]
        case .tag(let id): [.tag(id)]
        }
    }

    /// `items`: `visible`, worked out once per redraw.
    @ToolbarContentBuilder private func toolbar(_ items: [Recipe]) -> some ToolbarContent {
        if selecting {
            ToolbarItem(placement: .topBarLeading) { Group {
                let all = items.map(\.id)
                Button(selection.count == all.count && !all.isEmpty ? "Ninguna" : "Todas") {
                    selection = selection.count == all.count ? [] : Set(all)
                }
            }.tint(.primary) }
            ToolbarItem(placement: .confirmationAction) {
                Button("Listo") { withAnimation { selecting = false; selection.removeAll() } }
                    .fontWeight(.semibold)
            }
        } else {
            ToolbarItemGroup(placement: .topBarTrailing) { Group {
                if filter != .unsorted {
                    Menu {
                        AddRecipeMenuItems(sheet: $sheet, folder: folder?.id, tag: tag?.id)
                    } label: { NavDisc(systemImage: "plus") }
                    .tint(.primary)
                    .accessibilityLabel("Añadir receta")
                }
                Menu { optionsMenu(items) } label: { NavDisc(systemImage: "ellipsis") }
                .tint(.primary)
                    .accessibilityLabel("Opciones")
            }.tint(.primary) }
        }
    }

    @ViewBuilder private func optionsMenu(_ items: [Recipe]) -> some View {
        ControlGroup {
            Button { withAnimation(.snappy) { layout = .grid } } label: {
                Label("Cuadrícula", systemImage: layout == .grid ? "square.grid.2x2.fill" : "square.grid.2x2")
            }
            Button { withAnimation(.snappy) { layout = .list } } label: {
                Label("Lista", systemImage: layout == .list ? "list.bullet.circle.fill" : "list.bullet")
            }
            Button { withAnimation { selecting = true } } label: { Label("Seleccionar", systemImage: "checkmark.circle") }
        }
        .controlGroupStyle(.compactMenu)
        Section {
            Menu {
                sortButton(.name, "Nombre")
                sortButton(.date, "Fecha de alta")
            } label: {
                Label("Ordenar", systemImage: "arrow.up.arrow.down")
                Text(sortSubtitle)
            }
            .tint(.primary)
            Button { showTagFilter = true } label: {
                Label(tagFilter.isEmpty ? "Filtrar por etiquetas" : "Filtrar por etiquetas (\(tagFilter.count))",
                      systemImage: tagFilter.isEmpty ? "line.3.horizontal.decrease.circle" : "line.3.horizontal.decrease.circle.fill")
            }
            .disabled(tags.isEmpty)
        }
        Section {
            // From what the page shows: this folder or tag (or all), with the tag filter applied.
            Button { if let pick = items.randomElement() { openRecipe(pick) } } label: {
                Label("Receta al azar", systemImage: "dice")
            }
            .disabled(items.isEmpty)
        }
        if let folder {
            Section {
                Button { renaming = folder } label: { Label("Renombrar carpeta", systemImage: "pencil") }
                DestructiveMenuButton("Eliminar carpeta", systemImage: "trash") { deletingFolder = folder }
            }
        }
        if let tag {
            Section {
                Button { sheet = .editTag(tag) } label: { Label("Editar etiqueta", systemImage: "pencil") }
                DestructiveMenuButton("Eliminar etiqueta", systemImage: "trash") { deletingTag = true }
            }
        }
    }

    private var sortSubtitle: String {
        switch sort {
        case .name: ascending ? String(localized: "Nombre (A-Z)") : String(localized: "Nombre (Z-A)")
        case .date: ascending ? String(localized: "Fecha (más antiguas)") : String(localized: "Fecha (más recientes)")
        }
    }

    /// Choosing the current sort order reverses the direction.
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

    // MARK: - Pieces

    private var activeTagFilter: some View {
        FlowLayout(spacing: 8, lineSpacing: 8) {
            Image(systemName: "line.3.horizontal.decrease.circle.fill").foregroundStyle(.tint).frame(height: 30)
            ForEach(tags.filter { tagFilter.contains($0.id) }) { t in
                Button { tagFilter.remove(t.id) } label: {
                    HStack(spacing: 6) {
                        TagIcon(color: t.tagColor).font(.caption.weight(.semibold))
                        Text(t.name).foregroundStyle(.primary)
                        Image(systemName: "xmark").font(.caption2.weight(.bold)).foregroundStyle(.secondary)
                    }
                    .font(.footnote.weight(.semibold))
                    .padding(.horizontal, 12).frame(height: 30)
                    .background(Color(.tertiarySystemFill), in: Capsule())
                }
                .buttonStyle(.plain)
            }
            Button("Borrar") { tagFilter.removeAll() }.font(.subheadline).frame(height: 30)
        }
    }

    private func selectionBar(_ items: [Recipe]) -> some View {
        let chosen = items.filter { selection.contains($0.id) }
        return HStack(spacing: 12) {
            Button { sheet = .organize(chosen) } label: {
                ViewThatFits(in: .horizontal) {
                    Label("Carpetas y etiquetas", systemImage: "tag").lineLimit(1).fixedSize()
                    Label("Carpetas y etiquetas", systemImage: "tag").labelStyle(.iconOnly)
                }
            }
            .accessibilityLabel("Carpetas y etiquetas")
            .disabled(chosen.isEmpty)
            Spacer()
            (chosen.isEmpty ? Text("Ninguna seleccionada") : Text("\(chosen.count) seleccionadas"))
                .font(.footnote).foregroundStyle(.secondary)
            Spacer()
            Menu {
                Button { sheet = .planMany(chosen) } label: { Label("Añadir al plan…", systemImage: "calendar.badge.plus") }
                Button { sheet = .shopping(chosen.filter { !$0.ingredientLines.isEmpty }.map { ShoppingPick(recipe: $0) }) } label: {
                    Label("Añadir a la compra…", systemImage: "cart.badge.plus")
                }
                .disabled(chosen.allSatisfy(\.ingredientLines.isEmpty))
                Section {
                    Button {
                        pdfExport = RecipePDFExport(chosen, container: context.container)
                    } label: { Label("Exportar PDF", systemImage: "doc.richtext") }
                    Button {
                        pankoName = BackupService.selectionName(count: chosen.count)
                        pankoFile = PankoFile(data: BackupService.exportArchive(recipes: chosen, context: context))
                    } label: { Label("Exportar archivo .panko", systemImage: "doc.zipper") }
                }
                Section { RecipeTransferMenuItems(recipes: chosen, sheet: $sheet) }
            } label: {
                Image(systemName: "ellipsis.circle")
            }
            .tint(.primary)
            .disabled(chosen.isEmpty)
            .accessibilityLabel("Más acciones")
            Button(role: .destructive) { deleting = chosen } label: { Image(systemName: "trash") }
                .tint(.red)
                .disabled(chosen.isEmpty)
                .accessibilityLabel("Eliminar")
        }
        .font(.body.weight(.semibold))
        .padding(.horizontal, 20)
        .frame(height: 54)
        .glassCapsule()
        .padding(.horizontal, 16)
        .padding(.bottom, 8)
    }

    private var emptyState: some View {
        Group {
            if !tagFilter.isEmpty {
                ContentUnavailableView("Sin recetas", systemImage: "line.3.horizontal.decrease.circle",
                                       description: Text("Ninguna receta tiene todas las etiquetas elegidas."))
            } else {
                ContentUnavailableView {
                    Label("Sin recetas", systemImage: "book.closed")
                } description: {
                    Text(filter == .all ? "Importa una receta o créala tú." : "Aquí aparecerán las recetas que añadas.")
                } actions: {
                    if filter != .unsorted {
                        Button { sheet = .newRecipe(folder: folder?.id, tag: tag?.id) } label: { Text("Añadir receta") }
                            .accentProminentButton()
                            .buttonBorderShape(.capsule)
                    }
                }
            }
        }
        .padding(.top, 60)
    }
}

/// "Filter by tags": list with a search field and "Clear all".
struct TagFilterSheet: View {
    let tags: [Tag]
    @Binding var selection: Set<UUID>
    @Environment(\.dismiss) private var dismiss
    @State private var search = ""

    var body: some View {
        NavigationStack {
            List {
                ForEach(tags.filter { search.isEmpty || $0.name.localizedStandardContains(search) }) { t in
                    Button {
                        if selection.contains(t.id) { selection.remove(t.id) } else { selection.insert(t.id) }
                    } label: {
                        HStack(spacing: 12) {
                            TagIcon(color: t.tagColor)
                            Text(t.name).foregroundStyle(.primary)
                            Spacer()
                            if selection.contains(t.id) {
                                Image(systemName: "checkmark").fontWeight(.semibold).foregroundStyle(.tint)
                            }
                        }
                    }
                }
            }
            .searchable(text: $search, placement: .navigationBarDrawer(displayMode: .always), prompt: "Buscar etiquetas")
            .navigationTitle("Filtrar por etiquetas")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Group { Button("Borrar todo") { selection.removeAll() } }.tint(.primary) }
                ToolbarItem(placement: .confirmationAction) { Button("Listo") { dismiss() }.fontWeight(.semibold) }
            }
        }
        .presentationDetents([.medium, .large])
    }
}

private extension View {
    /// Grid cells press like their cards (a key card: the button's own press, `libraryCardButtonStyle`); rows are plain.
    @MainActor @ViewBuilder func cellButtonStyle(grid: Bool) -> some View {
        if grid { libraryCardButtonStyle() } else { buttonStyle(.plain) }
    }
}
