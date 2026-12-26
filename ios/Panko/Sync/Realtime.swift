import Foundation
import BackgroundTasks
import WidgetKit
import PankoKit

/// SSE event stream while the app is in the foreground with a session (AR §7.1). With the app closed, sync happens
/// on silent push (`RemotePush`, paid-team builds only) and via `BGAppRefreshTask` (`BackgroundSync`) as fallback.
@MainActor
@Observable
final class RealtimeClient {
    static let shared = RealtimeClient()

    private(set) var connected = false
    private var task: Task<Void, Never>?
    /// Listeners for `import` events (open import screens).
    private var importListeners: [UUID: (JSONValue) -> Void] = [:]

    func start() {
        guard task == nil, AccountStore.shared.isSignedIn else { return }
        task = Task { await run() }
    }

    func stop() {
        task?.cancel()
        task = nil
        connected = false
    }

    func addImportListener(_ body: @escaping (JSONValue) -> Void) -> UUID {
        let id = UUID()
        importListeners[id] = body
        return id
    }

    func removeImportListener(_ id: UUID) { importListeners.removeValue(forKey: id) }

    private func run() async {
        var backoff: Double = 1
        while !Task.isCancelled {
            guard let api = AccountStore.shared.api, AccountStore.shared.isSignedIn else { break }
            let started = Date()
            do {
                NSLog("[Realtime] Connecting")
                for try await event in api.events() {
                    if !connected { NSLog("[Realtime] Connected") }
                    connected = true
                    handle(event)
                    if Date().timeIntervalSince(started) > 60 { backoff = 1 }
                }
            } catch let e as PankoAPIError where e.status == 401 {
                AccountStore.shared.handle(e)
                break
            } catch {
                if Task.isCancelled { break }
                NSLog("[Realtime] Disconnected: \(error.localizedDescription)")
            }
            connected = false
            if Task.isCancelled { break }
            if Date().timeIntervalSince(started) > 60 { backoff = 1 }
            // Exponential backoff 1 s → 60 s with ±20% jitter.
            let wait = backoff * Double.random(in: 0.8...1.2)
            try? await Task.sleep(for: .seconds(wait))
            backoff = min(60, backoff * 2)
        }
        connected = false
        task = nil
    }

    private func handle(_ event: ServerEvent) {
        let sync = SyncEngine.shared
        NSLog("[Realtime] \(event.event) \(event.data.canon.prefix(200))")
        switch event.event {
        case "hello":
            for s in event.data["spaces"]?.array ?? [] {
                if let id = s["spaceId"]?.string { sync.remoteAdvanced(spaceID: id, seq: s["seq"]?.int ?? 0, epoch: s["epoch"]?.string) }
            }
            Task { await AccountStore.shared.refreshCapabilitiesIfStale() }
        case "space":
            if let id = event.data["spaceId"]?.string {
                sync.remoteAdvanced(spaceID: id, seq: event.data["seq"]?.int ?? 0, epoch: event.data["epoch"]?.string)
            }
        case "spaces":
            Task {
                await AccountStore.shared.refreshSpaces(force: true)
                sync.scheduleSync(delay: 0.3)
            }
        case "capabilities":
            Task { await AccountStore.shared.refreshCapabilities() }
        case "me":
            Task {
                await AccountStore.shared.refreshMe()
                CutoutService.shared.prefsChanged()
            }
        case "import":
            for l in importListeners.values { l(event.data) }
        case "revoked":
            AccountStore.shared.handleRevoked()
        default:
            break
        }
    }
}

/// Background sync (AR §7.2): `BGAppRefreshTask`, rescheduled on each run. The fallback when there's no push.
enum BackgroundSync {
    /// `<bundle id>.refresh`, also listed in Info.plist (`BGTaskSchedulerPermittedIdentifiers`).
    static let identifier = (Bundle.main.bundleIdentifier ?? "panko") + ".refresh"

    static func schedule() {
        let request = BGAppRefreshTaskRequest(identifier: identifier)
        request.earliestBeginDate = Date(timeIntervalSinceNow: 30 * 60)
        do { try BGTaskScheduler.shared.submit(request) } catch {
            NSLog("[Sync] Could not schedule the background task: \(error.localizedDescription)")
        }
    }

    /// Task body: `syncAll()` with a time limit and widget reload.
    @MainActor
    static func run() async {
        schedule()
        // Reminders lists linked to a space (opt-in) are mirrored first, so this sync uploads their changes.
        _ = await RemindersMirror.shared.run()
        guard AccountStore.shared.isSignedIn else { return }
        NSLog("[Sync] Background task")
        await syncWithinBudget()
    }

    /// `syncAll()` cut off after 25 s (background tasks and silent pushes get ~30 s), then widget reload.
    @MainActor
    static func syncWithinBudget() async {
        let work = Task { await SyncEngine.shared.syncAll() }
        let timeout = Task {
            try? await Task.sleep(for: .seconds(25))
            work.cancel()
        }
        await work.value
        timeout.cancel()
        UserDefaults.standard.set(Date(), forKey: "sync2.lastBackgroundAt")
        WidgetCenter.shared.reloadAllTimelines()
    }
}
