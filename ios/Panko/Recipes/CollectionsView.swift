import SwiftUI
import SwiftData

/// Root of the Recipes tab: recently viewed, folders and tags (Collections).
struct CollectionsView: View {
    @AppStorage(Prefs.showUnsorted) private var showUnsorted = true
    @Environment(\.modelContext) private var context
    @Environment(\.horizontalSizeClass) private var sizeClass
    @Query(filter: #Predicate<Recipe> { !$0.trashed && !$0.offSpace }, sort: \Recipe.title) private var recipes: [Recipe]
    @Query(filter: #Predicate<RecipeCollection> { !$0.trashed && !$0.offSpace }, sort: \RecipeCollection.name)
    private var collections: [RecipeCollection]
    @Query(filter: #Predicate<Tag> { !$0.trashed && !$0.offSpace }, sort: \Tag.name) private var tags: [Tag]

    @State private var sheet: RecipeSheet?
    @State private var deleting: [Recipe]?
    @State private var newFolder = false
    @State private var renaming: RecipeCollection?
    @State private var deletingFolder: RecipeCollection?
    @State private var deletingTag: Tag?

    /// Bumped when the cook history changes, so "Recently cooked" re-reads it.
    @State private var historyTick = 0

    /// Recently cooked (cook mode history) or, if there's none yet, recently viewed.
    private var recent: (title: LocalizedStringKey, systemImage: String, recipes: [Recipe]) {
        _ = historyTick
        return RecentRecipes.list(recipes, limit: 10)
    }

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 26) {
                CookResumeCard()
                if !recent.recipes.isEmpty { recentSection }
                foldersSection
                if !tags.isEmpty { tagsSection }
                if recipes.isEmpty { emptyState }
            }
            .padding(.horizontal, 20)
            .padding(.top, 8)
            .padding(.bottom, 32)
        }
        .background(Color.screenBackground)
        .navigationTitle("Recetas")
        .toolbar {
            ToolbarItem(placement: .topBarLeading) { Group { SpaceSwitcherMenu() }.tint(.primary) }
            if sizeClass != .regular {
                // On iPhone Settings isn't a tab (see `AppSection.allTabs`): it opens as a sheet.
                ToolbarItem(placement: .topBarTrailing) { Group {
                    Button { AppRouter.shared.section = .settings } label: { NavDisc(systemImage: "gearshape") }
                        .accessibilityLabel("Ajustes")
                }.tint(.primary) }
            }
            ToolbarItem(placement: .topBarTrailing) { Group {
                Menu {
                    Section { AddRecipeMenuItems(sheet: $sheet) }
                    Section {
                        Button { newFolder = true } label: { Label("Nueva carpeta", systemImage: "folder.badge.plus") }
                        Button { sheet = .newTag } label: { Label("Nueva etiqueta", systemImage: "tag") }
                    }
                } label: { NavDisc(systemImage: "plus") }
                .tint(.primary)
                .accessibilityLabel("Añadir")
            }.tint(.primary) }
        }
        .recipeActionHost(sheet: $sheet, deleting: $deleting)
        .onReceive(NotificationCenter.default.publisher(for: CookHistory.didChange)) { _ in historyTick += 1 }
        .newFolderAlert(isPresented: $newFolder)
        .folderRenameAlert(collection: $renaming)
        .folderDeleteDialog(collection: $deletingFolder)
        .confirmationDialog("¿Eliminar la etiqueta «\(deletingTag?.name ?? "")»?",
                            isPresented: Binding(get: { deletingTag != nil }, set: { if !$0 { deletingTag = nil } }),
                            titleVisibility: .visible) {
            Button("Eliminar etiqueta", role: .destructive) {
                if let t = deletingTag { RecipeActions.deleteTag(t, in: context) }
                deletingTag = nil
            }
        } message: {
            Text("Las recetas no se borran.")
        }
    }

    // MARK: - Sections

    private var recentSection: some View {
        VStack(alignment: .leading, spacing: 12) {
            SectionHeader(title: recent.title, systemImage: recent.systemImage)
            ScrollView(.horizontal, showsIndicators: false) {
                LazyHStack(spacing: 12) {
                    ForEach(recent.recipes) { recipe in
                        NavigationLink(value: recipe) {
                            RecipeCard(recipe: recipe, height: 150)
                                .frame(width: sizeClass == .regular ? 220 : 180)
                                .recipeZoomSource(recipe)
                        }
                        .buttonStyle(.plain)
                        .neutralContextMenu { RecipeContextMenuItems(recipe: recipe, sheet: $sheet, deleting: $deleting) } preview: { RecipeMenuPreview(recipe: recipe) }
                    }
                }
                .padding(.horizontal, 20)
            }
            .padding(.horizontal, -20)
        }
    }

    private var folderColumns: [GridItem] {
        [GridItem(.adaptive(minimum: sizeClass == .regular ? 128 : 100, maximum: 170), spacing: 12, alignment: .top)]
    }

    private var foldersSection: some View {
        // One pass over the recipes for every folder (filtering per folder was folders × recipes on each redraw).
        var byFolder: [UUID: [Recipe]] = [:]
        var unsorted: [Recipe] = []
        for r in recipes {
            if r.collectionIDs.isEmpty { unsorted.append(r) }
            for id in r.collectionIDs { byFolder[id, default: []].append(r) }
        }
        return VStack(alignment: .leading, spacing: 12) {
            SectionHeader(title: "Carpetas")
            LazyVGrid(columns: folderColumns, spacing: 18) {
                NavigationLink(value: RecipeFilter.all) {
                    FolderTile(name: String(localized: "Todas las recetas"), count: recipes.count, previews: previews(recipes))
                }
                .buttonStyle(.plain)

                ForEach(collections) { c in
                    let inside = byFolder[c.id] ?? []
                    NavigationLink(value: RecipeFilter.folder(c.id)) {
                        FolderTile(name: c.name, count: inside.count, previews: previews(inside))
                    }
                    .buttonStyle(.plain)
                    .neutralContextMenu {
                        Button { renaming = c } label: { Label("Renombrar", systemImage: "pencil") }
                        DestructiveMenuButton("Eliminar carpeta", systemImage: "trash") { deletingFolder = c }
                    }
                }

                if showUnsorted {
                    NavigationLink(value: RecipeFilter.unsorted) {
                        FolderTile(name: String(localized: "Sin carpeta"), count: unsorted.count, previews: previews(unsorted), muted: true)
                    }
                    .buttonStyle(.plain)
                }
            }
        }
    }

    private var tagsSection: some View {
        VStack(alignment: .leading, spacing: 12) {
            SectionHeader(title: "Etiquetas")
            FlowLayout(spacing: 8, lineSpacing: 8) {
                ForEach(tags) { tag in
                    NavigationLink(value: RecipeFilter.tag(tag.id)) {
                        TagChip(name: tag.name, color: tag.tagColor)
                    }
                    .buttonStyle(.plain)
                    .neutralContextMenu {
                        Button { sheet = .editTag(tag) } label: { Label("Editar etiqueta", systemImage: "pencil") }
                        DestructiveMenuButton("Eliminar etiqueta", systemImage: "trash") { deletingTag = tag }
                    }
                }
            }
        }
    }

    private var emptyState: some View {
        VStack(spacing: 14) {
            Image(systemName: "book.pages")
                .font(.system(size: 48, weight: .light))
                .foregroundStyle(.tint)
            Text("Aún no tienes recetas").font(.title3.weight(.semibold))
            Text("Importa una receta desde cualquier web, pégala como texto o créala tú.")
                .font(.subheadline).foregroundStyle(.secondary).multilineTextAlignment(.center)
            HStack {
                Button { sheet = .importWeb(folder: nil) } label: { Label("Desde web", systemImage: "safari") }
                    .accentProminentButton()
                Button { sheet = .newRecipe(folder: nil, tag: nil) } label: { Label("Crear", systemImage: "square.and.pencil") }
                    .buttonStyle(.bordered)
                    .tint(.primary)
            }
            .buttonBorderShape(.capsule)
        }
        .frame(maxWidth: .infinity)
        .padding(.vertical, 24)
    }

    /// Recipes with a photo first, so the folder's cards look nice.
    private func previews(_ list: [Recipe]) -> [Recipe] {
        Array((list.filter(\.hasMainImage) + list.filter { !$0.hasMainImage }).prefix(FolderArt.maxCards))
    }
}

struct SectionHeader: View {
    let title: LocalizedStringKey
    var systemImage: String?

    var body: some View {
        HStack(spacing: 6) {
            if let systemImage { Image(systemName: systemImage).foregroundStyle(.secondary).font(.headline) }
            Text(title).font(.title3.weight(.bold))
        }
        .accessibilityAddTraits(.isHeader)
    }
}

/// Plain title/ingredient match (recipe picker sheets). The Search tab uses `RecipeTextSearch`.
enum RecipeSearch {
    static func matches(_ r: Recipe, _ text: String) -> Bool {
        let query = text.trimmingCharacters(in: .whitespaces)
        guard !query.isEmpty else { return true }
        return r.title.localizedStandardContains(query) || r.ingredientsText.localizedStandardContains(query)
    }
}

/// "Recent" in the library: recently cooked (cook mode history, this device only) or, if there's none yet,
/// recently viewed.
enum RecentRecipes {
    static func list(_ recipes: [Recipe], limit: Int) -> (title: LocalizedStringKey, systemImage: String, recipes: [Recipe]) {
        let cooked = CookHistory.cooked
        let byCooked = recipes.filter { cooked[$0.id] != nil }.sorted { cooked[$0.id]! > cooked[$1.id]! }
        if !byCooked.isEmpty { return ("Cocinadas hace poco", "frying.pan", Array(byCooked.prefix(limit))) }
        let viewed = recipes.filter { $0.lastViewedAt != nil }.sorted { $0.lastViewedAt! > $1.lastViewedAt! }
        return ("Vistas recientemente", "eye", Array(viewed.prefix(limit)))
    }

    /// Title of the list (Mac sidebar page).
    static func title(_ recipes: [Recipe]) -> LocalizedStringResource {
        recipes.contains { CookHistory.cooked[$0.id] != nil } ? "Cocinadas hace poco" : "Vistas recientemente"
    }
}
