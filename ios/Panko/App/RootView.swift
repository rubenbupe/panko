import SwiftUI
import SwiftData
import PankoKit

/// Main sections of the app (tabs on iPhone, sidebar on iPad).
enum AppSection: String, Hashable, CaseIterable {
    case today, recipes, plan, shopping, search, discover, settings

    /// Possible iPhone tabs, in default order. `today` is no longer a tab: it's kept
    /// only so old `panko://today` links still lead to Recipes. `search` isn't in this list: it's
    /// always shown, as the separate search button at the end of the tab bar. Settings isn't either:
    /// the compact tab bar fits five items (four sections + search; a sixth one would push search into
    /// "More"), so on iPhone Settings opens as a sheet from the gear in Recipes, like on iPad.
    static let allTabs: [AppSection] = [.recipes, .plan, .shopping, .discover]

    /// Recipes can't be hidden.
    var canHideTab: Bool { self != .recipes }

    /// All tabs in the order chosen in Settings (those missing from the preference, at the end).
    static func orderedTabs(_ raw: String) -> [AppSection] {
        let saved = raw.split(separator: ",").compactMap { AppSection(rawValue: String($0)) }.filter { allTabs.contains($0) }
        var result: [AppSection] = []
        for s in saved where !result.contains(s) { result.append(s) }
        return result + allTabs.filter { !result.contains($0) }
    }

    static func hiddenTabs(_ raw: String) -> Set<AppSection> {
        Set(raw.split(separator: ",").compactMap { AppSection(rawValue: String($0)) }.filter(\.canHideTab))
    }

    /// Visible iPhone tabs (order and hidden from Settings → General → Tabs).
    static func visibleTabs(order: String, hidden: String) -> [AppSection] {
        let hiddenSet = hiddenTabs(hidden)
        return orderedTabs(order).filter { !hiddenSet.contains($0) }
    }

    static var tabs: [AppSection] {
        let d = UserDefaults.standard
        return visibleTabs(order: d.string(forKey: Prefs.tabOrder) ?? "", hidden: d.string(forKey: Prefs.hiddenTabs) ?? "")
    }

    var title: String {
        switch self {
        case .today: String(localized: "Hoy")
        case .search: String(localized: "Buscar")
        case .plan: String(localized: "Plan", comment: "pestaña del plan de comidas")
        case .recipes: String(localized: "Recetas")
        case .shopping: String(localized: "Compra", comment: "pestaña de la lista de la compra")
        case .discover: String(localized: "Descubrir")
        case .settings: String(localized: "Ajustes")
        }
    }

    var systemImage: String {
        switch self {
        case .today: "sun.max"
        case .search: "magnifyingglass"
        case .plan: "calendar"
        case .recipes: "book.closed"
        case .shopping: "basket"
        case .discover: "safari"
        case .settings: "gearshape"
        }
    }

    /// Icon tile color in Settings → Tabs.
    var tileColor: Color {
        switch self {
        case .today: .orange
        case .search: .blue
        case .plan: .red
        case .recipes: .green
        case .shopping: .teal
        case .discover: .purple
        case .settings: .gray
        }
    }

    static var launch: AppSection {
        let value = LaunchArgs.value("-startTab").flatMap(AppSection.init(rawValue:)) ?? .recipes
        return value == .today ? .recipes : value
    }
}

struct RootView: View {
    @Environment(\.horizontalSizeClass) private var sizeClass

    var body: some View {
        Group {
            if ProcessInfo.isMac || (sizeClass == .regular && !Self.isPhone) {
                SidebarRootView()
            } else {
                TabRootView()
            }
        }
        // Large iPhones report a regular width in landscape: keep the phone layout everywhere below.
        .modifier(PhoneCompactWidth(active: Self.isPhone))
        .modifier(RouteHost())
        .modifier(FeedOfferHost())
        #if DEBUG
        .modifier(DebugLaunchScreens())
        #endif
        // Outermost so sheets and covers opened from anywhere get it too.
        .modifier(MacControlStyle())
    }

    private static let isPhone = UIDevice.current.userInterfaceIdiom == .phone
}

private struct PhoneCompactWidth: ViewModifier {
    let active: Bool
    func body(content: Content) -> some View {
        if active { content.environment(\.horizontalSizeClass, .compact) } else { content }
    }
}

#if DEBUG
/// Screens opened directly with launch arguments (screenshots and tests):
/// `-openCook <n>[,<n>…]`, `-openEditor <n|new>`, `-widgetGallery <page>`, `-widgetToggleFirst`.
private struct DebugLaunchScreens: ViewModifier {
    @Environment(\.modelContext) private var context
    /// Not a `@Query`: that fetched every recipe on each redraw of the root, in every DEBUG run.
    private var recipes: [Recipe] { RecipeLibrary.shared(context).recipes }
    @State private var cook: CookSession?
    @State private var editor: Recipe?
    @State private var newRecipe = false
    @State private var done = false
    @State private var widgetGallery = LaunchArgs.value("-widgetGallery")

    func body(content: Content) -> some View {
        content
            // -inlineSheet editor|newRecipe|importLink: a sheet drawn inside the window (Mac snapshots of hidden
            // apps can't present sheets).
            .overlay {
                if let inline = LaunchArgs.value("-inlineSheet") {
                    Group {
                        switch inline {
                        case "editor": RecipeEditorView(recipe: recipes.first)
                        case "importLink": ImportRecipeView(folder: nil) { _ in }
                        default: RecipeEditorView(recipe: nil)
                        }
                    }
                    .frame(width: 600, height: 700)
                    .background(Color(.systemBackground))
                    .clipShape(RoundedRectangle(cornerRadius: 12))
                    .frame(maxWidth: .infinity, maxHeight: .infinity)
                    .background(.black.opacity(0.2))
                }
            }
            .fullScreenCover(item: $cook) { session in CookModeView(items: session.items, startStep: session.step) }
            .fullScreenCover(isPresented: .constant(widgetGallery != nil)) {
                WidgetGalleryView(page: widgetGallery ?? "")
            }
            .sheet(item: $editor) { RecipeEditorView(recipe: $0) }
            .sheet(isPresented: $newRecipe) { RecipeEditorView(recipe: nil) }
            .task {
                guard !done else { return }
                done = true
                try? await Task.sleep(for: .milliseconds(400))
                if let raw = LaunchArgs.value("-openCook") {
                    let picked = raw.split(separator: ",").compactMap { Int($0) }.filter { $0 >= 0 && $0 < recipes.count }.map { recipes[$0] }
                    if !picked.isEmpty { cook = CookSession(items: picked.map { CookItem(recipe: $0) }) }
                }
                // -startTimers 90,300:3 → 90 s and 300 s (step 3) timers for recipe -timerRecipe <n> (or the first).
                if LaunchArgs.has("-clearTimers") { TimerCenter.shared.removeAll() }
                if let raw = LaunchArgs.value("-startTimers") {
                    let index = LaunchArgs.value("-timerRecipe").flatMap(Int.init) ?? 0
                    let recipe = index >= 0 && index < recipes.count ? recipes[index] : nil
                    for spec in raw.split(separator: ",") {
                        let parts = spec.split(separator: ":")
                        if let seconds = Int(parts[0]) {
                            TimerCenter.shared.start(seconds: seconds, recipe: recipe, step: parts.count > 1 ? Int(parts[1]) : nil)
                        }
                    }
                }
                if let raw = LaunchArgs.value("-openURL"), let url = URL(string: raw) { AppRouter.shared.open(url: url) }
                // -widgetToggleFirst: checks off the first shopping item as if tapped in the widget.
                if LaunchArgs.has("-widgetToggleFirst"), let first = WidgetStore.loadSnapshot()?.shopping.first {
                    NSLog("[Widgets] Checking off from the widget: \(first.name) \(first.id)")
                    _ = try? await ToggleShoppingItemIntent(itemID: first.id).perform()
                }
                // -oversizedPhotoTest: recipe with a cover and an extra photo over the limit (to test the 422).
                if LaunchArgs.has("-oversizedPhotoTest") {
                    let size = CGSize(width: 3000, height: 2200)
                    func noise(_ seed: UInt8) -> Data? {
                        let format = UIGraphicsImageRendererFormat()
                        format.scale = 1
                        let img = UIGraphicsImageRenderer(size: size, format: format).image { ctx in
                            for y in stride(from: 0, to: Int(size.height), by: 6) {
                                for x in stride(from: 0, to: Int(size.width), by: 6) {
                                    UIColor(red: .random(in: 0...1), green: .random(in: 0...1), blue: CGFloat(seed) / 255, alpha: 1).setFill()
                                    ctx.fill(CGRect(x: x, y: y, width: 6, height: 6))
                                }
                            }
                        }
                        return img.jpegData(compressionQuality: 0.95)
                    }
                    if let cover = noise(10), let extra = noise(200) {
                        let r = Recipe()
                        r.title = "Prueba foto grande"
                        r.ingredientsText = "1 huevo"
                        r.stepsText = "Batir."
                        r.imageData = cover
                        r.imageHash = Hashing.sha256(cover)
                        PhotoStore.save(cover, hash: r.imageHash!)
                        r.extraImageHashes = [PhotoStore.save(extra)]
                        context.insert(r)
                        try? context.save()
                        NSLog("[Test] Recipe with photos of \(cover.count) and \(extra.count) bytes: \(r.imageHash!) \(r.extraImageHashes)")
                    }
                }
                if let raw = LaunchArgs.value("-addFeed") {
                    for url in raw.split(separator: ",") {
                        do { _ = try await FeedService.add(String(url), context: context) } catch { NSLog("[addFeed] \(url): \(error)") }
                    }
                }
                if let raw = LaunchArgs.value("-openEditor") {
                    if raw == "new" { newRecipe = true } else if let n = Int(raw), n < recipes.count { editor = recipes[n] }
                }
            }
    }
}
#endif

// MARK: - iPhone: Today · Recipes · Plan · Shopping + Search

struct TabRootView: View {
    @State private var router = AppRouter.shared
    @AppStorage(Prefs.tabOrder) private var tabOrder = ""
    @AppStorage(Prefs.hiddenTabs) private var hiddenTabs = ""
    /// Visible tab.
    @State private var tab: AppSection = AppSection.launch.isTab || AppSection.launch == .search ? AppSection.launch : .recipes
    /// Section hidden in Settings that a link, widget or Siri led to: shown in a sheet.
    @State private var presented: AppSection?

    private var visibleTabs: [AppSection] { AppSection.visibleTabs(order: tabOrder, hidden: hiddenTabs) }

    var body: some View {
        tabs
            .onChange(of: router.section, initial: true) { _, section in route(section) }
            .onChange(of: tab) { _, value in if router.section != value { router.section = value } }
            .onChange(of: hiddenTabs) { _, _ in
                // If the current tab gets hidden (it can't from Settings, but just in case), go back to Recipes.
                if !visibleTabs.contains(tab), tab != .search { tab = .recipes }
            }
            .sheet(item: $presented, onDismiss: { router.section = tab }) { section in
                if section == .settings { SettingsView(showsDone: true) } else { content(section) }
            }
    }

    /// External routes (links, Siri, widgets) and internal buttons that switch section.
    private func route(_ section: AppSection) {
        switch section {
        case .today:
            // No longer a tab: old links lead to Recipes.
            router.section = .recipes
        case .search:
            if tab != .search { tab = .search }
        default:
            if !visibleTabs.contains(section) {
                if presented != section { presented = section }
            } else if tab != section {
                tab = section
            }
        }
    }

    @ViewBuilder private var tabs: some View {
        if #available(iOS 18, *) {
            TabView(selection: $tab) {
                ForEach(visibleTabs, id: \.self) { s in
                    Tab(s.title, systemImage: s.systemImage, value: s) { content(s) }
                }
                // Photos-style: the separate magnifier button at the end of the tab bar.
                Tab(AppSection.search.title, systemImage: AppSection.search.systemImage, value: AppSection.search, role: .search) {
                    content(.search)
                }
            }
        } else {
            TabView(selection: $tab) {
                ForEach(visibleTabs, id: \.self) { s in
                    content(s)
                        .tabItem { Label(s.title, systemImage: s.systemImage) }
                        .tag(s)
                }
                content(.search)
                    .tabItem { Label(AppSection.search.title, systemImage: AppSection.search.systemImage) }
                    .tag(AppSection.search)
            }
        }
    }

    @ViewBuilder private func content(_ s: AppSection) -> some View {
        switch s {
        case .today: RecipesStack(root: .collections)
        case .plan: MealPlanView()
        case .recipes: RecipesStack(root: .collections)
        case .shopping: ShoppingListView()
        case .search: SearchTabView()
        case .discover: DiscoverView()
        case .settings: SettingsView()
        }
    }
}

extension AppSection: Identifiable {
    var id: String { rawValue }
    var isTab: Bool { AppSection.tabs.contains(self) }
}

// MARK: - iPad: sidebar

enum SidebarItem: Hashable {
    case section(AppSection)
    case allFolders
    case filter(RecipeFilter)
}

struct SidebarRootView: View {
    @AppStorage(Prefs.showUnsorted) private var showUnsorted = true
    @AppStorage(Prefs.tabOrder) private var tabOrder = ""
    @AppStorage(Prefs.hiddenTabs) private var hiddenTabs = ""
    @Environment(\.modelContext) private var context
    @Environment(\.openWindow) private var openWindow
    @Query(filter: #Predicate<RecipeCollection> { !$0.trashed && !$0.offSpace }, sort: \RecipeCollection.name)
    private var collections: [RecipeCollection]
    @Query(filter: #Predicate<Recipe> { !$0.trashed && !$0.offSpace }) private var recipes: [Recipe]
    @Query(filter: #Predicate<Tag> { !$0.trashed && !$0.offSpace }, sort: \Tag.name) private var tags: [Tag]

    @State private var selection: SidebarItem? = {
        let launch = AppSection.launch
        if launch == .settings { return .section(.recipes) }
        if launch == .recipes, LaunchArgs.value("-openFolder") != nil || LaunchArgs.value("-openRecipe") != nil {
            return .allFolders
        }
        return .section(launch)
    }()
    @State private var showSettings = AppSection.launch == .settings && !ProcessInfo.isMac
    @State private var foldersExpanded = true
    @State private var columnVisibility = NavigationSplitViewVisibility.all
    @State private var renaming: RecipeCollection?
    @State private var deleting: RecipeCollection?
    /// Mac: "New folder" from the sidebar.
    @State private var newFolder = false
    /// New recipe / import from the Mac menu bar.
    @State private var macSheet: MacSheet?
    /// Mac: recipe selected in the middle column of the recipe browser.
    @State private var macRecipe: UUID?
    @State private var tagsExpanded = true
    /// File → Import File… (⌘O) on Mac.
    @State private var importingFile = false
    /// Mac sidebar: tag being renamed (name and colour editor) or deleted.
    @State private var editingTag: Tag?
    @State private var deletingTag: Tag?

    private enum MacSheet: String, Identifiable {
        case newRecipe, importLink
        var id: String { rawValue }
    }

    var body: some View {
        splitView
        .modifier(RecipeFileImportHost(trigger: $importingFile))
        .sheet(isPresented: $showSettings, onDismiss: syncRouter) {
            SettingsView(showsDone: true)
        }
        .sheet(item: $macSheet) { sheet in
            switch sheet {
            case .newRecipe:
                RecipeEditorView(recipe: nil, draft: RecipeDraft(folder: currentFolder, tag: nil)) { AppRouter.shared.push(recipe: $0.id) }
            case .importLink:
                ImportRecipeView(folder: currentFolder) { AppRouter.shared.push(recipe: $0.id) }
            }
        }
        .onChange(of: AppRouter.shared.macCommand) { _, command in
            guard let command else { return }
            AppRouter.shared.macCommand = nil
            handle(command)
        }
        .onChange(of: selection) { _, _ in syncRouter() }
        .onChange(of: AppRouter.shared.section) { _, section in
            // External routes (links, Siri): Settings is a sheet on iPad; the rest, sidebar items.
            if section == .settings { openSettings(); return }
            if section == .today { selection = .section(.recipes); return }
            switch selection {
            case .section(let current) where current == section: return
            case .allFolders, .filter: if section == .recipes { return }
            default: break
            }
            selection = .section(section)
        }
        .folderRenameAlert(collection: $renaming)
        .newFolderAlert(isPresented: $newFolder) { selection = .filter(.folder($0.id)) }
        .folderDeleteDialog(collection: $deleting) {
            if case .filter(.folder(let id)) = selection, id == deleting?.id { selection = .allFolders }
        }
        .sheet(item: $editingTag) { TagEditorSheet(tag: $0) }
        .confirmationDialog("¿Eliminar la etiqueta «\(deletingTag?.name ?? "")»?",
                            isPresented: Binding(get: { deletingTag != nil }, set: { if !$0 { deletingTag = nil } }),
                            titleVisibility: .visible) {
            Button("Eliminar etiqueta", role: .destructive) {
                guard let tag = deletingTag else { return }
                if case .filter(.tag(let id)) = selection, id == tag.id { selection = .section(.recipes) }
                RecipeActions.deleteTag(tag, in: context)
                deletingTag = nil
            }
        } message: {
            Text("Las recetas no se borran.")
        }
    }

    /// Mac: recipe sections open the three-column browser (sidebar · list · recipe).
    private var macRecipeFilter: RecipeFilter? {
        guard ProcessInfo.isMac else { return nil }
        switch selection {
        case nil, .section(.recipes), .section(.today), .allFolders: return .all
        case .filter(let filter): return filter
        default: return nil
        }
    }

    @ViewBuilder private var splitView: some View {
        if let filter = macRecipeFilter {
            NavigationSplitView(columnVisibility: $columnVisibility) {
                sidebarList
            } content: {
                MacRecipeList(filter: filter, selection: $macRecipe)
                    .id(filter)
                    .environment(\.scopesSearch, true)
            } detail: {
                MacRecipeDetail(selection: $macRecipe)
                    .id(macRecipe)
            }
            .navigationSplitViewStyle(.balanced)
            .onChange(of: AppRouter.shared.pushRecipe) { _, _ in consumeMacPush() }
            .onAppear { consumeMacPush() }
            .task { selectLaunchRecipe() }
        } else {
            NavigationSplitView(columnVisibility: $columnVisibility) {
                sidebarList
            } detail: {
                detail
                    .id(selection)
            }
            .navigationSplitViewStyle(.balanced)
            .onChange(of: AppRouter.shared.pushRecipe) { _, _ in consumeMacPush() }
        }
    }

    /// Mac: a recipe opened from elsewhere (timer, new recipe, import) is selected in the browser.
    private func consumeMacPush() {
        let router = AppRouter.shared
        guard ProcessInfo.isMac, router.section == .recipes, let id = router.pushRecipe else { return }
        router.pushRecipe = nil
        if macRecipeFilter == nil || !(recipes.first { $0.id == id }.map { macRecipeFilter?.matches($0) ?? false } ?? false) {
            selection = .section(.recipes)
        }
        macRecipe = id
    }

    /// `-openRecipe <n>` (alphabetical order) for screenshots.
    private func selectLaunchRecipe() {
        guard macRecipe == nil, let raw = LaunchArgs.value("-openRecipe") else { return }
        let sorted = recipes.sorted { $0.title.localizedStandardCompare($1.title) == .orderedAscending }
        macRecipe = Int(raw).flatMap { $0 < sorted.count ? sorted[$0].id : nil }
            ?? sorted.first { $0.title.localizedCaseInsensitiveContains(raw) }?.id
    }

    private var sidebarList: some View {
        List(selection: $selection) {
            Section("Biblioteca") {
                Label(AppSection.search.title, systemImage: AppSection.search.systemImage)
                    .tag(SidebarItem.section(.search))
                // Same order and hidden ones as the iPhone tabs (Settings goes in the top bar).
                ForEach(AppSection.visibleTabs(order: tabOrder, hidden: hiddenTabs).filter { $0 != .settings }, id: \.self) { s in
                    Label(s.title, systemImage: s.systemImage)
                        .tag(SidebarItem.section(s))
                }
                // Mac: recently cooked or viewed (iPhone and iPad show them on the Recipes page).
                if ProcessInfo.isMac {
                    Label("Recientes", systemImage: "clock")
                        .tag(SidebarItem.filter(.recent))
                }
            }
            Section(isExpanded: $foldersExpanded) {
                // On Mac the folders are browsed right here; "Recipes" is the whole library.
                if !ProcessInfo.isMac {
                    Label("Todas las carpetas", systemImage: "square.grid.3x3")
                        .tag(SidebarItem.allFolders)
                }
                ForEach(collections) { collection in
                    folderRow(collection.name, count: recipes.filter { $0.collectionIDs.contains(collection.id) }.count)
                        .tag(SidebarItem.filter(.folder(collection.id)))
                        .neutralContextMenu {
                            Button { renaming = collection } label: { Label("Renombrar", systemImage: "pencil") }
                            DestructiveMenuButton("Eliminar carpeta") { deleting = collection }
                        }
                }
                if showUnsorted {
                    folderRow(String(localized: "Sin carpeta"), count: recipes.filter { $0.collectionIDs.isEmpty }.count, muted: true)
                        .tag(SidebarItem.filter(.unsorted))
                }
            } header: {
                if ProcessInfo.isMac {
                    HStack {
                        Text("Carpetas")
                        Spacer()
                        Button { newFolder = true } label: { Image(systemName: "plus") }
                            .buttonStyle(.borderless)
                            .help("Nueva carpeta")
                            .accessibilityLabel("Nueva carpeta")
                    }
                } else {
                    Text("Carpetas")
                }
            }
            if ProcessInfo.isMac, !tags.isEmpty {
                Section(isExpanded: $tagsExpanded) {
                    ForEach(tags) { tag in
                        Label { Text(tag.name).lineLimit(1) } icon: { TagIcon(color: tag.tagColor) }
                            .badge(recipes.filter { $0.tagIDs.contains(tag.id) }.count)
                            .tag(SidebarItem.filter(.tag(tag.id)))
                            .neutralContextMenu {
                                Button { editingTag = tag } label: { Label("Renombrar…", systemImage: "pencil") }
                                Menu {
                                    ForEach(TagColor.allCases) { color in
                                        Button { setColor(color, of: tag) } label: {
                                            if tag.tagColor == color { Label(color.title, systemImage: "checkmark") } else { Text(color.title) }
                                        }
                                    }
                                } label: { Label("Color", systemImage: "paintpalette") }
                                DestructiveMenuButton("Eliminar etiqueta") { deletingTag = tag }
                            }
                    }
                } header: {
                    Text("Etiquetas")
                }
            }
        }
        .listStyle(.sidebar)
        .navigationTitle("Panko")
        .toolbar {
            // On Mac, Settings lives in the app menu (⌘,).
            if !ProcessInfo.isMac {
                ToolbarItem(placement: .topBarLeading) { Group {
                    Button { showSettings = true } label: { Image(systemName: "gearshape") }
                        .accessibilityLabel("Ajustes")
                }.tint(.primary) }
            }
        }
        .navigationSplitViewColumnWidth(min: ProcessInfo.isMac ? 200 : 260, ideal: ProcessInfo.isMac ? 230 : 300, max: 340)
    }

    /// Settings: its own window on Mac, a sheet on iPad.
    private func openSettings() {
        #if targetEnvironment(macCatalyst)
        openWindow(id: MacSettingsWindow.id, value: MacSettingsWindow.value)
        AppRouter.shared.section = selectionSection
        #else
        showSettings = true
        #endif
    }

    private var selectionSection: AppSection {
        if case .section(let section) = selection { return section }
        return .recipes
    }

    /// Folder shown in the detail column (new recipes go there).
    private var currentFolder: UUID? {
        if case .filter(.folder(let id)) = selection { return id }
        return nil
    }

    private func setColor(_ color: TagColor, of tag: Tag) {
        guard tag.tagColor != color else { return }
        tag.color = color.rawValue
        tag.touch()
        try? context.save()
    }

    /// Recipe menu → Random recipe: one from the browser column (its folder or tag, with its tag filter); from
    /// any other section, from the whole library.
    private func openRandomRecipe() {
        if macRecipeFilter != nil {
            NotificationCenter.default.post(name: MacRecipeList.randomRecipe, object: nil)
        } else if let pick = recipes.randomElement() {
            selection = .section(.recipes)
            macRecipe = pick.id
        }
    }

    private func handle(_ command: MacCommand) {
        switch command {
        case .randomRecipe: openRandomRecipe()
        case .newRecipe: macSheet = .newRecipe
        case .importLink: macSheet = .importLink
        case .importFile: importingFile = true
        case .settings: openSettings()
        case .find:
            selection = .section(.search)
            Task { @MainActor in
                try? await Task.sleep(for: .milliseconds(150))
                SearchCenter.shared.isPresented = true
            }
        case .section(let section): selection = .section(section)
        }
    }

    /// Keeps `AppRouter.section` up to date so a route to the same section works again.
    private func syncRouter() {
        if case .section(let section) = selection { AppRouter.shared.section = section } else { AppRouter.shared.section = .recipes }
    }

    @ViewBuilder private var detail: some View {
        switch selection ?? .section(.recipes) {
        case .section(.today): RecipesStack(root: .collections)
        case .section(.search): SearchTabView()
        case .section(.plan): MealPlanView()
        case .section(.recipes): RecipesStack(root: .collections)
        case .section(.shopping): ShoppingListView()
        case .section(.discover): DiscoverView()
        case .section(.settings): SettingsView()
        case .allFolders: RecipesStack(root: .collections)
        case .filter(let filter): RecipesStack(root: .filter(filter))
        }
    }

    @ViewBuilder private func folderRow(_ name: String, count: Int, muted: Bool = false) -> some View {
        if ProcessInfo.isMac {
            // Mac sidebar: one line, count as a trailing badge (Finder / Mail style).
            Label {
                Text(name).lineLimit(1)
            } icon: {
                Image(systemName: count == 0 ? "folder" : "folder.fill")
                    .foregroundStyle(muted ? AnyShapeStyle(Color.gray) : AnyShapeStyle(.tint))
            }
            .badge(count)
        } else {
            iPadFolderRow(name, count: count, muted: muted)
        }
    }

    private func iPadFolderRow(_ name: String, count: Int, muted: Bool = false) -> some View {
        HStack(spacing: 12) {
            Image(systemName: count == 0 ? "folder" : "folder.fill")
                .font(.title3)
                .foregroundStyle(muted ? AnyShapeStyle(Color.gray) : AnyShapeStyle(.tint))
                .frame(width: 28)
            VStack(alignment: .leading, spacing: 1) {
                Text(name).lineLimit(1)
                Text(Format.recipes(count)).font(.subheadline).foregroundStyle(.secondary)
            }
        }
        .padding(.vertical, 2)
    }
}
