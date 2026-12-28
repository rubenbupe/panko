import SwiftUI
import SwiftData

/// Sheet to pick a recipe: search field on top and, below, folders and tags; entering
/// one shows its recipes. While searching, matches from the whole cookbook are shown directly.
/// Used by the plan (Recipe, Change recipe) and cook mode (cook several at once).
struct RecipePickerSheet: View {
    var title = String(localized: "Elegir receta")
    /// Recipes already chosen (marked and can't be chosen again).
    var excluded: Set<UUID> = []
    let onPick: (Recipe) -> Void

    @Environment(\.dismiss) private var dismiss
    @Environment(\.horizontalSizeClass) private var sizeClass
    @AppStorage(Prefs.showUnsorted) private var showUnsorted = true
    @Query(filter: #Predicate<Recipe> { !$0.trashed && !$0.offSpace }, sort: \Recipe.title) private var recipes: [Recipe]
    @Query(filter: #Predicate<RecipeCollection> { !$0.trashed && !$0.offSpace }, sort: \RecipeCollection.name)
    private var collections: [RecipeCollection]
    @Query(filter: #Predicate<Tag> { !$0.trashed && !$0.offSpace }, sort: \Tag.name) private var tags: [Tag]

    @State private var search = ""
    @State private var path = NavigationPath()

    var body: some View {
        NavigationStack(path: $path) {
            ScrollView {
                Group {
                    if search.isEmpty {
                        browse
                    } else {
                        grid(recipes.filter { RecipeSearch.matches($0, search) })
                    }
                }
                .padding(.horizontal, 16)
                .padding(.bottom, 24)
            }
            .scrollDismissesKeyboard(.immediately)
            .background(Color.screenBackground)
            .searchable(text: $search, placement: .navigationBarDrawer(displayMode: .always), prompt: "Recetas, ingredientes y más")
            .navigationTitle(title)
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Group { Button("Cancelar") { dismiss() } }.tint(.primary) }
            }
            .navigationDestination(for: RecipeFilter.self) { filter in
                PickerFilteredList(title: name(of: filter), recipes: recipes.filter(filter.matches)) { list in
                    grid(list)
                }
            }
        }
    }

    // MARK: - Folders and tags

    private var folderColumns: [GridItem] {
        [GridItem(.adaptive(minimum: sizeClass == .regular ? 128 : 100, maximum: 170), spacing: 12, alignment: .top)]
    }

    @ViewBuilder private var browse: some View {
        if recipes.isEmpty {
            ContentUnavailableView {
                Label("Aún no tienes recetas", systemImage: "book.closed")
            } description: {
                Text("Importa o crea recetas desde la pestaña Recetas.")
            }
            .padding(.top, 40)
        } else {
            VStack(alignment: .leading, spacing: 28) {
                VStack(alignment: .leading, spacing: 12) {
                    SectionHeader(title: "Carpetas")
                    LazyVGrid(columns: folderColumns, spacing: 18) {
                        NavigationLink(value: RecipeFilter.all) {
                            FolderTile(name: String(localized: "Todas las recetas"), count: recipes.count, previews: previews(recipes))
                        }
                        .buttonStyle(.plain)
                        ForEach(collections) { c in
                            let inside = recipes.filter { $0.collectionIDs.contains(c.id) }
                            NavigationLink(value: RecipeFilter.folder(c.id)) {
                                FolderTile(name: c.name, count: inside.count, previews: previews(inside))
                            }
                            .buttonStyle(.plain)
                        }
                        if showUnsorted {
                            let unsorted = recipes.filter { $0.collectionIDs.isEmpty }
                            if !unsorted.isEmpty {
                                NavigationLink(value: RecipeFilter.unsorted) {
                                    FolderTile(name: String(localized: "Sin carpeta"), count: unsorted.count, previews: previews(unsorted), muted: true)
                                }
                                .buttonStyle(.plain)
                            }
                        }
                    }
                }
                if !tags.isEmpty {
                    VStack(alignment: .leading, spacing: 12) {
                        SectionHeader(title: "Etiquetas")
                        FlowLayout(spacing: 8, lineSpacing: 8) {
                            ForEach(tags) { tag in
                                NavigationLink(value: RecipeFilter.tag(tag.id)) {
                                    TagChip(name: tag.name, color: tag.tagColor)
                                }
                                .buttonStyle(.plain)
                            }
                        }
                    }
                }
            }
            .padding(.top, 8)
        }
    }

    private func previews(_ list: [Recipe]) -> [Recipe] {
        if LibraryCardStyle.current != .photo {
            let dishes = list.lazy.filter { RecipeCutouts.readyHash($0) != nil }.prefix(FolderArt.maxDishes)
            if !dishes.isEmpty { return Array(dishes) }
        }
        return Array((list.filter(\.hasMainImage) + list.filter { !$0.hasMainImage }).prefix(FolderArt.maxCards))
    }

    private func name(of filter: RecipeFilter) -> String {
        switch filter {
        case .all: String(localized: "Todas las recetas")
        case .recent: String(localized: "Recientes")
        case .unsorted: String(localized: "Sin carpeta")
        case .folder(let id): collections.first { $0.id == id }?.name ?? String(localized: "Carpeta")
        case .tag(let id): tags.first { $0.id == id }?.name ?? String(localized: "Etiqueta")
        }
    }

    // MARK: - Recipes

    @ViewBuilder private func grid(_ list: [Recipe]) -> some View {
        if list.isEmpty {
            ContentUnavailableView.search(text: search)
                .padding(.top, 40)
        } else {
            LazyVGrid(columns: [GridItem(.adaptive(minimum: sizeClass == .regular ? 170 : 150, maximum: 260), spacing: 12)],
                      spacing: 12) {
                ForEach(list) { recipe in
                    let isExcluded = excluded.contains(recipe.id)
                    Button {
                        onPick(recipe)
                        dismiss()
                    } label: {
                        RecipeCard(recipe: recipe, height: 150, selected: isExcluded ? true : nil)
                            .opacity(isExcluded ? 0.55 : 1)
                    }
                    .buttonStyle(.plain)
                    .disabled(isExcluded)
                }
            }
            // The library's cards (photo, aura or the chosen design), as in every recipe grid.
            .environment(\.cutoutCards, true)
            .padding(.top, 8)
        }
    }
}

/// Recipes of a folder or tag inside the picker, with its own search field.
private struct PickerFilteredList<Content: View>: View {
    let title: String
    let recipes: [Recipe]
    @ViewBuilder let content: ([Recipe]) -> Content
    @State private var search = ""

    var body: some View {
        ScrollView {
            content(search.isEmpty ? recipes : recipes.filter { RecipeSearch.matches($0, search) })
                .padding(.horizontal, 16)
                .padding(.bottom, 24)
        }
        .scrollDismissesKeyboard(.immediately)
        .background(Color.screenBackground)
        .searchable(text: $search, prompt: "Buscar en \(title)")
        .navigationTitle(title)
        .navigationBarTitleDisplayMode(.inline)
    }
}
