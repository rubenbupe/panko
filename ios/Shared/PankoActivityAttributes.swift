import Foundation
import SwiftUI
#if canImport(ActivityKit) && !targetEnvironment(macCatalyst)
import ActivityKit
#endif
#if canImport(AlarmKit) && !targetEnvironment(macCatalyst)
import AlarmKit
#endif

// Live Activity models, shared between the app and the widgets extension (`Shared/` folder).
// Everything carried here counts toward ActivityKit's 4 KB limit: thumbnails are tiny JPEGs
// (≈1 KB, see `LiveThumbnail` in the app) and step text is truncated.

/// Fixed timer data, common to AlarmKit mode (iOS 26) and ActivityKit mode (iOS 17–25).
struct PankoTimerInfo: Codable, Hashable, Sendable {
    /// `PankoTimer.id` in the app (the activity's buttons hand it back to `TimerCenter`).
    var timerID: String
    /// Header: recipe name or "Timer".
    var title: String
    /// Label on the right: "Step 3" or "Timer".
    var context: String
    /// App accent (dark-mode hex, which is what the activity uses).
    var accentHex: UInt32
    /// Recipe JPEG thumbnail (≤ ~1 KB) or `nil` → monogram.
    var thumbnail: Data?
}

#if canImport(ActivityKit) && !targetEnvironment(macCatalyst)
/// Timer as our own Live Activity (iOS 17–25, or if AlarmKit isn't available / authorized).
struct TimerActivityAttributes: ActivityAttributes {
    struct ContentState: Codable, Hashable {
        /// Start of the current interval (for the ring; reset when adding time).
        var startDate: Date
        var endDate: Date
        /// Seconds left when paused (`nil` = running).
        var pausedRemaining: TimeInterval?
        var isFinished: Bool
    }

    var info: PankoTimerInfo
}

/// Cook mode Live Activity: current step with Previous / Next.
struct CookingActivityAttributes: ActivityAttributes {
    struct ContentState: Codable, Hashable {
        var recipeTitle: String
        /// Index (0…) of the current recipe and number of recipes in the session.
        var recipeIndex: Int
        var recipeCount: Int
        /// Current step (0…) and number of steps of the current recipe.
        var stepIndex: Int
        var stepCount: Int
        var stepText: String
        var thumbnail: Data?

        var isFirst: Bool { recipeIndex == 0 && stepIndex == 0 }
        var isLastStep: Bool { stepIndex >= stepCount - 1 }
        /// On the last step of a recipe that isn't the last one: "Next recipe".
        var nextIsRecipe: Bool { isLastStep && recipeIndex < recipeCount - 1 }
        /// Last step of the last recipe: "Finish".
        var nextIsFinish: Bool { isLastStep && recipeIndex >= recipeCount - 1 }
        var progress: Double { stepCount > 0 ? Double(stepIndex + 1) / Double(stepCount) : 0 }
    }

    var sessionID: String
    var accentHex: UInt32
}
#endif

#if canImport(AlarmKit) && !targetEnvironment(macCatalyst)
/// System timer metadata (AlarmKit, iOS 26+).
@available(iOS 26.0, *)
struct PankoTimerMetadata: AlarmMetadata {
    var info: PankoTimerInfo
}
#endif

extension Color {
    /// Color from a 0xRRGGBB integer (activities can't read the app's preferences).
    init(pankoHex hex: UInt32) {
        self.init(red: Double((hex >> 16) & 0xFF) / 255, green: Double((hex >> 8) & 0xFF) / 255,
                  blue: Double(hex & 0xFF) / 255)
    }
}

/// Shared countdown format (m:ss or h:mm:ss).
enum PankoClock {
    static func string(_ seconds: TimeInterval) -> String {
        let total = max(0, Int(seconds.rounded(.up)))
        let h = total / 3600, m = (total % 3600) / 60, s = total % 60
        return h > 0 ? String(format: "%d:%02d:%02d", h, m, s) : String(format: "%02d:%02d", m, s)
    }
}
