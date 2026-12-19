import SwiftUI
import SwiftData

/// Which recipes a list screen shows.
enum RecipeFilter: Hashable {
    case all
    case unsorted
    case folder(UUID)
    case tag(UUID)
    /// Recently cooked or, if none yet, recently viewed (Mac sidebar).
    case recent

    func matches(_ r: Recipe) -> Bool {
        switch self {
        case .all: true
        case .recent: CookHistory.cooked[r.id] != nil || r.lastViewedAt != nil
        case .unsorted: r.collectionIDs.isEmpty
        case .folder(let id): r.collectionIDs.contains(id)
        case .tag(let id): r.tagIDs.contains(id)
        }
    }
}

extension EnvironmentValues {
    /// Whether folder and tag pages here set the Search tab's scope (only in the Recipes tab).
    @Entry var scopesSearch = false
}

enum RecipesRoot: Hashable {
    case collections
    case filter(RecipeFilter)
}

/// Navigation stack of the Recipes tab (or of a sidebar item on iPad).
struct RecipesStack: View {
    let root: RecipesRoot
    @State private var path = NavigationPath()
    @Environment(\.modelContext) private var context
    @State private var didApplyLaunchArgs = false
    @Namespace private var zoom

    var body: some View {
        NavigationStack(path: $path) {
            Group {
                switch root {
                case .collections: CollectionsView()
                case .filter(let filter): RecipeListScreen(filter: filter)
                }
            }
            .onAppear {
                // Back on the library root: the Search tab starts without a folder.
                if root == .collections { SearchCenter.shared.setScope([]) }
            }
            .navigationDestination(for: RecipeFilter.self) { RecipeListScreen(filter: $0) }
            .navigationDestination(for: Recipe.self) { RecipeDetailView(recipe: $0).recipeZoomDestination($0) }
        }
        .environment(\.recipeZoomNamespace, zoom)
        .environment(\.openRecipe) { recipe in path.append(recipe) }
        .environment(\.scopesSearch, true)
        .handlesRecipePush(section: .recipes) { path.append($0) }
        .modifier(RecipeFileImportHost())
        .modifier(ClipboardRecipeBanner { path.append($0) })
        .task { applyLaunchArgs() }
    }

    /// `-openFolder <name|all|unsorted>` and `-openRecipe <n>` (alphabetical order) for screenshots.
    private func applyLaunchArgs() {
        guard !didApplyLaunchArgs else { return }
        didApplyLaunchArgs = true
        guard AppSection.launch == .recipes || root != .collections else { return }
        // Fetched here, only with these arguments: a `@Query` would fetch every recipe on each redraw of the stack.
        guard LaunchArgs.value("-openFolder") != nil || LaunchArgs.value("-openRecipe") != nil else { return }
        let recipes = RecipeLibrary.shared(context).recipes
        let collections = (try? context.fetch(FetchDescriptor<RecipeCollection>(
            predicate: #Predicate { !$0.trashed && !$0.offSpace }, sortBy: [SortDescriptor(\.name)]))) ?? []
        if root == .collections, let folder = LaunchArgs.value("-openFolder") {
            switch folder {
            case "all": path.append(RecipeFilter.all)
            case "unsorted": path.append(RecipeFilter.unsorted)
            default:
                if let c = collections.first(where: { $0.name.localizedCaseInsensitiveContains(folder) }) {
                    path.append(RecipeFilter.folder(c.id))
                }
            }
        }
        if let raw = LaunchArgs.value("-openRecipe") {
            let match = Int(raw).flatMap { $0 < recipes.count ? recipes[$0] : nil }
                ?? recipes.first { $0.title.localizedCaseInsensitiveContains(raw) }
            if let match {
                #if DEBUG
                // -delayOpen: pushes after 2.5 s, with the card on screen (to record the zoom from it).
                if LaunchArgs.has("-delayOpen") {
                    Task { @MainActor in try? await Task.sleep(for: .seconds(2.5)); path.append(match) }
                    return
                }
                #endif
                path.append(match)
            }
        }
        #if DEBUG
        // -popAfter: goes back after 3 s (to record the dismiss transition).
        if LaunchArgs.has("-popAfter") {
            Task { @MainActor in
                try? await Task.sleep(for: .seconds(3))
                if !path.isEmpty { path.removeLast() }
            }
        }
        #endif
    }
}

/// Local library preferences.
enum LibraryPrefs {
    static let layoutKey = "library.layout"
    static let sortKey = "library.sort"
    static let ascendingKey = "library.ascending"
    /// Mac recipe browser: list (default) or grid.
    static let macLayoutKey = "library.macLayout"
}

enum LibraryLayout: String { case grid, list }
enum LibrarySort: String { case name, date }

/// Floating "Link on the clipboard" prompt (Settings → General → Recipe detection).
/// Offered once per clipboard content and opens "From link".
struct ClipboardRecipeBanner: ViewModifier {
    var onCreate: (Recipe) -> Void
    @AppStorage(Prefs.clipboardDetection) private var enabled = true
    @AppStorage(Prefs.lastClipboardOffer) private var lastOffered = -1
    @Environment(\.scenePhase) private var scenePhase
    @State private var visible = false
    @State private var importing = false

    func body(content: Content) -> some View {
        content
            .overlay(alignment: .bottom) {
                if visible {
                    HStack(spacing: 12) {
                        Image(systemName: "link.badge.plus")
                            .font(.title3)
                            .foregroundStyle(.tint)
                        VStack(alignment: .leading, spacing: 1) {
                            Text("Enlace en el portapapeles").font(.subheadline.weight(.semibold))
                            Text("¿Importar la receta?").font(.footnote).foregroundStyle(.secondary)
                        }
                        Spacer(minLength: 0)
                        Button("Importar") {
                            visible = false
                            importing = true
                        }
                        .font(.subheadline.weight(.semibold))
                        .accentProminentButton()
                        .buttonBorderShape(.capsule)
                        Button { withAnimation { visible = false } } label: {
                            Image(systemName: "xmark").font(.footnote.weight(.bold)).foregroundStyle(.secondary)
                                .frame(width: 28, height: 28)
                        }
                        .accessibilityLabel("Descartar")
                    }
                    .padding(.leading, 16).padding(.trailing, 10).padding(.vertical, 10)
                    .glassCapsule()
                    .shadow(color: .black.opacity(0.15), radius: 12, y: 4)
                    .padding(.horizontal, 16)
                    .padding(.bottom, 12)
                    .transition(.move(edge: .bottom).combined(with: .opacity))
                }
            }
            .sheet(isPresented: $importing) { ImportRecipeView(onCreate: onCreate) }
            .task { await check() }
            .onChange(of: scenePhase) { _, phase in
                if phase == .active { Task { await check() } }
            }
    }

    private func check() async {
        guard enabled else { return }
        let count = UIPasteboard.general.changeCount
        guard count != lastOffered else { return }
        if await ClipboardRecipeURL.hasWebURL() {
            lastOffered = count
            withAnimation(.snappy) { visible = true }
            try? await Task.sleep(for: .seconds(12))
            withAnimation(.snappy) { visible = false }
        }
    }
}
