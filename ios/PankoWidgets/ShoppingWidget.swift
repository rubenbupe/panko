import SwiftUI
import WidgetKit

/// "Shopping list": what's left to buy; each row is a button that checks it off (iOS 17+).
struct ShoppingWidget: Widget {
    var body: some WidgetConfiguration {
        StaticConfiguration(kind: WidgetStore.shoppingKind, provider: ShoppingProvider()) { entry in
            ShoppingWidgetView(entry: entry)
        }
        .configurationDisplayName("Lista de la compra")
        .description("Lo que te queda por comprar. Toca un artículo para marcarlo.")
        .supportedFamilies([.systemSmall, .systemMedium, .systemLarge])
    }
}

struct ShoppingEntry: TimelineEntry {
    let date: Date
    let snapshot: WidgetSnapshot
    let pending: Set<String>
}

struct ShoppingProvider: TimelineProvider {
    func placeholder(in context: Context) -> ShoppingEntry {
        ShoppingEntry(date: Date(), snapshot: .sample(), pending: [])
    }

    func getSnapshot(in context: Context, completion: @escaping (ShoppingEntry) -> Void) {
        let stored = WidgetStore.loadSnapshot()
        if context.isPreview && (stored?.shopping.isEmpty ?? true) {
            completion(ShoppingEntry(date: Date(), snapshot: .sample(), pending: []))
        } else {
            completion(current())
        }
    }

    /// No expiry: the app reloads the widget when the list changes (and so does the button itself when tapped).
    func getTimeline(in context: Context, completion: @escaping (Timeline<ShoppingEntry>) -> Void) {
        completion(Timeline(entries: [current()], policy: .never))
    }

    private func current() -> ShoppingEntry {
        ShoppingEntry(date: Date(), snapshot: WidgetStore.loadSnapshot() ?? .empty,
                      pending: Set(WidgetStore.pendingToggles().map(\.id)))
    }
}

struct ShoppingWidgetView: View {
    let entry: ShoppingEntry
    @Environment(\.widgetFamily) private var family
    @Environment(\.widgetRenderingMode) private var mode

    var body: some View {
        ShoppingWidgetContent(snapshot: entry.snapshot, pending: entry.pending, family: family, mode: mode)
            .widgetURL(URL(string: "panko://shopping"))
            .containerBackground(for: .widget) { WidgetBackground() }
    }
}
