import Foundation
import AppIntents

// Control Center controls (iOS 18+, `PankoWidgets/PankoControls.swift`). Compiled in the app and in the extension
// (the control needs the type); `openAppWhenRun` makes the system run them in the app, where `AppRouter` lives.
// In the extension (`WIDGET_EXTENSION`) `perform()` does nothing. They don't appear in Shortcuts.

/// "Shopping list" control: opens the Shopping section.
struct OpenShoppingControlIntent: AppIntent {
    static var title: LocalizedStringResource = "Lista de la compra"
    static var isDiscoverable: Bool = false
    static var openAppWhenRun: Bool = true

    init() {}

    @MainActor
    func perform() async throws -> some IntentResult {
        #if !WIDGET_EXTENSION
        AppRouter.shared.open(.section(.shopping))
        #endif
        return .result()
    }
}

/// "New timer" control: opens the app with the timer sheet.
struct NewTimerControlIntent: AppIntent {
    static var title: LocalizedStringResource = "Nuevo temporizador"
    static var isDiscoverable: Bool = false
    static var openAppWhenRun: Bool = true

    init() {}

    @MainActor
    func perform() async throws -> some IntentResult {
        #if !WIDGET_EXTENSION
        AppRouter.shared.open(.newTimer)
        #endif
        return .result()
    }
}
