import SwiftUI
import UIKit

// "panko" wordmark hidden behind the Dynamic Island (or the notch): on the phone the black cutout covers it,
// but in screenshots —which don't include it— it shows up in the status bar, between the time and the battery.
//
// It goes in its own window above everything (sheets and full-screen covers included) that receives no touches.
// iPhone in portrait only. Without an island or notch (iPhone SE, 20 pt top inset) it isn't shown, nor in
// landscape (the cutout ends up on a side).

/// Placed as the root view's background: finds the scene and mounts the wordmark window only once.
struct IslandWordmarkInstaller: UIViewRepresentable {
    /// Theme chosen in the app (nil = the system one).
    var colorScheme: ColorScheme?

    func makeUIView(context: Context) -> InstallerView { InstallerView() }

    func updateUIView(_ view: InstallerView, context: Context) {
        view.style = switch colorScheme { case .dark: .dark; case .light: .light; default: .unspecified }
    }

    final class InstallerView: UIView {
        var style: UIUserInterfaceStyle = .unspecified {
            didSet { IslandWordmarkWindow.shared?.overrideUserInterfaceStyle = style }
        }

        override func didMoveToWindow() {
            super.didMoveToWindow()
            guard let scene = window?.windowScene, IslandWordmarkWindow.shared == nil else { return }
            let overlay = IslandWordmarkWindow(windowScene: scene)
            overlay.overrideUserInterfaceStyle = style
            IslandWordmarkWindow.shared = overlay
        }
    }
}

final class IslandWordmarkWindow: UIWindow {
    static var shared: IslandWordmarkWindow?

    override init(windowScene: UIWindowScene) {
        super.init(windowScene: windowScene)
        windowLevel = .statusBar + 1
        backgroundColor = .clear
        isUserInteractionEnabled = false
        rootViewController = IslandWordmarkController()
        isHidden = false
    }

    @available(*, unavailable)
    required init?(coder: NSCoder) { fatalError() }

    // Never intercepts touches (although `isUserInteractionEnabled` already prevents it).
    override func hitTest(_ point: CGPoint, with event: UIEvent?) -> UIView? { nil }
}

/// Read the inset after UIKit lays out the window. Querying the window from a
/// SwiftUI body re-enters the status bar preferences of that same hosting view.
private final class IslandWordmarkController: UIViewController {
    private let wordmark = UIImageView(image: UIImage(named: "IslandWordmark"))

    override func viewDidLoad() {
        super.viewDidLoad()
        view.backgroundColor = .clear
        wordmark.isAccessibilityElement = false
        wordmark.contentMode = .scaleAspectFit
        // Hidden and sized to nothing until it's placed: before the first layout the image view has the image's own
        // (large) size, and opening the app from a widget showed it huge for an instant.
        wordmark.isHidden = true
        wordmark.frame = .zero
        view.addSubview(wordmark)
    }

    override func viewDidLayoutSubviews() {
        super.viewDidLayoutSubviews()
        let bounds = view.bounds
        guard UIDevice.current.userInterfaceIdiom == .phone, bounds.width > 0, bounds.height > bounds.width,
              let y = Self.cutoutCenterY(topInset: view.safeAreaInsets.top) else {
            wordmark.isHidden = true
            return
        }
        wordmark.isHidden = false
        wordmark.frame = CGRect(x: 0, y: y - Self.height / 2, width: bounds.width, height: Self.height)
    }

    /// Wordmark height (~42×14 pt visible). Deliberately small so it fits with margin even in islands
    /// smaller than current ones (~125×37 pt) and in notches (~160×30 pt).
    static let height: CGFloat = 15

    /// Vertical center of the cutout based on the top inset, or nil if there's no cutout to hide it in.
    /// - Dynamic Island (inset ≥ 55 pt: 59 on 14 Pro/15, 62 on 16 Pro/17): the island sits about 30 pt above
    ///     the edge of the inset (center at 29.5 pt with 59 and ~32 pt with 62).
    /// - Notch (inset of 44–50 pt): the notch takes the top ~30 pt; center at 15 pt.
    static func cutoutCenterY(topInset: CGFloat) -> CGFloat? {
        switch topInset {
        case 55...: topInset - 30
        case 44..<55: 15
        default: nil
        }
    }
}
