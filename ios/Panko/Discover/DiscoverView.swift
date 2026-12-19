import SwiftUI
import SwiftData
import WebKit
import PankoKit

/// Discover: recipes from the blogs you follow (RSS/Atom). Only posts containing a recipe are shown
/// (schema.org Recipe); each post is checked once in the background and stays in the local cache.
struct DiscoverView: View {
    /// Presented as a sheet from Recipes (iPhone): shows "Close".
    var showsClose = false
    @Environment(\.dismiss) private var dismiss
    @Environment(\.modelContext) private var context
    @Environment(\.horizontalSizeClass) private var sizeClass
    @Query(filter: #Predicate<Feed> { !$0.trashed && !$0.offSpace }, sort: \Feed.title) private var feeds: [Feed]
    /// Read/saved/hidden with an account (synced `feedItemState` records).
    @Query(filter: #Predicate<FeedItemState> { !$0.trashed }) private var itemStates: [FeedItemState]
    @State private var store = FeedStore.shared
    @State private var showFeeds = LaunchArgs.has("-openFeeds")
    @State private var addingFeed = false
    @State private var path = NavigationPath()
    @AppStorage(DiscoverLayout.storageKey) private var layout: DiscoverLayout = .feed
    #if DEBUG
    @State private var didOpenDebugPost = false
    #endif

    private var statesByItem: [String: FeedItemState] {
        Dictionary(itemStates.map { ($0.itemID, $0) }, uniquingKeysWith: { a, _ in a })
    }
    private var recipes: [DiscoverRecipe] { store.visibleRecipes(feeds: feeds, states: statesByItem) }
    private var isSearching: Bool { store.isRefreshing || store.pendingCount > 0 || store.hasPendingFeeds(feeds) }
    /// Changes when adding or removing feeds, when the server resolves one (status) and when switching account or space.
    private var refreshKey: [String] {
        feeds.map { "\($0.id)|\($0.serverStatus ?? "")" } + [store.remoteSpace ?? "local"]
    }
    /// The full-screen feed is only shown when there are recipes (empty states are the usual ones).
    private var showsFeed: Bool { layout == .feed && !feeds.isEmpty && !recipes.isEmpty }
    /// Over the feed photo, white icons (not the accent).
    private var navTint: Color? { showsFeed ? .white : nil }

    var body: some View {
        NavigationStack(path: $path) {
            Group {
                if feeds.isEmpty {
                    emptyState
                } else if recipes.isEmpty {
                    if isSearching || (store.hasUnclassified(feeds: feeds) && store.errors.isEmpty) {
                        VStack(spacing: 12) {
                            ProgressView()
                            Text("Buscando recetas…").font(.headline)
                            if store.pendingCount > 0 {
                                Text("Comprobando \(store.pendingCount) publicaciones")
                                    .font(.subheadline).foregroundStyle(.secondary)
                                    .contentTransition(.numericText())
                            }
                        }
                        .frame(maxWidth: .infinity, maxHeight: .infinity)
                    } else {
                        // In a scroll view so "pull down to refresh" (the text below) works.
                        ScrollView {
                        ContentUnavailableView {
                            Label("Sin recetas", systemImage: "safari")
                        } description: {
                            Text(store.errors.isEmpty
                                 ? "Los blogs que sigues no han publicado recetas últimamente. Desliza hacia abajo para actualizar."
                                 : "No se pudieron cargar los feeds. Comprueba la conexión.")
                        } actions: {
                            Button(String(localized: "Actualizar Descubrir", defaultValue: "Actualizar", comment: "volver a pedir las entradas de los feeds")) { Task { await store.refresh(feeds: feeds) } }
                                .accentProminentButton().buttonBorderShape(.capsule)
                        }
                        .containerRelativeFrame([.horizontal, .vertical])
                        }
                        .refreshable { await store.refresh(feeds: feeds) }
                    }
                } else if showsFeed {
                    DiscoverFeedView(
                        recipes: recipes,
                        onPreview: { path.append($0) },
                        onOpenSaved: { path.append($0) },
                        onNearEnd: { Task { await store.classifyPending() } },
                        isSearching: isSearching,
                        pendingCount: store.pendingCount,
                        onRefresh: { await store.refresh(feeds: feeds) }
                    )
                } else {
                    grid
                }
            }
            .background(Color.screenBackground)
            .navigationTitle("Descubrir")
            .navigationBarTitleDisplayMode(showsFeed ? .inline : .automatic)
            // Feed: transparent bar over the photo, with light controls.
            .toolbarBackground(showsFeed ? .hidden : .automatic, for: .navigationBar)
            .toolbarColorScheme(showsFeed ? .dark : nil, for: .navigationBar)
            .toolbar {
                if showsClose {
                    ToolbarItem(placement: .cancellationAction) { Group {
                        Button("Cerrar") { dismiss() }
                    }.tint(.primary) }
                }
                ToolbarItemGroup(placement: .topBarTrailing) { Group {
                    if !feeds.isEmpty {
                        Button {
                            withAnimation(.snappy) { layout = layout == .feed ? .grid : .feed }
                        } label: {
                            NavDisc(systemImage: layout == .feed ? "square.grid.2x2" : "rectangle.portrait.on.rectangle.portrait", tint: navTint)
                        }
                        .accessibilityLabel(layout == .feed ? "Ver en cuadrícula" : "Ver como feed")
                    }
                    Button { addingFeed = true } label: { NavDisc(systemImage: "plus", tint: navTint) }
                        .accessibilityLabel("Añadir feed")
                    Menu {
                        Button { showFeeds = true } label: { Label("Gestionar feeds", systemImage: "list.bullet") }
                        Button { Task { await store.refresh(feeds: feeds) } } label: {
                            Label(String(localized: "Actualizar Descubrir", defaultValue: "Actualizar", comment: "volver a pedir las entradas de los feeds"), systemImage: "arrow.clockwise")
                        }
                        .disabled(feeds.isEmpty || store.isRefreshing)
                        if store.hiddenCount(states: itemStates) > 0 {
                            Button { store.unhideAll(context: context) } label: {
                                Label("Mostrar ocultas (\(store.hiddenCount(states: itemStates)))", systemImage: "eye")
                            }
                        }
                    } label: { NavDisc(systemImage: "ellipsis", tint: navTint) }
                    .tint(.primary)
                    .accessibilityLabel("Más opciones")
                }.tint(.primary) }
            }
            .navigationDestination(for: DiscoverRecipe.self) { item in
                if let url = item.post.url {
                    WebRecipeView(url: url, preview: item) { path.append($0) }
                }
            }
            .navigationDestination(for: Recipe.self) { RecipeDetailView(recipe: $0) }
            .navigationDestination(for: RecipeFilter.self) { RecipeListScreen(filter: $0) }
        }
        .environment(\.openRecipe) { path.append($0) }
        .handlesRecipePush(section: .discover) { path.append($0) }
        .sheet(isPresented: $showFeeds) { FeedsSheet() }
        .sheet(isPresented: $addingFeed) { AddFeedSheet() }
        .task(id: refreshKey) {
            await store.refreshIfStale(feeds: feeds)
        }
        #if DEBUG
        // -openPost <n>: opens the nth recipe as soon as it's classified.
        .onAppear {
            // -openWebURL <url>: opens the Discover browser on any page (e.g. one without a recipe).
            if !didOpenDebugPost, let raw = LaunchArgs.value("-openWebURL"), let url = URL(string: raw) {
                didOpenDebugPost = true
                let post = DiscoverPost(id: "debug", feedID: UUID(), feedTitle: url.host ?? "", title: raw, link: raw)
                path.append(DiscoverRecipe(post: post, recipe: RecipeSummary(title: String(localized: "Buscando receta…"), servings: 0, totalMinutes: 0)))
            }
        }
        .onChange(of: recipes.count, initial: true) { _, count in
            if !didOpenDebugPost, let n = LaunchArgs.value("-openPost").flatMap(Int.init), n < count {
                didOpenDebugPost = true
                path.append(recipes[n])
            }
            // -discoverHide <n> / -discoverSave <n>: hides or saves the nth recipe (tests without gestures).
            if !didOpenDebugPost, let n = LaunchArgs.value("-discoverHide").flatMap(Int.init), n < count {
                didOpenDebugPost = true
                NSLog("[Test] Hiding \(recipes[n].post.itemID ?? recipes[n].id) \"\(recipes[n].recipe.title)\"")
                store.hide(recipes[n].post, context: context)
            }
            if !didOpenDebugPost, let n = LaunchArgs.value("-discoverSave").flatMap(Int.init), n < count {
                didOpenDebugPost = true
                let item = recipes[n]
                NSLog("[Test] Saving \(item.post.itemID ?? item.id) \"\(item.recipe.title)\"")
                Task {
                    do {
                        let r = try await DiscoverSaver.save(post: item.post, local: nil, folders: [], tags: [], context: context)
                        NSLog("[Test] Saved: \(r.id) \"\(r.title)\" photo: \(r.imageHash ?? "-")")
                    } catch { NSLog("[Test] Could not save: \(error.localizedDescription)") }
                }
            }
        }
        #endif
    }

    private var columns: [GridItem] {
        sizeClass == .regular
            ? [GridItem(.adaptive(minimum: 320, maximum: 480), spacing: 16, alignment: .top)]
            : [GridItem(.flexible(), alignment: .top)]
    }

    private var grid: some View {
        ScrollView {
            if store.pendingCount > 0 {
                HStack(spacing: 8) {
                    ProgressView().controlSize(.small)
                    Text("Buscando más recetas… (\(store.pendingCount))")
                        .contentTransition(.numericText())
                }
                .font(.footnote.weight(.medium))
                .foregroundStyle(.secondary)
                .padding(.bottom, 6)
            }
            LazyVGrid(columns: columns, spacing: 16) {
                ForEach(recipes) { item in
                    Button { path.append(item) } label: { DiscoverRecipeCard(item: item, large: sizeClass == .regular) }
                        .buttonStyle(.plain)
                        .neutralContextMenu {
                            Button { path.append(item) } label: { Label("Abrir", systemImage: "safari") }
                            if let url = item.post.url {
                                ShareLink(item: url) { Label("Compartir", systemImage: "square.and.arrow.up") }
                            }
                            DestructiveMenuButton(String(localized: "Ocultar"), systemImage: "eye.slash") {
                                withAnimation { store.hide(item.post, context: context) }
                            }
                        }
                        .transition(.opacity)
                }
            }
            .padding(.horizontal, 16)
            .padding(.bottom, 24)
            .animation(.snappy, value: recipes.map(\.id))
            if let last = store.lastRefresh {
                Text("Actualizado \(last.formatted(.relative(presentation: .named)))")
                    .font(.footnote)
                    .foregroundStyle(.tertiary)
                    .padding(.bottom, 20)
            }
        }
        .refreshable { await store.refresh(feeds: feeds) }
    }

    private var emptyState: some View {
        ScrollView {
            VStack(spacing: 14) {
                Image(systemName: "safari.fill")
                    .font(.system(size: 46))
                    .foregroundStyle(.tint)
                    .padding(.top, 30)
                Text("Descubre recetas nuevas").font(.title2.weight(.bold))
                Text("Sigue tus blogs de cocina favoritos y guarda sus recetas con un toque. Añade la dirección de un blog o elige uno de estos:")
                    .font(.subheadline)
                    .foregroundStyle(.secondary)
                    .multilineTextAlignment(.center)
                SuggestedFeedsList()
                    .padding(.top, 6)
                Button { addingFeed = true } label: { Label("Añadir otro blog", systemImage: "plus") }
                    .accentProminentButton()
                    .buttonBorderShape(.capsule)
                    .padding(.top, 6)
            }
            .padding(24)
            .frame(maxWidth: 560)
            .frame(maxWidth: .infinity)
        }
    }
}

// MARK: - Card (same language as the library's recipe cards: full-bleed photo with a progressive blur, site badge)

struct DiscoverRecipeCard: View {
    let item: DiscoverRecipe
    var large = false

    private let radius: CGFloat = 22

    private var height: CGFloat { large ? 280 : 230 }

    var body: some View {
        Color.clear
            .frame(height: height)
            .frame(maxWidth: .infinity)
            .background {
                if let url = item.imageURL {
                    AsyncImage(url: url, transaction: Transaction(animation: .easeOut(duration: 0.2))) { phase in
                        switch phase {
                        case .success(let image):
                            Color.clear
                                .overlay { image.resizable().scaledToFill() }
                                .clipped()
                                .progressiveBlur(cardHeight: height)
                        case .failure:
                            RecipeArtwork(title: item.recipe.title, glyphShift: RecipeArtwork.captionShift).progressiveBlur(cardHeight: height)
                        default:
                            PlaceholderTile(showsIcon: false)
                                .progressiveBlur(cardHeight: height)
                                .overlay { ProgressView().tint(.white) }
                        }
                    }
                } else {
                    RecipeArtwork(title: item.recipe.title, glyphShift: RecipeArtwork.captionShift).progressiveBlur(cardHeight: height)
                }
            }
            .overlay(alignment: .topLeading) { siteBadge }
            .overlay(alignment: .bottomLeading) { caption }
            .clipShape(RoundedRectangle(cornerRadius: radius, style: .continuous))
            .contentShape(RoundedRectangle(cornerRadius: radius, style: .continuous))
            .accessibilityElement(children: .combine)
    }

    /// Site the recipe comes from (favicon + name), on glass over the photo.
    private var siteBadge: some View {
        HStack(spacing: 6) {
            BlogIcon(name: item.post.feedTitle, host: item.post.host, size: 18)
            Text(item.post.feedTitle)
                .font(.footnote.weight(.semibold))
                .lineLimit(1)
        }
        .foregroundStyle(.white)
        .padding(.leading, 5)
        .padding(.trailing, 10)
        .frame(height: 28)
        .glassCapsule()
        .environment(\.colorScheme, .dark)
        .padding(10)
    }

    /// Title, servings/time and how long ago it was published, like `RecipeCard`'s caption.
    private var caption: some View {
        VStack(alignment: .leading, spacing: 3) {
            Text(item.recipe.title)
                .font(.headline.weight(.bold))
                .lineLimit(2)
                .multilineTextAlignment(.leading)
            HStack(spacing: 10) {
                if item.recipe.servings > 0 { Label("\(item.recipe.servings)", systemImage: "person.2.fill") }
                if item.recipe.totalMinutes > 0 { Label(Format.minutes(item.recipe.totalMinutes), systemImage: "clock") }
                if let date = item.post.date {
                    Text(date.formatted(.relative(presentation: .named)))
                }
            }
            .labelStyle(PillLabelStyle())
            .font(.caption.weight(.semibold))
            .opacity(0.9)
            .lineLimit(1)
        }
        .photoCaption()
    }
}

/// Blog favicon (`https://<host>/favicon.ico`) or, if there's none, its initial.
struct BlogIcon: View {
    let name: String
    let host: String?
    var size: CGFloat = 20

    var body: some View {
        Group {
            if let host, let url = URL(string: "https://\(host)/favicon.ico") {
                AsyncImage(url: url) { phase in
                    if case .success(let image) = phase {
                        image.resizable().scaledToFit()
                    } else {
                        initial
                    }
                }
            } else {
                initial
            }
        }
        .frame(width: size, height: size)
        .clipShape(RoundedRectangle(cornerRadius: size * 0.25, style: .continuous))
        .accessibilityHidden(true)
    }

    private var initial: some View {
        Text(String(name.prefix(1)).uppercased())
            .font(.system(size: size * 0.55, weight: .bold))
            .foregroundStyle(.white)
            .frame(width: size, height: size)
            .background(Color.placeholderTile)
    }
}

// MARK: - Feeds

struct SuggestedFeedsList: View {
    @Environment(\.modelContext) private var context
    @Query(filter: #Predicate<Feed> { !$0.trashed && !$0.offSpace }) private var feeds: [Feed]
    @State private var adding: String?
    @State private var failed: String?

    var body: some View {
        VStack(spacing: 0) {
            ForEach(SuggestedFeed.all) { s in
                let added = feeds.contains { $0.url == s.url || $0.serverField("feedUrl") == s.url }
                HStack(spacing: 12) {
                    BlogIcon(name: s.title, host: URL(string: s.url)?.host, size: 34)
                    VStack(alignment: .leading, spacing: 1) {
                        Text(s.title).font(.body.weight(.medium))
                        Text(failed == s.url ? String(localized: "No se pudo añadir") : (URL(string: s.url)?.host?.replacingOccurrences(of: "www.", with: "") ?? "") + " · " + s.language)
                            .font(.footnote)
                            .lineLimit(1)
                            .foregroundStyle(failed == s.url ? AnyShapeStyle(.red) : AnyShapeStyle(.secondary))
                    }
                    Spacer()
                    if adding == s.url {
                        ProgressView()
                    } else if added {
                        Image(systemName: "checkmark.circle.fill").font(.title3).foregroundStyle(.tint)
                            .accessibilityLabel("Añadido")
                    } else {
                        Button("Añadir") { add(s) }
                            .font(.subheadline.weight(.semibold))
                            .accentProminentButton()
                            .buttonBorderShape(.capsule)
                    }
                }
                .padding(.vertical, 9)
                if s.id != SuggestedFeed.all.last?.id { Divider().padding(.leading, 46) }
            }
        }
        .padding(.horizontal, 14)
        .padding(.vertical, 4)
        .background(Color.cardBackground, in: RoundedRectangle(cornerRadius: 18, style: .continuous))
    }

    private func add(_ s: SuggestedFeed) {
        adding = s.url
        failed = nil
        Task {
            do {
                let feed = try await FeedService.add(s.url, context: context)
                if feed.title.isEmpty { feed.title = s.title }
                await FeedStore.shared.refresh(feeds: (try? context.fetch(FetchDescriptor<Feed>(predicate: #Predicate { !$0.trashed && !$0.offSpace }))) ?? [])
            } catch {
                failed = s.url
            }
            adding = nil
        }
    }
}

/// "Add feed": feed or blog URL.
struct AddFeedSheet: View {
    @Environment(\.modelContext) private var context
    @Environment(\.dismiss) private var dismiss
    @State private var text = ""
    @State private var loading = false
    @State private var error: String?
    @FocusState private var focused: Bool

    var body: some View {
        NavigationStack {
            Form {
                Section {
                    TextField("directoalpaladar.com", text: $text)
                        .keyboardType(.URL)
                        .textInputAutocapitalization(.never)
                        .autocorrectionDisabled()
                        .focused($focused)
                        .submitLabel(.done)
                        .onSubmit(add)
                } header: {
                    Text("Dirección del blog o del feed")
                } footer: {
                    if let error {
                        Text(error).foregroundStyle(.red)
                    } else {
                        Text("Panko busca el feed RSS o Atom del blog automáticamente.")
                    }
                }
            }
            .navigationTitle("Añadir feed")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Group { Button("Cancelar") { dismiss() } }.tint(.primary) }
                ToolbarItem(placement: .confirmationAction) {
                    if loading { ProgressView() } else {
                        Button("Añadir", action: add).fontWeight(.semibold)
                            .disabled(text.trimmingCharacters(in: .whitespaces).isEmpty)
                    }
                }
            }
            .onAppear { focused = true }
        }
        .presentationDetents([.medium])
    }

    private func add() {
        guard !loading, !text.trimmingCharacters(in: .whitespaces).isEmpty else { return }
        loading = true
        error = nil
        Task {
            do {
                _ = try await FeedService.add(text, context: context)
                await FeedStore.shared.refresh(feeds: (try? context.fetch(FetchDescriptor<Feed>(predicate: #Predicate { !$0.trashed && !$0.offSpace }))) ?? [])
                dismiss()
            } catch {
                self.error = String(localized: "No se encontró ningún feed en esa dirección.")
            }
            loading = false
        }
    }
}

/// "Recipe feeds": list to manage (delete) and suggestions.
struct FeedsSheet: View {
    @Environment(\.modelContext) private var context
    @Environment(\.dismiss) private var dismiss
    var body: some View {
        NavigationStack {
            FeedsList()
                .navigationTitle("Feeds de recetas")
                .navigationBarTitleDisplayMode(.inline)
                .toolbar {
                    ToolbarItem(placement: .confirmationAction) { Button("OK") { dismiss() }.fontWeight(.semibold) }
                }
        }
    }
}

/// Content shared by the feeds sheet and Settings → Discover feeds.
struct FeedsList: View {
    @Environment(\.modelContext) private var context
    @Query(filter: #Predicate<Feed> { !$0.trashed && !$0.offSpace }, sort: \Feed.title) private var feeds: [Feed]
    @State private var store = FeedStore.shared
    @State private var adding = false

    var body: some View {
        List {
            Section {
                ForEach(feeds) { feed in
                    HStack(spacing: 12) {
                        BlogIcon(name: feed.title, host: URL(string: feed.url)?.host, size: 32)
                        VStack(alignment: .leading, spacing: 1) {
                            Text(feed.title.isEmpty ? feed.url : feed.title).lineLimit(1)
                            let failed = store.errors[feed.id] != nil || feed.serverStatus == "error"
                            Text(failed ? String(localized: "Error al actualizar")
                                 : feed.serverStatus == "pending" ? String(localized: "Buscando publicaciones…")
                                 : (URL(string: feed.serverField("siteUrl") ?? feed.url)?.host ?? feed.url))
                                .font(.footnote)
                                .foregroundStyle(failed ? AnyShapeStyle(.red) : AnyShapeStyle(.secondary))
                                .lineLimit(1)
                        }
                    }
                    .swipeActions {
                        DestructiveMenuButton(String(localized: "Eliminar")) { FeedService.remove(feed, context: context) }
                    }
                    .neutralContextMenu {
                        DestructiveMenuButton(String(localized: "Eliminar feed")) { FeedService.remove(feed, context: context) }
                    }
                }
                Button { adding = true } label: { Label("Añadir feed", systemImage: "plus.circle.fill") }
            } header: {
                Text("Tus feeds")
            } footer: {
                if feeds.isEmpty { Text("Aún no sigues ningún blog.") }
            }
            Section("Sugerencias") {
                SuggestedFeedsList()
                    .listRowInsets(EdgeInsets())
                    .listRowBackground(Color.clear)
            }
        }
        .sheet(isPresented: $adding) { AddFeedSheet() }
    }
}

// MARK: - Browser with "Save recipe"

/// Browser for a Discover post with a floating bar (Liquid Glass on iOS 26): thumbnail, title and
/// "Save recipe" → "Folders and tags" → imported and saved directly, without going through the editor.
///
/// Each page's recipe is always looked up until a final state (found / no recipe / error):
/// - on open, the feed link is downloaded in parallel (as Discover classification does), which
///     works for the first page even if the website never finishes loading (ads, iframes…);
/// - when the DOM is ready (`DOMContentLoaded` via script or `didFinish`), or after 8 s at most, the
///     WebView's current HTML is parsed; if there's no recipe, the server HTML is tried.
struct WebRecipeView: View {
    let url: URL
    /// Data of the already-classified recipe (to show the bar while the page loads).
    var preview: DiscoverRecipe?
    var onOpen: (Recipe) -> Void

    @Environment(\.modelContext) private var context
    @Environment(\.openURL) private var openURL
    @Query(filter: #Predicate<Recipe> { !$0.trashed && !$0.offSpace }) private var recipes: [Recipe]
    @State private var web = WebState()
    @State private var page: PageRecipe = .loading
    @State private var parsedURL: URL?
    @State private var prefetched: Prefetched?
    @State private var retry = 0
    @State private var picking = false
    @State private var saving = false
    @State private var justSaved: Recipe?
    @State private var reviewing = false
    @State private var saveError: String?

    enum PageRecipe {
        case loading
        case found(ImportedRecipe)
        case none
        case failed
    }

    /// Result of downloading the post's original link (keys: link and final URL after redirects).
    struct Prefetched {
        var recipe: ImportedRecipe?
        var keys: Set<String>
        var failed: Bool
    }

    private struct DetectionID: Equatable { var page: Int; var retry: Int }

    // Floating bar metrics: capsule with uniform padding; thumbnail and button concentric with it.
    private static let barPadding: CGFloat = 10
    private static let barItemHeight: CGFloat = 44
    /// Same side margin as the Liquid Glass tab bar.
    private static let barSideInset: CGFloat = 20
    private static let barBottomGap: CGFloat = 8

    private var pageURL: URL { web.currentURL ?? url }

    /// Recipe already saved with this link (the one we just saved or an earlier one).
    private var existing: Recipe? {
        if let justSaved, !justSaved.trashed { return justSaved }
        if case .found(let r) = page, let found = RecipeImportService.existing(sourceURL: r.sourceURL?.absoluteString, in: recipes) {
            return found
        }
        if pageURL == url, let link = preview?.post.link, let found = RecipeImportService.existing(sourceURL: link, in: recipes) {
            return found
        }
        return RecipeImportService.existing(sourceURL: pageURL.absoluteString, in: recipes)
    }

    var body: some View {
        WebView(url: url, state: web, bottomBarHeight: Self.barItemHeight + Self.barPadding * 2 + Self.barBottomGap)
            .ignoresSafeArea(edges: .bottom)
            .overlay(alignment: .top) {
                if web.progress < 1 {
                    ProgressView(value: web.progress).tint(.accentColor).progressViewStyle(.linear)
                }
            }
            .safeAreaInset(edge: .bottom, spacing: 0) {
                bar
                    .padding(.horizontal, Self.barSideInset)
                    .padding(.bottom, Self.barBottomGap)
            }
            // The floating timers go above the "Save recipe" bar.
            .reservesTimerSpace(bottom: Self.barItemHeight + Self.barPadding * 2 + Self.barBottomGap)
            .navigationTitle(web.title.isEmpty ? (preview?.post.feedTitle ?? "") : web.title)
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItemGroup(placement: .primaryAction) { Group {
                    Button { web.webView?.goBack() } label: { Image(systemName: "chevron.left") }
                        .disabled(!web.canGoBack).accessibilityLabel("Atrás")
                    Button { web.webView?.goForward() } label: { Image(systemName: "chevron.right") }
                        .disabled(!web.canGoForward).accessibilityLabel("Adelante")
                    Menu {
                        ShareLink(item: pageURL) { Label("Compartir", systemImage: "square.and.arrow.up") }
                        Button { UIApplication.shared.open(pageURL) } label: { Label("Abrir en Safari", systemImage: "safari") }
                        Button { reviewing = true } label: { Label("Revisar en el editor", systemImage: "square.and.pencil") }
                            .disabled(!isFound)
                    } label: { Image(systemName: "ellipsis") }
                    .tint(.primary)
                    .accessibilityLabel("Más")
                }.tint(.primary) }
            }
            .task { await prefetch() }
            .task {
                if let post = preview?.post, post.itemID != nil { FeedItemStates.markRead(post, context: context) }
            }
            .task(id: DetectionID(page: web.pageID, retry: retry)) { await detectRecipe(pageID: web.pageID) }
            .sheet(isPresented: $picking) {
                FoldersAndTagsSheet(pickingFolders: []) { folders, tags in save(folders: folders, tags: tags) }
                    .presentationDetents([.medium, .large])
            }
            .sheet(isPresented: $reviewing) {
                ImportRecipeView(initialURL: foundRecipe?.sourceURL?.absoluteString ?? pageURL.absoluteString, autoStart: true) { recipe in
                    justSaved = recipe
                }
            }
            .alert("No se pudo guardar", isPresented: Binding(get: { saveError != nil }, set: { if !$0 { saveError = nil } })) {
                Button("OK", role: .cancel) {}
            } message: {
                Text(saveError ?? "")
            }
    }

    private var isFound: Bool { if case .found = page { true } else { false } }

    /// URL without fragment (#…): changing anchor isn't changing page.
    static func pageKey(_ url: URL) -> String { url.absoluteString.components(separatedBy: "#")[0] }
    private var foundRecipe: ImportedRecipe? { if case .found(let r) = page { r } else { nil } }

    // MARK: Bottom bar

    private var barTitle: String {
        switch page {
        case .found(let r): r.title
        case .loading: parsedURL == nil ? (preview?.recipe.title ?? String(localized: "Buscando receta…")) : String(localized: "Buscando receta…")
        case .none: String(localized: "Esta página no tiene receta")
        case .failed: String(localized: "No se pudo comprobar")
        }
    }

    private var barSubtitle: String? {
        if existing != nil { return justSaved != nil ? String(localized: "Guardada ✓") : String(localized: "Ya en tu recetario") }
        switch page {
        case .loading:
            let searching = String(localized: "Buscando receta…")
            return parsedURL == nil && preview?.recipe.title != searching ? searching : nil
        case .none: return nil
        case .failed: return String(localized: "Comprueba la conexión")
        case .found: return preview?.post.feedTitle.nilIfEmpty
        }
    }

    private var thumbnailURL: URL? {
        switch page {
        case .found(let r): r.imageURL ?? (parsedURL == nil ? preview?.imageURL : nil)
        case .loading: parsedURL == nil ? preview?.imageURL : nil
        case .none, .failed: nil
        }
    }

    private var bar: some View {
        let subtitle = barSubtitle
        return HStack(spacing: 10) {
            thumbnail
            VStack(alignment: .leading, spacing: 1) {
                Text(barTitle)
                    .font(.subheadline.weight(.semibold))
                    .lineLimit(subtitle == nil ? 2 : 1)
                if let subtitle {
                    Text(subtitle)
                        .font(.caption.weight(.medium))
                        .foregroundStyle(existing != nil ? AnyShapeStyle(.tint) : AnyShapeStyle(.secondary))
                        .lineLimit(1)
                }
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            barButton
        }
        .frame(height: Self.barItemHeight)
        .padding(Self.barPadding)
        .modifier(GlassBar())
        .animation(.snappy, value: barTitle)
        .animation(.snappy, value: existing?.id)
    }

    @ViewBuilder private var thumbnail: some View {
        Group {
            if let thumbnailURL {
                AsyncImage(url: thumbnailURL) { phase in
                    if case .success(let image) = phase { image.resizable().scaledToFill() } else { PlaceholderTile(showsIcon: false) }
                }
            } else {
                ZStack {
                    Color.secondary.opacity(0.15)
                    if page.isLoading {
                        ProgressView().controlSize(.small)
                    } else {
                        Image(systemName: isFound ? "fork.knife" : (page.isFailed ? "wifi.exclamationmark" : "doc.questionmark"))
                            .font(.system(size: 16, weight: .semibold))
                            .foregroundStyle(.secondary)
                    }
                }
            }
        }
        .frame(width: Self.barItemHeight, height: Self.barItemHeight)
        // Concentric with the bar's capsule: radius = (height/2 + padding) − padding = height/2.
        .clipShape(Circle())
    }

    @ViewBuilder private var barButton: some View {
        if let existing {
            Button { onOpen(existing) } label: {
                Text("Abrir")
                    .font(.subheadline.weight(.semibold))
                    .fixedSize()
                    .padding(.horizontal, 20)
                    .frame(height: Self.barItemHeight)
                    .foregroundStyle(Color.onBrand)
                    .background(Color.brand, in: Capsule())
            }
            .buttonStyle(.plain)
        } else if page.isFailed {
            Button { retry += 1 } label: {
                Label("Reintentar", systemImage: "arrow.clockwise")
                    .font(.subheadline.weight(.semibold))
                    .fixedSize()
                    .padding(.horizontal, 16)
                    .frame(height: Self.barItemHeight)
                    .foregroundStyle(Color.onBrand)
                    .background(Color.brand, in: Capsule())
            }
            .buttonStyle(.plain)
        } else {
            Button { picking = true } label: {
                Group {
                    if saving {
                        ProgressView().tint(Color.onBrand)
                    } else {
                        Text("Guardar receta").lineLimit(1).fixedSize()
                    }
                }
                .font(.subheadline.weight(.semibold))
                .foregroundStyle(Color.onBrand)
                .padding(.horizontal, 16)
                .frame(minWidth: 120)
                .frame(height: Self.barItemHeight)
                .background(Color.brand, in: Capsule())
            }
            .buttonStyle(.plain)
            .disabled(!isFound || saving)
            .opacity(isFound ? 1 : 0.4)
            .neutralContextMenu {
                Button { reviewing = true } label: { Label("Revisar en el editor", systemImage: "square.and.pencil") }
            }
        }
    }

    // MARK: Page recipe

    /// Downloads the post's original link (in parallel with the WebView load).
    private func prefetch() async {
        guard prefetched == nil else { return }
        do {
            let (html, finalURL) = try await RecipeImporter.fetchHTML(url, timeout: 15)
            let recipe = await Self.parse(html, url: finalURL)
            prefetched = Prefetched(recipe: recipe, keys: [Self.pageKey(url), Self.pageKey(finalURL)], failed: false)
        } catch {
            prefetched = Prefetched(recipe: nil, keys: [Self.pageKey(url)], failed: true)
        }
    }

    /// Recipe downloaded on open, if it matches page `pageID` (the initial one or the same URL).
    private func prefetchedRecipe(pageID: Int) -> ImportedRecipe? {
        guard let prefetched, let recipe = prefetched.recipe else { return nil }
        return pageID == 0 || prefetched.keys.contains(Self.pageKey(pageURL)) ? recipe : nil
    }

    /// Looks for the recipe of page `pageID`. Cancels itself (`.task(id:)`) when the page changes.
    private func detectRecipe(pageID: Int) async {
        if case .found = page, let parsedURL, Self.pageKey(parsedURL) == Self.pageKey(pageURL) { return }
        if !page.isLoading { withAnimation(.snappy) { page = .loading } }

        // 1. Wait for the DOM (8 s at most); meanwhile the recipe downloaded on open is valid.
        let deadline = Date().addingTimeInterval(8)
        while web.domReadyPageID != pageID, Date() < deadline {
            if let recipe = prefetchedRecipe(pageID: pageID) { return finish(.found(recipe)) }
            try? await Task.sleep(for: .milliseconds(150))
            if Task.isCancelled { return }
        }
        if let recipe = prefetchedRecipe(pageID: pageID) { return finish(.found(recipe)) }

        // 2. WebView's current HTML.
        guard let webView = web.webView else { return }
        let current = webView.url ?? url
        let html = await Self.outerHTML(of: webView)
        if Task.isCancelled { return }
        if let html, let recipe = await Self.parse(html, url: current) {
            if Task.isCancelled { return }
            return finish(.found(recipe))
        }

        // 3. Server HTML (or the initial download if it's this same page).
        var serverFailed = false
        if pageID == 0 || Self.pageKey(current) == Self.pageKey(url) {
            while prefetched == nil, !Task.isCancelled { try? await Task.sleep(for: .milliseconds(150)) }
            if let recipe = prefetchedRecipe(pageID: pageID) { return finish(.found(recipe)) }
            serverFailed = prefetched?.failed ?? true
        } else if let (serverHTML, finalURL) = try? await RecipeImporter.fetchHTML(current, timeout: 12) {
            if let recipe = await Self.parse(serverHTML, url: finalURL) {
                if Task.isCancelled { return }
                return finish(.found(recipe))
            }
        } else {
            serverFailed = true
        }
        if Task.isCancelled { return }
        finish(html == nil && serverFailed ? .failed : .none)
    }

    private func finish(_ result: PageRecipe) {
        parsedURL = pageURL
        withAnimation(.snappy) { page = result }
        #if DEBUG
        if case .found = result, existing == nil {
            if LaunchArgs.has("-autoConfirmSave") { save(folders: [], tags: []) }
            else if LaunchArgs.has("-autoSaveRecipe") { picking = true }
        }
        #endif
    }

    /// Parses the HTML off the main thread (some blogs' pages weigh several MB). As with Discover
    /// classification, a recipe without ingredients or steps doesn't count.
    private static func parse(_ html: String, url: URL) async -> ImportedRecipe? {
        await Task.detached(priority: .userInitiated) {
            guard let recipe = try? RecipeImporter.parse(html: html, url: url), !recipe.title.isEmpty,
                  !recipe.ingredientsText.isEmpty || !recipe.stepsText.isEmpty else { return nil }
            return recipe
        }.value
    }

    /// Document's `outerHTML` with a timeout (a stuck page must not leave the bar loading).
    @MainActor private static func outerHTML(of webView: WKWebView, timeout: Double = 4) async -> String? {
        let once = ResumeOnce()
        return await withCheckedContinuation { (continuation: CheckedContinuation<String?, Never>) in
            once.continuation = continuation
            webView.evaluateJavaScript("document.documentElement.outerHTML") { result, _ in
                once.resume(result as? String)
            }
            Task { @MainActor in
                try? await Task.sleep(for: .seconds(timeout))
                once.resume(nil)
            }
        }
    }

    private func save(folders: [UUID], tags: [UUID]) {
        guard let recipe = foundRecipe, !saving else { return }
        saving = true
        // With an account and on the post's page, the server imports it (`/v1/feed-items/{id}/import`); if the user has
        // navigated to another page, the recipe read here is saved.
        let onPostPage = web.pageID == 0 || parsedURL.map { Self.pageKey($0) == Self.pageKey(url) } == true
        let post = onPostPage ? preview?.post : nil
        Task {
            do {
                let saved: Recipe
                if let post {
                    saved = try await DiscoverSaver.save(post: post, local: recipe, folders: folders, tags: tags, context: context)
                } else {
                    var draft = await RecipeImportService.draft(from: recipe)
                    draft.collectionIDs = folders
                    draft.tagIDs = tags
                    saved = RecipeImportService.save(draft, in: context)
                }
                withAnimation(.snappy) {
                    justSaved = saved
                    saving = false
                }
                UINotificationFeedbackGenerator().notificationOccurred(.success)
            } catch {
                saving = false
                saveError = error.localizedDescription
            }
        }
    }
}

@MainActor
private final class ResumeOnce {
    var continuation: CheckedContinuation<String?, Never>?
    func resume(_ value: String?) {
        continuation?.resume(returning: value)
        continuation = nil
    }
}

private extension WebRecipeView.PageRecipe {
    var isLoading: Bool { if case .loading = self { true } else { false } }
    var isFailed: Bool { if case .failed = self { true } else { false } }
}

private extension String {
    var nilIfEmpty: String? { isEmpty ? nil : self }
}

/// Floating bar background: Liquid Glass on iOS 26, material on earlier versions.
private struct GlassBar: ViewModifier {
    func body(content: Content) -> some View {
        if #available(iOS 26, *) {
            content.glassEffect(.regular.interactive(), in: .capsule)
        } else {
            content
                .background(.regularMaterial, in: Capsule())
                .shadow(color: .black.opacity(0.15), radius: 12, y: 4)
        }
    }
}

@Observable
final class WebState {
    var title = ""
    var progress = 0.0
    var canGoBack = false
    var canGoForward = false
    var currentURL: URL?
    /// Current page: 0 = the initial one (with its redirects); +1 on each main-frame navigation that
    /// changes document or URL without reloading (pushState).
    var pageID = 0
    /// Last page whose DOM is ready (`DOMContentLoaded`, `didFinish` or load error).
    var domReadyPageID = -1
    var hasCommitted = false
    weak var webView: WKWebView?
}

/// WKWebView that tells the page what the bars cover (iOS 26): this way fixed elements
/// (ad banners, cookie notices) stay above the floating bar and the tab bar,
/// and don't peek out from underneath.
final class InsetWebView: WKWebView {
    override func safeAreaInsetsDidChange() {
        super.safeAreaInsetsDidChange()
        updateObscuredInsets()
    }

    /// Extra height covered above the bottom safe area (the "Save recipe" floating bar).
    var extraBottomInset: CGFloat = 0 { didSet { if oldValue != extraBottomInset { updateObscuredInsets() } } }

    private func updateObscuredInsets() {
        guard #available(iOS 26, *), window != nil else { return }
        obscuredContentInsets = UIEdgeInsets(top: safeAreaInsets.top, left: 0,
                                             bottom: safeAreaInsets.bottom + extraBottomInset, right: 0)
    }

    override func didMoveToWindow() {
        super.didMoveToWindow()
        updateObscuredInsets()
    }
}

struct WebView: UIViewRepresentable {
    let url: URL
    let state: WebState
    /// What the floating bar covers above the tab bar.
    var bottomBarHeight: CGFloat = 0

    static let domReadyHandler = "pankoDOMReady"

    func makeUIView(context: Context) -> WKWebView {
        let configuration = WKWebViewConfiguration()
        let controller = WKUserContentController()
        controller.addUserScript(WKUserScript(
            source: "window.webkit.messageHandlers.\(Self.domReadyHandler).postMessage(location.href);",
            injectionTime: .atDocumentEnd, forMainFrameOnly: true))
        controller.add(WeakScriptHandler(context.coordinator), name: Self.domReadyHandler)
        configuration.userContentController = controller
        let view = InsetWebView(frame: .zero, configuration: configuration)
        view.extraBottomInset = bottomBarHeight
        view.allowsBackForwardNavigationGestures = true
        view.navigationDelegate = context.coordinator
        state.webView = view
        context.coordinator.observe(view)
        view.load(URLRequest(url: url))
        return view
    }

    func updateUIView(_ view: WKWebView, context: Context) {
        (view as? InsetWebView)?.extraBottomInset = bottomBarHeight
    }
    func makeCoordinator() -> Coordinator { Coordinator(state: state) }

    static func dismantleUIView(_ view: WKWebView, coordinator: Coordinator) {
        view.configuration.userContentController.removeScriptMessageHandler(forName: domReadyHandler)
        view.stopLoading()
    }

    final class Coordinator: NSObject, WKNavigationDelegate, WKScriptMessageHandler {
        let state: WebState
        private var observations: [NSKeyValueObservation] = []
        init(state: WebState) { self.state = state }

        func observe(_ view: WKWebView) {
            observations = [
                view.observe(\.title) { [weak self] v, _ in self?.state.title = v.title ?? "" },
                view.observe(\.estimatedProgress) { [weak self] v, _ in self?.state.progress = v.estimatedProgress },
                view.observe(\.canGoBack) { [weak self] v, _ in self?.state.canGoBack = v.canGoBack },
                view.observe(\.canGoForward) { [weak self] v, _ in self?.state.canGoForward = v.canGoForward },
                view.observe(\.url) { [weak self] v, _ in
                    guard let self else { return }
                    let old = self.state.currentURL
                    self.state.currentURL = v.url
                    // Navigation without reload (pushState): another page with the DOM already ready.
                    if let old, let new = v.url, !v.isLoading, self.state.hasCommitted,
                       WebRecipeView.pageKey(old) != WebRecipeView.pageKey(new) {
                        self.state.pageID += 1
                        self.state.domReadyPageID = self.state.pageID
                    }
                },
            ]
        }

        func webView(_ webView: WKWebView, didCommit navigation: WKNavigation!) {
            if state.hasCommitted { state.pageID += 1 }
            state.hasCommitted = true
        }

        func userContentController(_ controller: WKUserContentController, didReceive message: WKScriptMessage) {
            state.domReadyPageID = state.pageID
        }

        func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
            state.domReadyPageID = state.pageID
        }

        func webView(_ webView: WKWebView, didFail navigation: WKNavigation!, withError error: Error) {
            state.domReadyPageID = state.pageID
        }

        func webView(_ webView: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!, withError error: Error) {
            state.domReadyPageID = state.pageID
        }
    }
}

/// `WKUserContentController` retains its handlers: this proxy avoids the cycle with the coordinator.
private final class WeakScriptHandler: NSObject, WKScriptMessageHandler {
    weak var target: WKScriptMessageHandler?
    init(_ target: WKScriptMessageHandler) { self.target = target }
    func userContentController(_ controller: WKUserContentController, didReceive message: WKScriptMessage) {
        target?.userContentController(controller, didReceive: message)
    }
}
