import SwiftUI
import UIKit

/// Actions sent from the Mac menu bar to the main window (handled by `SidebarRootView`).
enum MacCommand: Hashable {
    case newRecipe
    case importLink
    case importFile
    case find
    case settings
    case randomRecipe
    case section(AppSection)
}

/// Recipe menu (Mac menu bar), applied to the recipe open in the detail column.
enum RecipeCommand: Hashable {
    case cook, edit, plan, shopping, organize, duplicate, delete
}

extension ProcessInfo {
    /// `true` in the Mac Catalyst build ("Optimize Interface for Mac").
    static var isMac: Bool {
        #if targetEnvironment(macCatalyst)
        true
        #else
        false
        #endif
    }
}

#if targetEnvironment(macCatalyst)

// MARK: - Menu bar

/// Menu bar commands of the Mac app: File → New Recipe / Import, Edit → Find, View → sections, Panko → Settings.
struct PankoCommands: Commands {
    private func send(_ command: MacCommand) {
        AppRouter.shared.macCommand = command
    }

    var body: some Commands {
        CommandGroup(replacing: .newItem) {
            Button("Nueva receta") { send(.newRecipe) }
                .keyboardShortcut("n")
            Button("Importar desde enlace…") { send(.importLink) }
                .keyboardShortcut("n", modifiers: [.command, .shift])
            Divider()
            Button("Importar archivo…") { send(.importFile) }
                .keyboardShortcut("o")
        }
        CommandGroup(replacing: .appSettings) {
            Button("Ajustes…") { send(.settings) }
                .keyboardShortcut(",")
        }
        // View menu: search and sections (⌘1…). Catalyst inserts these items in reverse order, hence `reversed()`.
        CommandGroup(before: .sidebar) {
            ForEach(Array(MacSidebar.menuItems.enumerated()).reversed(), id: \.element) { index, item in
                switch item {
                case .section(let section):
                    Button(section.title) { send(.section(section)) }
                        .keyboardShortcut(KeyEquivalent(Character("\(index)")))
                default:
                    EmptyView()
                }
            }
        }
    }
}

/// Removes UIKit menus that don't apply to Panko (document items, Format) and turns ⌘F into recipe search.
/// Push callbacks come from `PankoAppDelegate`.
final class MacAppDelegate: PankoAppDelegate {
    override func buildMenu(with builder: any UIMenuBuilder) {
        super.buildMenu(with: builder)
        guard builder.system == .main else { return }
        for menu: UIMenu.Identifier in [.format, .document, .openRecent, .open] {
            builder.remove(menu: menu)
        }
        // ⌘F searches recipes instead of the text Find submenu. (A SwiftUI command can't take ⌘F:
        // it clashes with that submenu and the whole group is dropped.)
        let find = UIKeyCommand(title: String(localized: "Buscar recetas"), action: #selector(UIApplication.pankoFindRecipes(_:)),
                                input: "f", modifierFlags: .command)
        builder.replace(menu: .find, with: UIMenu(options: .displayInline, children: [find]))
        // Escape closes the frontmost sheet (hidden item; works like a Mac sheet's Cancel).
        let escape = UIKeyCommand(title: String(localized: "Cerrar"), action: #selector(UIApplication.pankoDismissSheet(_:)),
                                  input: UIKeyCommand.inputEscape, modifierFlags: [])
        escape.attributes = .hidden
        builder.insertChild(UIMenu(options: .displayInline, children: [escape]), atEndOfMenu: .window)
        builder.insertSibling(Self.recipeMenu, afterMenu: .view)
    }

    /// "Recipe" menu: acts on the recipe open in the detail column (no-op when none is open).
    private static var recipeMenu: UIMenu {
        func item(_ title: String, _ image: String, _ action: Selector, _ input: String, _ flags: UIKeyModifierFlags = .command) -> UIKeyCommand {
            UIKeyCommand(title: title, image: UIImage(systemName: image), action: action, input: input, modifierFlags: flags)
        }
        return UIMenu(title: String(localized: "Receta"), identifier: UIMenu.Identifier("com.panko.recipe"), children: [
            UIMenu(options: .displayInline, children: [
                item(String(localized: "Receta al azar"), "dice", #selector(UIApplication.pankoRandomRecipe(_:)), "r", [.command, .shift]),
            ]),
            UIMenu(options: .displayInline, children: [
                item(String(localized: "Cocinar"), "play", #selector(UIApplication.pankoRecipeCook(_:)), "\r"),
                item(String(localized: "Editar receta"), "pencil", #selector(UIApplication.pankoRecipeEdit(_:)), "e"),
            ]),
            UIMenu(options: .displayInline, children: [
                item(String(localized: "Añadir al plan…"), "calendar.badge.plus", #selector(UIApplication.pankoRecipePlan(_:)), "p", [.command, .shift]),
                item(String(localized: "Añadir a la compra…"), "cart.badge.plus", #selector(UIApplication.pankoRecipeShopping(_:)), "l", [.command, .shift]),
                item(String(localized: "Carpetas y etiquetas…"), "tag", #selector(UIApplication.pankoRecipeOrganize(_:)), "t", [.command, .shift]),
            ]),
            UIMenu(options: .displayInline, children: [
                item(String(localized: "Duplicar"), "plus.square.on.square", #selector(UIApplication.pankoRecipeDuplicate(_:)), "d"),
                item(String(localized: "Eliminar…"), "trash", #selector(UIApplication.pankoRecipeDelete(_:)), "\u{8}"),
            ]),
        ])
    }
}

extension UIApplication {
    /// Publishes the command for one run loop turn: the detail in the key window picks it up, and the same
    /// command can be sent again later.
    private func sendRecipeCommand(_ command: RecipeCommand) {
        AppRouter.shared.recipeCommand = command
        DispatchQueue.main.async { AppRouter.shared.recipeCommand = nil }
    }

    @objc func pankoRecipeCook(_ sender: Any?) { sendRecipeCommand(.cook) }
    @objc func pankoRecipeEdit(_ sender: Any?) { sendRecipeCommand(.edit) }
    @objc func pankoRecipePlan(_ sender: Any?) { sendRecipeCommand(.plan) }
    @objc func pankoRecipeShopping(_ sender: Any?) { sendRecipeCommand(.shopping) }
    @objc func pankoRecipeOrganize(_ sender: Any?) { sendRecipeCommand(.organize) }
    @objc func pankoRecipeDuplicate(_ sender: Any?) { sendRecipeCommand(.duplicate) }
    @objc func pankoRecipeDelete(_ sender: Any?) { sendRecipeCommand(.delete) }

    @objc func pankoRandomRecipe(_ sender: Any?) { AppRouter.shared.macCommand = .randomRecipe }

    /// ⌘F (Edit menu). `UIApplication` is always in the responder chain.
    @objc func pankoFindRecipes(_ sender: Any?) {
        AppRouter.shared.macCommand = .find
    }

    /// Escape: dismisses the topmost sheet the same way the dismiss gesture would, so SwiftUI resets
    /// its presentation state and `interactiveDismissDisabled` is respected. Full-screen covers and
    /// alerts are left alone (they have their own close buttons / Escape handling).
    @objc func pankoDismissSheet(_ sender: Any?) {
        let window = connectedScenes.compactMap { $0 as? UIWindowScene }.flatMap(\.windows).first(where: \.isKeyWindow)
        guard var top = window?.rootViewController?.presentedViewController else { return }
        while let next = top.presentedViewController, !next.isBeingDismissed { top = next }
        guard !(top is UIAlertController), top.modalPresentationStyle != .fullScreen,
              top.modalPresentationStyle != .overFullScreen, let controller = top.presentationController else { return }
        if let delegate = controller.delegate, delegate.presentationControllerShouldDismiss?(controller) == false {
            delegate.presentationControllerDidAttemptToDismiss?(controller)
            return
        }
        controller.delegate?.presentationControllerWillDismiss?(controller)
        top.dismiss(animated: true) {
            controller.delegate?.presentationControllerDidDismiss?(controller)
        }
    }
}

enum MacSettingsWindow {
    static let id = "settings"
    static let value = "settings"
}

enum MacSidebar {
    /// Find (⌘F) and the sidebar sections (⌘1…, View menu), in the order chosen in Settings.
    static var menuItems: [MacCommand] {
        [.find] + AppSection.tabs.filter { $0 != .settings }.map { .section($0) }  // index 0 = ⌘F (Edit menu)
    }
}

// MARK: - Window

/// Mac window setup: minimum and initial size, unified toolbar.
struct MacWindowConfigurator: UIViewRepresentable {
    func makeUIView(context: Context) -> ProbeView { ProbeView() }
    func updateUIView(_ view: ProbeView, context: Context) {}

    final class ProbeView: UIView {
        static let minimumSize = CGSize(width: 860, height: 560)
        private var configured = false

        private var activation: NSObjectProtocol?
        private var sizing = false

        deinit {
            if let activation { NotificationCenter.default.removeObserver(activation) }
        }

        /// First launch (or a window left at the old iPad size): a comfortable desktop size, centered.
        /// macOS remembers the frame afterwards.
        private func sizeIfNeeded(_ scene: UIWindowScene) async {
            let sizedKey = "mac.windowSized"
            let size = scene.coordinateSpace.bounds.size
            guard !sizing, scene.activationState == .foregroundActive,
                  !UserDefaults.standard.bool(forKey: sizedKey) || size.width < 1000 || size.height < 640 else { return }
            sizing = true
            defer { sizing = false }
            let screen = scene.screen.bounds
            let target = CGSize(width: min(1280, screen.width - 80), height: min(820, screen.height - 100))
            let origin = CGPoint(x: (screen.width - target.width) / 2, y: max(40, (screen.height - target.height) / 2))
            scene.requestGeometryUpdate(.Mac(systemFrame: CGRect(origin: origin, size: target))) { error in
                NSLog("[Mac] Window resize failed: \(error.localizedDescription)")
            }
            // Fallback when the request is ignored (it usually is): temporary size limits resize the window.
            try? await Task.sleep(for: .milliseconds(300))
            let current = scene.coordinateSpace.bounds.size
            if abs(current.width - target.width) > 2 || abs(current.height - target.height) > 2, let limits = scene.sizeRestrictions {
                limits.minimumSize = target
                limits.maximumSize = target
                try? await Task.sleep(for: .milliseconds(500))
                limits.minimumSize = Self.minimumSize
                limits.maximumSize = CGSize(width: CGFloat.greatestFiniteMagnitude, height: .greatestFiniteMagnitude)
            }
            UserDefaults.standard.set(true, forKey: sizedKey)
        }

        override func didMoveToWindow() {
            super.didMoveToWindow()
            guard !configured, let scene = window?.windowScene else { return }
            configured = true
            scene.sizeRestrictions?.minimumSize = Self.minimumSize
            if let titlebar = scene.titlebar {
                titlebar.toolbarStyle = .unified
                titlebar.titleVisibility = .hidden
            }
            // The geometry can't change while the scene is still connecting (or hidden): checked a moment
            // later and again whenever the window becomes active.
            Task { @MainActor [weak self, weak scene] in
                try? await Task.sleep(for: .seconds(1))
                if let scene { await self?.sizeIfNeeded(scene) }
            }
            activation = NotificationCenter.default.addObserver(forName: UIScene.didActivateNotification, object: scene,
                                                                queue: .main) { [weak self, weak scene] _ in
                MainActor.assumeIsolated {
                    guard let self, let scene else { return }
                    Task { await self.sizeIfNeeded(scene) }
                }
            }
            #if DEBUG
            MacSnapshot.scheduleIfRequested(window)
            #endif
        }
    }
}

// MARK: - Hover

/// Subtle highlight under the pointer (Mac only; no-op elsewhere).
struct MacHoverHighlight: ViewModifier {
    var cornerRadius: CGFloat = 12
    @State private var hovering = false

    func body(content: Content) -> some View {
        content
            .brightness(hovering ? 0.03 : 0)
            .scaleEffect(hovering ? 1.015 : 1)
            .animation(.snappy(duration: 0.18), value: hovering)
            .onHover { hovering = $0 }
    }
}

#if DEBUG
/// `-macSnapshot <name>[,<delay>]`: saves a PNG of the window to the app's tmp folder (screenshots without
/// screen recording permission). `-macCommand settings|newRecipe|importLink|find` runs a menu command first.
enum MacSnapshot {
    static func scheduleIfRequested(_ window: UIWindow?) {
        if let raw = LaunchArgs.value("-macCommand") {
            Task { @MainActor in
                try? await Task.sleep(for: .seconds(1.5))
                switch raw {
                case "settings": AppRouter.shared.macCommand = .settings
                case "newRecipe": AppRouter.shared.macCommand = .newRecipe
                case "importLink": AppRouter.shared.macCommand = .importLink
                case "importFile": AppRouter.shared.macCommand = .importFile
                case "find": AppRouter.shared.macCommand = .find
                default: if let s = AppSection(rawValue: raw) { AppRouter.shared.macCommand = .section(s) }
                }
            }
        }
        guard let spec = LaunchArgs.value("-macSnapshot") else { return }
        let parts = spec.split(separator: ",")
        let name = String(parts[0])
        let delay = parts.count > 1 ? Double(parts[1]) ?? 4 : 4
        Task { @MainActor in
            try? await Task.sleep(for: .seconds(delay))
            // Sheets are separate windows on Mac: every visible window of every scene is saved.
            let windows = UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }
                .flatMap(\.windows).filter { !$0.isHidden && $0.bounds.width > 50 }
            for (index, window) in windows.enumerated() {
                let image = UIGraphicsImageRenderer(bounds: window.bounds).image { _ in
                    window.drawHierarchy(in: window.bounds, afterScreenUpdates: true)
                }
                let suffix = index == 0 ? "" : "-\(index)"
                let url = FileManager.default.temporaryDirectory.appendingPathComponent("\(name)\(suffix).png")
                try? image.pngData()?.write(to: url)
            }
            let url = FileManager.default.temporaryDirectory.appendingPathComponent("\(name).png")
            NSLog("[MacSnapshot] \(url.path)")
        }
    }
}
#endif

#endif

extension View {
    /// Mac: a menu whose label is a custom icon. Without this Catalyst may draw it as a stretched pop-up
    /// button instead of the icon alone.
    @ViewBuilder func macIconMenu() -> some View {
        #if targetEnvironment(macCatalyst)
        self.menuStyle(.button).buttonStyle(.plain).menuIndicator(.hidden).fixedSize()
        #else
        self
        #endif
    }

    /// Pointer hover highlight on Mac; unchanged on iPhone and iPad.
    @ViewBuilder func macHover(cornerRadius: CGFloat = 12) -> some View {
        #if targetEnvironment(macCatalyst)
        modifier(MacHoverHighlight(cornerRadius: cornerRadius))
        #else
        self
        #endif
    }
}

/// On Mac, plain buttons and menus would turn into bordered push / pull-down buttons; the app's custom
/// labels (discs, chips, rows) are designed borderless, as on iPhone and iPad.
struct MacControlStyle: ViewModifier {
    func body(content: Content) -> some View {
        #if targetEnvironment(macCatalyst)
        content
            .buttonStyle(.borderless)
            .menuStyle(.button)
            .menuIndicator(.hidden)
        #else
        content
        #endif
    }
}

/// Reports the `UIWindow` hosting a view (Mac: menu commands apply only to the key window).
struct HostWindowReader: UIViewRepresentable {
    @Binding var window: UIWindow?

    func makeUIView(context: Context) -> ProbeView {
        let view = ProbeView()
        view.onWindow = { window = $0 }
        return view
    }

    func updateUIView(_ uiView: ProbeView, context: Context) {}

    final class ProbeView: UIView {
        var onWindow: ((UIWindow?) -> Void)?
        override func didMoveToWindow() {
            super.didMoveToWindow()
            let window = window
            DispatchQueue.main.async { [weak self] in self?.onWindow?(window) }
        }
    }
}
