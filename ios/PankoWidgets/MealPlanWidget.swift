import SwiftUI
import WidgetKit

/// "Meal plan": today (small, medium and Lock Screen) or the week from today (large).
/// Reads the snapshot written by the app (`WidgetStore`) and rolls over at midnight without opening the app.
struct MealPlanWidget: Widget {
    var body: some WidgetConfiguration {
        StaticConfiguration(kind: WidgetStore.planKind, provider: MealPlanProvider()) { entry in
            MealPlanWidgetView(entry: entry)
        }
        .configurationDisplayName("Plan de comidas")
        .description("Tu plan de comidas de un vistazo")
        .supportedFamilies([.systemSmall, .systemMedium, .systemLarge, .accessoryRectangular, .accessoryInline])
    }
}

struct PlanTimelineEntry: TimelineEntry {
    let date: Date
    let snapshot: WidgetSnapshot
}

struct MealPlanProvider: TimelineProvider {
    func placeholder(in context: Context) -> PlanTimelineEntry {
        PlanTimelineEntry(date: Date(), snapshot: .sample())
    }

    func getSnapshot(in context: Context, completion: @escaping (PlanTimelineEntry) -> Void) {
        let stored = WidgetStore.loadSnapshot()
        // In the widget gallery, with an empty plan, the sample is shown.
        let snapshot = context.isPreview && (stored?.plan.isEmpty ?? true) ? .sample() : (stored ?? .empty)
        completion(PlanTimelineEntry(date: Date(), snapshot: snapshot))
    }

    /// One entry now and another at each midnight of the next week (the snapshot carries 14 days).
    func getTimeline(in context: Context, completion: @escaping (Timeline<PlanTimelineEntry>) -> Void) {
        let snapshot = WidgetStore.loadSnapshot() ?? .empty
        let calendar = WidgetDates.calendar
        let now = Date()
        let today = calendar.startOfDay(for: now)
        var entries = [PlanTimelineEntry(date: now, snapshot: snapshot)]
        for offset in 1...7 {
            if let midnight = calendar.date(byAdding: .day, value: offset, to: today) {
                entries.append(PlanTimelineEntry(date: midnight, snapshot: snapshot))
            }
        }
        completion(Timeline(entries: entries, policy: .atEnd))
    }
}

struct MealPlanWidgetView: View {
    let entry: PlanTimelineEntry
    @Environment(\.widgetFamily) private var family
    @Environment(\.widgetRenderingMode) private var mode

    var body: some View {
        let content = MealPlanWidgetContent(snapshot: entry.snapshot, date: entry.date, family: family, mode: mode)
        content
            .widgetURL(content.tapURL)
            .containerBackground(for: .widget) {
                if family.isAccessory { Color.clear } else { WidgetBackground() }
            }
    }
}

extension WidgetFamily {
    var isAccessory: Bool {
        switch self {
        case .accessoryCircular, .accessoryRectangular, .accessoryInline: true
        default: false
        }
    }
}

/// Full-color widget background. In the iOS 26 clear / tinted styles the system
/// replaces it with its glass (that's why it goes in `containerBackground`).
struct WidgetBackground: View {
    var body: some View {
        Color(uiColor: .systemBackground)
    }
}
