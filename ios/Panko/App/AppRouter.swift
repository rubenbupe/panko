import SwiftUI
import SwiftData
import CoreSpotlight
import PankoKit

/// Destinations that can be jumped to from outside normal navigation: `panko://` scheme, Spotlight,
/// App Intents (Siri / Shortcuts) and Live Activities. The routes are the same as on Android.
enum AppRoute: Equatable {
    case section(AppSection)
    case recipe(UUID)
    case cook(UUID)
    /// Cook mode starting at `step` (0-based), e.g. from a step timer.
    case cookAt(UUID, step: Int)
    case shoppingAdd(String)
    case search(String)
    case importURL(String)
    /// File opened with Panko (share sheet, Files): another app's export, image or PDF.
    case importFile(URL)
    /// Files left by the share extension in the App Group's share inbox: `panko://import?file=<token>`.
    case importShared(String)
    /// Invitation to a space: `panko://invite/<token>` (opened by the `{PUBLIC_URL}/i/<token>` page on iOS).
    case invite(String)
    /// Email verification link: `panko://verify-email?token=`.
    case verifyEmail(String)
    /// "New timer" sheet (Control Center control): `panko://timer/new`.
    case newTimer

    /// `panko://today`, `panko://plan/today`, `panko://shopping`, `panko://shopping/add?item=`, `panko://recipes/search?q=`,
    /// `panko://recipe/<id>`, `panko://cook/<id>`, `panko://import?url=`, `panko://import?file=<token>`,
    /// `panko://discover`, `panko://settings`,
    /// `panko://timer/<id>`, `panko://timer/new`.
    init?(url: URL) {
        guard url.scheme?.lowercased() == "panko" else { return nil }
        let host = url.host()?.lowercased() ?? ""
        let parts = url.pathComponents.filter { $0 != "/" }
        let query = URLComponents(url: url, resolvingAgainstBaseURL: false)?.queryItems ?? []
        func param(_ name: String) -> String? { query.first { $0.name == name }?.value }

        switch host {
        case "plan": self = .section(.plan)
        case "today": self = .section(.today)
        case "shopping":
            if parts.first == "add", let item = param("item"), !item.isEmpty { self = .shoppingAdd(item) } else { self = .section(.shopping) }
        case "recipes":
            if parts.first == "search" { self = .search(param("q") ?? "") } else { self = .section(.recipes) }
        case "recipe":
            guard let id = parts.first.flatMap(UUID.init(uuidString:)) else { return nil }
            self = .recipe(id)
        case "cook":
            guard let id = parts.first.flatMap(UUID.init(uuidString:)) else { return nil }
            self = .cook(id)
        case "import":
            if let token = param("file") {
                guard ShareInbox.isValidToken(token) else { return nil }
                self = .importShared(token)
            } else {
                guard let target = param("url"), !target.isEmpty else { return nil }
                self = .importURL(target)
            }
        case "invite":
            guard let token = parts.first, !token.isEmpty else { return nil }
            self = .invite(token)
        case "verify-email":
            guard let token = param("token"), !token.isEmpty else { return nil }
            self = .verifyEmail(token)
        case "discover": self = .section(.discover)
        case "settings": self = .section(.settings)
        case "timer": self = parts.first == "new" ? .newTimer : .section(AppSection.launch)
        default: return nil
        }
    }

    static func url(recipe id: UUID) -> URL { URL(string: "panko://recipe/\(id.uuidString)")! }
}

/// Pending route and current tab, shared by intents and `RootView`.
@MainActor
@Observable
final class AppRouter {
    static let shared = AppRouter()

    var section: AppSection = AppSection.launch {
        didSet {
            if section == .search, oldValue != .search { SearchCenter.shared.didEnter(from: oldValue) }
        }
    }
    /// Consumed by `RouteHost` as soon as there's a scene.
    var pending: AppRoute?
    /// Menu bar command (Mac), consumed by the sidebar root.
    var macCommand: MacCommand?
    /// Mac menu bar → Recipe menu: action for the recipe shown in the detail column.
    var recipeCommand: RecipeCommand?

    func open(_ route: AppRoute) {
        pending = route
    }

    /// Short confirmation to show over the root (consumed by `RouteHost`), e.g. after moving recipes to another space.
    var toast: String?

    /// Recipe to push as a page on the visible tab's navigation stack (consumed by `handlesRecipePush`).
    var pushRecipe: UUID?
    /// Sections whose stack can push recipes; others switch to Recipes first.
    var pushHandlers: Set<AppSection> = []

    func push(recipe id: UUID) {
        if !pushHandlers.contains(section) { section = .recipes }
        pushRecipe = id
    }

    func open(url: URL) {
        if url.isFileURL { open(.importFile(url)); return }
        if let route = AppRoute(url: url) { open(route); return }
        // Universal Links (paid team with PANKO_ASSOCIATED_DOMAIN): `{PUBLIC_URL}/i/<token>`.
        let parts = url.pathComponents.filter { $0 != "/" }
        if ["http", "https"].contains(url.scheme?.lowercased() ?? ""), parts.count == 2, parts[0] == "i" { open(.invite(parts[1])) }
    }
}

/// Presents pending routes over the root: recipe in a sheet with "Done" (e.g. when opened from Spotlight),
/// cook mode, search, import… and the floating timer stack visible on every tab.
struct RouteHost: ViewModifier {
    @State private var router = AppRouter.shared
    @Environment(\.modelContext) private var context
    @State private var recipeSheet: RecipeRef?
    @State private var cook: CookSession?
    @State private var importURL: SearchRef?
    @State private var importFile: FileRef?
    @State private var invite: SearchRef?
    @State private var newTimer = false
    @State private var toast: String?
    @Bindable private var account = AccountStore.shared

    func body(content: Content) -> some View {
        content
            .overlay {
                // Below the navigation bar and above the tab bar.
                TimerStackView(topInset: 54, bottomInset: 84)
            }
            .overlay(alignment: .bottom) {
                if let toast {
                    ToastView(text: toast, systemImage: "checkmark.circle.fill")
                        .padding(.bottom, 90)
                        .transition(.move(edge: .bottom).combined(with: .opacity))
                }
            }
            .task { CookSessionCenter.shared.endStaleActivities() }
            #if DEBUG
            .task {
                if let path = LaunchArgs.value("-openFile") { router.open(url: URL(fileURLWithPath: path)) }
                if let raw = LaunchArgs.value("-openRoute"), let url = URL(string: raw) { router.open(url: url) }
            }
            #endif
            .onOpenURL { router.open(url: $0) }
            .onContinueUserActivity(CSSearchableItemActionType) { activity in
                if let raw = activity.userInfo?[CSSearchableItemActivityIdentifier] as? String,
                   let id = UUID(uuidString: raw) {
                    router.open(.recipe(id))
                }
            }
            .onChange(of: router.pending, initial: true) { _, route in
                guard let route else { return }
                router.pending = nil
                handle(route)
            }
            .onChange(of: router.toast) { _, text in
                guard let text else { return }
                router.toast = nil
                flash(text)
            }
            .sheet(item: $recipeSheet) { ref in
                RecipeModalSheet(recipe: ref.recipe)
            }
            .sheet(item: $importURL) { ref in
                ImportRecipeView(initialURL: ref.value, autoStart: true) { recipe in
                    Task {
                        try? await Task.sleep(for: .milliseconds(450))
                        recipeSheet = RecipeRef(recipe: recipe)
                    }
                }
            }
            .sheet(item: $importFile) { ref in
                SharedFileImportView(url: ref.url, moreImages: ref.more) { recipe in
                    Task {
                        try? await Task.sleep(for: .milliseconds(450))
                        recipeSheet = RecipeRef(recipe: recipe)
                    }
                }
            }
            .fullScreenCover(item: $cook) { session in CookModeView(items: session.items, startStep: session.step) }
            .sheet(item: $invite) { ref in InviteSheet(token: ref.value) }
            .sheet(isPresented: $newTimer) {
                DurationPickerSheet { seconds in
                    TimerCenter.shared.start(seconds: seconds, recipe: nil)
                    flash(String(localized: "Temporizador de \(TimerDetector.label(seconds: seconds)) en marcha"))
                }
            }
            .modifier(AdoptionDialog())
            .modifier(DeletedAccountDialog())
            .alert(account.notice ?? "", isPresented: Binding(get: { account.notice != nil }, set: { if !$0 { account.notice = nil } })) {
                Button("OK", role: .cancel) {}
            }
    }

    private func recipe(_ id: UUID) -> Recipe? {
        try? context.fetch(FetchDescriptor<Recipe>(predicate: #Predicate { $0.id == id && !$0.trashed && !$0.offSpace })).first
    }

    private func handle(_ route: AppRoute) {
        switch route {
        case .section(let section):
            router.section = section
        case .recipe(let id):
            guard let recipe = recipe(id) else { return }
            // Anything already presented (import, another recipe, or a sheet of a screen: Settings, the plan's
            // editor…) would swallow the new sheet silently (e.g. tapping a widget with the app left that way),
            // so it's closed first. Cook mode stays: the recipe opens once it's closed.
            if recipeSheet != nil || importURL != nil || Self.dismissPresented() {
                recipeSheet = nil; importURL = nil
                Task {
                    try? await Task.sleep(for: .milliseconds(450))
                    recipeSheet = RecipeRef(recipe: recipe)
                }
            } else {
                recipeSheet = RecipeRef(recipe: recipe)
            }
        case .cook(let id):
            guard let recipe = recipe(id), !CookSessionCenter.shared.isActive else { return }
            recipeSheet = nil
            cook = CookSession(items: [CookItem(recipe: recipe)])
        case .cookAt(let id, let step):
            guard let recipe = recipe(id), !CookSessionCenter.shared.isActive else { return }
            recipeSheet = nil
            cook = CookSession(items: [CookItem(recipe: recipe)], step: step)
        case .shoppingAdd(let text):
            let lines = ShoppingTextInput.lines(text)
            ShoppingService.addLines(lines, recipeTitle: nil, to: context)
            router.section = .shopping
            flash(lines.count == 1 ? String(localized: "«\(lines[0])» añadido a la compra")
                  : String(localized: "\(lines.count) artículos añadidos a la compra"))
        case .search(let query):
            // The single search lives in the Search tab.
            recipeSheet = nil; importURL = nil
            SearchCenter.shared.open(text: query)
        case .importURL(let url):
            importURL = SearchRef(value: url)
        case .importFile(let url):
            recipeSheet = nil; importURL = nil
            importFile = FileRef(url: url)
        case .importShared(let token):
            // Moved to tmp/Inbox so the import view deletes them after use (`removeInboxCopy`).
            let group = Bundle.main.object(forInfoDictionaryKey: "PankoAppGroup") as? String
            guard let inbox = ShareInbox.root(appGroup: group) else { return }
            let files = ShareInbox.take(token, from: inbox, to: FileManager.default.temporaryDirectory.appendingPathComponent("Inbox", isDirectory: true))
            ShareInbox.purge(in: inbox)
            guard let first = files.first else { return }
            recipeSheet = nil; importURL = nil
            importFile = FileRef(url: first, more: Array(files.dropFirst()))
        case .invite(let token):
            recipeSheet = nil; importURL = nil
            invite = SearchRef(value: token)
        case .newTimer:
            // Whatever is presented over the root would swallow the sheet (see `.recipe`).
            if recipeSheet != nil || importURL != nil || Self.dismissPresented() {
                recipeSheet = nil; importURL = nil
                Task {
                    try? await Task.sleep(for: .milliseconds(450))
                    newTimer = true
                }
            } else {
                newTimer = true
            }
        case .verifyEmail(let token):
            Task {
                do {
                    try await account.api?.verifyEmail(token: token)
                    await account.refreshMe()
                    flash(String(localized: "Correo verificado"))
                } catch { account.notice = error.localizedDescription }
            }
        }
    }

    /// Closes whatever screens present over the root (not cook mode); whether there was any.
    @MainActor private static func dismissPresented() -> Bool {
        guard !CookSessionCenter.shared.isActive else { return false }
        let root = UIApplication.shared.connectedScenes
            .compactMap { ($0 as? UIWindowScene)?.keyWindow?.rootViewController }
            .first
        guard let root, root.presentedViewController != nil else { return false }
        root.dismiss(animated: false)
        return true
    }

    private func flash(_ text: String) {
        withAnimation(.snappy) { toast = text }
        Task {
            try? await Task.sleep(for: .seconds(2.2))
            withAnimation(.snappy) { if toast == text { toast = nil } }
        }
    }

    private struct RecipeRef: Identifiable {
        let recipe: Recipe
        var id: UUID { recipe.id }
    }

    private struct SearchRef: Identifiable {
        let value: String
        var id: String { value }
    }
}

/// Free text for "Add to shopping" (Siri, link): one line per item, also separated by commas
/// or " y " ("leche, 2 tomates y pan"); also " and " for English phrases ("milk, 2 tomatoes and bread").
enum ShoppingTextInput {
    /// Items of a typed line: split on commas, semicolons, line breaks and every lexicon's list conjunctions
    /// (" y ", " and ").
    static func lines(_ text: String) -> [String] {
        Lexicons.merged.listConjunctions.reduce(text) { $0.replacingOccurrences(of: " \($1) ", with: ",") }
            .components(separatedBy: CharacterSet(charactersIn: ",;\n"))
            .map { $0.trimmingCharacters(in: .whitespacesAndNewlines) }
            .filter { !$0.isEmpty }
    }
}

/// Recipe page in a sheet with "Done" (Spotlight, Siri, links).
struct RecipeModalSheet: View {
    let recipe: Recipe
    @Environment(\.dismiss) private var dismiss
    @State private var path = NavigationPath()

    var body: some View {
        NavigationStack(path: $path) {
            RecipeDetailView(recipe: recipe)
                .toolbar {
                    ToolbarItem(placement: .cancellationAction) { Group {
                        Button("Listo") { dismiss() }.fontWeight(.semibold)
                    }.tint(.primary) }
                }
                .navigationDestination(for: Recipe.self) { RecipeDetailView(recipe: $0) }
                .navigationDestination(for: RecipeFilter.self) { RecipeListScreen(filter: $0) }
        }
        .environment(\.openRecipe) { path.append($0) }
        .overlay {
            TimerStackView(topInset: 60, bottomInset: 24)
        }
    }
}

/// Search by name or ingredient, accent- and case-insensitive (used by the Search tab and Siri).
enum RecipeTextSearch {
    static func filter(_ recipes: [Recipe], query: String) -> [Recipe] {
        let words = TextNormalizer.words(query)
        guard !words.isEmpty else { return recipes }
        let scored = recipes.compactMap { recipe -> (Recipe, Int)? in
            let title = TextNormalizer.fold(recipe.title)
            let ingredients = TextNormalizer.fold(recipe.ingredientsText)
            var score = 0
            for word in words {
                if title.contains(word) { score += 2 } else if ingredients.contains(word) { score += 1 } else { return nil }
            }
            return (recipe, score)
        }
        return scored.sorted { $0.1 > $1.1 }.map(\.0)
    }
}

private struct FileRef: Identifiable {
    let url: URL
    /// More images shared together with `url` (share extension, several photos of one recipe).
    var more: [URL] = []
    var id: URL { url }
}

/// Lets a tab's navigation stack push recipes requested from outside it (e.g. tapping a floating timer's title).
private struct RecipePushHandler: ViewModifier {
    let section: AppSection
    let push: (Recipe) -> Void
    @State private var router = AppRouter.shared
    @Environment(\.modelContext) private var context

    func body(content: Content) -> some View {
        content
            .onAppear { router.pushHandlers.insert(section) }
            .onChange(of: router.pushRecipe) { _, _ in consume() }
            .onChange(of: router.section) { _, _ in consume() }
    }

    private func consume() {
        guard router.section == section, let id = router.pushRecipe else { return }
        router.pushRecipe = nil
        let descriptor = FetchDescriptor<Recipe>(predicate: #Predicate { $0.id == id && !$0.trashed })
        if let recipe = try? context.fetch(descriptor).first { push(recipe) }
    }
}

extension View {
    func handlesRecipePush(section: AppSection, push: @escaping (Recipe) -> Void) -> some View {
        modifier(RecipePushHandler(section: section, push: push))
    }
}
