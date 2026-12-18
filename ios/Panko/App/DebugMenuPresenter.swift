#if DEBUG
import UIKit

/// Development only: opens menus without touching the screen so screenshots can be taken in the simulator.
/// `-presentMenu <n>` opens the menu of the nth menu control (in hierarchy traversal order);
/// `-presentContextMenu <n>` opens the context menu of the nth view with a `UIContextMenuInteraction`.
enum DebugMenuPresenter {
    @MainActor
    static func runFromLaunchArgs() {
        let menuIndex = LaunchArgs.value("-presentMenu").flatMap(Int.init)
        let contextIndex = LaunchArgs.value("-presentContextMenu").flatMap(Int.init)
        guard menuIndex != nil || contextIndex != nil else { return }
        let delay = LaunchArgs.value("-presentMenuDelay").flatMap(Double.init) ?? 3
        DispatchQueue.main.asyncAfter(deadline: .now() + delay) {
            guard let window = UIApplication.shared.connectedScenes
                .compactMap({ ($0 as? UIWindowScene)?.keyWindow }).first else { return }
            if let menuIndex { presentMenu(index: menuIndex, in: window) }
            if let contextIndex { presentContextMenu(index: contextIndex, in: window) }
        }
    }

    @MainActor
    private static func all(_ view: UIView) -> [UIView] {
        [view] + view.subviews.flatMap(all)
    }

    @MainActor
    private static func presentMenu(index: Int, in window: UIWindow) {
        let controls = all(window).compactMap { $0 as? UIControl }.filter { control in
            if let button = control as? UIButton { return button.menu != nil && button.showsMenuAsPrimaryAction }
            return control.contextMenuInteraction != nil && control.showsMenuAsPrimaryAction
        }
        NSLog("[DebugMenuPresenter] \(controls.count) controls with a menu")
        guard index < controls.count else { return }
        if #available(iOS 17.4, *) { controls[index].performPrimaryAction() }
    }

    @MainActor
    private static func presentContextMenu(index: Int, in window: UIWindow) {
        let views = all(window).filter { view in
            view.interactions.contains { $0 is UIContextMenuInteraction } && !(view is UIControl)
        }
        NSLog("[DebugMenuPresenter] \(views.count) views with a context menu")
        guard index < views.count,
              let interaction = views[index].interactions.first(where: { $0 is UIContextMenuInteraction }) else { return }
        let selector = NSSelectorFromString("_presentMenuAtLocation:")
        guard interaction.responds(to: selector) else { NSLog("[DebugMenuPresenter] no _presentMenuAtLocation:"); return }
        typealias Present = @convention(c) (AnyObject, Selector, CGPoint) -> Void
        let imp = (interaction as AnyObject).method(for: selector)
        let view = views[index]
        // -presentContextMenuAt x,y: point in window coordinates (SwiftUI shares one interaction
        // for the whole list and picks the item by position).
        var point = CGPoint(x: view.bounds.midX, y: view.bounds.midY)
        if let raw = LaunchArgs.value("-presentContextMenuAt") {
            let parts = raw.split(separator: ",").compactMap { Double($0) }
            if parts.count == 2 { point = view.convert(CGPoint(x: parts[0], y: parts[1]), from: window) }
        }
        unsafeBitCast(imp, to: Present.self)(interaction, selector, point)
    }
}
#endif
