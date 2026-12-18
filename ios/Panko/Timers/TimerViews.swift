import SwiftUI
import SwiftData
import PankoKit

// MARK: - Floating timers (live capsule)

/// Floating timers as a compact "live" capsule in a corner.
/// Collapsed: a single capsule with the recipe photo and name, the countdown of the soonest-ending timer (finished first), with
/// up to two capsule edges peeking out behind it when there are more. On tap, the capsule morphs (Liquid Glass on iOS 26+) into a vertical list of cards,
/// one per timer, with a segmented control bar (pause/resume, +1 min, edit, remove); the background dims and tapping
/// it folds the list again. It can be dragged to any of the four corners. If the list doesn't fit, it scrolls with
/// faded edges, always above the tab bar.
/// Extra room a screen needs at the bottom (e.g. Discover's "Save recipe" bar above the tab bar) so the floating
/// timers don't cover it. Set while the screen is visible.
@MainActor
@Observable
final class TimerOverlayInsets {
    static let shared = TimerOverlayInsets()
    var extraBottom: CGFloat = 0
}

extension View {
    /// Keeps the floating timers `height` points higher while this view is on screen.
    func reservesTimerSpace(bottom height: CGFloat) -> some View {
        onAppear { TimerOverlayInsets.shared.extraBottom = height }
            .onDisappear { TimerOverlayInsets.shared.extraBottom = 0 }
    }
}

struct TimerStackView: View {
    /// Distance from the top edge of the safe area (below the navigation bar).
    var topInset: CGFloat = 52
    /// Space reserved at the bottom (tab bar, cook mode controls…).
    var bottomInset: CGFloat = 16
    /// Same margin as the navigation bar buttons.
    var trailingInset: CGFloat = 16
    /// Tapping a timer's title: cook mode jumps to its recipe/step (returns true if it could). Otherwise the
    /// recipe opens over the current tab.
    var onOpen: ((PankoTimer) -> Bool)? = nil
    /// Whether screens below can push the timers up (`reservesTimerSpace`); not in cook mode.
    var followsScreenInsets = true
    @State private var insets = TimerOverlayInsets.shared
    private var effectiveBottom: CGFloat { bottomInset + (followsScreenInsets ? insets.extraBottom : 0) }

    @State private var center = TimerCenter.shared
    @State private var expanded = LaunchArgs.has("-expandTimers")
    @State private var editing: PankoTimer?
    @State private var highlighted: UUID?
    /// Corner where the timers float (they can be dragged to any) and drag offset.
    /// `@State` (not `@AppStorage`): the corner change and the end of the drag must happen in the same animated
    /// transaction; `@AppStorage` updates outside it and the capsule jumped on release. Persisted separately.
    @State private var corner = TimerCorner(rawValue: UserDefaults.standard.string(forKey: Self.cornerKey) ?? "")
        ?? .topTrailing
    /// Drag offset per axis: on release, each axis returns with its own velocity (inertia).
    @State private var dragX: CGFloat = 0
    @State private var dragY: CGFloat = 0
    @State private var stackSize: CGSize = .zero
    /// Expanded cards slide out from under the first one (false = tucked under it, e.g. while expanding/collapsing).
    @State private var fanned = false
    /// Tallest card, to know how far each card has to travel to tuck under the first.
    @State private var rowHeight: CGFloat = 130
    @State private var collapseTask: Task<Void, Never>?
    /// Hand-stepped spring that carries a released drag into its corner.
    @State private var flingTask: Task<Void, Never>?
    @Namespace private var glass
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    private static let cornerKey = "timers.corner"

    /// Width of the expanded cards (narrower if the screen doesn't allow it).
    static let listWidth: CGFloat = 256
    static let rowSpacing: CGFloat = 8
    /// Inner scroll margin: leaves room for shadows so they're never clipped.
    private static let scrollPad: CGFloat = 10

    private var spring: Animation {
        reduceMotion ? .easeInOut(duration: 0.2) : .spring(response: 0.42, dampingFraction: 0.82)
    }

    /// Finished first; then running ones by end date (soonest first); paused ones last.
    private var ordered: [PankoTimer] {
        center.timers.sorted { a, b in
            func rank(_ t: PankoTimer) -> Int { t.state == .finished ? 0 : (t.state == .running ? 1 : 2) }
            if rank(a) != rank(b) { return rank(a) < rank(b) }
            switch a.state {
            case .running: return a.endDate < b.endDate
            case .paused: return (a.pausedRemaining ?? 0) < (b.pausedRemaining ?? 0)
            case .finished: return a.createdAt > b.createdAt
            }
        }
    }

    var body: some View {
        let timers = ordered
        GeometryReader { geo in
            let width = min(Self.listWidth, geo.size.width - trailingInset * 2)
            ZStack {
                if expanded && !timers.isEmpty {
                    // Dims what's behind; tapping it collapses the list.
                    Color.black.opacity(0.18)
                        .ignoresSafeArea()
                        .contentShape(Rectangle())
                        .onTapGesture { setExpanded(false) }
                        .accessibilityLabel("Plegar temporizadores")
                        .accessibilityAddTraits(.isButton)
                        .transition(.opacity)
                }
                if !timers.isEmpty {
                    content(timers, width: width)
                        .onGeometryChange(for: CGSize.self) { $0.size } action: { stackSize = $0 }
                        .highPriorityGesture(expanded ? nil : moveGesture(in: geo.size))
                        // Two separate modifiers so each axis has its own inertial animation.
                        .offset(x: dragX)
                        .offset(y: dragY)
                        // Pinned to its corner by alignment (not by a measured center): while the capsule grows into
                        // the list, or shrinks back, it stays anchored to the corner instead of jumping.
                        .padding(.top, topInset)
                        .padding(.bottom, effectiveBottom)
                        .padding(.horizontal, trailingInset)
                        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: corner.alignment)
                        .transition(.asymmetric(
                            insertion: .scale(scale: 0.6, anchor: corner.unitPoint).combined(with: .opacity),
                            removal: .scale(scale: 0.9, anchor: corner.unitPoint).combined(with: .opacity)))
                }
            }
            .frame(width: geo.size.width, height: geo.size.height)
        }
        .animation(spring, value: timers.map(\.id))
        .animation(spring, value: insets.extraBottom)
        .animation(spring, value: timers.map(\.state))
        .onChange(of: timers.count) { _, count in if count == 0 { expanded = false } }
        .onChange(of: center.revealedID, initial: true) { _, id in reveal(id) }
        #if DEBUG
        .task { await runDemo() }
        .task {
            // -timerFlingDemo: a scripted drag + fling toward the opposite bottom corner (to record the inertia).
            guard LaunchArgs.has("-timerFlingDemo") else { return }
            corner = .topTrailing
            try? await Task.sleep(for: .seconds(3))
            for i in 1...12 {
                var t = Transaction(); t.disablesAnimations = true
                withTransaction(t) { dragX = -CGFloat(i) * 12; dragY = CGFloat(i) * 22 }
                try? await Task.sleep(for: .milliseconds(16))
            }
            release(predicted: CGSize(width: -450, height: 830), velocity: CGSize(width: -750, height: 1375),
                    in: UIScreen.main.bounds.size)
        }
        #endif
        .sheet(item: $editing) { timer in
            // "Actualizar" here means "Update", not "Refresh" (Discover): its own key with the same Spanish text.
            DurationPickerSheet(title: "Editar temporizador",
                             confirmTitle: LocalizedStringKey(String(localized: "Actualizar temporizador", defaultValue: "Actualizar",
                                                                     comment: "Botón para confirmar la edición de un temporizador")),
                             confirmIcon: "checkmark",
                             initialSeconds: Int(timer.remaining().rounded(.up))) { seconds in
                Task { await center.setRemaining(seconds, for: timer.id) }
            }
        }
    }

    /// Capsule or list, inside a glass container so the capsule morphs into the cards (iOS 26+).
    @ViewBuilder
    private func content(_ timers: [PankoTimer], width: CGFloat) -> some View {
        if #available(iOS 26.0, *) {
            GlassEffectContainer(spacing: Self.rowSpacing) { morphing(timers, width: width) }
        } else {
            morphing(timers, width: width)
        }
    }

    /// Content cross-fades (and, before iOS 26, scales from the corner) while the glass morphs.
    private var swapTransition: AnyTransition {
        if #available(iOS 26.0, *) { return .opacity }
        return .scale(scale: 0.92, anchor: corner.unitPoint).combined(with: .opacity)
    }

    @ViewBuilder
    private func morphing(_ timers: [PankoTimer], width: CGFloat) -> some View {
        if expanded {
            list(timers, width: width)
                .transition(swapTransition)
        } else if let first = timers.first {
            TimelineView(.periodic(from: .now, by: 0.5)) { context in
                TimerCapsule(timer: first, now: context.date, more: timers.count - 1, peeksDown: corner.isTop,
                             glassID: first.id, namespace: glass) { setExpanded(true) }
            }
            .fixedSize()
            .transition(swapTransition)
        }
    }

    /// Expanded: a column of cards with the soonest-ending one at the anchor corner. It only becomes a scroll view
    /// (with faded edges) when it doesn't fit between the insets.
    private func list(_ timers: [PankoTimer], width: CGFloat) -> some View {
        let rows = corner.isTop ? timers : timers.reversed()
        return TimelineView(.periodic(from: .now, by: 0.5)) { context in
            ViewThatFits(in: .vertical) {
                column(rows, now: context.date)
                ScrollViewReader { proxy in
                    ScrollView(.vertical) {
                        column(rows, now: context.date)
                            .padding(.vertical, Self.scrollPad)
                    }
                    .scrollIndicators(.hidden)
                    // No rectangular clipping: shadows are fully visible; only the edges fade.
                    .scrollClipDisabled()
                    .mask { edgeFadeMask() }
                    .padding(.vertical, -Self.scrollPad)
                    .defaultScrollAnchor(corner.isTop ? .top : .bottom)
                    .onChange(of: highlighted, initial: true) { _, id in
                        guard let id else { return }
                        withAnimation(spring) { proxy.scrollTo(id, anchor: .center) }
                    }
                }
            }
            .frame(width: width)
        }
        // Only for lists that start expanded (`-expandTimers`); `setExpanded` fans the cards out itself, since a
        // list re-inserted mid-removal doesn't get a new onAppear.
        .onAppear { if !fanned { withAnimation(spring) { fanned = true } } }
    }

    private func column(_ rows: [PankoTimer], now: Date) -> some View {
        VStack(spacing: Self.rowSpacing) {
            ForEach(Array(rows.enumerated()), id: \.element.id) { index, timer in
                let distance = corner.isTop ? index : rows.count - 1 - index
                TimerRow(timer: timer, now: now,
                         highlighted: highlighted == timer.id,
                         contentHidden: !fanned && distance > 0,
                         staggerIndex: corner.isTop ? index : rows.count - 1 - index,
                         glassID: timer.id, namespace: glass,
                         onOpen: timer.recipeID == nil ? nil : { open(timer) },
                         onEdit: { editing = timer },
                         onRemove: { withAnimation(spring) { center.remove(timer.id) } })
                    .onGeometryChange(for: CGFloat.self) { $0.size.height } action: { if $0 > 0 { rowHeight = $0 } }
                    .modifier(TuckedRow(distance: distance, fanned: fanned,
                                        step: (rowHeight + Self.rowSpacing) * (corner.isTop ? -1 : 1),
                                        reduceMotion: reduceMotion))
                    .id(timer.id)
                    .transition(.asymmetric(
                        insertion: reduceMotion ? .opacity : .scale(scale: 0.85, anchor: corner.unitPoint).combined(with: .opacity),
                        removal: .scale(scale: 0.8).combined(with: .opacity)))
            }
        }
    }

    /// Mask slightly wider than the list (for shadows) with faded top and bottom edges.
    private func edgeFadeMask() -> some View {
        let fade: CGFloat = 22
        return VStack(spacing: 0) {
            LinearGradient(colors: [.clear, .black], startPoint: .top, endPoint: .bottom).frame(height: fade)
            Rectangle()
            LinearGradient(colors: [.black, .clear], startPoint: .top, endPoint: .bottom).frame(height: fade)
        }
        .padding(.horizontal, -32)
    }

    /// Dragging the collapsed capsule: on release it goes to the nearest corner (taking inertia into account).
    private func moveGesture(in size: CGSize) -> some Gesture {
        DragGesture(minimumDistance: 12, coordinateSpace: .global)
            .onChanged { value in
                flingTask?.cancel()
                var t = Transaction()
                t.disablesAnimations = true
                withTransaction(t) {
                    dragX = value.translation.width
                    dragY = value.translation.height
                }
            }
            .onEnded { value in
                release(predicted: value.predictedEndTranslation, velocity: value.velocity, in: size)
            }
    }

    /// Ends a drag: picks the corner from where the fling would land and springs there with the finger's velocity.
    private func release(predicted: CGSize, velocity: CGSize, in size: CGSize) {
                let old = anchor(for: corner, in: size)
                let endX = old.x + predicted.width
                let endY = old.y + predicted.height
                let target = TimerCorner(top: endY < size.height / 2, leading: endX < size.width / 2)
                let new = anchor(for: target, in: size)
                // 1) Switches corner without moving anything on screen (the offset compensates for the new anchor)…
                let startX = old.x + dragX - new.x
                let startY = old.y + dragY - new.y
                var t = Transaction()
                t.disablesAnimations = true
                withTransaction(t) {
                    corner = target
                    dragX = startX
                    dragY = startY
                }
                UserDefaults.standard.set(target.rawValue, forKey: Self.cornerKey)
                // 2) …and springs into place starting with the finger's velocity (stepped by hand: SwiftUI's
                // animation `initialVelocity` didn't carry the fling, the capsule stalled and then accelerated).
                settle(from: CGSize(width: startX, height: startY), velocity: velocity)
    }

    /// Springs the drag offset back to zero from `start`, beginning with `velocity` (pt/s).
    private func settle(from start: CGSize, velocity: CGSize) {
        flingTask?.cancel()
        if reduceMotion {
            withAnimation(.easeOut(duration: 0.2)) { dragX = 0; dragY = 0 }
            return
        }
        let spring = Spring(duration: 0.5, bounce: 0.14)
        let begin = Date()
        flingTask = Task { @MainActor in
            while !Task.isCancelled {
                let t = Date().timeIntervalSince(begin)
                let done = t >= spring.settlingDuration
                let x = done ? 0 : spring.value(fromValue: start.width, toValue: 0, initialVelocity: velocity.width, time: t)
                let y = done ? 0 : spring.value(fromValue: start.height, toValue: 0, initialVelocity: velocity.height, time: t)
                var transaction = Transaction()
                transaction.disablesAnimations = true
                withTransaction(transaction) { dragX = x; dragY = y }
                if done { break }
                try? await Task.sleep(for: .milliseconds(8))
            }
        }
    }

    /// Center of the content in its corner.
    private func anchor(for corner: TimerCorner, in size: CGSize) -> CGPoint {
        let w = stackSize.width > 0 ? stackSize.width : min(Self.listWidth, size.width - trailingInset * 2)
        let h = stackSize.height
        let x = corner.isLeading ? trailingInset + w / 2 : size.width - trailingInset - w / 2
        let y = corner.isTop ? topInset + h / 2 : size.height - effectiveBottom - h / 2
        // (Used only to keep the capsule in place while it switches corner after a drag.)
        return CGPoint(x: x, y: y)
    }

    private func open(_ timer: PankoTimer) {
        setExpanded(false)
        if onOpen?(timer) == true { return }
        guard let id = timer.recipeID else { return }
        // A step timer opens cook mode at that step; otherwise the recipe opens as a page on the current tab.
        if let step = timer.step {
            AppRouter.shared.open(.cookAt(id, step: max(0, step - 1)))
        } else {
            AppRouter.shared.push(recipe: id)
        }
    }

    private func setExpanded(_ value: Bool) {
        collapseTask?.cancel()
        collapseTask = nil
        if expanded && value {
            // Re-expanded while a collapse was pending: fan the cards back out.
            withAnimation(spring) { fanned = true }
            return
        }
        guard expanded != value else { return }
        if !value && fanned && !reduceMotion {
            // Collapsing: the cards first slide back under the first one, then it shrinks into the capsule.
            withAnimation(.spring(response: 0.28, dampingFraction: 0.9)) { fanned = false }
            collapseTask = Task { @MainActor in
                try? await Task.sleep(for: .milliseconds(220))
                guard !Task.isCancelled else { return }
                withAnimation(spring) { expanded = false }
            }
            return
        }
        // Expanding: the cards are inserted tucked under the first one and fan out once the list appears.
        guard value else {
            withAnimation(spring) { expanded = false }
            return
        }
        var t = Transaction()
        t.disablesAnimations = true
        withTransaction(t) { fanned = false }
        withAnimation(spring) { expanded = true }
        // Next frame (cards already laid out tucked under the first one): fan them out.
        collapseTask = Task { @MainActor in
            try? await Task.sleep(for: .milliseconds(30))
            guard !Task.isCancelled else { return }
            withAnimation(spring) { fanned = true }
        }
    }

    #if DEBUG
    /// `-timerStackDemo`: runs through the animations (expand, collapse, highlight, remove, add) to record them.
    private func runDemo() async {
        guard LaunchArgs.has("-timerStackDemo") else { return }
        corner = .topTrailing
        func wait(_ s: Double) async { try? await Task.sleep(for: .seconds(s)) }
        await wait(2.5); setExpanded(true)
        await wait(2.5); setExpanded(false)
        await wait(2.0)
        if let target = ordered.dropFirst().first { center.revealedID = target.id }
        await wait(2.5)
        if let first = ordered.first { withAnimation(spring) { center.remove(first.id) } }
        await wait(2.0)
        center.start(seconds: 20, recipeID: nil, title: nil, step: nil, thumbnail: nil)
        await wait(2.0); setExpanded(false)
        await wait(2.0)
        center.start(seconds: 30, recipeID: nil, title: "Huevos", step: 2, thumbnail: nil)
    }
    #endif

    /// Expands the list and highlights a timer for a moment (e.g. when tapping a step's duration again).
    private func reveal(_ id: UUID?) {
        guard let id, center.timer(id) != nil else { return }
        setExpanded(true)
        Task {
            try? await Task.sleep(for: .milliseconds(150))
            withAnimation(spring) { highlighted = id }
            try? await Task.sleep(for: .milliseconds(1400))
            withAnimation(spring) { if highlighted == id { highlighted = nil } }
            if center.revealedID == id { center.revealedID = nil }
        }
    }
}

// MARK: - Glass surface

/// Liquid Glass on iOS 26+ (morphing between capsule and rows via `glassEffectID`); regular material with a soft
/// shadow and hairline before. `tint` colours the glass (finished timers).
private struct GlassSurface<S: Shape>: ViewModifier {
    let shape: S
    var tint: Color?
    var interactive = false
    var glassID: UUID?
    var namespace: Namespace.ID?

    func body(content: Content) -> some View {
        if #available(iOS 26.0, *) {
            let glass: Glass = {
                var g = Glass.regular
                if let tint { g = g.tint(tint) }
                if interactive { g = g.interactive() }
                return g
            }()
            if let glassID, let namespace {
                content.glassEffect(glass, in: shape).glassEffectID(glassID, in: namespace)
            } else {
                content.glassEffect(glass, in: shape)
            }
        } else {
            content
                .background {
                    shape.fill(.regularMaterial)
                        .overlay { if let tint { shape.fill(tint.opacity(0.85)) } }
                        .shadow(color: .black.opacity(0.16), radius: 12, y: 5)
                }
                .overlay { shape.stroke(Color.primary.opacity(0.08), lineWidth: 0.5) }
        }
    }
}

/// Soft halo that breathes around a finished timer (static with Reduce Motion).
private struct FinishedPulse<S: Shape>: View {
    let shape: S
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    var body: some View {
        Group {
            if reduceMotion {
                shape.stroke(Color.cookGreen, lineWidth: 2)
            } else {
                PhaseAnimator([false, true]) { on in
                    shape
                        .stroke(Color.cookGreen.opacity(on ? 0.9 : 0.25), lineWidth: 2)
                        .shadow(color: Color.cookGreen.opacity(on ? 0.6 : 0), radius: on ? 12 : 2)
                } animation: { _ in .easeInOut(duration: 0.9) }
            }
        }
        .allowsHitTesting(false)
    }
}

// MARK: - Collapsed capsule

/// The collapsed "live" capsule: recipe photo (or step number), recipe and countdown over a mini progress bar. When
/// there are more timers, the edges of up to two more capsules peek out behind it. Green with a bell when finished.
struct TimerCapsule: View {
    let timer: PankoTimer
    let now: Date
    /// Other timers hidden behind this one.
    let more: Int
    /// Layers peek out below (top corners) or above (bottom corners).
    var peeksDown = true
    var glassID: UUID?
    var namespace: Namespace.ID?
    var onTap: () -> Void

    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    private var finished: Bool { timer.state == .finished || timer.remaining(at: now) <= 0 }
    private var paused: Bool { timer.state == .paused }

    var body: some View {
        HStack(spacing: 8) {
            TimerThumb(timer: timer, side: 32, paused: paused)
            VStack(alignment: .leading, spacing: 0) {
                // Which recipe (and step) this is, on one short line above the countdown.
                HStack(spacing: 4) {
                    if let step = timer.step, TimerThumb.hasPhoto(timer) {
                        StepBadge(step: step, side: 14,
                                  foreground: finished ? AnyShapeStyle(.white) : AnyShapeStyle(Color.onBrand),
                                  background: finished ? AnyShapeStyle(.white.opacity(0.25)) : AnyShapeStyle(Color.brand))
                    }
                    Text(timer.headerTitle)
                        .font(.caption2.weight(.semibold))
                        .foregroundStyle(finished ? AnyShapeStyle(.white.opacity(0.85)) : AnyShapeStyle(.secondary))
                        .lineLimit(1)
                }
                .frame(maxWidth: 124, alignment: .leading)
                .fixedSize(horizontal: false, vertical: true)
                Text(verbatim: finished ? "00:00" : PankoClock.string(timer.remaining(at: now)))
                    .font(.system(size: 18, weight: .bold, design: .rounded).monospacedDigit())
                    .foregroundStyle(finished ? AnyShapeStyle(.white) : (paused ? AnyShapeStyle(.secondary) : AnyShapeStyle(.primary)))
                    .contentTransition(.numericText(countsDown: true))
                    .lineLimit(1)
                    .fixedSize()
                if !finished {
                    TimerProgressBar(fraction: timer.fraction(at: now), paused: paused, height: 3)
                        .padding(.top, 2)
                        .transition(.opacity)
                }
            }
        }
        .padding(.leading, 9)
        .padding(.trailing, 16)
        .frame(height: 50)
        .contentShape(Capsule())
        // Not `.interactive()` glass: its own touch response fights the drag-to-corner gesture and its inertia.
        .modifier(GlassSurface(shape: Capsule(), tint: finished ? Color.cookGreen : nil,
                               glassID: glassID, namespace: namespace))
        .background { if finished { FinishedPulse(shape: Capsule()) } }
        // More timers: up to two capsule edges peek out behind (three layers at most), no counter.
        .background(alignment: peeksDown ? .bottom : .top) { peekLayers }
        .onTapGesture(perform: onTap)
        .accessibilityElement(children: .combine)
        .accessibilityLabel(finished
                            ? String(localized: "\(timer.label), terminado")
                            : "\(timer.label), \(TimerDetector.label(seconds: Int(timer.remaining(at: now).rounded(.up))))")
        .accessibilityValue(more > 0 ? Text("\(more) temporizadores más") : Text(verbatim: ""))
        .accessibilityAddTraits(.isButton)
        .accessibilityHint("Muestra los controles")
    }

    /// Plain (non-glass) layers: inside the glass container, overlapping glass would merge into one blob.
    private var peekLayers: some View {
        ZStack {
            ForEach(Array(1...max(1, min(more, 2))), id: \.self) { depth in
                Capsule()
                    .fill(.regularMaterial)
                    .overlay { Capsule().stroke(Color.primary.opacity(0.08), lineWidth: 0.5) }
                    .shadow(color: .black.opacity(0.1), radius: 6, y: 3)
                    .scaleEffect(x: 1 - CGFloat(depth) * 0.07, y: 1, anchor: .center)
                    .offset(y: CGFloat(depth) * (peeksDown ? 6 : -6))
                    .opacity(1 - Double(depth) * 0.2)
                    .zIndex(Double(-depth))
            }
        }
        .opacity(more > 0 ? 1 : 0)
        .allowsHitTesting(false)
        .accessibilityHidden(true)
    }
}

/// Step number as a small rounded badge (takes less room than "Paso 3 ·").
private struct StepBadge: View {
    let step: Int
    var side: CGFloat = 18
    var foreground: AnyShapeStyle
    var background: AnyShapeStyle

    var body: some View {
        Text(verbatim: "\(step)")
            .font(.system(size: side * 0.62, weight: .heavy, design: .rounded).monospacedDigit())
            .foregroundStyle(foreground)
            .frame(minWidth: side, minHeight: side)
            .padding(.horizontal, step > 9 ? side * 0.18 : 0)
            .background(background, in: RoundedRectangle(cornerRadius: side * 0.32, style: .continuous))
            .accessibilityLabel(String(localized: "Paso \(step)"))
    }
}

/// Bell swing while the timer is ringing (iOS 18+ symbol effect).
private struct BellRing: ViewModifier {
    let active: Bool
    func body(content: Content) -> some View {
        if #available(iOS 18.0, *), active {
            content.symbolEffect(.wiggle.byLayer, options: .repeat(.periodic(delay: 0.6)))
        } else {
            content
        }
    }
}

// MARK: - Expanded card

/// Expanded card that starts tucked under the first one (the one that morphs from the capsule) and slides out to its
/// place, each a little later than the previous; `distance` is how many cards away from the first it is.
private struct TuckedRow: ViewModifier {
    let distance: Int
    let fanned: Bool
    /// Signed travel per card towards the first one.
    let step: CGFloat
    let reduceMotion: Bool

    func body(content: Content) -> some View {
        let tucked = !fanned && distance > 0
        content
            .scaleEffect(tucked && !reduceMotion ? 0.9 : 1)
            .offset(y: tucked && !reduceMotion ? step * CGFloat(distance) : 0)
            .zIndex(-Double(distance))
            .animation(reduceMotion ? .easeOut(duration: 0.2)
                       : .spring(response: 0.42, dampingFraction: 0.8).delay(fanned ? Double(distance) * 0.035 : 0),
                       value: fanned)
    }
}

/// One timer in the expanded list, as a compact vertical card: photo, step badge and recipe, a large countdown over a
/// thin progress bar, and a single segmented control bar (pause/resume · +1 min · edit · remove).
struct TimerRow: View {
    let timer: PankoTimer
    let now: Date
    var highlighted = false
    /// Tucked under the first card: only its glass shows (merging into the first one's), never its content, since
    /// the glass container draws all glass below all content.
    var contentHidden = false
    var staggerIndex = 0
    var glassID: UUID?
    var namespace: Namespace.ID?
    /// Opens the timer's recipe (at its step in cook mode); nil when the timer has no recipe.
    var onOpen: (() -> Void)?
    var onEdit: () -> Void
    var onRemove: () -> Void

    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    static let padding: CGFloat = 12
    static let radius: CGFloat = 26
    /// Concentric with the card.
    private static let innerRadius = radius - padding / 1.5
    private var shape: RoundedRectangle { RoundedRectangle(cornerRadius: Self.radius, style: .continuous) }

    private var finished: Bool { timer.state == .finished || timer.remaining(at: now) <= 0 }
    private var paused: Bool { timer.state == .paused }

    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            VStack(alignment: .leading, spacing: 2) {
                header
                readout
                TimerProgressBar(fraction: finished ? 1 : timer.fraction(at: now), paused: paused,
                                 color: finished ? Color.cookGreen : nil)
                    .padding(.top, 2)
            }
            .padding(.horizontal, 4)
            .accessibilityElement(children: .ignore)
            .accessibilityLabel(finished
                                ? String(localized: "\(timer.label), terminado")
                                : "\(timer.label), \(TimerDetector.label(seconds: Int(timer.remaining(at: now).rounded(.up))))")
            controls
                .transition(controlsTransition)
        }
        .opacity(contentHidden ? 0 : 1)
        // Content is drawn above all glass: hide it before the card slides under the first one, and show it only
        // once the card has (mostly) come out from under it.
        .animation(contentHidden ? .easeOut(duration: 0.08)
                   : .easeOut(duration: 0.2).delay(reduceMotion ? 0 : 0.12 + Double(staggerIndex) * 0.035),
                   value: contentHidden)
        .padding(Self.padding)
        .frame(maxWidth: .infinity, alignment: .leading)
        .modifier(GlassSurface(shape: shape, glassID: glassID, namespace: namespace))
        .background { if finished { FinishedPulse(shape: shape) } }
        .overlay {
            shape.strokeBorder(.tint, lineWidth: 2)
                .opacity(highlighted ? 1 : 0)
                .allowsHitTesting(false)
        }
        .scaleEffect(highlighted && !reduceMotion ? 1.03 : 1)
        .accessibilityElement(children: .contain)
    }

    /// Recipe photo, step number as a small badge, then the recipe (or "Temporizador") on one line.
    @ViewBuilder private var header: some View {
        if let onOpen {
            Button(action: onOpen) { headerContent.contentShape(Rectangle()) }
                .buttonStyle(.plain)
                .accessibilityHint(timer.step == nil ? "Abre la receta" : "Abre la receta en este paso")
        } else {
            headerContent
        }
    }

    private var headerContent: some View {
        HStack(spacing: 6) {
            if TimerThumb.hasPhoto(timer) { TimerThumb(timer: timer, side: 22) }
            if let step = timer.step {
                StepBadge(step: step, side: 18,
                          foreground: finished ? AnyShapeStyle(.white) : AnyShapeStyle(Color.onBrand),
                          background: finished ? AnyShapeStyle(Color.cookGreen) : AnyShapeStyle(Color.brand))
            }
            Text(timer.headerTitle)
                .font(.footnote.weight(.semibold))
                .foregroundStyle(.secondary)
                .lineLimit(1)
        }
    }

    private var readout: some View {
        HStack(alignment: .center, spacing: 10) {
            Text(verbatim: finished ? "00:00" : PankoClock.string(timer.remaining(at: now)))
                .font(.system(size: 34, weight: .bold, design: .rounded).monospacedDigit())
                .foregroundStyle(paused ? AnyShapeStyle(.secondary) : AnyShapeStyle(.primary))
                .contentTransition(.numericText(countsDown: true))
                .lineLimit(1)
                .minimumScaleFactor(0.6)
            Spacer(minLength: 0)
            if finished {
                Image(systemName: "bell.fill")
                    .font(.system(size: 15, weight: .bold))
                    .foregroundStyle(.white)
                    .frame(width: 34, height: 34)
                    .background(Color.cookGreen, in: Circle())
                    .modifier(BellRing(active: !reduceMotion))
                    .transition(.scale.combined(with: .opacity))
            } else if paused {
                Image(systemName: "pause.fill")
                    .font(.system(size: 13, weight: .bold))
                    .foregroundStyle(.secondary)
                    .transition(.scale.combined(with: .opacity))
            }
        }
    }

    /// The bar comes in staggered (each card a bit later) and leaves with a quick fade.
    private var controlsTransition: AnyTransition {
        let delay = reduceMotion ? 0 : 0.08 + Double(staggerIndex) * 0.04
        let base: Animation = reduceMotion ? .easeOut(duration: 0.2) : .spring(response: 0.4, dampingFraction: 0.75)
        let insertion = AnyTransition.opacity.combined(with: .scale(scale: 0.9, anchor: .top)).animation(base.delay(delay))
        return .asymmetric(insertion: insertion, removal: AnyTransition.opacity.animation(.easeOut(duration: 0.1)))
    }

    /// One segmented bar (hairline separators) instead of loose round buttons.
    private var controls: some View {
        HStack(spacing: 0) {
            if !finished {
                segment(symbol: paused ? "play.fill" : "pause.fill", label: paused ? "Reanudar" : "Pausar") {
                    Task { await TimerCenter.shared.togglePause(timer.id) }
                }
                separator
            }
            segment(text: "+1", label: "Sumar 1 minuto") { Task { await TimerCenter.shared.add(minutes: 1, to: timer.id) } }
            separator
            segment(symbol: "pencil", label: "Editar", action: onEdit)
            separator
            segment(symbol: "trash", label: finished ? "Descartar" : "Cancelar temporizador", color: .red, action: onRemove)
        }
        .frame(height: 36)
        .background(Color.primary.opacity(0.07), in: RoundedRectangle(cornerRadius: Self.innerRadius, style: .continuous))
    }

    private var separator: some View {
        Rectangle()
            .fill(Color.primary.opacity(0.12))
            .frame(width: 1, height: 16)
    }

    private func segment(text: String? = nil, symbol: String? = nil, label: LocalizedStringKey, color: Color? = nil,
                         action: @escaping () -> Void) -> some View {
        Button(action: action) {
            Group {
                if let text { Text(verbatim: text) } else if let symbol { Image(systemName: symbol) }
            }
            .font(.system(size: 14, weight: .semibold, design: .rounded))
            .foregroundStyle(color.map { AnyShapeStyle($0) } ?? AnyShapeStyle(.primary))
            .contentTransition(.symbolEffect(.replace))
            .frame(maxWidth: .infinity, maxHeight: .infinity)
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityLabel(label)
    }
}

/// The recipe's photo (the Live Activity thumbnail, or the recipe itself looked up by id). Timers without a recipe
/// show a neutral timer glyph.
struct TimerThumb: View {
    let timer: PankoTimer
    var side: CGFloat = 32
    var paused = false

    @Environment(\.modelContext) private var context
    @State private var recipe: Recipe?

    var body: some View {
        Group {
            if let data = timer.thumbnail, let image = UIImage(data: data) {
                Image(uiImage: image).resizable().scaledToFill()
            } else if let recipe {
                RecipeImage(recipe: recipe, cornerRadius: 0, maxPixel: side * 3)
            } else {
                Image(systemName: "timer")
                    .font(.system(size: side * 0.46, weight: .semibold))
                    .foregroundStyle(.primary)
                    .frame(maxWidth: .infinity, maxHeight: .infinity)
                    .background(Color.primary.opacity(0.08))
            }
        }
        .frame(width: side, height: side)
        .saturation(paused ? 0 : 1)
        .clipShape(RoundedRectangle(cornerRadius: side * 0.3, style: .continuous))
        .accessibilityHidden(true)
        .task(id: timer.recipeID) {
            guard timer.thumbnail == nil, let id = timer.recipeID else { return }
            var descriptor = FetchDescriptor<Recipe>(predicate: #Predicate { $0.id == id })
            descriptor.fetchLimit = 1
            recipe = try? context.fetch(descriptor).first
        }
    }

    /// Whether the timer belongs to a recipe (so it gets its photo).
    static func hasPhoto(_ timer: PankoTimer) -> Bool { timer.thumbnail != nil || timer.recipeID != nil }
}

/// Thin linear "fuse" with the remaining fraction; it shortens smoothly on each tick.
struct TimerProgressBar: View {
    let fraction: Double
    var paused = false
    var height: CGFloat = 5
    var color: Color?

    var body: some View {
        GeometryReader { geo in
            ZStack(alignment: .leading) {
                Capsule().fill(Color.primary.opacity(0.1))
                Capsule()
                    .fill(color.map { AnyShapeStyle($0) } ?? (paused ? AnyShapeStyle(Color.secondary) : AnyShapeStyle(.tint)))
                    .frame(width: max(height, geo.size.width * min(1, max(0, fraction))))
                    .opacity(fraction > 0 ? 1 : 0)
                    .animation(.linear(duration: 0.5), value: fraction)
            }
        }
        .frame(height: height)
        .accessibilityHidden(true)
    }
}

// MARK: - Create timer (dial)

/// Duration picker: a kitchen-style dial (drag around it to set minutes; passing 12 o'clock adds or removes an
/// hour), wheels for fine-tuning and a row of quick durations. Used for new timers, editing a running one and
/// the editor's Prep / Cook fields (`includeSeconds == false`).
struct DurationPickerSheet: View {
    /// Catalog literals (callers always pass fixed text).
    var title: LocalizedStringKey = "Crear temporizador"
    var confirmTitle: LocalizedStringKey = "Empezar"
    /// SF Symbol of the confirm button (its title becomes the accessibility label).
    var confirmIcon = "play.fill"
    /// `false` = duration in hours and minutes (editor's Prep / Cook fields).
    var includeSeconds = true
    var initialSeconds = 0
    var onStart: (Int) -> Void

    @Environment(\.dismiss) private var dismiss
    @State private var hours = 0
    @State private var minutes = 0
    @State private var secs = 0
    @State private var didLoad = false

    private static let maxHours = 99

    private var seconds: Int { hours * 3600 + minutes * 60 + (includeSeconds ? secs : 0) }

    private var presets: [Int] {
        (includeSeconds ? [1, 3, 5, 10, 15, 20, 30, 45, 60] : [5, 10, 15, 20, 30, 45, 60, 90, 120]).map { $0 * 60 }
    }

    var body: some View {
        NavigationStack {
            VStack(spacing: 18) {
                DurationDial(hours: $hours, minutes: $minutes, seconds: includeSeconds ? secs : 0,
                             total: seconds, display: display)
                    .frame(width: 224, height: 224)
                    .padding(.top, 4)
                wheels
                presetRow
            }
            .frame(maxHeight: .infinity, alignment: .top)
            .navigationTitle(title)
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .principal) {
                    Text(title).font(.headline).lineLimit(1).minimumScaleFactor(0.7)
                }
                ToolbarItem(placement: .cancellationAction) {
                    Button(role: .cancel) { dismiss() } label: { Image(systemName: "xmark") }
                        .accessibilityLabel("Cancelar")
                }
                ToolbarItem(placement: .confirmationAction) {
                    confirmButton
                }
            }
        }
        .onAppear {
            guard !didLoad else { return }
            didLoad = true
            if initialSeconds > 0 { setTotal(initialSeconds) }
            #if DEBUG
            if let demo = LaunchArgs.value("-timerSeconds").flatMap(Int.init) { setTotal(demo) }
            #endif
        }
        .presentationDetents([.height(530), .large])
        .presentationDragIndicator(.visible)
        .presentationBackground(Color(.systemBackground))
    }

    @ViewBuilder private var confirmButton: some View {
        let button = Button {
            onStart(seconds)
            dismiss()
        } label: {
            Image(systemName: confirmIcon)
        }
        .accessibilityLabel(Text(confirmTitle))
        .disabled(seconds == 0 && includeSeconds)
        if #available(iOS 26, *) {
            button.tint(Color.brand).foregroundStyle(Color.onBrand).buttonStyle(.glassProminent)
        } else {
            button.fontWeight(.semibold)
        }
    }

    private var display: String {
        includeSeconds
            ? (hours > 0 ? String(format: "%d:%02d:%02d", hours, minutes, secs) : String(format: "%02d:%02d", minutes, secs))
            : String(format: "%d:%02d", hours, minutes)
    }

    private var wheels: some View {
        HStack(spacing: 0) {
            wheel($hours, range: 0...Self.maxHours, unit: "h")
            wheel($minutes, range: 0...59, unit: "min")
            if includeSeconds { wheel($secs, range: 0...59, unit: "s") }
        }
        .frame(height: 128)
        .padding(.horizontal, 24)
    }

    private func wheel(_ value: Binding<Int>, range: ClosedRange<Int>, unit: String) -> some View {
        HStack(spacing: 2) {
            Picker(unit, selection: value) {
                ForEach(range, id: \.self) { Text("\($0)").monospacedDigit().tag($0) }
            }
            .pickerStyle(.wheel)
            .labelsHidden()
            .frame(width: 64)
            .clipped()
            Text(verbatim: unit)
                .font(.subheadline.weight(.semibold))
                .foregroundStyle(.secondary)
                .frame(width: 34, alignment: .leading)
        }
        .frame(maxWidth: .infinity)
    }

    private var presetRow: some View {
        ScrollView(.horizontal, showsIndicators: false) {
            HStack(spacing: 10) {
                ForEach(presets, id: \.self) { preset in
                    let selected = seconds == preset
                    Button { setTotal(preset) } label: { PresetTile(seconds: preset, selected: selected) }
                        .buttonStyle(PressScaleStyle())
                        .accessibilityLabel(TimerDetector.label(seconds: preset))
                    .accessibilityAddTraits(selected ? .isSelected : [])
                }
            }
            .padding(.horizontal, 20)
        }
        .scrollClipDisabled()
    }

    private func setTotal(_ value: Int) {
        let total = min(value, Self.maxHours * 3600 + 59 * 60 + (includeSeconds ? 59 : 0))
        withAnimation(.snappy(duration: 0.25)) {
            hours = total / 3600
            minutes = (total % 3600) / 60
            secs = includeSeconds ? total % 60 : 0
        }
    }
}

/// Round dial like a kitchen timer: the arc shows the minutes within the current hour, a knob marks its end and
/// dragging around the face sets them. Crossing the top adds (clockwise) or removes (counter-clockwise) an hour.
/// Quick duration as a small square tile: big number over its unit. The tile matching the value gets an
/// accent outline and number.
private struct PresetTile: View {
    let seconds: Int
    let selected: Bool

    private var parts: (value: String, unit: String) {
        let minutes = seconds / 60
        return minutes >= 60 && minutes % 60 == 0 ? ("\(minutes / 60)", "h") : ("\(minutes)", "min")
    }

    var body: some View {
        VStack(spacing: 0) {
            Text(verbatim: parts.value)
                .font(.system(size: 22, weight: .bold, design: .rounded).monospacedDigit())
                .foregroundStyle(selected ? AnyShapeStyle(.tint) : AnyShapeStyle(.primary))
            Text(verbatim: parts.unit)
                .font(.caption2.weight(.semibold))
                .foregroundStyle(.secondary)
        }
        .frame(width: 58, height: 58)
        .background(Color(.secondarySystemBackground), in: RoundedRectangle(cornerRadius: 16, style: .continuous))
        .overlay {
            RoundedRectangle(cornerRadius: 16, style: .continuous)
                .strokeBorder(selected ? AnyShapeStyle(.tint) : AnyShapeStyle(Color.primary.opacity(0.06)), lineWidth: selected ? 2 : 1)
        }
        .animation(.snappy(duration: 0.25), value: selected)
    }
}

private struct PressScaleStyle: ButtonStyle {
    func makeBody(configuration: Configuration) -> some View {
        configuration.label
            .contentShape(Rectangle())
            .scaleEffect(configuration.isPressed ? 0.92 : 1)
            .animation(.snappy(duration: 0.2), value: configuration.isPressed)
    }
}

private struct DurationDial: View {
    @Binding var hours: Int
    @Binding var minutes: Int
    let seconds: Int
    /// Whole duration in seconds (drives the counter animation).
    let total: Int
    let display: String

    #if DEBUG
    @State private var dragging = LaunchArgs.has("-dialDragDemo")
    #else
    @State private var dragging = false
    #endif

    private var fraction: Double { (Double(minutes) * 60 + Double(seconds)) / 3600 }

    var body: some View {
        GeometryReader { proxy in
            let size = min(proxy.size.width, proxy.size.height)
            let radius = size / 2 - 14
            ZStack {
                Circle().fill(Color.primary.opacity(0.05))
                ForEach(0..<60, id: \.self) { tick in
                    let major = tick % 5 == 0
                    Capsule()
                        .fill(Color.primary.opacity(major ? 0.35 : 0.14))
                        .frame(width: major ? 2.5 : 1.5, height: major ? 9 : 5)
                        .offset(y: -(radius - 22))
                        .rotationEffect(.degrees(Double(tick) * 6))
                }
                Circle()
                    .stroke(Color.primary.opacity(0.1), lineWidth: 10)
                    .frame(width: radius * 2, height: radius * 2)
                Circle()
                    .trim(from: 0, to: max(0.0001, fraction))
                    .stroke(.tint, style: StrokeStyle(lineWidth: 10, lineCap: .round))
                    .rotationEffect(.degrees(-90))
                    .frame(width: radius * 2, height: radius * 2)
                    .animation(dragging ? nil : .snappy(duration: 0.4), value: fraction)
                // Laid out with `position` (not a rotation or offset) so the glass layer sits where the knob is.
                knob
                    .position(x: size / 2 + sin(fraction * 2 * .pi) * radius,
                              y: size / 2 - cos(fraction * 2 * .pi) * radius)
                    .animation(dragging ? nil : .snappy(duration: 0.4), value: fraction)
                Text(display)
                    .font(.system(size: 44, weight: .bold, design: .rounded).monospacedDigit())
                    .contentTransition(.numericText(value: Double(total)))
                    .animation(.snappy(duration: 0.3), value: total)
                    .lineLimit(1)
                    .minimumScaleFactor(0.6)
                    .padding(.horizontal, 44)
            }
            .frame(width: size, height: size)
            .contentShape(Circle())
            .gesture(
                DragGesture(minimumDistance: 0)
                    .onChanged { value in
                        dragging = true
                        turn(to: value.location, center: CGPoint(x: size / 2, y: size / 2))
                    }
                    .onEnded { _ in dragging = false }
            )
            .animation(.snappy(duration: 0.18), value: dragging)
            .position(x: proxy.size.width / 2, y: proxy.size.height / 2)
        }
        .sensoryFeedback(.selection, trigger: minutes)
        .accessibilityElement(children: .ignore)
        .accessibilityLabel("Duración")
        .accessibilityValue(display)
        .accessibilityAdjustableAction { direction in
            switch direction {
            case .increment: step(1)
            case .decrement: step(-1)
            @unknown default: break
            }
        }
    }

    /// White thumb at rest; while dragging it turns into a magnifying Liquid Glass lens (iOS 26), like system sliders.
    @ViewBuilder private var knob: some View {
        if #available(iOS 26, *) {
            Circle()
                .fill(dragging ? Color.clear : Color.white)
                .frame(width: dragging ? 38 : 26, height: dragging ? 38 : 26)
                .glassEffect(.regular, in: Circle())
                .shadow(color: .black.opacity(dragging ? 0.1 : 0.2), radius: 4, y: 1)
        } else {
            Circle()
                .fill(.white)
                .overlay { Circle().strokeBorder(.tint, lineWidth: 3) }
                .frame(width: dragging ? 30 : 24, height: dragging ? 30 : 24)
                .shadow(color: .black.opacity(0.18), radius: 3, y: 1)
        }
    }

    /// Sets the minutes from the angle of `point`; wrapping past the top changes the hour.
    private func turn(to point: CGPoint, center: CGPoint) {
        var degrees = atan2(point.x - center.x, center.y - point.y) * 180 / .pi
        if degrees < 0 { degrees += 360 }
        var next = Int((degrees / 6).rounded()) % 60
        if minutes >= 45 && next < 15 {
            if hours < 99 { hours += 1 } else { next = 59 }
        } else if minutes < 15 && next >= 45 {
            if hours > 0 { hours -= 1 }  // at 0 h it simply wraps to 59 min
        }
        if next != minutes { minutes = next }
    }

    private func step(_ delta: Int) {
        let total = max(0, min(99 * 60 + 59, hours * 60 + minutes + delta))
        hours = total / 60
        minutes = total % 60
    }
}

/// Screen corner where the timers float.
enum TimerCorner: String {
    case topLeading, topTrailing, bottomLeading, bottomTrailing

    init(top: Bool, leading: Bool) {
        switch (top, leading) {
        case (true, true): self = .topLeading
        case (true, false): self = .topTrailing
        case (false, true): self = .bottomLeading
        case (false, false): self = .bottomTrailing
        }
    }

    var isTop: Bool { self == .topLeading || self == .topTrailing }
    var isLeading: Bool { self == .topLeading || self == .bottomLeading }

    var alignment: Alignment {
        switch self {
        case .topLeading: .topLeading
        case .topTrailing: .topTrailing
        case .bottomLeading: .bottomLeading
        case .bottomTrailing: .bottomTrailing
        }
    }

    var unitPoint: UnitPoint {
        switch self {
        case .topLeading: .topLeading
        case .topTrailing: .topTrailing
        case .bottomLeading: .bottomLeading
        case .bottomTrailing: .bottomTrailing
        }
    }
}
