import SwiftUI
import WidgetKit
import AppIntents
import UIKit

// Views for the "Meal plan" and "Shopping list" widgets. They live in `Shared/` so the app
// can draw them in its debug gallery (`-widgetGallery`); the family and rendering mode
// arrive as parameters (in the extension they are read from the WidgetKit environment, see `PankoWidgets/`).

// MARK: - Shared pieces

extension WidgetSnapshot {
    var accentUIColor: UIColor {
        let light = accentLight, dark = accentDark
        return UIColor { traits in
            UIColor(widgetHex: traits.userInterfaceStyle == .dark ? dark : light)
        }
    }

    var accent: Color { Color(uiColor: accentUIColor) }

    func plan(on date: Date) -> [WidgetPlanItem] { plan[WidgetDates.key(date)] ?? [] }
}

extension UIColor {
    convenience init(widgetHex hex: UInt32) {
        self.init(red: CGFloat((hex >> 16) & 0xFF) / 255, green: CGFloat((hex >> 8) & 0xFF) / 255,
                  blue: CGFloat(hex & 0xFF) / 255, alpha: 1)
    }
}

/// Style by rendering mode: in full color the accent is used; in the tinted / clear modes
/// (`accented`) and on the Lock Screen (`vibrant`) the system sets the color, so we only mark what is
/// "accent" (`widgetAccentable`) and play with opacity.
struct WidgetPalette {
    let accent: Color
    /// The accent as text/icon colour (deeper in light mode, see `AccentContrast`).
    let ink: Color
    /// Content over a solid accent fill.
    let onAccent: Color
    let mode: WidgetRenderingMode
    /// Accent key (`BrandPalette`), for the recipe artwork.
    let accentKey: String

    init(accent: UIColor, accentKey: String = BrandPalette.fallbackKey, mode: WidgetRenderingMode) {
        self.accentKey = accentKey
        self.accent = Color(uiColor: accent)
        self.ink = Color(uiColor: AccentContrast.dynamicInk(accent))
        self.onAccent = Color(uiColor: AccentContrast.dynamicOnAccent(accent))
        self.mode = mode
    }

    var isFullColor: Bool { mode == .fullColor }
    var tint: Color { isFullColor ? ink : .primary }
    /// Soft fill for pills and placeholders.
    var softFill: Color { isFullColor ? accent.opacity(0.16) : Color.primary.opacity(0.14) }
    var neutralFill: Color { isFullColor ? Color(uiColor: .tertiarySystemFill) : Color.primary.opacity(0.1) }
}

/// Rounded thumbnail from `WidgetStore`, or the recipe artwork if it has no photo (a flat monogram in tinted /
/// clear mode, where a gradient would render as a blob).
struct WidgetThumbnail: View {
    let item: WidgetPlanItem
    let size: CGFloat
    let palette: WidgetPalette

    var body: some View {
        Group {
            if let name = item.thumbnail, let data = WidgetStore.thumbnailData(name),
               let image = UIImage(data: data) {
                Self.styled(Image(uiImage: image).resizable())
            } else if palette.isFullColor {
                RecipeArtwork(title: item.title, accent: palette.accentKey)
            } else {
                ZStack {
                    palette.softFill
                    Text(RecipeArtwork.initial(of: item.title) ?? "P")
                        .font(.system(size: size * 0.41, weight: .semibold, design: .serif))
                        .foregroundStyle(palette.tint)
                        .widgetAccentable()
                }
            }
        }
        .frame(width: size, height: size)
        .clipShape(RoundedRectangle(cornerRadius: size * 0.26, style: .continuous))
    }

    /// In tinted / clear mode (iOS 18+) the photo keeps its colours instead of turning into a flat blob or grey.
    @ViewBuilder
    private static func styled(_ image: Image) -> some View {
        if #available(iOS 18.0, *) {
            image.widgetAccentedRenderingMode(.fullColor).scaledToFill()
        } else {
            image.scaledToFill()
        }
    }
}

/// Wraps in `Link` when there is a recipe (in the small widget only `widgetURL` works).
struct WidgetLinkIfPossible<Content: View>: View {
    let url: URL?
    let enabled: Bool
    @ViewBuilder let content: Content

    var body: some View {
        if enabled, let url {
            // `.plain`: without the link tint (titles use the primary color).
            Link(destination: url) { content }
                .buttonStyle(.plain)
        } else if let url, #available(iOS 18, *) {
            // In the small widget `Link` doesn't work (there's only one `widgetURL` for the whole widget), but
            // intent buttons do: each row opens its own recipe.
            Button(intent: OpenWidgetURLIntent(url: url)) { content }
                .buttonStyle(.plain)
        } else {
            content
        }
    }
}

/// Opens a Panko link from a widget button (rows of the small widget).
@available(iOS 18, *)
struct OpenWidgetURLIntent: AppIntent {
    static let title: LocalizedStringResource = "Abrir en Panko"
    static let isDiscoverable = false

    @Parameter(title: "Enlace") var url: URL

    init() {}
    init(url: URL) { self.url = url }

    func perform() async throws -> some IntentResult & OpensIntent {
        .result(opensIntent: OpenURLIntent(url))
    }
}

// MARK: - Meal plan

struct MealPlanWidgetContent: View {
    let snapshot: WidgetSnapshot
    let date: Date
    let family: WidgetFamily
    let mode: WidgetRenderingMode

    private var palette: WidgetPalette { WidgetPalette(accent: snapshot.accentUIColor, accentKey: BrandPalette.key(forHex: snapshot.accentLight), mode: mode) }
    private var today: [WidgetPlanItem] { snapshot.plan(on: date) }
    private var recipes: [WidgetPlanItem] { today.filter { !$0.isNote } }

    var body: some View {
        switch family {
        case .systemLarge, .systemExtraLarge: MealPlanWeekView(snapshot: snapshot, date: date, palette: palette)
        case .accessoryRectangular: rectangular
        case .accessoryInline: inline
        case .accessoryCircular: circular
        default: todayView
        }
    }

    /// Destination when tapping the whole widget: today's recipe (the first if there are several; in the medium one each row
    /// opens its own). Only with no recipes today is the plan opened.
    var tapURL: URL {
        if let url = recipes.first(where: { $0.url != nil })?.url { return url }
        return URL(string: "panko://plan/today")!
    }

    // MARK: Today (small and medium)

    private var isSmall: Bool { family == .systemSmall }
    private var limit: Int { isSmall ? 3 : (today.count > 3 ? 6 : 3) }
    private var useGrid: Bool { !isSmall && today.count > 3 }

    private var todayView: some View {
        VStack(alignment: .leading, spacing: isSmall ? 8 : 10) {
            HStack(alignment: .firstTextBaseline) {
                Text(WidgetDates.header(date))
                    .font(.system(size: isSmall ? 15 : 16, weight: .bold, design: .rounded))
                    .foregroundStyle(palette.tint)
                    .widgetAccentable()
                    .lineLimit(1)
                Spacer(minLength: 4)
                if !isSmall {
                    Text("Plan de comidas")
                        .font(.caption.weight(.semibold))
                        .foregroundStyle(.secondary)
                        .lineLimit(1)
                }
            }
            if today.isEmpty {
                // sits where the first recipe would, right under the date
                emptyDay
            } else {
                let shown = Array(today.prefix(limit))
                if useGrid {
                    LazyVGrid(columns: [GridItem(.flexible(), spacing: 10, alignment: .leading),
                                        GridItem(.flexible(), spacing: 10, alignment: .leading)],
                              alignment: .leading, spacing: 8) {
                        ForEach(shown) { row($0, thumb: 30) }
                    }
                } else {
                    VStack(alignment: .leading, spacing: isSmall ? 7 : 8) {
                        ForEach(shown) { row($0, thumb: isSmall ? 30 : 36) }
                    }
                }
                Spacer(minLength: 0)
                if today.count > shown.count {
                    Text("\(today.count - shown.count) más")
                        .font(.caption2.weight(.semibold))
                        .foregroundStyle(.secondary)
                }
            }
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
    }

    private var emptyDay: some View {
        HStack(spacing: 8) {
            Image(systemName: "fork.knife")
                .font(.system(size: 13, weight: .semibold))
                .foregroundStyle(palette.isFullColor ? palette.onAccent : palette.tint)
                .widgetAccentable()
                .frame(width: 30, height: 30)
                .background(palette.isFullColor ? palette.accent : palette.softFill,
                            in: RoundedRectangle(cornerRadius: 8, style: .continuous))
            Text("Sin recetas")
                .font(.subheadline.weight(.medium))
                .foregroundStyle(.secondary)
        }
    }

    @ViewBuilder
    private func row(_ item: WidgetPlanItem, thumb: CGFloat) -> some View {
        WidgetLinkIfPossible(url: item.url, enabled: !isSmall) {
            if item.isNote {
                Text(item.title)
                    .font(.system(size: isSmall ? 13 : 14))
                    .foregroundStyle(.secondary)
                    .lineLimit(2)
                    .frame(maxWidth: .infinity, minHeight: thumb * 0.8, alignment: .leading)
            } else {
                HStack(spacing: 8) {
                    WidgetThumbnail(item: item, size: thumb, palette: palette)
                    Text(item.title)
                        .font(.system(size: isSmall ? 13 : 14, weight: .semibold))
                        .foregroundStyle(.primary)
                        .lineLimit(2)
                        .minimumScaleFactor(0.9)
                        .frame(maxWidth: .infinity, alignment: .leading)
                }
            }
        }
    }

    // MARK: Lock Screen

    private var rectangular: some View {
        VStack(alignment: .leading, spacing: 1) {
            HStack(spacing: 4) {
                Image(systemName: "fork.knife")
                Text(WidgetDates.header(date))
            }
            .font(.system(size: 14, weight: .bold, design: .rounded))
            .widgetAccentable()
            if today.isEmpty {
                Text("Sin recetas").foregroundStyle(.secondary)
            } else {
                ForEach(today.prefix(2)) { item in
                    Text(item.title)
                        .foregroundStyle(item.isNote ? .secondary : .primary)
                        .lineLimit(1)
                }
                if today.count > 2 {
                    Text("\(today.count - 2) más").foregroundStyle(.secondary)
                }
            }
        }
        .font(.system(size: 14))
        .frame(maxWidth: .infinity, alignment: .leading)
    }

    private var inline: some View {
        Label {
            if recipes.isEmpty {
                Text("Sin recetas")
            } else if recipes.count == 1 {
                Text(recipes[0].title)
            } else {
                Text("\(recipes.count) recetas · \(recipes[0].title)")
            }
        } icon: {
            Image(systemName: "fork.knife")
        }
    }

    private var circular: some View {
        ZStack {
            AccessoryWidgetBackground()
            VStack(spacing: 0) {
                Image(systemName: "fork.knife").font(.system(size: 13, weight: .semibold))
                Text("\(recipes.count)").font(.system(size: 18, weight: .bold, design: .rounded))
            }
        }
    }
}

/// Whole week (large widget): one row per day with the day pill and its recipes.
struct MealPlanWeekView: View {
    let snapshot: WidgetSnapshot
    let date: Date
    let palette: WidgetPalette

    private var days: [Date] {
        let calendar = WidgetDates.calendar
        let start = calendar.startOfDay(for: date)
        return (0..<7).compactMap { calendar.date(byAdding: .day, value: $0, to: start) }
    }

    var body: some View {
        VStack(spacing: 5) {
            ForEach(Array(days.enumerated()), id: \.offset) { index, day in
                dayRow(day, isToday: index == 0)
                    .frame(maxHeight: .infinity)
            }
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity)
    }

    private func dayRow(_ day: Date, isToday: Bool) -> some View {
        let items = snapshot.plan(on: day)
        let recipes = items.filter { !$0.isNote }
        let notes = items.filter(\.isNote)
        return HStack(spacing: 10) {
            pill(day, isToday: isToday)
            if items.isEmpty {
                Text("Sin recetas")
                    .font(.system(size: 13))
                    .foregroundStyle(.tertiary)
                    .frame(maxWidth: .infinity, alignment: .leading)
            } else if recipes.isEmpty {
                Text(notes.map(\.title).joined(separator: " · "))
                    .font(.system(size: 13))
                    .foregroundStyle(.secondary)
                    .lineLimit(2)
                    .frame(maxWidth: .infinity, alignment: .leading)
            } else {
                HStack(spacing: 8) {
                    let shown = Array(recipes.prefix(2))
                    ForEach(shown) { item in
                        WidgetLinkIfPossible(url: item.url, enabled: true) {
                            HStack(spacing: 6) {
                                WidgetThumbnail(item: item, size: 30, palette: palette)
                                Text(item.title)
                                    .font(.system(size: 12.5, weight: .semibold))
                                    .foregroundStyle(.primary)
                                    .lineLimit(2)
                                    .frame(maxWidth: .infinity, alignment: .leading)
                            }
                        }
                    }
                    if recipes.count > shown.count {
                        Text("+\(recipes.count - shown.count)")
                            .font(.system(size: 12, weight: .semibold, design: .rounded))
                            .foregroundStyle(.secondary)
                    } else if shown.count == 1, !notes.isEmpty {
                        // One recipe and notes: the notes as secondary text alongside.
                        Text(notes.map(\.title).joined(separator: " · "))
                            .font(.system(size: 12))
                            .foregroundStyle(.secondary)
                            .lineLimit(2)
                            .frame(maxWidth: .infinity, alignment: .leading)
                    }
                }
                .frame(maxWidth: .infinity, alignment: .leading)
            }
        }
    }

    private func pill(_ day: Date, isToday: Bool) -> some View {
        VStack(spacing: -1) {
            Text(WidgetDates.weekday(day))
                .font(.system(size: 10.5, weight: .semibold))
                .textCase(.uppercase)
            Text("\(WidgetDates.calendar.component(.day, from: day))")
                .font(.system(size: 17, weight: .bold, design: .rounded))
        }
        .foregroundStyle(isToday && palette.isFullColor ? palette.onAccent : (isToday ? Color.primary : Color.secondary))
        .frame(width: 42)
        .frame(maxHeight: .infinity)
        .background {
            RoundedRectangle(cornerRadius: 11, style: .continuous)
                .fill(isToday ? (palette.isFullColor ? palette.accent : Color.primary.opacity(0.22)) : palette.neutralFill)
                .widgetAccentable(isToday)
        }
    }
}

// MARK: - Shopping list

struct ShoppingWidgetContent: View {
    let snapshot: WidgetSnapshot
    /// Items checked off in the widget that the app hasn't applied yet (hidden right away).
    let pending: Set<String>
    let family: WidgetFamily
    let mode: WidgetRenderingMode

    private var palette: WidgetPalette { WidgetPalette(accent: snapshot.accentUIColor, accentKey: BrandPalette.key(forHex: snapshot.accentLight), mode: mode) }
    private var items: [WidgetShoppingItem] { snapshot.shopping.filter { !pending.contains($0.id) } }
    private var total: Int {
        max(items.count, snapshot.shoppingCount - snapshot.shopping.filter { pending.contains($0.id) }.count)
    }

    private var limit: Int {
        switch family {
        case .systemSmall: 4
        case .systemMedium: 8
        default: 12
        }
    }

    var body: some View {
        VStack(alignment: .leading, spacing: family == .systemSmall ? 7 : 9) {
            header
            if items.isEmpty {
                // sits where the first item would, right under the header
                empty
            } else {
                let shown = Array(items.prefix(limit))
                if family == .systemMedium {
                    let half = Int((Double(shown.count) / 2).rounded(.up))
                    HStack(alignment: .top, spacing: 12) {
                        column(Array(shown.prefix(half)))
                        column(Array(shown.dropFirst(half)))
                    }
                } else {
                    column(shown)
                }
                Spacer(minLength: 0)
                if total > shown.count {
                    Text("\(total - shown.count) más")
                        .font(.caption2.weight(.semibold))
                        .foregroundStyle(.secondary)
                }
            }
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
    }

    private var header: some View {
        HStack(spacing: 6) {
            Image(systemName: "cart.fill")
                .font(.system(size: 13, weight: .semibold))
                .foregroundStyle(palette.tint)
                .widgetAccentable()
            Text("Compra")
                .font(.system(size: 15, weight: .bold, design: .rounded))
                .foregroundStyle(palette.tint)
                .widgetAccentable()
            Spacer(minLength: 4)
            if total > 0 {
                Text("\(total)")
                    .font(.system(size: 13, weight: .semibold, design: .rounded).monospacedDigit())
                    .foregroundStyle(.secondary)
            }
        }
    }

    private var empty: some View {
        VStack(alignment: .leading, spacing: 4) {
            Image(systemName: "checkmark.circle")
                .font(.system(size: 22, weight: .medium))
                .foregroundStyle(palette.tint)
                .widgetAccentable()
            Text("Nada que comprar")
                .font(.subheadline.weight(.medium))
                .foregroundStyle(.secondary)
        }
    }

    private func column(_ list: [WidgetShoppingItem]) -> some View {
        VStack(alignment: .leading, spacing: family == .systemSmall ? 6 : 7) {
            ForEach(list) { row($0) }
        }
        .frame(maxWidth: .infinity, alignment: .topLeading)
    }

    private func row(_ item: WidgetShoppingItem) -> some View {
        Button(intent: ToggleShoppingItemIntent(itemID: item.id)) {
            HStack(spacing: 7) {
                Image(systemName: "circle")
                    .font(.system(size: 15, weight: .regular))
                    .foregroundStyle(palette.isFullColor ? AnyShapeStyle(palette.ink) : AnyShapeStyle(.secondary))
                    .widgetAccentable()
                label(item)
                    .font(.system(size: 13.5))
                    .foregroundStyle(.primary)
                    .lineLimit(1)
                    .frame(maxWidth: .infinity, alignment: .leading)
            }
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .invalidatableContent()
    }

    private func label(_ item: WidgetShoppingItem) -> Text {
        guard let quantity = item.quantity else { return Text(item.name) }
        return Text(quantity).fontWeight(.semibold) + Text(" ") + Text(item.name)
    }
}

// MARK: - Sample data (widget gallery and preview)

extension WidgetSnapshot {
    static func sample(from date: Date = Date()) -> WidgetSnapshot {
        let calendar = WidgetDates.calendar
        let start = calendar.startOfDay(for: date)
        func day(_ offset: Int) -> String { WidgetDates.key(calendar.date(byAdding: .day, value: offset, to: start) ?? start) }
        func recipe(_ title: String, _ n: Int) -> WidgetPlanItem {
            WidgetPlanItem(id: "s\(n)", recipeID: nil, title: title, isNote: false, meal: nil, thumbnail: nil)
        }
        return WidgetSnapshot(
            generatedAt: date, accentLight: 0xFFC67A, accentDark: 0xFFC67A,
            plan: [
                day(0): [recipe(String(localized: "Tortilla de patatas"), 1), recipe(String(localized: "Ensalada de tomate"), 2)],
                day(1): [recipe(String(localized: "Pollo al curry"), 3)],
                day(3): [WidgetPlanItem(id: "n1", recipeID: nil, title: String(localized: "Cena fuera", comment: "nota de ejemplo del plan en la galería de widgets"), isNote: true, meal: nil, thumbnail: nil)],
                day(4): [recipe(String(localized: "Lentejas"), 4), recipe(String(localized: "Bizcocho de yogur"), 5)],
            ],
            shopping: [
                WidgetShoppingItem(id: "a", name: String(localized: "tomates", comment: "artículo de ejemplo de la compra en la galería de widgets"), quantity: "4"),
                WidgetShoppingItem(id: "b", name: String(localized: "leche", comment: "artículo de ejemplo de la compra en la galería de widgets"), quantity: "1 l"),
                WidgetShoppingItem(id: "c", name: String(localized: "pan", comment: "artículo de ejemplo de la compra en la galería de widgets"), quantity: nil),
                WidgetShoppingItem(id: "d", name: String(localized: "huevos", comment: "artículo de ejemplo de la compra en la galería de widgets"), quantity: "12"),
                WidgetShoppingItem(id: "e", name: String(localized: "aceite de oliva", comment: "artículo de ejemplo de la compra en la galería de widgets"), quantity: nil),
            ],
            shoppingCount: 5)
    }
}
