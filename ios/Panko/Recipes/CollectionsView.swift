import SwiftUI
import SwiftData

/// Root of the Recipes tab: recently viewed, folders and tags (Collections).
struct CollectionsView: View {
    @Environment(\.modelContext) private var context
    @Environment(\.horizontalSizeClass) private var sizeClass
    @State private var sheet: RecipeSheet?
    @State private var deleting: [Recipe]?
    @State private var newFolder = false
    @State private var renaming: RecipeCollection?
    @State private var deletingFolder: RecipeCollection?
    @State private var deletingTag: Tag?

    var body: some View {
        LibraryContent(sheet: $sheet, deleting: $deleting, renaming: $renaming,
                       deletingFolder: $deletingFolder, deletingTag: $deletingTag)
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
            ToolbarItem(placement: .topBarTrailing) {
                LibraryAddMenu(sheet: $sheet, newFolder: $newFolder)
            }
        }
        .recipeActionHost(sheet: $sheet, deleting: $deleting)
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
}

private struct LibraryAddMenu: View {
    @Binding var sheet: RecipeSheet?
    @Binding var newFolder: Bool
    @State private var scannerAvailable = false

    var body: some View {
        Menu {
            Section { AddRecipeMenuItems(sheet: $sheet, scannerAvailable: scannerAvailable) }
            Section {
                Button { newFolder = true } label: { Label("Nueva carpeta", systemImage: "folder.badge.plus") }
                Button { sheet = .newTag } label: { Label("Nueva etiqueta", systemImage: "tag") }
            }
        } label: { NavDisc(systemImage: "plus") }
        .tint(.primary)
        .accessibilityLabel("Añadir")
        // Checking VisionKit can load the camera framework during the first toolbar layout.
        .task {
            await Task.yield()
            scannerAvailable = DocumentScannerView.isSupported
        }
    }
}

private struct UnsortedFolderLink: View {
    let count: Int
    let entries: [RecipeLibrary.Entry]
    @AppStorage(Prefs.showUnsorted) private var showUnsorted = true

    var body: some View {
        if showUnsorted {
            NavigationLink(value: RecipeFilter.unsorted) {
                FolderTile(name: String(localized: "Sin carpeta"), count: count, entries: entries, muted: true)
            }
            .buttonStyle(.plain)
        }
    }
}

/// Keep toolbar and presentation state changes out of the grid's SwiftData queries.
private struct LibraryContent: View {
    @Binding var sheet: RecipeSheet?
    @Binding var deleting: [Recipe]?
    @Binding var renaming: RecipeCollection?
    @Binding var deletingFolder: RecipeCollection?
    @Binding var deletingTag: Tag?
    @Environment(\.modelContext) private var context
    @Environment(\.horizontalSizeClass) private var sizeClass
    private var folders: RecipeLibrary.FolderIndex { RecipeLibrary.shared(context).folders }
    private var tags: [Tag] { folders.tags }

    /// Display metadata only. Full recipes are resolved for the recent cards.
    private var recipes: [RecipeLibrary.Entry] { folders.contents.all }

    /// Bumped when the cook history changes, so "Recently cooked" re-reads it.
    @State private var historyTick = 0
    @State private var cutoutBatch: CutoutBatchRequest?

    /// Recently cooked (cook mode history) or, if there's none yet, recently viewed.
    private var recent: (title: LocalizedStringKey, systemImage: String, recipes: [Recipe]) {
        _ = historyTick
        let row = RecentRecipes.list(recipes, limit: 10)
        return (row.title, row.systemImage, RecipeLibrary.shared(context).resolveRecent(row.recipes))
    }

    var body: some View {
        ScrollView {
            LazyVStack(alignment: .leading, spacing: 26) {
                CookResumeCard()
                CutoutAIOfferNotice(request: $cutoutBatch)
                let latest = recent
                if !latest.recipes.isEmpty { recentSection(latest) }
                foldersSection
                if !tags.isEmpty { tagsSection }
                if recipes.isEmpty { emptyState }
            }
            .padding(.horizontal, 20)
            .padding(.top, 8)
            .padding(.bottom, 32)
        }
        .background(Color.screenBackground)
        .cutoutBatchConfirmation($cutoutBatch)
        .onReceive(NotificationCenter.default.publisher(for: CookHistory.didChange)) { _ in historyTick += 1 }
    }

    // MARK: - Sections

    /// The same cards as the library grid (photo, aura or the chosen design, §4.6/§4.7), in a horizontal row.
    private func recentSection(_ recent: (title: LocalizedStringKey, systemImage: String, recipes: [Recipe])) -> some View {
        VStack(alignment: .leading, spacing: 12) {
            SectionHeader(title: recent.title, systemImage: recent.systemImage)
            ScrollView(.horizontal, showsIndicators: false) {
                LazyHStack(alignment: .bottom, spacing: 12) {
                    ForEach(recent.recipes) { recipe in
                        NavigationLink(value: recipe) {
                            RecipeCard(recipe: recipe, height: 150)
                                .frame(width: sizeClass == .regular ? 220 : 180)
                                .recipeZoomSource(recipe)
                        }
                        .libraryCardButtonStyle()
                        .neutralContextMenu { RecipeContextMenuItems(recipe: recipe, sheet: $sheet, deleting: $deleting) } preview: { RecipeMenuPreview(recipe: recipe) }
                    }
                }
                .environment(\.cutoutCards, true)
                // Room for the plates' and key cards' shadows, which the scroller would otherwise clip; taken back
                // outside so the section keeps its spacing.
                .padding(.vertical, Self.shadowRoom)
                .padding(.horizontal, 20)
            }
            .padding(.horizontal, -20)
            .padding(.vertical, -Self.shadowRoom)
        }
    }

    private static let shadowRoom: CGFloat = 10

    private var folderColumns: [GridItem] {
        [GridItem(.adaptive(minimum: sizeClass == .regular ? 128 : 100, maximum: 170), spacing: 12, alignment: .top)]
    }

    private var foldersSection: some View {
        let index = folders
        let unsorted = index.contents.unsorted
        return VStack(alignment: .leading, spacing: 12) {
            SectionHeader(title: "Carpetas")
            LazyVGrid(columns: folderColumns, spacing: 18) {
                NavigationLink(value: RecipeFilter.all) {
                    FolderTile(name: String(localized: "Todas las recetas"), count: recipes.count, entries: previews(recipes))
                }
                .buttonStyle(.plain)

                ForEach(index.collections) { c in
                    let inside = index.contents.byFolder[c.id] ?? []
                    NavigationLink(value: RecipeFilter.folder(c.id)) {
                        FolderTile(name: c.name, count: inside.count, entries: previews(inside))
                    }
                    .buttonStyle(.plain)
                    .neutralContextMenu {
                        Button { renaming = c } label: { Label("Renombrar", systemImage: "pencil") }
                        DestructiveMenuButton("Eliminar carpeta", systemImage: "trash") { deletingFolder = c }
                    }
                }

                UnsortedFolderLink(count: unsorted.count, entries: previews(unsorted))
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

    /// In Cut-out dish mode the recipes with a ready cutout, when the folder has any (the tile shows only their dishes);
    /// otherwise recipes with a photo first, so the folder's cards look nice.
    private func previews(_ list: [RecipeLibrary.Entry]) -> [RecipeLibrary.Entry] {
        if LibraryCardStyle.current != .photo {
            let dishes = list.lazy.filter { $0.cutout != nil }.prefix(FolderArt.maxDishes)
            if !dishes.isEmpty { return Array(dishes) }
        }
        var covers: [RecipeLibrary.Entry] = []
        var placeholders: [RecipeLibrary.Entry] = []
        for recipe in list {
            if recipe.hasMainImage {
                covers.append(recipe)
                if covers.count == FolderArt.maxCards { return covers }
            } else if placeholders.count < FolderArt.maxCards {
                placeholders.append(recipe)
            }
        }
        return covers + placeholders.prefix(FolderArt.maxCards - covers.count)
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

protocol RecentRecipe {
    var id: UUID { get }
    var lastViewedAt: Date? { get }
}

extension Recipe: RecentRecipe {}

/// "Recent" in the library: recently cooked (cook mode history, this device only) or, if there's none yet,
/// recently viewed.
enum RecentRecipes {
    static func list<T: RecentRecipe>(_ recipes: [T], limit: Int, cooked: [UUID: Date] = CookHistory.cooked)
        -> (title: LocalizedStringKey, systemImage: String, recipes: [T]) {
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
