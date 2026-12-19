import Foundation
import SwiftData
import UIKit
import ImageIO
import WidgetKit
import PankoKit

/// Keeps the widget data up to date (see `Shared/WidgetData.swift`): after each store save
/// (local changes and sync), when returning to the app and when the day changes, applies the items checked
/// from the shopping widget and rewrites the shared snapshot (`WidgetStore`). Debounced (groups bursts of
/// saves) and off the main thread; only reloads the widgets if the snapshot has changed.
@MainActor
final class WidgetSnapshotWriter {
    static let shared = WidgetSnapshotWriter()

    /// Plan days stored (today + 13): the widget rolls over on its own for a week without opening the app.
    nonisolated static let planDays = 14
    /// Shopping items stored (the large widget shows 12).
    nonisolated static let shoppingLimit = 30
    nonisolated static let thumbnailPixels: CGFloat = 160

    private var container: ModelContainer?
    private var debounce: Task<Void, Never>?
    private var isRefreshing = false
    private var needsAnother = false
    private var lastWritten: Data?
    private var observers: [NSObjectProtocol] = []

    private init() {}

    func start(container: ModelContainer) {
        guard self.container == nil, WidgetStore.isAvailable else { return }
        self.container = container
        let center = NotificationCenter.default
        observers = [
            center.addObserver(forName: ModelContext.didSave, object: nil, queue: .main) { _ in
                MainActor.assumeIsolated { WidgetSnapshotWriter.shared.schedule() }
            },
            center.addObserver(forName: .NSCalendarDayChanged, object: nil, queue: .main) { _ in
                MainActor.assumeIsolated { WidgetSnapshotWriter.shared.schedule(delay: .zero) }
            },
        ]
        // The extension notifies when an item is checked in the widget with the app open.
        CFNotificationCenterAddObserver(
            CFNotificationCenterGetDarwinNotifyCenter(), nil,
            { _, _, _, _, _ in
                Task { @MainActor in WidgetSnapshotWriter.shared.schedule(delay: .zero) }
            },
            WidgetStore.togglesNotification as CFString, nil, .deliverImmediately)
        schedule(delay: .seconds(1))
    }

    /// Rewrites the snapshot after `delay` (consecutive notifications are grouped).
    func schedule(delay: Duration = .milliseconds(800)) {
        guard container != nil else { return }
        debounce?.cancel()
        debounce = Task {
            if delay > .zero { try? await Task.sleep(for: delay) }
            guard !Task.isCancelled else { return }
            await refreshNow()
        }
    }

    /// Apply shopping edits before sync. Otherwise coalesce the snapshot with
    /// incoming saves so its SwiftData fetch stays out of the first frame.
    func refreshOnActivation() async {
        guard container != nil else { return }
        if WidgetStore.pendingToggles().isEmpty {
            schedule()
        } else {
            await refreshNow()
        }
    }

    /// Applies the widget queue and rewrites the snapshot now (if another is in progress, it repeats when done).
    func refreshNow() async {
        guard let container else { return }
        if isRefreshing { needsAnother = true; return }
        isRefreshing = true
        defer { isRefreshing = false }
        repeat {
            needsAnother = false
            await refresh(container)
        } while needsAnother
    }

    private func refresh(_ container: ModelContainer) async {
        let applied = applyPendingToggles(container.mainContext)
        let accent = AppAccent.current.uiColor
        let light = Self.hex(accent.resolvedColor(with: UITraitCollection(userInterfaceStyle: .light)))
        let dark = Self.hex(accent.resolvedColor(with: UITraitCollection(userInterfaceStyle: .dark)))
        let previous = lastWritten

        let written = await Task.detached(priority: .utility) { () -> Data? in
            let snapshot = StoreTrace.span("widgets") { Self.build(container: container, accentLight: light, accentDark: dark) }
            guard let data = try? WidgetStore.encoder.encode(snapshot) else { return nil }
            // `generatedAt` always changes: compare without it so widgets aren't reloaded for nothing.
            var comparable = snapshot
            comparable.generatedAt = .distantPast
            let key = try? WidgetStore.encoder.encode(comparable)
            if let key, key == previous, WidgetStore.hasSnapshot { return key }
            guard WidgetStore.saveSnapshot(data) else {
                NSLog("[Widgets] Could not write the snapshot")
                return previous
            }
            return key
        }.value

        // What's applied is no longer in the snapshot: it can be removed from the queue without reappearing in the widget.
        if !applied.isEmpty {
            WidgetStore.updatePending { list in list.removeAll { applied.contains($0.id) } }
        }
        if written != previous || !applied.isEmpty {
            lastWritten = written
            WidgetCenter.shared.reloadAllTimelines()
        }
    }

    /// Marks in the store the items tapped in the widget, same as in the list (and they stay pending
    /// sync). Returns the processed ids (including those that no longer exist or were already checked).
    private func applyPendingToggles(_ context: ModelContext) -> Set<String> {
        let pending = WidgetStore.pendingToggles()
        guard !pending.isEmpty else { return [] }
        let ids = Set(pending.compactMap { UUID(uuidString: $0.id) })
        let idList = Array(ids)
        let items = (try? context.fetch(FetchDescriptor<ShoppingItem>(predicate: #Predicate { idList.contains($0.id) }))) ?? []
        var changed = false
        for item in items where !item.isChecked && !item.trashed {
            ShoppingService.markBought(item)
            changed = true
        }
        if changed { try? context.save() }
        return Set(pending.map(\.id))
    }

    // MARK: - Snapshot (off the main thread)

    nonisolated private static func build(container: ModelContainer, accentLight: UInt32, accentDark: UInt32) -> WidgetSnapshot {
        let context = ModelContext(container)
        let calendar = WidgetDates.calendar
        let today = calendar.startOfDay(for: Date())
        let keys = (0..<planDays).compactMap { calendar.date(byAdding: .day, value: $0, to: today) }.map(WidgetDates.key)
        let keySet = Set(keys)

        // Plan: only the days of interest (the whole history held the shared store at launch).
        let entries = ((try? context.fetch(FetchDescriptor<MealPlanEntry>(predicate: #Predicate {
            !$0.trashed && !$0.offSpace && keys.contains($0.day)
        }))) ?? []).filter { keySet.contains($0.day) }
        let recipeIDs = Array(Set(entries.compactMap(\.recipeID)))
        let recipes = (try? context.fetch(FetchDescriptor<Recipe>(
            predicate: #Predicate { recipeIDs.contains($0.id) && !$0.trashed && !$0.offSpace }))) ?? []
        let recipesByID = Dictionary(recipes.map { ($0.id, $0) }, uniquingKeysWith: { a, _ in a })

        var thumbnails: [UUID: String] = [:]
        for recipe in recipes {
            thumbnails[recipe.id] = thumbnail(for: recipe)
        }
        WidgetStore.removeThumbnails(except: Set(thumbnails.values))

        // The space's sections: their order and names (an entry in a missing/deleted one has no section).
        let sections = PlanSections.current(in: context)
        func position(_ e: MealPlanEntry) -> Int {
            PlanSections.effective(e.meal, in: sections).flatMap { ref in sections.firstIndex { $0.ref == ref } }.map { $0 + 1 } ?? 0
        }
        var plan: [String: [WidgetPlanItem]] = [:]
        for key in keys {
            // Same order as the app's plan: no section first and then the space's sections, each group by order.
            let day = entries.filter { $0.day == key }.sorted {
                let a = (position($0), $0.sortIndex), b = (position($1), $1.sortIndex)
                return a != b ? a < b : $0.createdAt < $1.createdAt
            }
            let items = day.map { entry -> WidgetPlanItem in
                let recipe = entry.isNote ? nil : entry.recipeID.flatMap { recipesByID[$0] }
                return WidgetPlanItem(
                    id: entry.id.uuidString,
                    recipeID: recipe?.id.uuidString,
                    title: recipe?.title ?? entry.title,
                    isNote: entry.isNote,
                    meal: PlanSections.name(of: entry.meal, in: sections),
                    thumbnail: recipe.flatMap { thumbnails[$0.id] })
            }
            if !items.isEmpty { plan[key] = items }
        }

        // Shopping: unchecked, by aisle (like the list) and by date added.
        let open = (try? context.fetch(FetchDescriptor<ShoppingItem>(
            predicate: #Predicate { !$0.isChecked && !$0.trashed && !$0.offSpace }, sortBy: [SortDescriptor(\.createdAt)]))) ?? []
        let order = Dictionary(ShoppingCategorizer.categories.enumerated().map { ($1.id, $0) }, uniquingKeysWith: { a, _ in a })
        let other = order["other"] ?? order.count
        let sorted = open.enumerated().sorted {
            let a = order[$0.element.category] ?? other, b = order[$1.element.category] ?? other
            return a != b ? a < b : $0.offset < $1.offset
        }.map(\.element)
        let shopping = sorted.prefix(shoppingLimit).map {
            WidgetShoppingItem(id: $0.id.uuidString, name: $0.name, quantity: $0.quantityText)
        }

        return WidgetSnapshot(generatedAt: Date(), accentLight: accentLight, accentDark: accentDark,
                              plan: plan, shopping: Array(shopping), shoppingCount: open.count)
    }

    /// 160 px square thumbnail per photo hash (generated once; photos don't change hash).
    nonisolated private static func thumbnail(for recipe: Recipe) -> String? {
        guard let hash = recipe.imageHash else { return nil }
        let name = "\(hash.prefix(40))-\(Int(thumbnailPixels)).jpg"
        if WidgetStore.hasThumbnail(name) { return name }
        guard let data = recipe.imageData, let jpeg = squareJPEG(data) else { return nil }
        return WidgetStore.saveThumbnail(name, jpeg) ? name : nil
    }

    nonisolated private static func squareJPEG(_ data: Data) -> Data? {
        let options = [kCGImageSourceShouldCache: false] as CFDictionary
        guard let source = CGImageSourceCreateWithData(data as CFData, options) else { return nil }
        let thumbOptions = [
            kCGImageSourceCreateThumbnailFromImageAlways: true,
            kCGImageSourceCreateThumbnailWithTransform: true,
            kCGImageSourceShouldCacheImmediately: true,
            // The short side must reach 160 px after cropping to square.
            kCGImageSourceThumbnailMaxPixelSize: thumbnailPixels * 2,
        ] as CFDictionary
        guard let cg = CGImageSourceCreateThumbnailAtIndex(source, 0, thumbOptions) else { return nil }
        let image = UIImage(cgImage: cg)
        let side = thumbnailPixels
        let format = UIGraphicsImageRendererFormat()
        format.scale = 1
        format.opaque = true
        let square = UIGraphicsImageRenderer(size: CGSize(width: side, height: side), format: format).image { _ in
            let scale = max(side / image.size.width, side / image.size.height)
            let size = CGSize(width: image.size.width * scale, height: image.size.height * scale)
            image.draw(in: CGRect(x: (side - size.width) / 2, y: (side - size.height) / 2, width: size.width, height: size.height))
        }
        return square.jpegData(compressionQuality: 0.75)
    }

    nonisolated private static func hex(_ color: UIColor) -> UInt32 {
        var r: CGFloat = 0, g: CGFloat = 0, b: CGFloat = 0, a: CGFloat = 0
        color.getRed(&r, green: &g, blue: &b, alpha: &a)
        func byte(_ v: CGFloat) -> UInt32 { UInt32(max(0, min(255, (v * 255).rounded()))) }
        return byte(r) << 16 | byte(g) << 8 | byte(b)
    }
}
