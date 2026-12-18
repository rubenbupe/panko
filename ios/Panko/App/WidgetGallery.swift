#if DEBUG
import SwiftUI
import WidgetKit

/// Development only: draws the widgets with the real `WidgetStore` snapshot (or the sample one) to
/// review them in the simulator without adding them to the Home Screen. `-widgetGallery <page>`:
/// `today`, `week`, `shopping`, `lock` or `clear` (approximation of the clear / tinted style).
struct WidgetGalleryView: View {
    let page: String
    @State private var snapshot: WidgetSnapshot?
    @Environment(\.dismiss) private var dismiss

    // Sizes for a 402 pt-wide iPhone (approx.).
    private let small = CGSize(width: 164, height: 164)
    private let medium = CGSize(width: 348, height: 164)
    private let large = CGSize(width: 348, height: 366)
    private var date: Date { Date() }

    var body: some View {
        ScrollView {
            VStack(spacing: 18) {
                if let snapshot { content(snapshot) } else { ProgressView() }
            }
            .padding(.vertical, 24)
            .frame(maxWidth: .infinity)
        }
        .background(wallpaper.ignoresSafeArea())
        .task {
            await WidgetSnapshotWriter.shared.refreshNow()
            let stored = WidgetStore.loadSnapshot()
            snapshot = LaunchArgs.has("-widgetSample") || stored == nil ? .sample() : stored
        }
    }

    @ViewBuilder private var wallpaper: some View {
        if page == "clear" || page == "lock" {
            LinearGradient(colors: [Color(red: 0.12, green: 0.25, blue: 0.45), Color(red: 0.55, green: 0.3, blue: 0.5),
                                    Color(red: 0.95, green: 0.6, blue: 0.35)], startPoint: .top, endPoint: .bottom)
        } else {
            Color(uiColor: .systemGroupedBackground)
        }
    }

    @ViewBuilder private func content(_ s: WidgetSnapshot) -> some View {
        switch page {
        case "week":
            tile(large) { MealPlanWidgetContent(snapshot: s, date: date, family: .systemLarge, mode: .fullColor) }
            tile(medium, dark: true) { MealPlanWidgetContent(snapshot: s, date: date, family: .systemMedium, mode: .fullColor) }
        case "shopping":
            HStack(spacing: 18) {
                tile(small) { ShoppingWidgetContent(snapshot: s, pending: [], family: .systemSmall, mode: .fullColor) }
                tile(small, dark: true) { ShoppingWidgetContent(snapshot: s, pending: [], family: .systemSmall, mode: .fullColor) }
            }
            tile(medium) { ShoppingWidgetContent(snapshot: s, pending: [], family: .systemMedium, mode: .fullColor) }
            tile(large) { ShoppingWidgetContent(snapshot: s, pending: [], family: .systemLarge, mode: .fullColor) }
        case "lock":
            lockTile(CGSize(width: 172, height: 76)) {
                MealPlanWidgetContent(snapshot: s, date: date, family: .accessoryRectangular, mode: .vibrant)
            }
            lockTile(CGSize(width: 300, height: 22)) {
                MealPlanWidgetContent(snapshot: s, date: date, family: .accessoryInline, mode: .vibrant)
            }
            lockTile(CGSize(width: 172, height: 76)) {
                MealPlanWidgetContent(snapshot: .empty, date: date, family: .accessoryRectangular, mode: .vibrant)
            }
        case "clear":
            HStack(spacing: 18) {
                glassTile(small) { MealPlanWidgetContent(snapshot: s, date: date, family: .systemSmall, mode: .accented) }
                glassTile(small) { ShoppingWidgetContent(snapshot: s, pending: [], family: .systemSmall, mode: .accented) }
            }
            glassTile(large) { MealPlanWidgetContent(snapshot: s, date: date, family: .systemLarge, mode: .accented) }
        default:
            HStack(spacing: 18) {
                tile(small) { MealPlanWidgetContent(snapshot: s, date: date, family: .systemSmall, mode: .fullColor) }
                tile(small, dark: true) { MealPlanWidgetContent(snapshot: s, date: date, family: .systemSmall, mode: .fullColor) }
            }
            tile(medium) { MealPlanWidgetContent(snapshot: s, date: date, family: .systemMedium, mode: .fullColor) }
            HStack(spacing: 18) {
                tile(small) { MealPlanWidgetContent(snapshot: .empty, date: date, family: .systemSmall, mode: .fullColor) }
                tile(small) { MealPlanWidgetContent(snapshot: s, date: date.addingTimeInterval(86_400 * 2), family: .systemSmall, mode: .fullColor) }
            }
        }
    }

    private func tile(_ size: CGSize, dark: Bool = false, @ViewBuilder _ body: () -> some View) -> some View {
        body()
            .padding(16)
            .frame(width: size.width, height: size.height)
            .background(Color(uiColor: .systemBackground))
            .clipShape(RoundedRectangle(cornerRadius: 24, style: .continuous))
            .environment(\.colorScheme, dark ? .dark : .light)
            .shadow(color: .black.opacity(0.08), radius: 8, y: 2)
    }

    private func glassTile(_ size: CGSize, @ViewBuilder _ body: () -> some View) -> some View {
        body()
            .padding(16)
            .frame(width: size.width, height: size.height)
            .foregroundStyle(.white)
            .background(.ultraThinMaterial)
            .clipShape(RoundedRectangle(cornerRadius: 24, style: .continuous))
            .environment(\.colorScheme, .dark)
    }

    private func lockTile(_ size: CGSize, @ViewBuilder _ body: () -> some View) -> some View {
        body()
            .frame(width: size.width, height: size.height, alignment: .leading)
            .foregroundStyle(.white)
            .environment(\.colorScheme, .dark)
            .padding(8)
            .background(.white.opacity(0.08), in: RoundedRectangle(cornerRadius: 12))
    }
}
#endif
