import SwiftUI
import SwiftData
import PankoKit

/// A filter chip inside the global search field (like Photos' album tokens): a folder or a tag.
/// Tokens combine with AND, together with the free text.
enum SearchToken: Hashable, Identifiable, Codable {
    case folder(UUID)
    case tag(UUID)

    var id: String {
        switch self {
        case .folder(let id): "folder:\(id.uuidString)"
        case .tag(let id): "tag:\(id.uuidString)"
        }
    }

    var filter: RecipeFilter {
        switch self {
        case .folder(let id): .folder(id)
        case .tag(let id): .tag(id)
        }
    }

    func matches(_ recipe: Recipe) -> Bool { filter.matches(recipe) }
}

/// A past search (text and tokens), shown when the search is empty.
struct RecentSearch: Hashable, Codable, Identifiable {
    var text: String
    var tokens: [SearchToken]
    var id: String { tokens.map(\.id).joined(separator: ",") + "|" + text }
}

/// State of the single, app-wide search (the Search tab). Entering the tab from the Recipes tab
/// while a folder or tag page is on screen starts the search with that folder or tag as a token;
/// `panko://recipes/search?q=` fills in the text.
@MainActor
@Observable
final class SearchCenter {
    static let shared = SearchCenter()

    var text = ""
    var tokens: [SearchToken] = []
    /// Whether the search field is active (focused); set to true to focus it.
    var isPresented = false
    private(set) var recent: [RecentSearch] = SearchCenter.loadRecent()

    private static let recentKey = "search.recent"

    /// Tokens of the folder or tag page currently shown in the Recipes tab (empty on the library root).
    private var scope: [SearchToken] = []
    /// Scope tokens last put into the search automatically.
    private var appliedScope: [SearchToken] = []
    /// Set by `open` so entering the tab doesn't replace the search it was just given.
    private var explicitOpen = false

    /// Called by the Recipes tab's pages as they appear (not cleared on disappear, which also happens
    /// when switching tabs): `tokens` is the folder or tag they show.
    func setScope(_ tokens: [SearchToken]) {
        scope = tokens
    }

    /// Called by `AppRouter` when the Search tab becomes the current section.
    func didEnter(from previous: AppSection) {
        if explicitOpen { explicitOpen = false; return }
        // Only the Recipes tab has a "current folder"; from other tabs the search stays as it was.
        guard previous == .recipes else { return }
        // Same scope as last time: keep whatever the user did with it (removed the token, typed…).
        guard scope != appliedScope else { return }
        let newTokens = scope.isEmpty ? tokens.filter { !appliedScope.contains($0) } : scope
        let newText = scope.isEmpty ? text : ""
        tokens = newTokens
        text = newText
        appliedScope = scope
        // With a search already active, the system search field restores its own text and tokens as the
        // tab comes back on screen, undoing the above: apply it again once the tab is showing.
        Task { @MainActor in
            for delay in [120, 400] {
                try? await Task.sleep(for: .milliseconds(delay))
                guard AppRouter.shared.section == .search, appliedScope == scope else { return }
                if tokens != newTokens { tokens = newTokens }
                if text != newText, !scope.isEmpty { text = newText }
            }
        }
    }

    /// Opens the Search tab with `tokens` (replacing the current search) and focuses the field.
    func open(tokens: [SearchToken] = [], text: String = "") {
        self.tokens = tokens
        self.text = text
        if AppRouter.shared.section != .search { explicitOpen = true }
        AppRouter.shared.section = .search
        // The field can only take focus once the tab is on screen.
        Task { @MainActor in
            try? await Task.sleep(for: .milliseconds(350))
            isPresented = true
        }
    }

    func add(_ token: SearchToken) {
        if !tokens.contains(token) { tokens.append(token) }
        text = ""
    }

    /// Remembers the current search (most recent first, without duplicates).
    func remember() {
        let entry = RecentSearch(text: text.trimmingCharacters(in: .whitespacesAndNewlines), tokens: tokens)
        guard !entry.text.isEmpty || !entry.tokens.isEmpty else { return }
        recent.removeAll { $0.id == entry.id }
        recent.insert(entry, at: 0)
        recent = Array(recent.prefix(8))
        saveRecent()
    }

    func removeRecent(_ entry: RecentSearch) {
        recent.removeAll { $0.id == entry.id }
        saveRecent()
    }

    func clearRecent() {
        recent = []
        saveRecent()
    }

    private func saveRecent() {
        UserDefaults.standard.set(try? JSONEncoder().encode(recent), forKey: Self.recentKey)
    }

    private static func loadRecent() -> [RecentSearch] {
        guard let data = UserDefaults.standard.data(forKey: recentKey) else { return [] }
        return (try? JSONDecoder().decode([RecentSearch].self, from: data)) ?? []
    }

    /// Recipes matching every token and the text (same text matching as Siri and links).
    static func results(_ recipes: [Recipe], text: String, tokens: [SearchToken]) -> [Recipe] {
        let filtered = tokens.isEmpty ? recipes : recipes.filter { r in tokens.allSatisfy { $0.matches(r) } }
        return RecipeTextSearch.filter(filtered, query: text)
    }

    /// Whether `name` contains the typed text, ignoring case and accents.
    static func nameMatches(_ name: String, _ text: String) -> Bool {
        let query = TextNormalizer.fold(text.trimmingCharacters(in: .whitespacesAndNewlines))
        return !query.isEmpty && TextNormalizer.fold(name).contains(query)
    }
}

/// Search tab (the separate magnifier button in the tab bar on iOS 18+, an item in the iPad sidebar):
/// one field for the whole app, with folder and tag tokens.
struct SearchTabView: View {
    @State private var path = NavigationPath()
    @Namespace private var zoom

    var body: some View {
        NavigationStack(path: $path) {
            SearchScreen()
                .navigationDestination(for: Recipe.self) { RecipeDetailView(recipe: $0).recipeZoomDestination($0) }
                .navigationDestination(for: RecipeFilter.self) { RecipeListScreen(filter: $0) }
        }
        .environment(\.recipeZoomNamespace, zoom)
        .environment(\.openRecipe) { path.append($0) }
        .handlesRecipePush(section: .search) { path.append($0) }
        .onChange(of: SearchCenter.shared.isPresented) { _, presented in
            // A folder/tag page asked for a new search: show the results, not a pushed page.
            if presented, !path.isEmpty { path = NavigationPath() }
        }
    }
}

private struct SearchScreen: View {
    @Environment(\.horizontalSizeClass) private var sizeClass
    @Query(filter: #Predicate<Recipe> { !$0.trashed && !$0.offSpace }, sort: \Recipe.title) private var recipes: [Recipe]
    @Query(filter: #Predicate<RecipeCollection> { !$0.trashed && !$0.offSpace }, sort: \RecipeCollection.name)
    private var collections: [RecipeCollection]
    @Query(filter: #Predicate<Tag> { !$0.trashed && !$0.offSpace }, sort: \Tag.name) private var tags: [Tag]

    @Bindable private var center = SearchCenter.shared
    @State private var sheet: RecipeSheet?
    @State private var deleting: [Recipe]?

    private var trimmed: String { center.text.trimmingCharacters(in: .whitespacesAndNewlines) }
    private var isEmpty: Bool { trimmed.isEmpty && center.tokens.isEmpty }

    private var columns: [GridItem] {
        [GridItem(.adaptive(minimum: sizeClass == .regular ? 190 : 150, maximum: 320), spacing: 16, alignment: .top)]
    }

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 26) {
                if isEmpty { emptyContent } else { results }
            }
            .padding(.horizontal, 20)
            .padding(.top, 8)
            .padding(.bottom, 32)
            .frame(maxWidth: 1100)
            .frame(maxWidth: .infinity)
        }
        .scrollDismissesKeyboard(.immediately)
        .background(Color.screenBackground)
        .overlay(alignment: sizeClass == .regular ? .top : .bottom) { suggestionsCard }
        .navigationTitle("Buscar")
        .searchable(text: $center.text, tokens: $center.tokens, isPresented: $center.isPresented,
                    placement: placement, prompt: "Recetas, ingredientes, carpetas…") { token in
            tokenLabel(token)
        }
        .onSubmit(of: .search) { center.remember() }
        .recipeActionHost(sheet: $sheet, deleting: $deleting)
        #if DEBUG
        .task { applyLaunchArgs() }
        #endif
    }

    private var placement: SearchFieldPlacement {
        sizeClass == .regular ? .toolbar : .navigationBarDrawer(displayMode: .always)
    }

    #if DEBUG
    /// Screenshots: `-searchText <text>`, `-searchTokens folder:<name>,tag:<name>`, `-searchFocus`,
    /// `-searchRecent` (fills in a few recent searches).
    private func applyLaunchArgs() {
        if LaunchArgs.has("-searchRecent") {
            let firstFolder = collections.first.map { [SearchToken.folder($0.id)] } ?? []
            for (text, tokens) in [("pollo", []), ("", firstFolder), ("chocolate", [])] as [(String, [SearchToken])] {
                center.text = text; center.tokens = tokens; center.remember()
            }
            center.text = ""; center.tokens = []
        }
        if let raw = LaunchArgs.value("-searchTokens") {
            center.tokens = raw.split(separator: ",").compactMap { part -> SearchToken? in
                let bits = part.split(separator: ":", maxSplits: 1).map(String.init)
                guard bits.count == 2 else { return nil }
                switch bits[0] {
                case "folder": return collections.first { $0.name.localizedCaseInsensitiveContains(bits[1]) }.map { .folder($0.id) }
                case "tag": return tags.first { $0.name.localizedCaseInsensitiveContains(bits[1]) }.map { .tag($0.id) }
                default: return nil
                }
            }
        }
        if let text = LaunchArgs.value("-searchText") { center.text = text }
        if LaunchArgs.has("-searchFocus") {
            Task { try? await Task.sleep(for: .milliseconds(600)); center.isPresented = true }
        }
    }
    #endif

    // MARK: - Tokens

    private func name(_ token: SearchToken) -> String? {
        switch token {
        case .folder(let id): collections.first { $0.id == id }?.name
        case .tag(let id): tags.first { $0.id == id }?.name
        }
    }

    private func kind(_ token: SearchToken) -> String {
        switch token {
        case .folder: String(localized: "Carpeta")
        case .tag: String(localized: "Etiqueta")
        }
    }

    private func tokenLabel(_ token: SearchToken) -> some View {
        Label {
            Text(name(token) ?? "—")
        } icon: {
            switch token {
            case .folder: Image(systemName: "folder")
            case .tag(let id): TagIcon(color: tags.first { $0.id == id }?.tagColor ?? .gray)
            }
        }
            .accessibilityLabel("\(kind(token)): \(name(token) ?? "")")
    }

    // MARK: - Suggestions (Photos-style card above the field while typing)

    /// Folders and tags whose name contains the typed text (names starting with it first), not yet added.
    private var suggestions: [SearchToken] {
        guard center.isPresented, !trimmed.isEmpty else { return [] }
        let query = TextNormalizer.fold(trimmed)
        let all: [(SearchToken, String)] = collections.map { (.folder($0.id), $0.name) } + tags.map { (.tag($0.id), $0.name) }
        let matching = all.filter { !center.tokens.contains($0.0) && TextNormalizer.fold($0.1).contains(query) }
        let starting = matching.filter { TextNormalizer.fold($0.1).hasPrefix(query) }
        let rest = matching.filter { !TextNormalizer.fold($0.1).hasPrefix(query) }
        return Array((starting + rest).prefix(5).map(\.0))
    }

    @ViewBuilder private var suggestionsCard: some View {
        let list = suggestions
        if !list.isEmpty {
            // Hugs its content like Photos' card; falls back to the available width for very long names.
            ViewThatFits(in: .horizontal) {
                suggestionRows(list).fixedSize(horizontal: true, vertical: false)
                suggestionRows(list)
            }
            .frame(maxWidth: 560, alignment: .leading)
            .padding(.leading, sizeClass == .regular ? 20 : SuggestionMetrics.cardLeading)
            .padding(.trailing, sizeClass == .regular ? 20 : SuggestionMetrics.cardTrailing)
            // On iPhone the bottom safe area ends at the keyboard: lift the card over the field.
            .padding(.bottom, sizeClass == .regular ? 0 : SuggestionMetrics.aboveField)
            .padding(.top, sizeClass == .regular ? 8 : 0)
            .frame(maxWidth: .infinity, alignment: sizeClass == .regular ? .trailing : .leading)
            .transition(.opacity.combined(with: .scale(scale: 0.97, anchor: .bottomLeading)))
        }
    }

    private func suggestionRows(_ list: [SearchToken]) -> some View {
        VStack(spacing: 0) {
            ForEach(list) { token in
                Button { withAnimation(.snappy) { center.add(token) } } label: {
                    // Icons line up with the field's magnifier and names with the typed text (Photos).
                    HStack(spacing: SuggestionMetrics.iconToText) {
                        tokenIcon(token).frame(width: SuggestionMetrics.iconWidth)
                        highlighted(name(token) ?? "").lineLimit(1)
                        Spacer(minLength: 28)
                        Text("\(count(token))").foregroundStyle(.secondary).monospacedDigit()
                    }
                    .font(.body)
                    .padding(.leading, SuggestionMetrics.iconLeading)
                    .padding(.trailing, 18)
                    .frame(minHeight: 46)
                    .contentShape(Rectangle())
                }
                .buttonStyle(.plain)
                .accessibilityLabel("\(kind(token)) \(name(token) ?? ""), \(subtitle(token))")
                .accessibilityHint("Añade un filtro a la búsqueda")
            }
        }
        .padding(.vertical, 8)
        .suggestionCardBackground()
    }

    /// The typed part in the primary color and the rest dimmed, like Photos' suggestions.
    private func highlighted(_ name: String) -> Text {
        let chars = Array(name)
        let folded = chars.map { TextNormalizer.fold(String($0)) }
        let query = TextNormalizer.fold(trimmed)
        // Character-by-character folding keeps the indices aligned with `name`.
        let joined = folded.joined()
        guard folded.allSatisfy({ $0.count == 1 }), let range = joined.range(of: query) else { return Text(name) }
        let start = joined.distance(from: joined.startIndex, to: range.lowerBound)
        let end = start + query.count
        func dim(_ s: some StringProtocol) -> Text { Text(String(s)).foregroundStyle(.secondary) }
        return dim(String(chars[..<start])) + Text(String(chars[start..<end])) + dim(String(chars[end...]))
    }

    // MARK: - Empty search

    @ViewBuilder private var emptyContent: some View {
        let recent = center.recent.filter { entry in entry.tokens.allSatisfy { name($0) != nil } }
        if recent.isEmpty {
            ContentUnavailableView("Busca en tus recetas", systemImage: "magnifyingglass",
                                   description: Text("Por nombre o ingrediente. Escribe el nombre de una carpeta o etiqueta para añadirla como filtro."))
                .padding(.top, 60)
        } else {
            VStack(alignment: .leading, spacing: 8) {
                HStack {
                    SectionHeader(title: "Búsquedas recientes")
                    Spacer()
                    Button("Borrar") { withAnimation { center.clearRecent() } }
                        .font(.subheadline)
                        .accessibilityLabel("Borrar búsquedas recientes")
                }
                rowsCard(recent) { entry in
                    Button {
                        center.tokens = entry.tokens
                        center.text = entry.text
                    } label: {
                        SearchRow(icon: AnyView(Image(systemName: "clock.arrow.circlepath").foregroundStyle(.secondary)),
                                  title: recentTitle(entry), subtitle: nil, chevron: false)
                    }
                    .buttonStyle(.plain)
                    .contextMenu {
                        Button(role: .destructive) { withAnimation { center.removeRecent(entry) } } label: {
                            Label("Quitar de recientes", systemImage: "xmark")
                        }
                    }
                }
            }
        }
    }

    private func recentTitle(_ entry: RecentSearch) -> String {
        (entry.tokens.compactMap(name) + (entry.text.isEmpty ? [] : ["«\(entry.text)»"])).joined(separator: " · ")
    }

    // MARK: - Results

    @ViewBuilder private var results: some View {
        let found = SearchCenter.results(recipes, text: center.text, tokens: center.tokens)
        let folders = collections.filter { SearchCenter.nameMatches($0.name, center.text) && !center.tokens.contains(.folder($0.id)) }
        let matchingTags = tags.filter { SearchCenter.nameMatches($0.name, center.text) && !center.tokens.contains(.tag($0.id)) }

        if !folders.isEmpty {
            VStack(alignment: .leading, spacing: 8) {
                SectionHeader(title: "Carpetas")
                rowsCard(folders.map { SearchToken.folder($0.id) }) { pageRow($0) }
            }
        }
        if !matchingTags.isEmpty {
            VStack(alignment: .leading, spacing: 8) {
                SectionHeader(title: "Etiquetas")
                rowsCard(matchingTags.map { SearchToken.tag($0.id) }) { pageRow($0) }
            }
        }
        VStack(alignment: .leading, spacing: 12) {
            SectionHeader(title: found.isEmpty ? "Recetas" : "Recetas · \(found.count)")
            if found.isEmpty, !folders.isEmpty || !matchingTags.isEmpty {
                Text(trimmed.isEmpty ? String(localized: "Ninguna receta con estos filtros.") : String(localized: "Ninguna receta con «\(trimmed)»."))
                    .foregroundStyle(.secondary)
            } else if found.isEmpty {
                ContentUnavailableView.search(text: trimmed)
                    .padding(.top, 20)
            } else {
                LazyVGrid(columns: columns, spacing: 16) {
                    ForEach(found) { recipe in
                        NavigationLink(value: recipe) {
                            RecipeCard(recipe: recipe).recipeZoomSource(recipe)
                        }
                        .buttonStyle(.plain)
                        .simultaneousGesture(TapGesture().onEnded { center.remember() })
                        .neutralContextMenu { RecipeContextMenuItems(recipe: recipe, sheet: $sheet, deleting: $deleting) } preview: { RecipeMenuPreview(recipe: recipe) }
                    }
                }
                // The library's cards (photo, aura or the chosen design), as in every recipe grid.
                .environment(\.cutoutCards, true)
            }
        }
    }

    /// A matching folder or tag: opens its page directly.
    private func pageRow(_ token: SearchToken) -> some View {
        NavigationLink(value: token.filter) {
            SearchRow(icon: AnyView(tokenIcon(token)), title: name(token) ?? "", subtitle: subtitle(token), chevron: true)
        }
        .buttonStyle(.plain)
        .simultaneousGesture(TapGesture().onEnded { center.remember() })
        .accessibilityHint(token.isFolder ? "Abre la carpeta" : "Abre la etiqueta")
    }

    // MARK: - Pieces

    private func count(_ token: SearchToken) -> Int { recipes.filter(token.matches).count }

    private func subtitle(_ token: SearchToken) -> String { Format.recipes(count(token)) }

    @ViewBuilder private func tokenIcon(_ token: SearchToken) -> some View {
        switch token {
        case .folder:
            Image(systemName: "folder.fill").foregroundStyle(.tint)
        case .tag(let id):
            TagIcon(color: tags.first { $0.id == id }?.tagColor ?? .gray)
        }
    }

    /// Vertical rows in a rounded card, separated by inset dividers.
    private func rowsCard<Item: Identifiable, Row: View>(_ items: [Item], @ViewBuilder row: @escaping (Item) -> Row) -> some View {
        VStack(spacing: 0) {
            ForEach(items) { item in
                row(item)
                if item.id != items.last?.id { Divider().padding(.leading, 38) }
            }
        }
        .padding(.horizontal, 14)
        .cardBackground(radius: 22)
    }
}

/// Geometry of the bottom search field on iPhone (iOS 26): field edge at 8 pt, magnifier centered
/// at ~31 pt, text from ~50 pt, close button on the right.
private enum SuggestionMetrics {
    static let cardLeading: CGFloat = 8
    static let cardTrailing: CGFloat = 64
    static let iconWidth: CGFloat = 24
    static let iconLeading: CGFloat = 11
    static let iconToText: CGFloat = 7
    /// Field height plus a small gap.
    static let aboveField: CGFloat = 64
}

extension SearchToken {
    var isFolder: Bool { if case .folder = self { true } else { false } }
}

private extension View {
    /// Liquid Glass, like the search field (iOS 26+), or a material card for the floating suggestions.
    @ViewBuilder
    func suggestionCardBackground() -> some View {
        let shape = RoundedRectangle(cornerRadius: 28, style: .continuous)
        if #available(iOS 26, *) {
            glassEffect(.regular.interactive(), in: shape)
        } else {
            background(.regularMaterial, in: shape).shadow(color: .black.opacity(0.12), radius: 16, y: 4)
        }
    }
}

/// One row of the search screen: icon, title, optional subtitle and an optional trailing chevron.
private struct SearchRow: View {
    let icon: AnyView
    let title: String
    let subtitle: String?
    let chevron: Bool

    var body: some View {
        HStack(spacing: 14) {
            icon.font(.body).frame(width: 24)
            VStack(alignment: .leading, spacing: 1) {
                Text(title).foregroundStyle(.primary).lineLimit(1)
                if let subtitle { Text(subtitle).font(.footnote).foregroundStyle(.secondary) }
            }
            Spacer(minLength: 8)
            if chevron {
                Image(systemName: "chevron.right").font(.footnote.weight(.semibold)).foregroundStyle(.tertiary).accessibilityHidden(true)
            }
        }
        .padding(.vertical, 11)
        .frame(minHeight: 48)
        .contentShape(Rectangle())
        .accessibilityElement(children: .combine)
    }
}
