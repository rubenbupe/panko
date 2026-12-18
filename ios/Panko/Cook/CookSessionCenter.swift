import Foundation
import SwiftUI
#if !targetEnvironment(macCatalyst)
import ActivityKit
#endif
import PankoKit

/// Shared state of the open cooking session: read and written by cook mode, the Live Activity
/// (Previous / Next buttons) and Siri shortcuts ("Next step"), so they all stay in sync.
@MainActor
@Observable
final class CookSessionCenter {
    static let shared = CookSessionCenter()

    struct Entry: Equatable {
        var recipeID: UUID
        var title: String
        var steps: [String]
        var thumbnail: Data?
    }

    enum Action { case previous, next }

    /// Open session (nil = cook mode closed).
    private(set) var sessionID: UUID?
    private(set) var entries: [Entry] = []
    /// Current recipe (index in `entries`).
    var current = 0 {
        didSet { if oldValue != current { refreshActivity() } }
    }
    /// Current step of each recipe.
    var pages: [UUID: Int] = [:] {
        didSet { if oldValue != pages { refreshActivity() } }
    }
    /// Set to `true` when finishing is requested from outside (activity or Siri); cook mode closes.
    private(set) var finishRequested = false

    #if !targetEnvironment(macCatalyst)
    @ObservationIgnored private var activity: Activity<CookingActivityAttributes>?
    #endif
    @ObservationIgnored private var pendingUpdate: Task<Void, Never>?

    var isActive: Bool { sessionID != nil }

    // MARK: - Lifecycle (cook mode)

    func begin(recipes: [Recipe], current: Int, pages: [UUID: Int]) {
        sessionID = UUID()
        finishRequested = false
        entries = recipes.map(Self.entry)
        self.pages = pages
        self.current = min(current, max(entries.count - 1, 0))
        startActivity()
    }

    /// Recipes added or removed during the session.
    func updateRecipes(_ recipes: [Recipe]) {
        guard isActive else { return }
        let updated = recipes.map(Self.entry)
        guard updated != entries else { return }
        entries = updated
        current = min(current, max(entries.count - 1, 0))
        refreshActivity()
    }

    func end() {
        sessionID = nil
        entries = []
        pendingUpdate?.cancel()
        current = 0
        pages = [:]
        #if !targetEnvironment(macCatalyst)
        let ending = activity
        activity = nil
        Task {
            await ending?.end(nil, dismissalPolicy: .immediate)
            // In case one was left over from a previous session (the app was force-quit).
            for stale in Activity<CookingActivityAttributes>.activities {
                await stale.end(nil, dismissalPolicy: .immediate)
            }
        }
        #endif
    }

    /// On app launch: removes cooking activities left by a previous session (app force-quit).
    func endStaleActivities() {
        #if !targetEnvironment(macCatalyst)
        guard !isActive else { return }
        Task {
            for stale in Activity<CookingActivityAttributes>.activities {
                await stale.end(nil, dismissalPolicy: .immediate)
            }
        }
        #endif
    }

    // MARK: - Navigation

    private var entry: Entry? { entries.indices.contains(current) ? entries[current] : nil }
    var page: Int {
        guard let entry else { return 0 }
        return min(pages[entry.recipeID] ?? 0, max(entry.steps.count - 1, 0))
    }

    /// Advances one step (or to the next recipe). Returns `false` if there are no more (and requests finishing).
    @discardableResult
    func next() -> Bool {
        guard let entry else { return false }
        if page < entry.steps.count - 1 {
            pages[entry.recipeID] = page + 1
            return true
        }
        if current < entries.count - 1 {
            current += 1
            return true
        }
        return false
    }

    @discardableResult
    func previous() -> Bool {
        guard let entry else { return false }
        if page > 0 {
            pages[entry.recipeID] = page - 1
            return true
        }
        if current > 0 {
            current -= 1
            return true
        }
        return false
    }

    func finish() {
        guard isActive else { return }
        finishRequested = true
        end()
    }

    func handleActivityAction(_ action: Action, sessionID: String) {
        guard isActive, self.sessionID?.uuidString == sessionID else {
            // Session that no longer exists (app force-quit): the activity is removed.
            #if !targetEnvironment(macCatalyst)
            Task {
                for stale in Activity<CookingActivityAttributes>.activities where stale.attributes.sessionID == sessionID {
                    await stale.end(nil, dismissalPolicy: .immediate)
                }
            }
            #endif
            return
        }
        switch action {
        case .previous: previous()
        case .next: if !next() { finish() }
        }
    }

    /// Current step text (for Siri).
    var currentStepDescription: String? {
        guard let entry, !entry.steps.isEmpty else { return nil }
        return String(localized: "Paso \(page + 1) de \(entry.steps.count). \(entry.steps[page])")
    }

    // MARK: - Live Activity

    private static func entry(_ recipe: Recipe) -> Entry {
        Entry(recipeID: recipe.id, title: recipe.title,
              steps: recipe.stepLines.filter { !IngredientParser.isSection($0) },
              thumbnail: LiveThumbnail.make(recipe.imageData, key: recipe.imageHash, maxBytes: 1000))
    }

    #if targetEnvironment(macCatalyst)
    // No Live Activities on Mac.
    private func startActivity() {}
    private func refreshActivity() {}
    #else
    private var state: CookingActivityAttributes.ContentState? {
        guard let entry else { return nil }
        let text = entry.steps.isEmpty ? String(localized: "Esta receta no tiene pasos.") : entry.steps[page]
        return CookingActivityAttributes.ContentState(
            recipeTitle: entry.title, recipeIndex: current, recipeCount: entries.count,
            stepIndex: page, stepCount: max(entry.steps.count, 1),
            stepText: text.count > 280 ? String(text.prefix(277)) + "…" : text,
            thumbnail: entry.thumbnail)
    }

    private func startActivity() {
        guard UserDefaults.standard.bool(forKey: Prefs.cookLiveActivity),
              ActivityAuthorizationInfo().areActivitiesEnabled,
              let sessionID, let state else { return }
        let attributes = CookingActivityAttributes(sessionID: sessionID.uuidString, accentHex: TimerCenter.accentHex)
        do {
            activity = try Activity.request(attributes: attributes, content: ActivityContent(state: state, staleDate: nil, relevanceScore: 20),
                                            pushType: nil)
        } catch {
            var slim = state
            slim.thumbnail = nil
            activity = try? Activity.request(attributes: attributes, content: ActivityContent(state: slim, staleDate: nil, relevanceScore: 20),
                                             pushType: nil)
        }
    }

    private func refreshActivity() {
        guard let activity, let state else { return }
        pendingUpdate?.cancel()
        pendingUpdate = Task {
            await activity.update(ActivityContent(state: state, staleDate: nil, relevanceScore: 20))
        }
    }
    #endif
}
