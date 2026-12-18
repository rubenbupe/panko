// iOS only: Mac Catalyst has no Live Activities or Control Center controls.
#if !targetEnvironment(macCatalyst)
import SwiftUI
import WidgetKit
import ActivityKit
import AppIntents
#if canImport(AlarmKit)
import AlarmKit
#endif

/// Timer state ready to draw, whether from AlarmKit or from our own activity.
struct TimerDisplay {
    enum Phase {
        /// `start…end`: ring interval (reset when adding time).
        case running(start: Date, end: Date)
        case paused(remaining: TimeInterval, total: TimeInterval)
        case finished
    }

    var info: PankoTimerInfo
    var phase: Phase

    var accent: Color { Color(pankoHex: info.accentHex) }
    var isFinished: Bool { if case .finished = phase { true } else { false } }
    var tint: Color { isFinished ? .green : accent }
}

// MARK: - iOS 17–25: our own Live Activity

struct TimerLiveActivity: Widget {
    var body: some WidgetConfiguration {
        ActivityConfiguration(for: TimerActivityAttributes.self) { context in
            TimerLockScreenView(display: display(context))
                .activityBackgroundTint(Color.black.opacity(0.78))
                .activitySystemActionForegroundColor(display(context).accent)
                .widgetURL(URL(string: "panko://timer/\(context.attributes.info.timerID)"))
        } dynamicIsland: { context in
            TimerIsland.island(display(context))
        }
    }

    private func display(_ context: ActivityViewContext<TimerActivityAttributes>) -> TimerDisplay {
        let s = context.state
        let phase: TimerDisplay.Phase
        if s.isFinished || (s.pausedRemaining == nil && (context.isStale || s.endDate <= Date())) {
            // Without the app running, the activity goes stale when it ends (staleDate = end) and is drawn as finished.
            phase = .finished
        } else if let remaining = s.pausedRemaining {
            phase = .paused(remaining: remaining, total: s.endDate.timeIntervalSince(s.startDate))
        } else {
            phase = .running(start: s.startDate, end: s.endDate)
        }
        return TimerDisplay(info: context.attributes.info, phase: phase)
    }
}

// MARK: - iOS 26+: system timers (AlarmKit)

#if canImport(AlarmKit)
@available(iOS 26.0, *)
struct AlarmTimerLiveActivity: Widget {
    var body: some WidgetConfiguration {
        ActivityConfiguration(for: AlarmAttributes<PankoTimerMetadata>.self) { context in
            TimerLockScreenView(display: display(context))
                .activityBackgroundTint(Color.black.opacity(0.78))
                .activitySystemActionForegroundColor(display(context).accent)
                .widgetURL(URL(string: "panko://timer/\(display(context).info.timerID)"))
        } dynamicIsland: { context in
            TimerIsland.island(display(context))
        }
    }

    private func display(_ context: ActivityViewContext<AlarmAttributes<PankoTimerMetadata>>) -> TimerDisplay {
        let info = context.attributes.metadata?.info
            ?? PankoTimerInfo(timerID: context.state.alarmID.uuidString, title: String(localized: "Temporizador"),
                              context: String(localized: "Temporizador"),
                              accentHex: 0xFFC67A, thumbnail: nil)
        let phase: TimerDisplay.Phase
        switch context.state.mode {
        case .countdown(let c):
            phase = .running(start: c.fireDate.addingTimeInterval(-c.totalCountdownDuration), end: c.fireDate)
        case .paused(let p):
            phase = .paused(remaining: max(0, p.totalCountdownDuration - p.previouslyElapsedDuration), total: p.totalCountdownDuration)
        case .alert:
            phase = .finished
        @unknown default:
            phase = .finished
        }
        return TimerDisplay(info: info, phase: phase)
    }
}
#endif

// MARK: - Lock Screen

/// Same language as the in-app floating timers: photo and recipe/step with a large countdown, a thin progress line
/// and one segmented control bar.
struct TimerLockScreenView: View {
    let display: TimerDisplay

    var body: some View {
        VStack(alignment: .leading, spacing: 12) {
            HStack(spacing: 12) {
                RecipeThumb(data: display.info.thumbnail, title: display.info.title, accentHex: display.info.accentHex, size: 44)
                VStack(alignment: .leading, spacing: 0) {
                    Text(verbatim: display.info.title == display.info.context
                         ? display.info.title : "\(display.info.title) · \(display.info.context)")
                        .font(.subheadline.weight(.semibold))
                        .foregroundStyle(.white.opacity(0.62))
                        .lineLimit(1)
                    TimerCountdownText(display: display)
                        .font(.system(size: 36, weight: .bold, design: .rounded).monospacedDigit())
                }
                Spacer(minLength: 4)
                TimerStatusMark(display: display, size: 30)
            }
            TimerProgressLine(display: display)
            TimerButtonsRow(display: display)
        }
        .padding(16)
    }
}

/// Countdown that advances on its own (`Text(timerInterval:)`), with no updates from the app.
struct TimerCountdownText: View {
    let display: TimerDisplay
    var alignment: TextAlignment = .leading

    var body: some View {
        Group {
            switch display.phase {
            case .running(let start, let end):
                Text(timerInterval: start...max(end, start), countsDown: true)
                    .foregroundStyle(display.accent)
            case .paused(let remaining, _):
                Text(PankoClock.string(remaining))
                    .foregroundStyle(.white.opacity(0.55))
            case .finished:
                Text("00:00")
                    .foregroundStyle(.green)
            }
        }
        .multilineTextAlignment(alignment)
        .lineLimit(1)
        .minimumScaleFactor(0.7)
    }
}

/// Thin linear progress in the accent (`ProgressView(timerInterval:)` advances on its own); full green when done.
struct TimerProgressLine: View {
    let display: TimerDisplay
    var height: CGFloat = 5

    var body: some View {
        Group {
            switch display.phase {
            case .running(let start, let end):
                ProgressView(timerInterval: start...max(end, start.addingTimeInterval(1)), countsDown: true) {
                    EmptyView()
                } currentValueLabel: {
                    EmptyView()
                }
                .progressViewStyle(.linear)
                .tint(display.accent)
                .labelsHidden()
            case .paused(let remaining, let total):
                bar(fraction: total > 0 ? min(1, remaining / total) : 0, color: .white.opacity(0.5))
            case .finished:
                bar(fraction: 1, color: .green)
            }
        }
        .frame(height: height)
    }

    private func bar(fraction: Double, color: Color) -> some View {
        GeometryReader { geo in
            ZStack(alignment: .leading) {
                Capsule().fill(.white.opacity(0.16))
                Capsule().fill(color).frame(width: max(height, geo.size.width * fraction))
            }
        }
    }
}

/// Small state mark: pause glyph while paused, a solid green bell when finished, nothing while running.
struct TimerStatusMark: View {
    let display: TimerDisplay
    var size: CGFloat = 30

    var body: some View {
        switch display.phase {
        case .running:
            EmptyView()
        case .paused:
            Image(systemName: "pause.fill")
                .font(.system(size: size * 0.42, weight: .bold))
                .foregroundStyle(.white.opacity(0.6))
                .frame(width: size, height: size)
        case .finished:
            Image(systemName: "bell.fill")
                .font(.system(size: size * 0.48, weight: .bold))
                .foregroundStyle(.white)
                .frame(width: size, height: size)
                .background(.green, in: Circle())
        }
    }
}

/// One neutral segmented bar: pause/resume · +1 · +5 · stop. When "finished", +1 / +5 restart the timer.
struct TimerButtonsRow: View {
    let display: TimerDisplay
    var height: CGFloat = 38

    var body: some View {
        let id = display.info.timerID
        let paused: Bool = { if case .paused = display.phase { true } else { false } }()
        HStack(spacing: 0) {
            if !display.isFinished {
                segment(intent: TimerPauseIntent(timerID: id), symbol: paused ? "play.fill" : "pause.fill",
                        label: paused ? "Reanudar" : "Pausar")
                separator
            }
            segment(intent: TimerAdjustIntent(timerID: id, minutes: 1), text: "+1", label: "Sumar 1 minuto")
            separator
            segment(intent: TimerAdjustIntent(timerID: id, minutes: 5), text: "+5", label: "Sumar 5 minutos")
            separator
            segment(intent: TimerStopIntent(timerID: id),
                    symbol: display.isFinished ? "checkmark" : "stop.fill",
                    label: display.isFinished ? "Listo" : "Detener",
                    color: display.isFinished ? .green : .red)
        }
        .frame(height: height)
        .background(.white.opacity(0.1), in: RoundedRectangle(cornerRadius: height * 0.36, style: .continuous))
    }

    private var separator: some View {
        Rectangle().fill(.white.opacity(0.16)).frame(width: 1, height: height * 0.42)
    }

    private func segment(intent: some LiveActivityIntent, text: String? = nil, symbol: String? = nil,
                         label: LocalizedStringKey, color: Color = .white) -> some View {
        Button(intent: intent) {
            Group {
                if let text { Text(verbatim: text) } else if let symbol { Image(systemName: symbol) }
            }
            .font(.system(size: 15, weight: .semibold, design: .rounded))
            .foregroundStyle(color)
            .frame(maxWidth: .infinity, maxHeight: .infinity)
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityLabel(label)
    }
}

// MARK: - Dynamic Island

enum TimerIsland {
    static func island(_ display: TimerDisplay) -> DynamicIsland {
        DynamicIsland {
            DynamicIslandExpandedRegion(.leading) {
                RecipeThumb(data: display.info.thumbnail, title: display.info.title, accentHex: display.info.accentHex, size: 44)
                    .padding(.leading, 4)
                    .padding(.top, 4)
            }
            DynamicIslandExpandedRegion(.center) {
                VStack(alignment: .leading, spacing: 1) {
                    Text(display.info.title)
                        .font(.subheadline.weight(.semibold))
                        .lineLimit(1)
                    Text(display.info.context)
                        .font(.caption)
                        .foregroundStyle(.secondary)
                        .lineLimit(1)
                }
                .frame(maxWidth: .infinity, alignment: .leading)
            }
            DynamicIslandExpandedRegion(.trailing) {
                // Countdown at the top right: this way everything fits in the expanded island (max ~160 pt).
                TimerCountdownText(display: display, alignment: .trailing)
                    .font(.system(size: 30, weight: .bold, design: .rounded).monospacedDigit())
                    .lineLimit(1)
                    .minimumScaleFactor(0.6)
                    .frame(minWidth: 96, alignment: .trailing)
                    .padding(.trailing, 4)
                    .padding(.top, 4)
            }
            DynamicIslandExpandedRegion(.bottom) {
                VStack(spacing: 10) {
                    TimerProgressLine(display: display, height: 4)
                    TimerButtonsRow(display: display, height: 36)
                }
                .padding(.horizontal, 4)
                .padding(.top, 6)
            }
        } compactLeading: {
            compactMark(display)
        } compactTrailing: {
            TimerCountdownText(display: display, alignment: .trailing)
                .font(.system(size: 15, weight: .semibold, design: .rounded).monospacedDigit())
                .frame(width: display.isFinished ? 46 : 52)
        } minimal: {
            compactMark(display)
        }
        .keylineTint(display.tint)
        .widgetURL(URL(string: "panko://timer/\(display.info.timerID)"))
    }

    /// Recipe photo in the compact island; a solid green bell once it rings.
    @ViewBuilder
    private static func compactMark(_ display: TimerDisplay) -> some View {
        if display.isFinished {
            Image(systemName: "bell.fill")
                .font(.system(size: 11, weight: .bold))
                .foregroundStyle(.white)
                .frame(width: 22, height: 22)
                .background(.green, in: Circle())
        } else {
            RecipeThumb(data: display.info.thumbnail, title: display.info.title, accentHex: display.info.accentHex, size: 22)
        }
    }
}

// MARK: - Thumbnail

/// Tiny recipe photo or, if there is none, the recipe artwork for the accent.
struct RecipeThumb: View {
    let data: Data?
    let title: String
    /// Accent hex from the activity attributes (picks the artwork gradient).
    let accentHex: UInt32
    let size: CGFloat

    var body: some View {
        Group {
            if let data, let image = UIImage(data: data) {
                Image(uiImage: image).resizable().scaledToFill()
            } else {
                RecipeArtwork(title: title, accent: BrandPalette.key(forHex: accentHex))
            }
        }
        .frame(width: size, height: size)
        .clipShape(RoundedRectangle(cornerRadius: size * 0.28, style: .continuous))
    }
}
#endif
