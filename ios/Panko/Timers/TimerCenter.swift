import Foundation
import SwiftUI
#if !targetEnvironment(macCatalyst)
import ActivityKit
#endif
import UserNotifications
#if canImport(AlarmKit) && !targetEnvironment(macCatalyst)
import AlarmKit
#endif
import PankoKit

/// A kitchen timer. Stored in `UserDefaults` to survive app restarts
/// (the Live Activity buttons can wake the app in the background).
struct PankoTimer: Codable, Identifiable, Hashable {
    enum State: String, Codable { case running, paused, finished }
    /// `alarm`: system timer (AlarmKit, iOS 26+). `activity`: our own Live Activity + notification.
    enum Backend: String, Codable { case pending, alarm, activity }

    var id = UUID()
    var recipeID: UUID?
    var recipeTitle: String?
    /// Step (1…) if it was created from a specific step.
    var step: Int?
    /// Duration of the current interval (the ring refills when adding time).
    var duration: TimeInterval
    var startDate: Date
    var endDate: Date
    var pausedRemaining: TimeInterval?
    var state: State = .running
    var backend: Backend = .pending
    var alarmID: UUID?
    var activityID: String?
    /// Tiny thumbnail for the Live Activity (see `LiveThumbnail`).
    var thumbnail: Data?
    var createdAt = Date()
    /// Duration requested at creation (doesn't change with +1/+5/Edit): used to avoid duplicating a step's timer.
    var requestedSeconds: Int?

    /// "Step 3 · Omelette", "Omelette" or "Timer".
    var label: String {
        switch (step, recipeTitle) {
        case let (step?, title?): String(localized: "Paso \(step) · \(title)")
        case let (step?, nil): String(localized: "Paso \(step)")
        case let (nil, title?): title
        case (nil, nil): String(localized: "Temporizador")
        }
    }

    var headerTitle: String { recipeTitle ?? String(localized: "Temporizador") }
    var contextLabel: String { step.map { String(localized: "Paso \($0)") } ?? String(localized: "Temporizador") }

    func remaining(at date: Date = Date()) -> TimeInterval {
        switch state {
        case .running: max(0, endDate.timeIntervalSince(date))
        case .paused: pausedRemaining ?? 0
        case .finished: 0
        }
    }

    /// Remaining fraction (1 = just started, 0 = finished).
    func fraction(at date: Date = Date()) -> Double {
        guard duration > 0 else { return 0 }
        return min(1, max(0, remaining(at: date) / duration))
    }

    func info(accentHex: UInt32) -> PankoTimerInfo {
        PankoTimerInfo(timerID: id.uuidString, title: headerTitle, context: contextLabel, accentHex: accentHex, thumbnail: thumbnail)
    }
}

/// Timer engine. On iOS 26+ it uses AlarmKit (they ring even with the app closed and the system shows
/// its Live Activity with our design); on iOS 17–25, or if AlarmKit isn't authorized, our own Live Activity
/// (`TimerActivityAttributes`) plus a local notification scheduled for the end.
@MainActor
@Observable
final class TimerCenter {
    static let shared = TimerCenter()

    /// Newest first.
    private(set) var timers: [PankoTimer] = []
    /// Timer the floating stack should expand and highlight (e.g. when tapping a step's duration again).
    var revealedID: UUID?

    @ObservationIgnored private var ticker: Task<Void, Never>?
    @ObservationIgnored private var alarmObserver: Task<Void, Never>?
    /// Timers with an AlarmKit operation in progress (not reconciled meanwhile).
    @ObservationIgnored private var busy = Set<UUID>()
    #if targetEnvironment(macCatalyst)
    @ObservationIgnored private var lastBadge: Int?
    #endif
    private static let storageKey = "timers.v1"

    private init() {
        load()
        observeAlarms()
        ensureTicker()
        Task { await reconcileActivities() }
        Task { await TimerNotifications.removeOrphans(keeping: Set(timers.map(\.id))) }
    }

    func timer(_ id: UUID) -> PankoTimer? { timers.first { $0.id == id } }

    // MARK: - Backend selection

    /// AlarmKit on iOS 26+, except `-timerFallback` (DEBUG) to test the iOS 17–25 path.
    var prefersAlarmKit: Bool {
        #if DEBUG
        if LaunchArgs.has("-timerFallback") { return false }
        #endif
        #if targetEnvironment(macCatalyst)
        return false
        #else
        // Settings → Notifications → "Notify when a timer ends" off: no system alarm, the timer only shows in the app.
        guard UserDefaults.standard.bool(forKey: Prefs.timerAlerts) else { return false }
        if #available(iOS 26.0, *) { return true }
        return false
        #endif
    }

    var usesAlarmKitDescription: String { prefersAlarmKit ? "AlarmKit" : "Live Activity" }

    // MARK: - Create

    /// Starts a timer. Returns its id right away; the system timer is scheduled afterwards.
    @discardableResult
    func start(seconds: Int, recipe: Recipe?, step: Int? = nil) -> UUID {
        start(seconds: seconds, recipeID: recipe?.id, title: recipe?.title, step: step,
              thumbnail: LiveThumbnail.make(recipe?.imageData, key: recipe?.imageHash))
    }

    /// Step duration (chip): if an identical unfinished one already exists (same recipe, step and duration), it doesn't create another
    /// but expands and highlights it in the stack. Returns `true` if it created a new one.
    @discardableResult
    func startOrReveal(seconds: Int, recipe: Recipe?, step: Int?) -> Bool {
        if let existing = timers.first(where: {
            $0.state != .finished && $0.recipeID == recipe?.id && $0.step == step
                && ($0.requestedSeconds ?? Int($0.duration.rounded())) == max(1, seconds)
        }) {
            revealedID = existing.id
            return false
        }
        start(seconds: seconds, recipe: recipe, step: step)
        return true
    }

    @discardableResult
    func start(seconds: Int, recipeID: UUID?, title: String?, step: Int?, thumbnail: Data?) -> UUID {
        let now = Date()
        let duration = TimeInterval(max(1, seconds))
        let timer = PankoTimer(recipeID: recipeID, recipeTitle: title?.isEmpty == true ? nil : title, step: step,
                               duration: duration, startDate: now, endDate: now.addingTimeInterval(duration),
                               thumbnail: thumbnail, requestedSeconds: max(1, seconds))
        timers.insert(timer, at: 0)
        save()
        ensureTicker()
        Task { await attachBackend(timer.id) }
        return timer.id
    }

    private func attachBackend(_ id: UUID) async {
        guard let timer = timer(id) else { return }
        #if canImport(AlarmKit) && !targetEnvironment(macCatalyst)
        if prefersAlarmKit, #available(iOS 26.0, *) {
            busy.insert(id)
            defer { busy.remove(id) }
            if await AlarmTimerBackend.authorize(),
               let alarmID = await AlarmTimerBackend.scheduleLogging(seconds: timer.remaining(), info: timer.info(accentHex: Self.accentHex)) {
                guard self.timer(id) != nil else {
                    // It was cancelled while being scheduled.
                    AlarmTimerBackend.cancel(alarmID)
                    return
                }
                mutate(id) { $0.backend = .alarm; $0.alarmID = alarmID }
                return
            }
        }
        #endif
        if UserDefaults.standard.bool(forKey: Prefs.timerAlerts) { await TimerNotifications.authorize() }
        guard let current = self.timer(id) else { return }
        let activityID = TimerActivityBackend.start(current, info: current.info(accentHex: Self.accentHex))
        mutate(id) { $0.backend = .activity; $0.activityID = activityID }
        if let updated = self.timer(id) { TimerNotifications.schedule(updated) }
    }

    // MARK: - Change

    /// +N minutes. A finished timer restarts with N minutes.
    func add(minutes: Int, to id: UUID) async {
        guard let timer = timer(id) else { return }
        let extra = TimeInterval(minutes * 60)
        switch timer.state {
        case .finished: await reschedule(id, remaining: extra, paused: false)
        case .running: await reschedule(id, remaining: timer.remaining() + extra, paused: false)
        case .paused: await reschedule(id, remaining: (timer.pausedRemaining ?? 0) + extra, paused: true)
        }
    }

    /// "Edit": sets the remaining time.
    func setRemaining(_ seconds: Int, for id: UUID) async {
        guard let timer = timer(id), seconds > 0 else { return }
        await reschedule(id, remaining: TimeInterval(seconds), paused: timer.state == .paused)
    }

    func togglePause(_ id: UUID) async {
        guard let timer = timer(id) else { return }
        switch timer.state {
        case .running: pause(id)
        case .paused: resume(id)
        case .finished: break
        }
    }

    func pause(_ id: UUID) {
        guard let timer = timer(id), timer.state == .running else { return }
        let remaining = timer.remaining()
        mutate(id) { $0.state = .paused; $0.pausedRemaining = remaining }
        switch timer.backend {
        case .alarm:
            #if canImport(AlarmKit) && !targetEnvironment(macCatalyst)
            if #available(iOS 26.0, *), let alarmID = timer.alarmID { AlarmTimerBackend.pause(alarmID) }
            #endif
        case .activity, .pending:
            TimerNotifications.cancel(id)
            if let updated = self.timer(id) { Task { await TimerActivityBackend.update(updated) } }
        }
    }

    func resume(_ id: UUID) {
        guard let timer = timer(id), timer.state == .paused else { return }
        let remaining = timer.pausedRemaining ?? 0
        let now = Date()
        mutate(id) {
            $0.state = .running
            $0.pausedRemaining = nil
            $0.endDate = now.addingTimeInterval(remaining)
            $0.startDate = $0.endDate.addingTimeInterval(-$0.duration)
        }
        ensureTicker()
        switch timer.backend {
        case .alarm:
            #if canImport(AlarmKit) && !targetEnvironment(macCatalyst)
            if #available(iOS 26.0, *), let alarmID = timer.alarmID { AlarmTimerBackend.resume(alarmID) }
            #endif
        case .activity, .pending:
            if let updated = self.timer(id) {
                TimerNotifications.schedule(updated)
                Task { await TimerActivityBackend.update(updated) }
            }
        }
    }

    /// Reschedules with a new remaining time (the ring is full again).
    private func reschedule(_ id: UUID, remaining: TimeInterval, paused: Bool) async {
        guard let old = timer(id) else { return }
        let now = Date()
        mutate(id) {
            $0.duration = remaining
            $0.startDate = now
            $0.endDate = now.addingTimeInterval(remaining)
            $0.state = paused ? .paused : .running
            $0.pausedRemaining = paused ? remaining : nil
        }
        ensureTicker()
        switch old.backend {
        case .alarm:
            #if canImport(AlarmKit) && !targetEnvironment(macCatalyst)
            if #available(iOS 26.0, *), let current = timer(id) {
                busy.insert(id)
                defer { busy.remove(id) }
                // The new one first and then the old one is cancelled: this way reconciliation never sees the gap.
                if let newID = try? await AlarmTimerBackend.schedule(seconds: remaining, info: current.info(accentHex: Self.accentHex)) {
                    guard let latest = timer(id) else {
                        // Removed while the new alarm was being scheduled: it must not ring.
                        AlarmTimerBackend.cancel(newID)
                        if let oldID = old.alarmID { AlarmTimerBackend.cancel(oldID) }
                        return
                    }
                    // Cancel whatever alarm the timer had right before (another change may have replaced `old`'s).
                    let replaced = latest.alarmID
                    mutate(id) { $0.alarmID = newID }
                    if paused { AlarmTimerBackend.pause(newID) }
                    if let replaced, replaced != newID { AlarmTimerBackend.cancel(replaced) }
                }
                if let oldID = old.alarmID, oldID != timer(id)?.alarmID { AlarmTimerBackend.cancel(oldID) }
            }
            #endif
        case .activity, .pending:
            TimerNotifications.cancel(id)
            if let current = timer(id) {
                if !paused { TimerNotifications.schedule(current) }
                if current.activityID == nil || !TimerActivityBackend.exists(current) {
                    let activityID = TimerActivityBackend.start(current, info: current.info(accentHex: Self.accentHex))
                    mutate(id) { $0.activityID = activityID }
                } else {
                    await TimerActivityBackend.update(current)
                }
            }
        }
    }

    /// Cancels (or dismisses, if already finished) a timer.
    func remove(_ id: UUID) {
        guard let timer = timer(id) else { return }
        timers.removeAll { $0.id == id }
        save()
        #if canImport(AlarmKit) && !targetEnvironment(macCatalyst)
        if #available(iOS 26.0, *), let alarmID = timer.alarmID { AlarmTimerBackend.cancel(alarmID) }
        #endif
        TimerNotifications.cancel(id)
        Task { await TimerActivityBackend.end(timer) }
    }

    func removeAll() {
        for timer in timers { remove(timer.id) }
    }

    // MARK: - Timer completion

    private func ensureTicker() {
        guard ticker == nil, timers.contains(where: { $0.state == .running }) else { return }
        ticker = Task { [weak self] in
            while !Task.isCancelled {
                try? await Task.sleep(for: .milliseconds(500))
                guard let self else { return }
                self.checkFinished()
                if !self.timers.contains(where: { $0.state == .running }) {
                    self.ticker = nil
                    return
                }
            }
        }
    }

    private func checkFinished() {
        let now = Date()
        for timer in timers where timer.state == .running && timer.endDate <= now {
            markFinished(timer.id)
        }
    }

    private func markFinished(_ id: UUID) {
        guard let timer = timer(id), timer.state != .finished else { return }
        mutate(id) { $0.state = .finished; $0.pausedRemaining = nil }
        if timer.backend != .alarm, let updated = self.timer(id) {
            Task { await TimerActivityBackend.update(updated) }
        }
    }

    /// AlarmKit: syncs with changes made outside the app (alert stopped, etc.).
    private func observeAlarms() {
        #if canImport(AlarmKit) && !targetEnvironment(macCatalyst)
        guard #available(iOS 26.0, *), prefersAlarmKit else { return }
        alarmObserver = Task { [weak self] in
            // Sweep at launch too (orphans from before this fix ring even if nothing changes).
            if let current = try? AlarmManager.shared.alarms { self?.reconcile(alarms: current) }
            for await alarms in AlarmManager.shared.alarmUpdates {
                self?.reconcile(alarms: alarms)
            }
        }
        #endif
    }

    #if canImport(AlarmKit) && !targetEnvironment(macCatalyst)
    @available(iOS 26.0, *)
    private func reconcile(alarms: [Alarm]) {
        let byID = Dictionary(alarms.map { ($0.id, $0) }, uniquingKeysWith: { a, _ in a })
        let now = Date()
        // Alarms no timer refers to (left behind by quick successive edits, a removal mid-reschedule or an older
        // version) would ring for a timer the app doesn't show: cancel them. Panko only schedules timer alarms.
        // Skipped while a schedule is in flight, since its alarm isn't attached to its timer yet.
        if busy.isEmpty {
            let known = Set(timers.compactMap(\.alarmID))
            for alarm in alarms where !known.contains(alarm.id) {
                AlarmTimerBackend.cancel(alarm.id)
            }
        }
        for timer in timers where timer.backend == .alarm && !busy.contains(timer.id) {
            guard let alarmID = timer.alarmID else { continue }
            if let alarm = byID[alarmID] {
                if alarm.state == .alerting { markFinished(timer.id) }
            } else if timer.state == .running && timer.endDate > now.addingTimeInterval(1) {
                // Cancelled from outside the app.
                timers.removeAll { $0.id == timer.id }
                save()
            } else if timer.state == .running {
                markFinished(timer.id)
            }
        }
    }
    #endif

    /// Ends our own Live Activities that no longer correspond to any timer.
    private func reconcileActivities() async {
        #if !targetEnvironment(macCatalyst)
        let known = Set(timers.map { $0.id.uuidString })
        for activity in Activity<TimerActivityAttributes>.activities where !known.contains(activity.attributes.info.timerID) {
            await activity.end(nil, dismissalPolicy: .immediate)
        }
        #endif
    }

    // MARK: - Persistence

    private func mutate(_ id: UUID, _ body: (inout PankoTimer) -> Void) {
        guard let index = timers.firstIndex(where: { $0.id == id }) else { return }
        body(&timers[index])
        save()
    }

    private func load() {
        #if targetEnvironment(macCatalyst)
        defer { updateDockBadge() }
        #endif
        guard let data = UserDefaults.standard.data(forKey: Self.storageKey),
              let saved = try? JSONDecoder().decode([PankoTimer].self, from: data) else { return }
        timers = saved
        checkFinished()
    }

    private func save() {
        if let data = try? JSONEncoder().encode(timers) {
            UserDefaults.standard.set(data, forKey: Self.storageKey)
        }
        #if targetEnvironment(macCatalyst)
        updateDockBadge()
        #endif
    }

    #if targetEnvironment(macCatalyst)
    /// Mac has no Live Activity: the Dock icon's badge counts the running timers (0 clears it). Needs the badge
    /// permission, asked with the timer alerts; without it the call is a no-op.
    private func updateDockBadge() {
        let running = timers.filter { $0.state == .running }.count
        guard running != lastBadge else { return }
        lastBadge = running
        UNUserNotificationCenter.current().setBadgeCount(running)
    }
    #endif

    /// Current accent in its dark variant (the one activities use), as 0xRRGGBB.
    static var accentHex: UInt32 {
        let color = AppAccent.current.uiColor.resolvedColor(with: UITraitCollection(userInterfaceStyle: .dark))
        var r: CGFloat = 0, g: CGFloat = 0, b: CGFloat = 0, a: CGFloat = 0
        color.getRed(&r, green: &g, blue: &b, alpha: &a)
        func byte(_ v: CGFloat) -> UInt32 { UInt32(max(0, min(255, (v * 255).rounded()))) }
        return byte(r) << 16 | byte(g) << 8 | byte(b)
    }
}

// MARK: - AlarmKit (iOS 26+)

#if canImport(AlarmKit) && !targetEnvironment(macCatalyst)
@available(iOS 26.0, *)
@MainActor
enum AlarmTimerBackend {
    static func authorize() async -> Bool {
        switch AlarmManager.shared.authorizationState {
        case .authorized: return true
        case .denied: return false
        case .notDetermined:
            do {
                return try await AlarmManager.shared.requestAuthorization() == .authorized
            } catch {
                NSLog("[Timers] AlarmKit not authorized: \(error)")
                return false
            }
        @unknown default: return false
        }
    }

    static func schedule(seconds: TimeInterval, info: PankoTimerInfo) async throws -> UUID {
        let accent = Color(pankoHex: info.accentHex)
        let plusOne = AlarmButton(text: "+1 min", textColor: accent, systemImageName: "plus")
        let alert: AlarmPresentation.Alert
        if #available(iOS 26.1, *) {
            alert = AlarmPresentation.Alert(title: "\(info.title): ¡listo!", secondaryButton: plusOne, secondaryButtonBehavior: .custom)
        } else {
            alert = AlarmPresentation.Alert(title: "\(info.title): ¡listo!",
                                            stopButton: AlarmButton(text: "Detener", textColor: .white, systemImageName: "stop.fill"),
                                            secondaryButton: plusOne, secondaryButtonBehavior: .custom)
        }
        let presentation = AlarmPresentation(
            alert: alert,
            // Recipe title (user data) or an already-translated "Timer": no catalog key.
            countdown: AlarmPresentation.Countdown(title: LocalizedStringResource(stringLiteral: info.title),
                                                   pauseButton: AlarmButton(text: "Pausar", textColor: accent, systemImageName: "pause.fill")),
            paused: AlarmPresentation.Paused(title: "En pausa",
                                             resumeButton: AlarmButton(text: "Reanudar", textColor: accent, systemImageName: "play.fill"))
        )
        let attributes = AlarmAttributes(presentation: presentation, metadata: PankoTimerMetadata(info: info), tintColor: accent)
        let id = UUID()
        let configuration = AlarmManager.AlarmConfiguration<PankoTimerMetadata>.timer(
            duration: max(1, seconds),
            attributes: attributes,
            stopIntent: TimerStopIntent(timerID: info.timerID),
            secondaryIntent: TimerAdjustIntent(timerID: info.timerID, minutes: 1)
        )
        _ = try await AlarmManager.shared.schedule(id: id, configuration: configuration)
        return id
    }

    static func scheduleLogging(seconds: TimeInterval, info: PankoTimerInfo) async -> UUID? {
        do {
            return try await schedule(seconds: seconds, info: info)
        } catch {
            NSLog("[Timers] AlarmKit could not schedule the timer: \(error)")
            return nil
        }
    }

    static func pause(_ id: UUID) { try? AlarmManager.shared.pause(id: id) }
    static func resume(_ id: UUID) { try? AlarmManager.shared.resume(id: id) }

    static func cancel(_ id: UUID) {
        try? AlarmManager.shared.stop(id: id)
        try? AlarmManager.shared.cancel(id: id)
    }
}
#endif

// MARK: - Our own Live Activity (iOS 17–25)

#if targetEnvironment(macCatalyst)
/// No Live Activities on Mac: timers rely on the in-app UI and the local notification.
@MainActor
enum TimerActivityBackend {
    static func start(_ t: PankoTimer, info: PankoTimerInfo) -> String? { nil }
    static func exists(_ t: PankoTimer) -> Bool { false }
    static func update(_ t: PankoTimer) async {}
    static func end(_ t: PankoTimer) async {}
}
#else
@MainActor
enum TimerActivityBackend {
    static func state(_ t: PankoTimer) -> TimerActivityAttributes.ContentState {
        TimerActivityAttributes.ContentState(startDate: t.startDate, endDate: t.endDate,
                                             pausedRemaining: t.state == .paused ? t.pausedRemaining : nil,
                                             isFinished: t.state == .finished)
    }

    static func content(_ t: PankoTimer) -> ActivityContent<TimerActivityAttributes.ContentState> {
        // `staleDate` = end: if the app isn't running when it ends, the view switches to "finished" once stale.
        ActivityContent(state: state(t), staleDate: t.state == .running ? t.endDate : nil,
                        relevanceScore: t.state == .finished ? 100 : 50)
    }

    static func start(_ t: PankoTimer, info: PankoTimerInfo) -> String? {
        guard ActivityAuthorizationInfo().areActivitiesEnabled else { return nil }
        do {
            return try Activity.request(attributes: TimerActivityAttributes(info: info), content: content(t), pushType: nil).id
        } catch {
            // In case the thumbnail exceeds the size limit: without it.
            var slim = info
            slim.thumbnail = nil
            return try? Activity.request(attributes: TimerActivityAttributes(info: slim), content: content(t), pushType: nil).id
        }
    }

    private static func activity(_ t: PankoTimer) -> Activity<TimerActivityAttributes>? {
        Activity<TimerActivityAttributes>.activities.first { $0.attributes.info.timerID == t.id.uuidString }
    }

    static func exists(_ t: PankoTimer) -> Bool { activity(t) != nil }

    static func update(_ t: PankoTimer) async {
        await activity(t)?.update(content(t))
    }

    static func end(_ t: PankoTimer) async {
        await activity(t)?.end(nil, dismissalPolicy: .immediate)
    }
}
#endif

/// Local notification at the end (only on our own Live Activity path; AlarmKit rings on its own).
enum TimerNotifications {
    static func identifier(_ id: UUID) -> String { "timer-\(id.uuidString)" }

    static func authorize() async {
        _ = try? await UNUserNotificationCenter.current().requestAuthorization(options: [.alert, .sound, .badge])
    }

    @MainActor
    static func schedule(_ t: PankoTimer) {
        guard t.state == .running, UserDefaults.standard.bool(forKey: Prefs.timerAlerts) else { return }
        let interval = t.endDate.timeIntervalSinceNow
        guard interval > 0.5 else { return }
        let content = UNMutableNotificationContent()
        content.title = t.headerTitle
        content.body = String(localized: "\(t.contextLabel) · \(TimerDetector.label(seconds: Int(t.duration.rounded()))) — ¡listo!",
                              comment: "Notificación de fin de temporizador: paso o «Temporizador» · duración")
        content.sound = .default
        content.interruptionLevel = .timeSensitive
        content.threadIdentifier = "timers"
        let trigger = UNTimeIntervalNotificationTrigger(timeInterval: interval, repeats: false)
        UNUserNotificationCenter.current().add(UNNotificationRequest(identifier: identifier(t.id), content: content, trigger: trigger))
    }

    /// Pending timer notifications whose timer no longer exists (so they'd fire for nothing the app shows).
    static func removeOrphans(keeping ids: Set<UUID>) async {
        let center = UNUserNotificationCenter.current()
        let known = Set(ids.map(identifier))
        let stale = await center.pendingNotificationRequests()
            .map(\.identifier)
            .filter { $0.hasPrefix("timer-") && !known.contains($0) }
        if !stale.isEmpty { center.removePendingNotificationRequests(withIdentifiers: stale) }
    }

    static func cancel(_ id: UUID) {
        let center = UNUserNotificationCenter.current()
        center.removePendingNotificationRequests(withIdentifiers: [identifier(id)])
        center.removeDeliveredNotifications(withIdentifiers: [identifier(id)])
    }
}

/// Without a delegate, iOS doesn't show notifications with the app in the foreground: a timer that ends
/// while you cook (the normal case) wouldn't ring. With this the alert is shown and rings inside the app too.
final class TimerNotificationPresenter: NSObject, UNUserNotificationCenterDelegate {
    static let shared = TimerNotificationPresenter()

    func userNotificationCenter(_ center: UNUserNotificationCenter, willPresent notification: UNNotification,
                                withCompletionHandler completionHandler: @escaping (UNNotificationPresentationOptions) -> Void) {
        completionHandler([.banner, .list, .sound])
    }
}
