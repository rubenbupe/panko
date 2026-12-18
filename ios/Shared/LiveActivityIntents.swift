import Foundation
import AppIntents

// Live Activity buttons. They are compiled in the app and in the extension (widgets need the type
// to build `Button(intent:)`), but the system runs them in the app process, which is where
// `TimerCenter` and `CookSessionCenter` live; in the extension (`WIDGET_EXTENSION`) `perform()` does nothing.
// They don't appear in Shortcuts: the equivalent Siri actions are in `Panko/Intents/`.

/// +N minutes to a timer (or restarts a finished one with N minutes).
struct TimerAdjustIntent: LiveActivityIntent {
    static var title: LocalizedStringResource = "Sumar tiempo al temporizador"
    static var isDiscoverable: Bool = false

    @Parameter(title: "Temporizador") var timerID: String
    @Parameter(title: "Minutos") var minutes: Int

    init() {}

    init(timerID: String, minutes: Int) {
        self.timerID = timerID
        self.minutes = minutes
    }

    @MainActor
    func perform() async throws -> some IntentResult {
        #if !WIDGET_EXTENSION
        if let id = UUID(uuidString: timerID) { await TimerCenter.shared.add(minutes: minutes, to: id) }
        #endif
        return .result()
    }
}

/// Stops and removes a timer (AlarmKit also uses it as the alert's "Stop" button).
struct TimerStopIntent: LiveActivityIntent {
    static var title: LocalizedStringResource = "Detener temporizador"
    static var isDiscoverable: Bool = false

    @Parameter(title: "Temporizador") var timerID: String

    init() {}

    init(timerID: String) {
        self.timerID = timerID
    }

    @MainActor
    func perform() async throws -> some IntentResult {
        #if !WIDGET_EXTENSION
        if let id = UUID(uuidString: timerID) { TimerCenter.shared.remove(id) }
        #endif
        return .result()
    }
}

/// Pauses or resumes a timer.
struct TimerPauseIntent: LiveActivityIntent {
    static var title: LocalizedStringResource = "Pausar o reanudar temporizador"
    static var isDiscoverable: Bool = false

    @Parameter(title: "Temporizador") var timerID: String

    init() {}

    init(timerID: String) {
        self.timerID = timerID
    }

    @MainActor
    func perform() async throws -> some IntentResult {
        #if !WIDGET_EXTENSION
        if let id = UUID(uuidString: timerID) { await TimerCenter.shared.togglePause(id) }
        #endif
        return .result()
    }
}

/// "Previous" in the cook mode activity.
struct CookPreviousStepLiveIntent: LiveActivityIntent {
    static var title: LocalizedStringResource = "Paso anterior"
    static var isDiscoverable: Bool = false

    @Parameter(title: "Sesión") var sessionID: String

    init() {}

    init(sessionID: String) {
        self.sessionID = sessionID
    }

    @MainActor
    func perform() async throws -> some IntentResult {
        #if !WIDGET_EXTENSION
        CookSessionCenter.shared.handleActivityAction(.previous, sessionID: sessionID)
        #endif
        return .result()
    }
}

/// "Next" / "Next recipe" / "Finish" in the cook mode activity.
struct CookNextStepLiveIntent: LiveActivityIntent {
    static var title: LocalizedStringResource = "Paso siguiente"
    static var isDiscoverable: Bool = false

    @Parameter(title: "Sesión") var sessionID: String

    init() {}

    init(sessionID: String) {
        self.sessionID = sessionID
    }

    @MainActor
    func perform() async throws -> some IntentResult {
        #if !WIDGET_EXTENSION
        CookSessionCenter.shared.handleActivityAction(.next, sessionID: sessionID)
        #endif
        return .result()
    }
}
