import XCTest
import SwiftData
import UIKit
import PankoKit
@testable import Panko

/// How long sync blocks the main thread with a realistic book (~460 recipes with photos, tags, folders, plan,
/// shopping and cook log), against a real server. Opt-in: runs only with `TEST_RUNNER_PANKO_PERF_SERVER=<url>`
/// (e.g. a local dev server) and optionally `TEST_RUNNER_PANKO_PERF_EMAIL` / `TEST_RUNNER_PANKO_PERF_PASSWORD`
/// for an empty test account it may fill. Prints `[Perf]` lines with the per-phase main-thread time
/// (`SyncTrace`) and the main-thread stalls measured from another thread.
@MainActor
final class SyncPerformanceTests: XCTestCase {
    private static let env = ProcessInfo.processInfo.environment
    private static let recipeCount = 460

    func testInitialAndNoOpSyncOfALargeBook() async throws {
        guard let server = Self.env["PANKO_PERF_SERVER"].flatMap(URL.init(string:)) else {
            throw XCTSkip("Set TEST_RUNNER_PANKO_PERF_SERVER to run the sync performance test")
        }
        let email = Self.env["PANKO_PERF_EMAIL"] ?? "perf-sync@panko.test"
        let password = Self.env["PANKO_PERF_PASSWORD"] ?? "panko-dev-123"
        let login = try await PankoAPI(baseURL: server, token: nil)
            .login(email: email, password: password, device: PankoAPI.device(name: "Perf test", appVersion: "test"))
        let api = PankoAPI(baseURL: server, token: login["token"]?.string)
        guard let space = (login["spaces"]?.array ?? []).compactMap(SpaceInfo.init).first(where: { $0.kind == "personal" }) else {
            return XCTFail("No personal space")
        }

        if space.seq == 0 {
            let (engine, container, _) = try makeEngine("seed")
            try seed(container.mainContext, space: space.id)
            engine.stampAll()
            let t = Date()
            try await engine.syncSpace(space, api: api)
            print("[Perf] seeded \(Self.recipeCount) recipes in \(Int(Date().timeIntervalSince(t)))s")
        }

        // A new device: empty store, first full sync.
        let (engine, container, _) = try makeEngine("device")
        try await measure("initial") { try await engine.syncSpace(space, api: api) }
        let ctx = container.mainContext
        let recipes = try ctx.fetch(FetchDescriptor<Recipe>())
        XCTAssertGreaterThanOrEqual(recipes.count, Self.recipeCount)
        XCTAssertEqual(recipes.filter { $0.imageHash != nil && $0.imageData == nil }.count, 0, "every cover downloaded")
        XCTAssertEqual(try ctx.fetchCount(FetchDescriptor<Recipe>(predicate: #Predicate { $0.pendingSync })), 0)

        // Nothing changed on either side.
        try await measure("no-op") { try await engine.syncSpace(space, api: api) }
    }

    // MARK: Helpers

    private func measure(_ label: String, _ body: () async throws -> Void) async throws {
        SyncTrace.reset()
        let monitor = MainStallMonitor()
        monitor.start()
        let t = DispatchTime.now().uptimeNanoseconds
        try await body()
        let wall = Double(DispatchTime.now().uptimeNanoseconds - t) / 1_000_000
        // Deferred work the sync's saves trigger (stamping after a save is debounced 400 ms).
        try await Task.sleep(for: .seconds(1.5))
        let stalls = monitor.stop()
        print(String(format: "[Perf] %@: wall %.0f ms; main stalls: max %.0f ms, >50ms: %d (sum %.0f ms), >100ms: %d",
                     label, wall, stalls.max, stalls.over50, stalls.sum50, stalls.over100))
        print("[Perf] \(label) phases: \(SyncTrace.summary)")
    }

    private func makeEngine(_ name: String) throws -> (SyncEngine, ModelContainer, URL) {
        let suite = "perf.\(name).\(UUID().uuidString)"
        let defaults = UserDefaults(suiteName: suite)!
        let dir = FileManager.default.temporaryDirectory.appendingPathComponent("perf-\(UUID().uuidString)", isDirectory: true)
        try FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
        addTeardownBlock {
            defaults.removePersistentDomain(forName: suite)
            try? FileManager.default.removeItem(at: dir)
        }
        let schema = Schema([Recipe.self, RecipeCollection.self, Tag.self, MealPlanEntry.self, ShoppingItem.self, Feed.self,
                             FeedItemState.self, CookLog.self, MealSection.self])
        let config = ModelConfiguration(schema: schema, url: dir.appendingPathComponent("perf.store"), cloudKitDatabase: .none)
        let container = try ModelContainer(for: schema, configurations: config)
        let engine = SyncEngine(defaults: defaults)
        engine.attach(container)
        return (engine, container, dir)
    }

    private func seed(_ ctx: ModelContext, space: String) throws {
        var rng = SystemRandomNumberGenerator()
        let tags = (0..<20).map { i -> Tag in let t = Tag(name: "Tag \(i)"); t.spaceID = space; ctx.insert(t); return t }
        let folders = (0..<15).map { i -> RecipeCollection in
            let c = RecipeCollection(name: "Folder \(i)"); c.spaceID = space; ctx.insert(c); return c
        }
        var recipes: [Recipe] = []
        for i in 0..<Self.recipeCount {
            let r = Recipe(title: "Test recipe \(i)")
            r.spaceID = space
            r.summary = "A realistic summary for test recipe number \(i), long enough to look like a real one."
            r.servings = 2 + i % 6
            r.prepMinutes = 10 + i % 30
            r.cookMinutes = 5 + i % 60
            r.ingredientsText = (["For the base:"] + (0..<10).map { "\($0 + 1)00 g of ingredient \($0) number \(i)" }
                                 + ["For the topping:", "1 pinch of salt", "2 tbsp olive oil"]).joined(separator: "\n")
            r.stepsText = (0..<8).map { "Step \($0 + 1): do something careful with the ingredients for about \($0 + 3) minutes." }
                .joined(separator: "\n")
            r.notes = i % 3 == 0 ? "Some notes about recipe \(i)." : ""
            r.nutrition = i % 4 == 0 ? "Calories: 320 kcal\nProtein: 12 g" : ""
            r.rating = i % 6
            r.tagIDs = [tags[i % 20].id, tags[(i * 7) % 20].id]
            r.collectionIDs = [folders[i % 15].id]
            r.setImage(Self.photo(&rng))
            ctx.insert(r)
            recipes.append(r)
        }
        for i in 0..<200 {
            let r = recipes[i]
            let e = MealPlanEntry(day: String(format: "2026-%02d-%02d", 1 + i % 12, 1 + i % 28), meal: nil, title: r.title,
                                  servings: 2, recipeID: r.id)
            e.spaceID = space
            ctx.insert(e)
        }
        for i in 0..<120 {
            let s = ShoppingItem(name: "Item \(i)", quantity: Double(i % 5 + 1), unit: "g", category: "other", recipeTitle: nil)
            s.spaceID = space
            ctx.insert(s)
        }
        for i in 0..<300 {
            let c = CookLog(recipeID: recipes[i % recipes.count].id)
            c.spaceID = space
            ctx.insert(c)
        }
        try ctx.save()
    }

    /// A noisy 800×600 JPEG (~300–500 KB, like a real photo after the app's downscale).
    private static func photo(_ rng: inout SystemRandomNumberGenerator) -> Data {
        let w = 800, h = 600
        var bytes = [UInt8](repeating: 0, count: w * h * 4)
        let base = (UInt8.random(in: 0...200, using: &rng), UInt8.random(in: 0...200, using: &rng), UInt8.random(in: 0...200, using: &rng))
        for p in 0..<(w * h) {
            let n = UInt8.random(in: 0...55, using: &rng)
            bytes[p * 4] = base.0 &+ n
            bytes[p * 4 + 1] = base.1 &+ n
            bytes[p * 4 + 2] = base.2 &+ n
            bytes[p * 4 + 3] = 255
        }
        let provider = CGDataProvider(data: Data(bytes) as CFData)!
        let cg = CGImage(width: w, height: h, bitsPerComponent: 8, bitsPerPixel: 32, bytesPerRow: w * 4,
                         space: CGColorSpaceCreateDeviceRGB(), bitmapInfo: CGBitmapInfo(rawValue: CGImageAlphaInfo.noneSkipLast.rawValue),
                         provider: provider, decode: nil, shouldInterpolate: false, intent: .defaultIntent)!
        return UIImage(cgImage: cg).jpegData(compressionQuality: 0.8)!
    }
}

/// Measures how late the main queue runs a block posted every 5 ms from another thread.
final class MainStallMonitor: @unchecked Sendable {
    struct Stats { var max: Double = 0; var over50 = 0; var sum50: Double = 0; var over100 = 0 }
    private let lock = NSLock()
    private var running = true
    private var stats = Stats()

    func start() {
        Thread.detachNewThread { [self] in
            while lock.withLock({ running }) {
                let sent = DispatchTime.now().uptimeNanoseconds
                let done = DispatchSemaphore(value: 0)
                DispatchQueue.main.async {
                    let ms = Double(DispatchTime.now().uptimeNanoseconds - sent) / 1_000_000
                    self.lock.withLock {
                        self.stats.max = Swift.max(self.stats.max, ms)
                        if ms > 50 { self.stats.over50 += 1; self.stats.sum50 += ms }
                        if ms > 100 { self.stats.over100 += 1 }
                    }
                    done.signal()
                }
                done.wait()
                usleep(5_000)
            }
        }
    }

    func stop() -> Stats {
        lock.withLock {
            running = false
            return stats
        }
    }
}
