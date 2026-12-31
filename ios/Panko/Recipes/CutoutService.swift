import Foundation
import SwiftData
import SwiftUI
import PankoKit

/// A recipe's `cutouts` field (docs/ARCHITECTURE.md §4.6), read from `Recipe.cutoutsData`. Writing it is an ordinary
/// local edit: the sync stamps the changed field.
enum RecipeCutouts {
    nonisolated static func entries(_ r: Recipe) -> [Cutout.Entry] {
        r.cutoutsData.isEmpty ? [] : Cutout.entries(JSONValue.parse(r.cutoutsData))
    }

    nonisolated static func readyHashes(_ r: Recipe) -> [String] {
        r.cutoutsData.isEmpty ? [] : entries(r).filter { $0.status == "ready" }.compactMap(\.hash)
    }

    /// The ready cutout of the recipe's current cover, if any (what a folder tile shows in Cut-out dish mode). Cheap
    /// for recipes without one: the field is only parsed when it holds a ready entry.
    nonisolated static func readyHash(_ r: Recipe) -> String? {
        guard r.imageHash != nil, r.cutoutsData.contains("\"ready\"") else { return nil }
        if case .ready(let entry) = Cutout.state(entries(r), cover: r.imageHash) { return entry.hash }
        return nil
    }

    static func state(_ r: Recipe) -> Cutout.State {
        r.cutoutsData.isEmpty ? .none : Cutout.state(entries(r), cover: r.imageHash)
    }

    static func write(_ r: Recipe, _ list: [Cutout.Entry]) {
        let canon = list.isEmpty && r.cutoutsData.isEmpty ? "" : Cutout.json(list).canon
        guard r.cutoutsData != canon else { return }
        r.cutoutsData = canon
        r.updatedAt = Date()
    }

    static func put(_ r: Recipe, _ entry: Cutout.Entry) {
        write(r, Cutout.put(entries(r), entry, cover: r.imageHash))
    }

    /// Wall time (ms) of the last write of the recipe's photos, from the field's clock.
    static func coverAt(_ r: Recipe) -> Int64 {
        guard let hlc = JSONValue.parse(r.fieldClocks)?["images"]?.string, hlc.count >= 13 else { return 0 }
        return Int64(hlc.prefix(13)) ?? 0
    }

    static var nowMs: Int64 { Int64((Date().timeIntervalSince1970 * 1000).rounded()) }
}

/// Makes and keeps the cutouts of recipe covers: on-device cutouts (Vision), finishing AI images the server left
/// as `raw`, one-by-one AI requests for new covers, the batches offered for AI (when switching to an AI method, and the
/// covers device+ai left once the on-device pass is done), and the per-recipe actions (regenerate, discard).
@MainActor
@Observable
final class CutoutService {
    static let shared = CutoutService()

    /// Recipes with a single AI request in flight (their cards show the "reveal" placeholder).
    private(set) var inFlight: Set<UUID> = []
    /// Recipes the background pass is about to cut out on this device (their cards show the same placeholder).
    private(set) var queued: Set<UUID> = []
    /// Vision foreground masks run here (nil = not tried yet).
    private(set) var deviceAvailable: Bool?
    /// Covers the current AI method still leaves for a batch (`planBatch`), counted when the background pass ends; 0
    /// while the on-device pass has covers to try. Offered in the library (device+ai) and in Settings → Recipe cards.
    private(set) var aiLeft = 0

    @ObservationIgnored private var container: ModelContainer?
    @ObservationIgnored private var timer: Task<Void, Never>?
    @ObservationIgnored private var running = false
    /// Changes written by the background pass and not saved yet: it saves every few recipes instead of after each
    /// one (every save refreshes the library's queries and re-renders its cards).
    @ObservationIgnored private var unsaved = 0
    /// AI images finished at the same time.
    private static let rawConcurrency = 3
    @ObservationIgnored private var prefsChangedAt = Date.distantPast
    /// Covers whose AI request failed in this run of the app (quota, network…), or that the server already finished
    /// (their entry arrives with the next pull): not requested again automatically.
    @ObservationIgnored private var gaveUp: Set<String> = []
    @ObservationIgnored private var aiStopped = false
    /// When the app attached: the on-device pass waits for a sync after it, so it never works from what was stored
    /// before (a device that was closed for days would cut out again covers that got a cutout elsewhere meanwhile).
    @ObservationIgnored private var attachedAt = Date()

    private var account: AccountStore { .shared }

    func attach(_ container: ModelContainer) {
        self.container = container
        attachedAt = Date()
        NotificationCenter.default.addObserver(forName: ModelContext.didSave, object: nil, queue: .main) { [weak self] _ in
            Task { @MainActor in
                // Mid-pass, a sync may bring cutouts for covers still in the queue: they leave it at once.
                self?.pruneQueued()
                self?.kick()
            }
        }
        kick(after: 5)
    }

    /// Runs a pass a few seconds from now (debounced).
    func kick(after seconds: Double = 3) {
        timer?.cancel()
        timer = Task {
            try? await Task.sleep(for: .seconds(seconds))
            guard !Task.isCancelled else { return }
            await pass()
        }
    }

    /// After a change of the setting (here or on another device): re-arms the AI requests.
    func prefsChanged() {
        prefsChangedAt = Date()
        aiStopped = false
        gaveUp.removeAll()
        kick()
    }

    private var context: ModelContext? { container?.mainContext }

    private func canWrite(_ r: Recipe) -> Bool {
        guard let space = r.spaceID else { return true }
        return account.spaces.first { $0.id == space }?.canWrite ?? false
    }

    private func recipesWithCover() -> [Recipe] {
        guard let context else { return [] }
        let all = (try? context.fetch(FetchDescriptor<Recipe>(predicate: #Predicate { !$0.trashed && !$0.offSpace && $0.imageHash != nil }))) ?? []
        return all.filter(canWrite)
    }

    // MARK: Background pass

    private func pass() async {
        guard !running else { return }
        guard account.cardPhotos == .cutout, context != nil else { return setAILeft(0) }
        running = true
        defer {
            running = false
            queued = []
            flush()
            refreshAILeft()
        }
        let method = account.cutoutMethod
        // Signed in: only once this launch has synced (the pass runs again after the sync's save), or after a minute
        // without one (offline).
        let grace: TimeInterval = 60
        let fresh = !account.isSignedIn || (SyncEngine.shared.lastSyncAt ?? .distantPast) > attachedAt
            || Date().timeIntervalSince(attachedAt) > grace
        if !fresh { kick(after: grace) }
        // 1. On-device cutouts of covers that don't have one.
        if method != .ai, deviceAvailable != false, fresh {
            let todo = recipesWithCover().filter { Cutout.needsDevice(RecipeCutouts.entries($0), cover: $0.imageHash, method: method) }
            queued = Set(todo.map(\.id))
            if !todo.isEmpty { setAILeft(0) }
            for r in todo {
                guard account.cardPhotos == .cutout else { return }
                // Checked again right before: a sync may have brought its cutout since the list was made.
                guard queued.contains(r.id), Cutout.needsDevice(RecipeCutouts.entries(r), cover: r.imageHash, method: method) else {
                    queued.remove(r.id)
                    continue
                }
                await runDevice(r, inPass: true)
                queued.remove(r.id)
                if deviceAvailable == false { break }
                await Task.yield()
            }
            queued = []
        }
        guard account.isSignedIn else { return }
        // 2. AI images waiting to be made transparent.
        // A few at a time: each one is mostly waiting (the download, then Vision off the main thread).
        var raws: [(Recipe, Cutout.Entry)] = []
        for r in recipesWithCover() where !inFlight.contains(r.id) {
            for e in Cutout.rawEntries(RecipeCutouts.entries(r)) { raws.append((r, e)) }
        }
        var next = 0
        await withTaskGroup(of: Void.self) { group in
            func addNext() {
                guard next < raws.count else { return }
                let (r, e) = raws[next]
                next += 1
                group.addTask { await self.finishRaw(r, e, inPass: true) }
            }
            for _ in 0..<Self.rawConcurrency { addNext() }
            while await group.next() != nil { addNext() }
        }
        // 3. One by one AI, only once a sync has run since the method changed (a batch's `pending` marks come with it),
        // and only for covers set after the method was chosen (older ones were offered in the batch).
        let synced = (SyncEngine.shared.lastSyncAt ?? .distantPast) > prefsChangedAt
        guard method != .device, !aiStopped, synced, account.cutoutAI == .allowed else { return }
        let methodAt = account.cutoutMethodAt ?? Int64.max
        for r in recipesWithCover() where r.spaceID != nil {
            guard let cover = r.imageHash else { continue }
            let key = "\(r.id):\(cover)"
            guard !gaveUp.contains(key), !inFlight.contains(r.id),
                  Cutout.needsAI(RecipeCutouts.entries(r), cover: cover, method: method, deviceAvailable: deviceAvailable != false,
                                 coverAt: RecipeCutouts.coverAt(r), methodAt: methodAt) else { continue }
            do {
                let out = try await requestAI(r)
                if out == .failed || out == .ready { gaveUp.insert(key) }
            } catch {
                gaveUp.insert(key)
                if let e = error as? PankoAPIError, e.status == 429 || e.status == 403 { aiStopped = true }
                return
            }
        }
    }

    /// The card shows the "reveal" placeholder: an AI request in flight, or queued for an on-device cutout.
    func isBusy(_ id: UUID) -> Bool { inFlight.contains(id) || queued.contains(id) }

    /// Drops from the on-device queue the covers that no longer need a cutout (one arrived with a sync).
    private func pruneQueued() {
        guard !queued.isEmpty, let context else { return }
        let method = account.cutoutMethod
        let ids = queued
        let recipes = (try? context.fetch(FetchDescriptor<Recipe>(predicate: #Predicate { ids.contains($0.id) }))) ?? []
        let done = recipes.filter { !Cutout.needsDevice(RecipeCutouts.entries($0), cover: $0.imageHash, method: method) }.map(\.id)
        if !done.isEmpty { queued.subtract(done) }
    }

    // MARK: Device

    enum Outcome { case ready, rejected, failed, pending, unavailable }

    /// Cuts out the recipe's cover on this device and writes the verdict.
    @discardableResult
    func runDevice(_ r: Recipe, inPass: Bool = false) async -> Outcome {
        guard let cover = r.imageHash else { return .failed }
        let inline = r.imageData
        // Reading the photo, the cutout itself, hashing and writing the PNG: all off the main thread.
        let result: (CutoutImaging.DeviceResult, String?)? = await Task.detached(priority: .utility) {
            guard let data = inline ?? PhotoStore.data(cover) else { return nil }
            let result = CutoutImaging.deviceCutout(data)
            if case .ready(let png, _) = result { return (result, PhotoStore.save(png)) }
            return (result, nil)
        }.value
        guard let (outcome, savedHash) = result else { return .failed }
        guard r.imageHash == cover, !r.isDeleted else { return .failed }
        switch outcome {
        case .unavailable:
            deviceAvailable = false
            return .unavailable
        case .failed:
            RecipeCutouts.put(r, Cutout.Entry(source: cover, method: "device", status: "failed", at: RecipeCutouts.nowMs))
            save(inPass: inPass)
            return .failed
        case .rejected:
            deviceAvailable = true
            RecipeCutouts.put(r, Cutout.Entry(source: cover, method: "device", status: "rejected", at: RecipeCutouts.nowMs))
            save(inPass: inPass)
            return .rejected
        case .ready(_, let tint):
            deviceAvailable = true
            RecipeCutouts.put(r, Cutout.Entry(source: cover, method: "device", status: "ready", hash: savedHash, tint: tint, at: RecipeCutouts.nowMs))
            save(inPass: inPass)
            return .ready
        }
    }

    // MARK: AI

    /// Asks the server for one AI cutout of the recipe's cover. The server finishes it and writes it to the recipe
    /// (`ready`, which arrives with a pull); an older server answers `raw`, which is finished here.
    @discardableResult
    func requestAI(_ r: Recipe) async throws -> Outcome {
        guard let cover = r.imageHash, let space = r.spaceID, let api = account.api, !inFlight.contains(r.id) else { return .pending }
        inFlight.insert(r.id)
        defer { inFlight.remove(r.id) }
        // The server reads the cover from the space's blobs: make sure it's there.
        if SyncEngine.shared.pendingCount > 0 { await SyncEngine.shared.syncAll() }
        let res = try await api.requestCutout(spaceId: space, recipeId: SyncEngine.idString(r.id), source: cover)
        if res["status"]?.string == "ready" {
            // Pull it now, with the placeholder still on, so the card turns straight into the cutout.
            await SyncEngine.shared.syncAll()
            return .ready
        }
        guard res["status"]?.string == "raw", let raw = res["raw"]?.string else {
            return res["status"]?.string == "failed" ? .failed : .pending
        }
        await finishRaw(r, Cutout.Entry(source: cover, method: "ai", status: "raw", raw: raw, at: RecipeCutouts.nowMs))
        if case .ready = RecipeCutouts.state(r) { return .ready }
        return .failed
    }

    /// Finishes an AI entry (`raw`): writes `ready` or `failed`.
    private func finishRaw(_ r: Recipe, _ e: Cutout.Entry, inPass: Bool = false) async {
        guard let raw = e.raw else { return }
        var bytes = await Task.detached(priority: .utility) {
            PhotoStore.data(raw).flatMap { Hashing.sha256($0) == raw ? $0 : nil }
        }.value
        if bytes == nil, let space = r.spaceID, let api = account.api {
            bytes = try? await api.getBlob(spaceId: space, hash: raw)
        }
        guard let bytes else { return } // not downloadable yet: the next pass tries again
        let done = await Task.detached(priority: .utility) { () -> (hash: String, tint: String?)? in
            guard let done = CutoutImaging.finishAI(bytes) else { return nil }
            return (PhotoStore.save(done.png), done.tint)
        }.value
        guard !r.isDeleted else { return }
        if let done {
            RecipeCutouts.put(r, Cutout.Entry(source: e.source, method: "ai", status: "ready", hash: done.hash, tint: done.tint, at: RecipeCutouts.nowMs))
        } else {
            RecipeCutouts.put(r, Cutout.Entry(source: e.source, method: "ai", status: "failed", at: RecipeCutouts.nowMs))
        }
        save(inPass: inPass)
    }

    // MARK: Per-recipe actions

    /// "Regenerate thumbnail" with a method: device+ai falls back to AI when the device rejects the cover.
    func regenerate(_ r: Recipe, method: Cutout.Method) async -> Outcome {
        switch method {
        case .device:
            return await runDevice(r)
        case .deviceAI:
            let out = await runDevice(r)
            if out == .ready || account.cutoutAI != .allowed { return out }
            return (try? await requestAI(r)) ?? .failed
        case .ai:
            return (try? await requestAI(r)) ?? .failed
        }
    }

    /// "Discard cutout": the cover goes back to the photo card and isn't cut out again automatically.
    func discard(_ r: Recipe) {
        guard let cover = r.imageHash else { return }
        RecipeCutouts.write(r, Cutout.discard(RecipeCutouts.entries(r), source: cover, cover: cover, now: RecipeCutouts.nowMs))
        save()
    }

    /// Methods offered by "Regenerate thumbnail" (AI only when allowed; device only where Vision runs).
    var regenerateMethods: [Cutout.Method] {
        var out: [Cutout.Method] = deviceAvailable == false ? [] : [.device]
        if account.cutoutAI == .allowed { out += deviceAvailable == false ? [.ai] : [.deviceAI, .ai] }
        return out
    }

    // MARK: AI batches

    struct BatchItem: CutoutBatchCandidate {
        let spaceID: String
        let recipeID: String
        let source: String
        /// When this device last opened the recipe (ms, 0 = never) and when it last changed: `Cutout.splitBatch` sends
        /// the most recently viewed first when the month's AI images don't cover them all.
        let viewedAt: Int64
        let updatedAt: Int64
        var recipeId: String { recipeID }
    }

    /// Vision may run here: not known to fail yet (nil = not tried, as on any device with iOS 17).
    var deviceCapable: Bool { deviceAvailable != false }

    /// Switching to `method` asks for a batch at once: AI always, device+ai only where the device can't cut out (its
    /// covers otherwise go through the on-device pass first and only the rejects are offered, see `aiLeft`).
    func batchesOnSwitch(_ method: Cutout.Method) -> Bool {
        method == .ai || (method == .deviceAI && !deviceCapable)
    }

    /// Covers of every space the user can edit that would go to the AI in a batch for `method`. With device+ai on a
    /// device that can cut out, only those the device rejected or failed (never one it hasn't tried). Cut it to the
    /// month's images left with `Cutout.splitBatch`.
    func planBatch(_ method: Cutout.Method) -> [BatchItem] {
        guard method != .device else { return [] }
        let capable = deviceCapable
        return recipesWithCover().compactMap { r in
            guard let space = r.spaceID, let cover = r.imageHash, !inFlight.contains(r.id),
                  Cutout.needsAI(RecipeCutouts.entries(r), cover: cover, method: method, batch: true, deviceAvailable: capable) else { return nil }
            return BatchItem(spaceID: space, recipeID: SyncEngine.idString(r.id), source: cover,
                             viewedAt: r.lastViewedAt.map(Self.ms) ?? 0, updatedAt: Self.ms(r.updatedAt))
        }
    }

    private static func ms(_ d: Date) -> Int64 { Int64((d.timeIntervalSince1970 * 1000).rounded()) }

    private func setAILeft(_ n: Int) { if aiLeft != n { aiLeft = n } }

    private func refreshAILeft() {
        let method = account.cutoutMethod
        guard account.cardPhotos == .cutout, method != .device, account.isSignedIn, account.cutoutAI == .allowed else { return setAILeft(0) }
        setAILeft(planBatch(method).count)
    }

    func submitBatch(_ items: [BatchItem]) async throws -> Int {
        guard let api = account.api else { return 0 }
        if SyncEngine.shared.pendingCount > 0 { await SyncEngine.shared.syncAll() }
        var accepted = 0
        for start in stride(from: 0, to: items.count, by: 500) {
            let chunk = items[start..<min(items.count, start + 500)].map {
                JSONValue.object(["spaceId": .string($0.spaceID), "recipeId": .string($0.recipeID), "source": .string($0.source)])
            }
            accepted += try await api.requestCutoutBatch(chunk)["accepted"]?.int ?? 0
        }
        await SyncEngine.shared.syncAll()
        kick(after: 0.5)
        return accepted
    }

    /// Saves now, or (during the background pass) every few recipes; the pass flushes the rest when it ends.
    private func save(inPass: Bool = false) {
        guard inPass else { return flush() }
        unsaved += 1
        if unsaved >= 8 { flush() }
    }

    private func flush() {
        unsaved = 0
        guard context?.hasChanges == true else { return }
        try? context?.save()
    }
}

/// Recipe menu items for its cover's cutout: "Regenerate thumbnail ▸ method" and "Discard cutout". Only in cutout
/// card mode and with a cover.
struct CutoutMenuItems: View {
    let recipe: Recipe
    /// Shows a short message (the screen's toast).
    var flash: (String) -> Void = { _ in }

    var body: some View {
        let service = CutoutService.shared
        if AccountStore.shared.cardPhotos == .cutout, recipe.imageHash != nil {
            Section {
                let methods = service.regenerateMethods
                if !methods.isEmpty {
                    Menu {
                        ForEach(methods, id: \.self) { m in
                            Button(Self.title(m)) { run(m) }
                        }
                    } label: {
                        Label("Regenerar miniatura", systemImage: "wand.and.stars")
                    }
                    .disabled(service.inFlight.contains(recipe.id))
                }
                if RecipeCutouts.state(recipe) != .off {
                    Button { service.discard(recipe) } label: { Label("Descartar recorte", systemImage: "photo.badge.minus") }
                }
            }
        }
    }

    static func title(_ m: Cutout.Method) -> LocalizedStringKey {
        switch m {
        case .device: "En este dispositivo"
        case .deviceAI: "Dispositivo y luego IA"
        case .ai: "Con IA"
        }
    }

    private func run(_ m: Cutout.Method) {
        let r = recipe
        Task {
            let out = await CutoutService.shared.regenerate(r, method: m)
            switch out {
            case .rejected: flash(String(localized: "El plato queda cortado por el borde de la foto, así que la tarjeta mantiene la foto."))
            case .failed, .unavailable: flash(String(localized: "No se ha podido recortar el plato."))
            default: break
            }
        }
    }
}
