import SwiftUI
import SwiftData
import PankoKit

/// «Keep cooking» card on the library: the cooking session closed halfway (`CookHistory.resume`), with buttons to
/// reopen it where it was left or to dismiss it.
struct CookResumeCard: View {
    @Environment(\.modelContext) private var context
    @AppStorage("recipe.units") private var units: UnitSystem = .original
    @State private var resume = CookHistory.resume
    @State private var session: ResumedCook?

    private struct ResumedCook: Identifiable {
        let id = UUID()
        let value: CookResume.Session
    }

    var body: some View {
        Group {
            if let resume, let resumed = CookResume.session(resume, in: context) {
                card(resume, resumed)
            }
        }
        .onReceive(NotificationCenter.default.publisher(for: CookHistory.didChange)) { _ in resume = CookHistory.resume }
        .fullScreenCover(item: $session) { s in
            CookModeView(items: s.value.items, units: units, current: s.value.current, pages: s.value.pages)
        }
    }

    private func card(_ resume: CookHistory.Resume, _ resumed: CookResume.Session) -> some View {
        let item = resumed.items[min(resumed.current, resumed.items.count - 1)]
        let total = item.recipe.stepLines.filter { !IngredientParser.isSection($0) }.count
        let step = min((resumed.pages[item.id] ?? 0) + 1, max(total, 1))
        let subtitle = resumed.items.count == 1
            ? String(localized: "Paso \(step) de \(max(total, 1)) · \(item.recipe.title)")
            : String(localized: "\(resumed.items.count) recetas · \(item.recipe.title)")
        return HStack(spacing: 12) {
            RecipeThumbnail(recipe: item.recipe, side: 52)
            VStack(alignment: .leading, spacing: 2) {
                Text("Seguir cocinando").font(.headline)
                Text(subtitle).font(.subheadline).foregroundStyle(.secondary).lineLimit(1)
            }
            Spacer(minLength: 0)
            Button { session = ResumedCook(value: resumed) } label: {
                Image(systemName: "play.fill").font(.body.weight(.semibold)).frame(width: 30, height: 30)
            }
            .nativeProminentButton()
            .buttonBorderShape(.circle)
            .accessibilityLabel("Seguir cocinando")
            Button { CookHistory.saveResume(nil) } label: {
                Image(systemName: "xmark").font(.footnote.weight(.bold)).foregroundStyle(.secondary).frame(width: 30, height: 30)
            }
            .buttonStyle(.plain)
            .accessibilityLabel("Descartar la sesión")
        }
        .padding(12)
        .cardBackground(radius: 22)
    }
}
