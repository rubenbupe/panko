import SwiftUI
import SwiftData
import UserNotifications

@main
struct PankoApp: App {
    let container: ModelContainer
    @Environment(\.scenePhase) private var scenePhase
    @AppStorage(AppAccent.storageKey) private var accent: AppAccent = .fallback
    @AppStorage(Prefs.appTheme) private var theme: AppTheme = .system
    #if targetEnvironment(macCatalyst)
    @UIApplicationDelegateAdaptor(MacAppDelegate.self) private var appDelegate
    #else
    @UIApplicationDelegateAdaptor(PankoAppDelegate.self) private var appDelegate
    #endif

    init() {
        #if DEBUG
        HangWatchdog.startIfRequested()
        #endif
        Prefs.registerDefaults()
        AppAccent.migrateStoredValues()
        UNUserNotificationCenter.current().delegate = TimerNotificationPresenter.shared
        #if DEBUG
        if let raw = LaunchArgs.value("-accent"), let accent = AppAccent(rawValue: raw) ?? AppAccent.legacy[raw] {
            UserDefaults.standard.set(accent.rawValue, forKey: AppAccent.storageKey)
        }
        #endif
        // Unit tests (PankoTests) run inside the app: in-memory store, no sync, never the user's data.
        if LaunchArgs.isUnitTesting {
            container = PankoStore.inMemory()
            return
        }
        container = Self.trace("store") { PankoStore.container }
        guard StoreRecovery.message == nil else { return }
        if LaunchArgs.has("-seedSampleData") {
            SampleData.seedIfEmpty(container.mainContext)
        }
        Self.trace("attach") { SyncEngine.shared.attach(container) }
        CutoutService.shared.attach(container)
        Self.trace("cleanup") { OneTimeCleanup.run(container.mainContext) }
        #if DEBUG
        // -loginEmail <email> -loginPassword <password> [-serverURL <url>]: signs in on launch (tests).
        if let email = LaunchArgs.value("-loginEmail"), let password = LaunchArgs.value("-loginPassword"),
           !AccountStore.shared.isSignedIn {
            Task { @MainActor in
                do { try await AccountStore.shared.login(email: email, password: password) } catch {
                    NSLog("[Account] Test login failed: \(error.localizedDescription)")
                }
            }
        }
        // -cutoutDeviceTest: runs the on-device cutout on every cover and logs the verdicts (writes nothing).
        if LaunchArgs.has("-cutoutDeviceTest") {
            let recipes = (try? container.mainContext.fetch(FetchDescriptor<Recipe>())) ?? []
            let covers = recipes.compactMap { r in r.imageData.map { (r.title, $0) } }
            Task.detached {
                for (title, data) in covers {
                    switch CutoutImaging.deviceCutout(data) {
                    case .ready(let png, let tint): NSLog("[CutoutTest] \(title): ready \(png.count) bytes \(tint)")
                    case .rejected(let v): NSLog("[CutoutTest] \(title): rejected \(v.rawValue)")
                    case .unavailable: NSLog("[CutoutTest] \(title): unavailable")
                    case .failed: NSLog("[CutoutTest] \(title): failed")
                    }
                }
            }
        }
        // -openURL <url>: opens a link as if it came from outside (without the system dialog).
        if let raw = LaunchArgs.value("-openURL"), let url = URL(string: raw) {
            Task { @MainActor in
                try? await Task.sleep(for: .seconds(1.5))
                AppRouter.shared.open(url: url)
            }
        }
        // -aiImportTest <page|image|pdf|video>:<url or path>: headless AI import; leaves the draft in the log.
        if let spec = LaunchArgs.value("-aiImportTest"), let colon = spec.firstIndex(of: ":") {
            let kind = String(spec[..<colon]), arg = String(spec[spec.index(after: colon)...])
            Task { @MainActor in
                try? await Task.sleep(for: .seconds(3))
                do {
                    let d = try await AIImport.run(folder: nil, progress: { NSLog("[AI] Progress: \($0)") }) { api in
                        switch kind {
                        case "page": return try await AIImport.pageInput(url: arg, api: api)
                        case "image": return try await AIImport.imageInput([UIImage(contentsOfFile: arg)].compactMap { $0 }, api: api)
                        case "pdf": return try await AIImport.pdfInput(try Data(contentsOf: URL(fileURLWithPath: arg)), filename: "receta.pdf", api: api)
                        default:
                            var c = VideoCaptureResult(platform: .tiktok, pageURL: URL(string: arg)!)
                            c.caption = "Receta rápida: 2 huevos, 200 g de harina, 250 ml de leche. Mezclar y cocinar 3 minutos por lado."
                            c.duration = 42
                            if let audio = LaunchArgs.value("-aiTestAudio") { c.audioFile = URL(fileURLWithPath: audio) }
                            c.frames = [UIImage(systemName: "fork.knife")!.withTintColor(.orange)]
                            return try await AIImport.videoInput(c, api: api)
                        }
                    }
                    NSLog("[AI] Draft: \"\(d.title)\" ingredients=\(d.ingredientsText.split(separator: "\n").count) steps=\(d.stepsText.split(separator: "\n").count) photo=\(d.imageData?.count ?? -1) extra=\(d.extraImageHashes.count) fuente=\(d.sourceURL) raciones=\(d.servings)")
                } catch { NSLog("[AI] Error: \(error.localizedDescription)") }
            }
        }
        // -remindersMirrorTest: end-to-end check of the Reminders mirror with its own list and items (logs only).
        if LaunchArgs.has("-remindersMirrorTest") {
            Task { @MainActor in
                try? await Task.sleep(for: .seconds(6))
                await RemindersMirror.selfTest()
            }
        }
        // -logoutTest keep|delete: signs out on launch (headless tests).
        if let mode = LaunchArgs.value("-logoutTest") {
            Task { @MainActor in
                try? await Task.sleep(for: .seconds(4))
                await AccountStore.shared.logout(keepCopy: mode == "keep")
                NSLog("[Account] Signed out (\(mode))")
            }
        }
        // -acceptInvite <token>: accepts an invitation on launch (headless tests).
        if let token = LaunchArgs.value("-acceptInvite") {
            Task { @MainActor in
                do {
                    let space = try await AccountStore.shared.acceptInvite(token)
                    NSLog("[Account] Invitation accepted: \(space?.name ?? "?")")
                } catch { NSLog("[Account] Invitation failed: \(error.localizedDescription)") }
            }
        }
        #endif
        // attach already applied visibility. The active scene starts realtime and sync
        // after widget toggles, and background launches have their own sync handlers.
        if AppSection.launch == .recipes, UIDevice.current.userInterfaceIdiom == .phone,
           UIApplication.shared.applicationState != .background {
            RecipeLibrary.shared(container.mainContext).prepareForLaunch()
        }
        Self.trace("spotlight") { SpotlightIndexer.shared.start(container: container) }
        Self.trace("widgets") { WidgetSnapshotWriter.shared.start(container: container) }
        // The system then asks for the suggested recipes (`RecipeQuery`): not while the first screen loads.
        Task { @MainActor in
            try? await Task.sleep(for: .seconds(5))
            PankoShortcuts.updateAppShortcutParameters()
        }
    }

    /// DEBUG launch timings (`-hangWatch`); a plain call otherwise.
    private static func trace<T>(_ name: String, _ body: () throws -> T) rethrows -> T {
        #if DEBUG
        return try LaunchTrace.measure(name, body)
        #else
        return try body()
        #endif
    }

    var body: some Scene {
        WindowGroup {
            RootView()
                .background(IslandWordmarkInstaller(colorScheme: theme.colorScheme))
                #if targetEnvironment(macCatalyst)
                .background(MacWindowConfigurator().frame(width: 0, height: 0))
                #endif
                .tint(accent.ink)
                .preferredColorScheme(theme.colorScheme)
                .environment(\.openURL, InAppBrowser.openURLAction)
                #if DEBUG
                .onAppear { DebugMenuPresenter.runFromLaunchArgs() }
                #endif
                .alert("No se pudo abrir tu recetario", isPresented: .constant(StoreRecovery.message != nil)) {
                    Button("OK") {}
                } message: {
                    Text(StoreRecovery.message ?? "")
                }
        }
        .modelContainer(container)
        #if targetEnvironment(macCatalyst)
        .commands { PankoCommands() }
        #endif
        .onChange(of: accent) { _, _ in AppIconSync.apply(AppIconChoice.effective) }
        .onChange(of: scenePhase) { _, phase in
            guard !LaunchArgs.isUnitTesting else { return }
            // On return: apply what was checked in the widget (before syncing) and refresh the widgets.
            if phase == .active {
                // `scenePhase` becomes active before `UIApplication`; the icon can only be changed while active.
                Task { @MainActor in
                    try? await Task.sleep(for: .milliseconds(600))
                    AppIconSync.apply(AppIconChoice.effective)
                }
                // Reminders mirror (opt-in): waits for launch work to settle; EventKit runs off the main thread.
                RemindersMirror.shared.appDidBecomeActive()
                Task {
                    await WidgetSnapshotWriter.shared.refreshOnActivation()
                    if AccountStore.shared.isSignedIn {
                        RealtimeClient.shared.start()
                        RemotePush.register()
                        await AccountStore.shared.refreshCapabilitiesIfStale()
                        await SyncEngine.shared.syncAll()
                    }
                }
            } else if phase == .background {
                WidgetSnapshotWriter.shared.schedule(delay: .zero)
                RealtimeClient.shared.stop()
                BackgroundSync.schedule()
            }
        }
        .backgroundTask(.appRefresh(BackgroundSync.identifier)) {
            await BackgroundSync.run()
        }
        #if targetEnvironment(macCatalyst)
        // Mac Settings window (⌘,). A fixed value so opening it again brings the same window forward.
        WindowGroup(id: MacSettingsWindow.id, for: String.self) { _ in
            MacSettingsView()
                .tint(accent.ink)
                .preferredColorScheme(theme.colorScheme)
                .environment(\.openURL, InAppBrowser.openURLAction)
        }
        .modelContainer(container)
        #endif
    }
}

/// SwiftData container shared by the app and the App Intents (Siri / Shortcuts run in the
/// app process, sometimes without any scene ever being shown).
enum PankoStore {
    static let container: ModelContainer = {
        let schema = Schema([Recipe.self, RecipeCollection.self, Tag.self, MealPlanEntry.self, ShoppingItem.self, Feed.self, FeedItemState.self, CookLog.self, MealSection.self])
        // cloudKitDatabase: .none → no iCloud; we sync with our own server.
        // groupContainer: .none → CAREFUL: with the widgets' App Group, the default value (`.automatic`)
        // would open a NEW store in the group container and the recipes would "disappear". The store
        // stays where it always was (Application Support/default.store); widgets read a separate snapshot.
        let config = ModelConfiguration(schema: schema, groupContainer: .none, cloudKitDatabase: .none)
        do {
            return try ModelContainer(for: schema, configurations: config)
        } catch {
            // The database is never deleted: it's copied aside and the app starts in memory, without syncing
            // (so as not to advance the cursor with an empty store), showing the error.
            StoreRecovery.handle(error, storeURL: config.url)
            let memory = ModelConfiguration(schema: schema, isStoredInMemoryOnly: true, cloudKitDatabase: .none)
            do {
                return try ModelContainer(for: schema, configurations: memory)
            } catch {
                fatalError("Could not open the database: \(error)")
            }
        }
    }()

    @MainActor static var context: ModelContext { container.mainContext }

    /// Empty store that lives only in memory (unit tests).
    static func inMemory() -> ModelContainer {
        let schema = Schema([Recipe.self, RecipeCollection.self, Tag.self, MealPlanEntry.self, ShoppingItem.self, Feed.self, FeedItemState.self, CookLog.self, MealSection.self])
        let config = ModelConfiguration(schema: schema, isStoredInMemoryOnly: true, cloudKitDatabase: .none)
        do { return try ModelContainer(for: schema, configurations: config) } catch {
            fatalError("Could not create the in-memory store: \(error)")
        }
    }
}

/// If the store doesn't open (e.g. an impossible migration), it's copied to `Application Support/StoreBackup-<date>/`
/// without touching the original, so it can be recovered with a fixed version of the app.
enum StoreRecovery {
    nonisolated(unsafe) static var message: String?

    static func handle(_ error: Error, storeURL: URL) {
        let fm = FileManager.default
        let dir = storeURL.deletingLastPathComponent()
        let stamp = ISO8601DateFormatter().string(from: Date()).replacingOccurrences(of: ":", with: "-")
        let backup = dir.appendingPathComponent("StoreBackup-\(stamp)", isDirectory: true)
        try? fm.createDirectory(at: backup, withIntermediateDirectories: true)
        let name = storeURL.lastPathComponent
        let base = storeURL.deletingPathExtension().lastPathComponent
        for file in [name, name + "-wal", name + "-shm", ".\(base)_SUPPORT"] {
            let source = dir.appendingPathComponent(file)
            if fm.fileExists(atPath: source.path) {
                try? fm.copyItem(at: source, to: backup.appendingPathComponent(file))
            }
        }
        let folder = backup.lastPathComponent
        message = String(localized: "Tus datos siguen guardados en el dispositivo (y hay una copia en \(folder)), pero esta versión no ha podido abrirlos. La app funciona en modo temporal y no sincronizará; lo que hagas ahora no se guardará.")
            + "\n\n\(error.localizedDescription)"
    }
}

/// Launch arguments (development and screenshots): `-startTab plan`, `-openRecipe 0`, etc.
enum LaunchArgs {
    /// Running as the host of the unit tests (PankoTests).
    static let isUnitTesting = ProcessInfo.processInfo.environment["XCTestConfigurationFilePath"] != nil

    static func has(_ flag: String) -> Bool { ProcessInfo.processInfo.arguments.contains(flag) }

    static func value(_ flag: String) -> String? {
        let args = ProcessInfo.processInfo.arguments
        guard let i = args.firstIndex(of: flag), i + 1 < args.count else { return nil }
        return args[i + 1]
    }
}
