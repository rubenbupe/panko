// iOS only: Mac Catalyst has no Live Activities or Control Center controls.
#if !targetEnvironment(macCatalyst)
import SwiftUI
import WidgetKit
import ActivityKit
import AppIntents

/// Cook mode on the Lock Screen and Dynamic Island: recipe, "Step N of M", step text
/// (3 lines), progress and Previous / Next buttons (or "Next recipe" / "Finish").
struct CookingLiveActivity: Widget {
    var body: some WidgetConfiguration {
        ActivityConfiguration(for: CookingActivityAttributes.self) { context in
            CookingLockScreenView(attributes: context.attributes, state: context.state)
                .activityBackgroundTint(Color.black.opacity(0.78))
                .activitySystemActionForegroundColor(Color(pankoHex: context.attributes.accentHex))
                .widgetURL(URL(string: "panko://cook"))
        } dynamicIsland: { context in
            let accent = Color(pankoHex: context.attributes.accentHex)
            let state = context.state
            return DynamicIsland {
                DynamicIslandExpandedRegion(.leading) {
                    RecipeThumb(data: state.thumbnail, title: state.recipeTitle, accentHex: context.attributes.accentHex, size: 36)
                        .padding(.leading, 4)
                }
                DynamicIslandExpandedRegion(.center) {
                    Text(state.recipeTitle)
                        .font(.subheadline.weight(.semibold))
                        .lineLimit(1)
                        .frame(maxWidth: .infinity, alignment: .leading)
                }
                DynamicIslandExpandedRegion(.trailing) {
                    Text("Paso \(state.stepIndex + 1)/\(state.stepCount)")
                        .font(.caption.weight(.semibold).monospacedDigit())
                        .foregroundStyle(accent)
                        .padding(.trailing, 4)
                }
                DynamicIslandExpandedRegion(.bottom) {
                    VStack(alignment: .leading, spacing: 10) {
                        Text(state.stepText)
                            .font(.subheadline)
                            .foregroundStyle(.white.opacity(0.85))
                            .lineLimit(2)
                            .frame(maxWidth: .infinity, alignment: .leading)
                        CookButtonsRow(sessionID: context.attributes.sessionID, state: state, accent: accent)
                    }
                    .padding(.horizontal, 4)
                }
            } compactLeading: {
                Image(systemName: "fork.knife")
                    .font(.system(size: 13, weight: .semibold))
                    .foregroundStyle(accent)
            } compactTrailing: {
                Text("\(state.stepIndex + 1)/\(state.stepCount)")
                    .font(.system(size: 14, weight: .semibold, design: .rounded).monospacedDigit())
                    .foregroundStyle(accent)
            } minimal: {
                Text("\(state.stepIndex + 1)")
                    .font(.system(size: 14, weight: .bold, design: .rounded).monospacedDigit())
                    .foregroundStyle(accent)
            }
            .keylineTint(accent)
        }
    }
}

struct CookingLockScreenView: View {
    let attributes: CookingActivityAttributes
    let state: CookingActivityAttributes.ContentState

    private var accent: Color { Color(pankoHex: attributes.accentHex) }

    var body: some View {
        VStack(alignment: .leading, spacing: 10) {
            HStack(spacing: 8) {
                RecipeThumb(data: state.thumbnail, title: state.recipeTitle, accentHex: attributes.accentHex, size: 22)
                Text(state.recipeTitle)
                    .font(.subheadline.weight(.semibold))
                    .foregroundStyle(.white.opacity(0.62))
                    .lineLimit(1)
                Spacer(minLength: 4)
                Text("Paso \(state.stepIndex + 1) de \(state.stepCount)")
                    .font(.subheadline.weight(.semibold).monospacedDigit())
                    .foregroundStyle(.white.opacity(0.45))
                    .lineLimit(1)
                    .layoutPriority(1)
            }
            Text(state.stepText)
                .font(.system(size: 15))
                .foregroundStyle(.white.opacity(0.85))
                .lineLimit(3)
                .frame(maxWidth: .infinity, minHeight: 40, alignment: .topLeading)
            ProgressView(value: state.progress)
                .tint(accent)
                .scaleEffect(x: 1, y: 0.7, anchor: .center)
            CookButtonsRow(sessionID: attributes.sessionID, state: state, accent: accent)
        }
        .padding(16)
    }
}

struct CookButtonsRow: View {
    let sessionID: String
    let state: CookingActivityAttributes.ContentState
    let accent: Color

    var body: some View {
        HStack {
            Button(intent: CookPreviousStepLiveIntent(sessionID: sessionID)) {
                Label("Anterior", systemImage: "arrow.left")
                    .font(.system(size: 15, weight: .semibold))
                    .foregroundStyle(state.isFirst ? Color.white.opacity(0.3) : accent)
                    .padding(.horizontal, 14)
                    .frame(height: 34)
                    .background((state.isFirst ? Color.white : accent).opacity(state.isFirst ? 0.08 : 0.2), in: Capsule())
            }
            .buttonStyle(.plain)
            .disabled(state.isFirst)
            Spacer(minLength: 8)
            Button(intent: CookNextStepLiveIntent(sessionID: sessionID)) {
                Label(nextTitle, systemImage: nextSymbol)
                    .labelStyle(TrailingIconLabelStyle(trailing: !state.nextIsFinish))
                    .font(.system(size: 15, weight: .semibold))
                    .foregroundStyle(state.nextIsFinish ? Color.green : accent)
                    .padding(.horizontal, 14)
                    .frame(height: 34)
                    .background((state.nextIsFinish ? Color.green : accent).opacity(0.2), in: Capsule())
            }
            .buttonStyle(.plain)
        }
    }

    private var nextTitle: LocalizedStringKey {
        if state.nextIsFinish { return "Terminar" }
        if state.nextIsRecipe { return "Siguiente receta" }
        return "Siguiente"
    }

    private var nextSymbol: String { state.nextIsFinish ? "checkmark" : "arrow.right" }
}

/// "Next →" with the icon after; "✓ Finish" with the icon before.
struct TrailingIconLabelStyle: LabelStyle {
    let trailing: Bool

    func makeBody(configuration: Configuration) -> some View {
        HStack(spacing: 6) {
            if trailing {
                configuration.title
                configuration.icon
            } else {
                configuration.icon
                configuration.title
            }
        }
    }
}
#endif
