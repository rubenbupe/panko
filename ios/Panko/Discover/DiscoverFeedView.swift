import SwiftUI
import SwiftData
import PankoKit

/// Discover mode: full-screen vertical feed (default) or the card grid.
enum DiscoverLayout: String {
    case feed, grid
    static let storageKey = "discover.layout"
}

/// Discover in feed mode: one recipe per page, full-bleed, with vertical paging (Reels-like).
/// Tapping the photo opens the preview (browser with "Save recipe"); on the right, save, preview,
/// share and open the website.
struct DiscoverFeedView: View {
    let recipes: [DiscoverRecipe]
    /// Opens the recipe preview (Discover browser).
    var onPreview: (DiscoverRecipe) -> Void
    /// Opens a recipe already saved in the cookbook.
    var onOpenSaved: (Recipe) -> Void
    /// Nearing the end: asks the `FeedStore` for more recipes.
    var onNearEnd: () -> Void
    var isSearching: Bool
    var pendingCount: Int
    var onRefresh: () async -> Void

    @Environment(\.modelContext) private var context
    @Environment(\.openURL) private var openURL
    @Query(filter: #Predicate<Recipe> { !$0.trashed && !$0.offSpace }) private var saved: [Recipe]
    @State private var position: String?
    @State private var details = FeedRecipeDetails.shared
    @State private var picking: DiscoverRecipe?
    @State private var saving: Set<String> = []
    @State private var justSaved: [String: Recipe] = [:]
    @State private var saveError: String?
    @State private var sharing: URL?
    /// "Recipe": opens the blog's recipe in the import editor (review before saving).
    @State private var editing: URL?

    /// Upcoming pages whose photo is preloaded.
    private static let imagePrefetch = 3
    /// Upcoming pages whose full recipe (excerpt and data to save) is preloaded.
    private static let detailPrefetch = 1
    private static let endPageID = "__end__"

    var body: some View {
        GeometryReader { proxy in
            let insets = proxy.safeAreaInsets
            ScrollView(.vertical) {
                LazyVStack(spacing: 0) {
                    ForEach(recipes) { item in
                        DiscoverFeedPage(
                            item: item,
                            insets: insets,
                            excerpt: details.excerpt(for: item),
                            savedRecipe: savedRecipe(for: item),
                            isSaving: saving.contains(item.id),
                            onPreview: { onPreview(item) },
                            onSave: { save(item) },
                            onEdit: {
                                // Already saved: yours opens (as "Saved"), to avoid duplicating it.
                                if savedRecipe(for: item) != nil { save(item) } else { editing = item.post.url }
                            },
                            onShare: { sharing = item.post.url },
                            onOpenWeb: { if let url = item.post.url { openURL(url) } }
                        )
                        .containerRelativeFrame([.horizontal, .vertical])
                        .id(item.id)
                    }
                    endPage(insets: insets)
                        .containerRelativeFrame([.horizontal, .vertical])
                        .id(Self.endPageID)
                }
                .scrollTargetLayout()
            }
            .scrollTargetBehavior(.paging)
            .scrollPosition(id: $position)
            .scrollIndicators(.hidden)
            .background(Color.black)
            .ignoresSafeArea()
            .modifier(HideScrollEdgeEffect())
        }
        .onChange(of: position, initial: true) { _, _ in prefetch() }
        #if DEBUG
        // -feedPage <n>: starts at page n (screenshots and tests without gestures).
        .task {
            if position == nil, let n = LaunchArgs.value("-feedPage").flatMap(Int.init), n < recipes.count {
                try? await Task.sleep(for: .milliseconds(300))
                position = recipes[n].id
            }
        }
        #endif
        .onChange(of: recipes.map(\.id)) { _, _ in prefetch() }
        .sheet(item: $picking) { item in
            FoldersAndTagsSheet(pickingFolders: []) { folders, tags in
                finishSave(item, folders: folders, tags: tags)
            }
            .presentationDetents([.medium, .large])
        }
        .sheet(item: Binding(get: { editing.map(ShareTarget.init) }, set: { editing = $0?.url })) { target in
            ImportRecipeView(initialURL: target.url.absoluteString, autoStart: true) { _ in }
        }
        .sheet(item: Binding(get: { sharing.map(ShareTarget.init) }, set: { sharing = $0?.url })) { target in
            ActivityView(items: [target.url])
                .presentationDetents([.medium, .large])
                .ignoresSafeArea()
        }
        .alert("No se pudo guardar", isPresented: Binding(get: { saveError != nil }, set: { if !$0 { saveError = nil } })) {
            Button("OK", role: .cancel) {}
        } message: {
            Text(saveError ?? "")
        }
    }

    private var currentIndex: Int {
        guard let position else { return 0 }
        return recipes.firstIndex { $0.id == position } ?? (position == Self.endPageID ? recipes.count : 0)
    }

    private func savedRecipe(for item: DiscoverRecipe) -> Recipe? {
        if let recipe = justSaved[item.id], !recipe.trashed { return recipe }
        return RecipeImportService.existing(sourceURL: item.post.link, in: saved)
    }

    /// Preloads photos and recipes of the upcoming pages; near the end, asks the `FeedStore` for more.
    private func prefetch() {
        let index = currentIndex
        guard !recipes.isEmpty else { return }
        let upcoming = recipes[min(index, recipes.count)..<min(index + 1 + Self.imagePrefetch, recipes.count)]
        FeedImageCache.shared.prefetch(upcoming.compactMap(\.imageURL))
        for item in recipes[min(index, recipes.count)..<min(index + 1 + Self.detailPrefetch, recipes.count)] {
            details.load(item)
        }
        if index >= recipes.count - 3 { onNearEnd() }
    }

    // MARK: Save

    private func save(_ item: DiscoverRecipe) {
        if let existing = savedRecipe(for: item) { return onOpenSaved(existing) }
        guard !saving.contains(item.id) else { return }
        saving.insert(item.id)
        Task {
            let recipe = await details.recipe(for: item)
            saving.remove(item.id)
            if recipe == nil && item.post.itemID == nil {
                saveError = String(localized: "No se encontró la receta en la página. Ábrela para revisarla.")
            } else {
                picking = item
            }
        }
    }

    private func finishSave(_ item: DiscoverRecipe, folders: [UUID], tags: [UUID]) {
        let recipe = details.loadedRecipe(for: item)
        guard recipe != nil || item.post.itemID != nil else { return }
        saving.insert(item.id)
        Task {
            do {
                // With an account the server imports it; without one (or if it fails there) the recipe read here is saved.
                let result = try await DiscoverSaver.save(post: item.post, local: recipe, folders: folders, tags: tags, context: context)
                withAnimation(.snappy) {
                    justSaved[item.id] = result
                    _ = saving.remove(item.id)
                }
                UINotificationFeedbackGenerator().notificationOccurred(.success)
            } catch {
                _ = saving.remove(item.id)
                saveError = error.localizedDescription
            }
        }
    }

    // MARK: End of feed

    private func endPage(insets: EdgeInsets) -> some View {
        VStack(spacing: 14) {
            if isSearching {
                ProgressView().tint(.white).controlSize(.large)
                Text("Buscando más recetas…").font(.headline)
                if pendingCount > 0 {
                    Text("Comprobando \(pendingCount) publicaciones")
                        .font(.subheadline).foregroundStyle(.white.opacity(0.7))
                        .contentTransition(.numericText())
                }
            } else {
                Image(systemName: "checkmark.circle")
                    .font(.system(size: 44, weight: .light))
                    .accessibilityHidden(true)
                Text("Estás al día").font(.title3.weight(.bold))
                Text("No hay más recetas nuevas en tus blogs.")
                    .font(.subheadline).foregroundStyle(.white.opacity(0.7))
                    .multilineTextAlignment(.center)
                Button {
                    Task { await onRefresh() }
                } label: {
                    Label(String(localized: "Actualizar Descubrir", defaultValue: "Actualizar", comment: "volver a pedir las entradas de los feeds"), systemImage: "arrow.clockwise")
                }
                .buttonStyle(.borderedProminent)
                .buttonBorderShape(.capsule)
                .tint(.white)
                .foregroundStyle(.black)
                .padding(.top, 4)
            }
        }
        .foregroundStyle(.white)
        .padding(.horizontal, 32)
        .padding(.top, insets.top)
        .padding(.bottom, insets.bottom)
        .frame(maxWidth: .infinity, maxHeight: .infinity)
        .background(Color.black)
        .environment(\.colorScheme, .dark)
    }
}

private struct ShareTarget: Identifiable {
    let url: URL
    var id: URL { url }
}

/// On iOS 26 the navigation bar blurs the content's top edge: over the photo the page's own
/// gradient looks better.
private struct HideScrollEdgeEffect: ViewModifier {
    func body(content: Content) -> some View {
        if #available(iOS 26, *) {
            content.scrollEdgeEffectHidden(true, for: .top)
        } else {
            content
        }
    }
}

// MARK: - Page

struct DiscoverFeedPage: View {
    let item: DiscoverRecipe
    let insets: EdgeInsets
    var excerpt: String?
    var savedRecipe: Recipe?
    var isSaving: Bool
    var onPreview: () -> Void
    var onSave: () -> Void
    var onEdit: () -> Void
    var onShare: () -> Void
    var onOpenWeb: () -> Void

    @ScaledMetric(relativeTo: .title2) private var iconSize: CGFloat = 27

    var body: some View {
        ZStack {
            FeedPhoto(url: item.imageURL, title: item.recipe.title)
                .contentShape(Rectangle())
                .onTapGesture(perform: onPreview)
                .accessibilityHidden(true)

            // Gradients: top, for the navigation bar; bottom, for the text.
            VStack(spacing: 0) {
                LinearGradient(colors: [.black.opacity(0.45), .clear], startPoint: .top, endPoint: .bottom)
                    .frame(height: insets.top + 70)
                Spacer(minLength: 0)
                LinearGradient(stops: [
                    .init(color: .clear, location: 0),
                    .init(color: .black.opacity(0.55), location: 0.45),
                    .init(color: .black.opacity(0.85), location: 1),
                ], startPoint: .top, endPoint: .bottom)
                .frame(height: insets.bottom + 340)
            }
            .allowsHitTesting(false)
            .accessibilityHidden(true)

            HStack(alignment: .bottom, spacing: 12) {
                info
                    .frame(maxWidth: .infinity, alignment: .leading)
                actions
            }
            .padding(.leading, max(insets.leading, 0) + 18)
            .padding(.trailing, max(insets.trailing, 0) + 10)
            .padding(.bottom, insets.bottom + 18)
            .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .bottom)
        }
        .clipped()
        .environment(\.colorScheme, .dark)
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(accessibilityText)
        .accessibilityHint("Toca dos veces para ver la receta.")
        .accessibilityAddTraits(.isButton)
        .accessibilityAction(.default, onPreview)
        .accessibilityAction(named: savedRecipe == nil ? "Guardar en mi recetario" : "Abrir en mi recetario", onSave)
        .accessibilityAction(named: "Ver receta", onPreview)
        .accessibilityAction(named: "Compartir", onShare)
        .accessibilityAction(named: "Abrir la web", onOpenWeb)
    }

    // MARK: Text

    private var info: some View {
        VStack(alignment: .leading, spacing: 8) {
            HStack(spacing: 7) {
                BlogIcon(name: item.post.feedTitle, host: item.post.host, size: 22)
                Text(sourceLine)
                    .font(.subheadline.weight(.semibold))
                    .lineLimit(1)
            }
            Text(item.recipe.title)
                .font(.title2.weight(.bold))
                .lineLimit(3)
                .minimumScaleFactor(0.85)
                .fixedSize(horizontal: false, vertical: true)
            if !metaParts.isEmpty {
                // At accessibility sizes, time and servings on two lines instead of truncating.
                ViewThatFits(in: .horizontal) {
                    HStack(spacing: 14) { metaLabels }
                    VStack(alignment: .leading, spacing: 4) { metaLabels }
                }
                .labelStyle(PillLabelStyle())
                .font(.subheadline.weight(.medium))
                .lineLimit(1)
            }
            if let excerpt {
                Text(excerpt)
                    .font(.subheadline)
                    .foregroundStyle(.white.opacity(0.85))
                    .lineLimit(3)
                    .transition(.opacity)
            }
        }
        .foregroundStyle(.white)
        .shadow(color: .black.opacity(0.45), radius: 4, y: 1)
        // The photo must stay visible: the text grows, but with a cap.
        .dynamicTypeSize(...DynamicTypeSize.accessibility2)
        .contentShape(Rectangle())
        .onTapGesture(perform: onPreview)
        .animation(.easeOut(duration: 0.25), value: excerpt)
    }

    @ViewBuilder private var metaLabels: some View {
        if item.recipe.totalMinutes > 0 {
            Label(Format.minutes(item.recipe.totalMinutes), systemImage: "clock")
        }
        if item.recipe.servings > 0 {
            Label(String(localized: "\(item.recipe.servings) raciones"), systemImage: "person.2")
        }
    }

    private var sourceLine: String {
        var parts = [item.post.feedTitle]
        // The website only if it doesn't repeat the blog name (directoalpaladar.com ≈ "Directo al Paladar").
        if let host = item.post.host?.replacingOccurrences(of: "www.", with: "") {
            let squash = { (s: String) in s.lowercased().folding(options: .diacriticInsensitive, locale: nil).filter(\.isLetter) }
            let site = squash(host.components(separatedBy: ".").dropLast().joined())
            let blog = squash(item.post.feedTitle)
            if site.isEmpty || blog.isEmpty || !(site.contains(blog) || blog.contains(site)) { parts.append(host) }
        }
        return parts.filter { !$0.isEmpty }.joined(separator: " · ")
    }

    private var metaParts: [String] {
        var parts: [String] = []
        if item.recipe.totalMinutes > 0 { parts.append(Format.minutes(item.recipe.totalMinutes)) }
        if item.recipe.servings > 0 {
            parts.append(String(localized: "\(item.recipe.servings) raciones"))
        }
        return parts
    }

    private var accessibilityText: String {
        var parts = [item.recipe.title, String(localized: "de \(item.post.feedTitle)", comment: "Accesibilidad: blog de origen de la receta")]
        parts += metaParts
        if savedRecipe != nil { parts.append(String(localized: "En tu recetario")) }
        if let excerpt { parts.append(excerpt) }
        return parts.joined(separator: ", ")
    }

    // MARK: Actions

    private var actions: some View {
        VStack(spacing: 20) {
            FeedActionButton(title: savedRecipe == nil ? "Guardar" : "Guardada",
                             systemImage: savedRecipe == nil ? "plus.circle" : "checkmark.circle.fill",
                             iconSize: iconSize, isBusy: isSaving, action: onSave)
            FeedActionButton(title: "Receta", systemImage: "square.and.pencil",
                             iconSize: iconSize, action: onEdit)
            FeedActionButton(title: "Compartir", systemImage: "square.and.arrow.up",
                             iconSize: iconSize, action: onShare)
                .disabled(item.post.url == nil)
            FeedActionButton(title: "Web", systemImage: "safari",
                             iconSize: iconSize, action: onOpenWeb)
                .disabled(item.post.url == nil)
        }
        // Narrow, fixed column (like Reels); VoiceOver has the same actions on the page.
        .dynamicTypeSize(...DynamicTypeSize.xxLarge)
        .animation(.snappy, value: savedRecipe != nil)
    }
}

/// Right-column button: white icon with shadow and a small label, no background.
private struct FeedActionButton: View {
    let title: LocalizedStringKey
    let systemImage: String
    var iconSize: CGFloat
    var isBusy = false
    let action: () -> Void

    var body: some View {
        Button(action: action) {
            VStack(spacing: 4) {
                ZStack {
                    if isBusy {
                        ProgressView().tint(.white)
                    } else {
                        Image(systemName: systemImage)
                            .font(.system(size: iconSize, weight: .medium))
                            .contentTransition(.symbolEffect(.replace))
                    }
                }
                .frame(width: iconSize + 18, height: iconSize + 12)
                Text(title)
                    .font(.caption2.weight(.semibold))
                    .lineLimit(1)
                    .fixedSize()
            }
            .foregroundStyle(.white)
            .shadow(color: .black.opacity(0.5), radius: 3, y: 1)
            .frame(minWidth: 52)
            .contentShape(Rectangle())
        }
        .buttonStyle(FeedActionStyle())
        .accessibilityLabel(title)
    }
}

private struct FeedActionStyle: ButtonStyle {
    @Environment(\.isEnabled) private var isEnabled
    func makeBody(configuration: Configuration) -> some View {
        configuration.label
            .scaleEffect(configuration.isPressed ? 0.88 : 1)
            .opacity(isEnabled ? 1 : 0.4)
            .animation(.snappy(duration: 0.18), value: configuration.isPressed)
    }
}

// MARK: - Photo

/// Full-bleed photo with its own cache (those of the upcoming pages are preloaded).
private struct FeedPhoto: View {
    let url: URL?
    var title: String?
    @State private var image: UIImage?
    @State private var failed = false

    var body: some View {
        Color.black
            .overlay {
                if let image {
                    Image(uiImage: image)
                        .resizable()
                        .scaledToFill()
                        .transition(.opacity)
                } else if failed || url == nil {
                    RecipeArtwork(title: title, glyphShift: -0.12)
                } else {
                    ProgressView().tint(.white)
                }
            }
            .clipped()
            .task(id: url) {
                guard let url else { return }
                if let cached = FeedImageCache.shared.cached(url) { image = cached; return }
                image = nil
                failed = false
                let loaded = await FeedImageCache.shared.image(for: url)
                withAnimation(.easeOut(duration: 0.2)) {
                    image = loaded
                    failed = loaded == nil
                }
            }
    }
}

/// In-memory cache of feed photos (downloads, decodes and downsizes to screen size).
@MainActor
final class FeedImageCache {
    static let shared = FeedImageCache()
    private let cache = NSCache<NSURL, UIImage>()
    private var inFlight: [URL: Task<UIImage?, Never>] = [:]

    private init() { cache.countLimit = 40 }

    func cached(_ url: URL) -> UIImage? { cache.object(forKey: url as NSURL) }

    func image(for url: URL) async -> UIImage? {
        if let cached = cached(url) { return cached }
        if let task = inFlight[url] { return await task.value }
        let maxPixels = Self.maxPixelSize
        let task = Task<UIImage?, Never> {
            guard let (data, _) = try? await URLSession.shared.data(from: url) else { return nil }
            return await Task.detached(priority: .utility) { Self.decode(data, maxPixels: maxPixels) }.value
        }
        inFlight[url] = task
        let image = await task.value
        inFlight[url] = nil
        if let image { cache.setObject(image, forKey: url as NSURL) }
        return image
    }

    func prefetch(_ urls: [URL]) {
        for url in urls where cached(url) == nil && inFlight[url] == nil {
            Task { _ = await image(for: url) }
        }
    }

    private static var maxPixelSize: CGFloat {
        let bounds = UIScreen.main.bounds
        return max(bounds.width, bounds.height) * UIScreen.main.scale
    }

    /// Decodes already downsized (ImageIO), to avoid holding 4000 px photos in memory.
    nonisolated private static func decode(_ data: Data, maxPixels: CGFloat) -> UIImage? {
        guard let source = CGImageSourceCreateWithData(data as CFData, nil) else { return UIImage(data: data) }
        let options: [CFString: Any] = [
            kCGImageSourceCreateThumbnailFromImageAlways: true,
            kCGImageSourceCreateThumbnailWithTransform: true,
            kCGImageSourceThumbnailMaxPixelSize: maxPixels,
        ]
        guard let cg = CGImageSourceCreateThumbnailAtIndex(source, 0, options as CFDictionary) else { return UIImage(data: data) }
        return UIImage(cgImage: cg)
    }
}

// MARK: - Full recipe (excerpt and save)

/// Full recipe of each feed post (the page is downloaded once per session): provides the page's
/// excerpt and leaves the recipe ready to save without waiting.
@MainActor
@Observable
final class FeedRecipeDetails {
    static let shared = FeedRecipeDetails()

    private enum Entry { case loading, loaded(ImportedRecipe), failed }
    private var states: [String: Entry] = [:]
    @ObservationIgnored private var tasks: [String: Task<ImportedRecipe?, Never>] = [:]

    private init() {}

    func excerpt(for item: DiscoverRecipe) -> String? {
        guard let link = item.post.link, case .loaded(let recipe)? = states[link] else { return nil }
        return Self.excerpt(of: recipe)
    }

    func loadedRecipe(for item: DiscoverRecipe) -> ImportedRecipe? {
        guard let link = item.post.link, case .loaded(let recipe)? = states[link] else { return nil }
        return recipe
    }

    func load(_ item: DiscoverRecipe) {
        guard let link = item.post.link else { return }
        if case .loaded? = states[link] { return }
        if tasks[link] != nil { return }
        Task { _ = await recipe(for: item) }
    }

    /// Downloads and parses the page (or returns the one already downloaded).
    func recipe(for item: DiscoverRecipe) async -> ImportedRecipe? {
        guard let link = item.post.link, let url = URL(string: link) else { return nil }
        if case .loaded(let recipe)? = states[link] { return recipe }
        if let task = tasks[link] { return await task.value }
        states[link] = .loading
        let task = Task<ImportedRecipe?, Never> {
            guard let (html, finalURL) = try? await RecipeImporter.fetchHTML(url, timeout: 15) else { return nil }
            return await Task.detached(priority: .utility) { () -> ImportedRecipe? in
                guard let recipe = try? RecipeImporter.parse(html: html, url: finalURL), !recipe.title.isEmpty,
                      !recipe.ingredientsText.isEmpty || !recipe.stepsText.isEmpty else { return nil }
                return recipe
            }.value
        }
        tasks[link] = task
        let result = await task.value
        tasks[link] = nil
        states[link] = result.map(Entry.loaded) ?? .failed
        return result
    }

    /// Recipe description (or, if none, its first ingredients), in a short line.
    static func excerpt(of recipe: ImportedRecipe) -> String? {
        let summary = recipe.summary
            .replacingOccurrences(of: "\n", with: " ")
            .trimmingCharacters(in: .whitespacesAndNewlines)
        if !summary.isEmpty { return summary }
        let ingredients = recipe.ingredientsText
            .split(separator: "\n")
            .map { $0.trimmingCharacters(in: .whitespaces) }
            .filter { !$0.isEmpty && !$0.hasSuffix(":") && !$0.hasPrefix("#") }
            .prefix(4)
        return ingredients.isEmpty ? nil : ingredients.joined(separator: " · ")
    }
}
