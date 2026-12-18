import SwiftUI
import UIKit

/// Compact plan calendar: month grid (or a single week when collapsed) with the first weekday
/// from Settings, dots for planned meals, today with a ring and the selected day filled.
/// Month (or week) changes with the chevrons or by swiping horizontally.
struct PlanCalendarCard: View {
    let calendar: Calendar
    let selectedDay: Date
    /// Date that decides which month (or week, when collapsed) is shown.
    @Binding var anchor: Date
    @Binding var collapsed: Bool
    var collapsible = true
    /// Own header (month and arrows). On iPhone it goes in the navigation bar and is omitted here.
    var showsHeader = true
    /// Number of entries per `DayKey`.
    let counts: [String: Int]
    let onSelect: (Date) -> Void

    /// Visible carousel page (weeks or months from today). Set by the finger or `anchor`.
    @State private var scrolledPage: Int?
    /// Ten years in each direction: plenty, and cheap with `LazyHStack`.
    /// Window of pages around the visible one: few live views (the carousel doesn't recreate hundreds of
    /// pages every time the selected day changes). Re-centers when nearing an end.
    @State private var windowCenter = 0
    private static let windowRadius = 8
    private var pageRange: ClosedRange<Int> { (windowCenter - Self.windowRadius)...(windowCenter + Self.windowRadius) }

    private func recenterIfNeeded(_ page: Int) {
        if abs(page - windowCenter) > Self.windowRadius - 3 { windowCenter = page }
    }
    @ScaledMetric(relativeTo: .callout) private var circle: CGFloat = 32

    /// Progressive collapse (like iOS sheets): 0 = week, 1 = month. Only while dragging or animating.
    @State private var dragProgress: CGFloat?
    @State private var showMonthPicker = false
    @State private var dragBase: CGFloat = 0
    /// Axis of the drag in progress (vertical collapses; horizontal belongs to the carousel).
    @State private var dragIsVertical: Bool?

    private var isCollapsed: Bool { collapsible && collapsed }

    var body: some View {
        VStack(spacing: 4) {
            if showsHeader { header }
            weekdayRow
            if let progress = dragProgress { foldingGrid(progress) } else { pager }
            if collapsible { grabber }
        }
        .padding(.horizontal, 8)
        .padding(.top, 6)
        .padding(.bottom, collapsible ? 0 : 8)
        // Part of the header (no card): same background as the navigation bar.
        .contentShape(Rectangle())
        .modifier(FoldGestureModifier(legacy: foldGesture, onChange: foldChanged, onEnd: foldEnded))
        .onAppear { let p = page(for: anchor); windowCenter = p; scrolledPage = p }
        .onChange(of: anchor) { _, new in
            let target = page(for: new)
            if scrolledPage != target {
                if abs(target - windowCenter) >= Self.windowRadius { windowCenter = target }
                withAnimation(.smooth(duration: 0.35)) { scrolledPage = target }
            }
        }
        .onChange(of: isCollapsed) { _, _ in let p = page(for: anchor); windowCenter = p; scrolledPage = p }
        .dynamicTypeSize(...DynamicTypeSize.xxxLarge)
    }

    // MARK: - Header

    private var header: some View {
        HStack(spacing: 0) {
            Button { showMonthPicker = true } label: {
                HStack(spacing: 4) {
                    Text(title)
                        .font(.headline)
                        .foregroundStyle(.primary)
                        .contentTransition(.numericText())
                    Image(systemName: "chevron.down")
                        .font(.caption.weight(.bold))
                        .foregroundStyle(.tint)
                }
                .padding(.leading, 8)
                .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            .accessibilityLabel("\(title). Elegir mes y año")
            .sheet(isPresented: $showMonthPicker) {
                MonthYearPicker(calendar: calendar, initial: focusDay) { month in
                    showMonthPicker = false
                    onSelect(month)
                }
                .presentationDetents([.height(320)])
            }
            Spacer(minLength: 8)
        }
    }

    private var title: String {
        Self.title(calendar: calendar, anchor: anchor, selectedDay: selectedDay, weekMode: isCollapsed)
    }

    /// "Diciembre 2026" title. In week mode: the selected day's month if it's in it; otherwise, Thursday's.
    static func title(calendar: Calendar, anchor: Date, selectedDay: Date, weekMode: Bool) -> String {
        var reference = anchor
        if weekMode {
            let start = calendar.startOfWeek(for: anchor)
            reference = calendar.isDate(selectedDay, equalTo: start, toGranularity: .weekOfYear)
                ? selectedDay : (calendar.date(byAdding: .day, value: 3, to: start) ?? start)
        }
        let month = calendar.component(.month, from: reference)
        let year = calendar.component(.year, from: reference)
        // Month name in the system language (the plan calendar only sets the first weekday).
        return Calendar.current.standaloneMonthSymbols[month - 1].capitalizedFirst + " \(year)"
    }

    private var weekdayRow: some View {
        let symbols = Calendar.current.veryShortStandaloneWeekdaySymbols
        let shift = calendar.firstWeekday - 1
        let ordered = Array(symbols[shift...] + symbols[..<shift])
        return HStack(spacing: 0) {
            ForEach(Array(ordered.enumerated()), id: \.offset) { _, s in
                Text(s.uppercased())
                    .font(.caption.weight(.semibold))
                    .foregroundStyle(.secondary)
                    .frame(maxWidth: .infinity)
            }
        }
        .accessibilityHidden(true)
    }

    // MARK: - Grid

    /// Start of today's week (or month): page 0.
    private var origin: Date {
        let today = calendar.startOfDay(for: Date())
        return isCollapsed ? calendar.startOfWeek(for: today) : monthStart(of: today)
    }

    private func monthStart(of date: Date) -> Date { calendar.dateInterval(of: .month, for: date)?.start ?? date }

    private func page(for date: Date) -> Int {
        if isCollapsed {
            let days = calendar.dateComponents([.day], from: origin, to: calendar.startOfWeek(for: date)).day ?? 0
            return Int((Double(days) / 7).rounded())
        }
        return calendar.dateComponents([.month], from: origin, to: monthStart(of: date)).month ?? 0
    }

    private func pageStart(_ index: Int) -> Date {
        calendar.date(byAdding: isCollapsed ? .weekOfYear : .month, value: index, to: origin) ?? origin
    }

    private func days(forPage index: Int) -> [Date] {
        let start = pageStart(index)
        if isCollapsed {
            return (0..<7).compactMap { calendar.date(byAdding: .day, value: $0, to: start) }
        }
        let end = calendar.dateInterval(of: .month, for: start)?.end ?? start
        var day = calendar.startOfWeek(for: start)
        var days: [Date] = []
        while day < end || days.count % 7 != 0 {
            days.append(day)
            guard let next = calendar.date(byAdding: .day, value: 1, to: day) else { break }
            day = next
        }
        return days
    }

    private var rowHeight: CGFloat { max(46, min(circle, 40) + 8) }

    /// Paged carousel (native paging): follows the finger, with inertia and per-page snapping.
    private var pager: some View {
        let current = scrolledPage ?? page(for: anchor)
        return TabView(selection: Binding(get: { scrolledPage ?? page(for: anchor) },
                                          set: { scrolledPage = $0 })) {
            ForEach(pageRange, id: \.self) { index in
                grid(index)
                    .frame(maxHeight: .infinity, alignment: .top)
                    .tag(index)
            }
        }
        .tabViewStyle(.page(indexDisplayMode: .never))
        .id(isCollapsed) // weeks ↔ months: another page collection
        .frame(height: pagerHeight(current))
        .animation(.snappy, value: pagerRows(current))
        .onChange(of: scrolledPage) { _, new in
            guard let new else { return }
            recenterIfNeeded(new)
            let start = pageStart(new)
            let granularity: Calendar.Component = isCollapsed ? .weekOfYear : .month
            if !calendar.isDate(start, equalTo: anchor, toGranularity: granularity) {
                // When switching week/month, the anchor goes to the selected day if it falls inside; otherwise, to the start.
                anchor = calendar.isDate(selectedDay, equalTo: start, toGranularity: granularity) ? selectedDay : start
            }
        }
    }

    private func pagerRows(_ index: Int) -> Int { max(days(forPage: index).count / 7, 1) }

    /// Height of the visible grid: the current page's weeks (it changes after the page settles; resizing the pager
    /// mid-swipe makes the system cancel the page change).
    private func pagerHeight(_ current: Int) -> CGFloat { CGFloat(pagerRows(current)) * rowHeight }

    private func grid(_ index: Int) -> some View {
        let days = days(forPage: index)
        let month = pageStart(index)
        let rows = stride(from: 0, to: days.count, by: 7).map { Array(days[$0..<min($0 + 7, days.count)]) }
        return VStack(spacing: 0) {
            ForEach(rows, id: \.first) { row in
                HStack(spacing: 0) {
                    ForEach(row, id: \.self) { cell($0, month: month) }
                }
            }
        }
    }

    private func cell(_ day: Date, month: Date, monthMode: Bool? = nil) -> some View {
        let isSelected = calendar.isDate(day, inSameDayAs: selectedDay)
        let isToday = calendar.isDateInToday(day)
        let muted = (monthMode ?? !isCollapsed) && !calendar.isDate(day, equalTo: month, toGranularity: .month)
        let count = counts[DayKey.key(day)] ?? 0
        let side = min(circle, 40)
        return Button { onSelect(day) } label: {
            VStack(spacing: 3) {
                Text(verbatim: "\(calendar.component(.day, from: day))")
                    .font(.callout.weight(isSelected || isToday ? .bold : .regular))
                    .monospacedDigit()
                    .foregroundStyle(numberStyle(selected: isSelected, today: isToday, muted: muted))
                    .frame(width: side, height: side)
                    .background {
                        if isSelected {
                            // Solid accent; when the day changes it shrinks and fades (like Calendar).
                            Circle().fill(Color.brand)
                                .transition(.scale(scale: 0.2).combined(with: .opacity))
                        } else if isToday {
                            Circle().strokeBorder(.tint, lineWidth: 1.5)
                        }
                    }
                HStack(spacing: 2) {
                    ForEach(0..<min(count, 3), id: \.self) { _ in
                        Circle()
                            .fill(.tint)
                            .frame(width: 5, height: 5)
                    }
                }
                .frame(height: 5)
                .opacity(muted ? 0.45 : 1)
            }
            .frame(maxWidth: .infinity, minHeight: rowHeight)
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityLabel(accessibilityLabel(day, count: count, today: isToday))
        .accessibilityAddTraits(isSelected ? .isSelected : [])
    }

    private func numberStyle(selected: Bool, today: Bool, muted: Bool) -> AnyShapeStyle {
        if selected { return AnyShapeStyle(Color.onBrand) }
        if today { return AnyShapeStyle(.tint) }
        if muted { return AnyShapeStyle(.tertiary) }
        return AnyShapeStyle(.primary)
    }

    private func accessibilityLabel(_ day: Date, count: Int, today: Bool) -> String {
        var parts = [day.formatted(.dateTime.weekday(.wide).day().month(.wide))]
        if today { parts.append(String(localized: "hoy")) }
        if count > 0 { parts.append(String(localized: "\(count) entradas")) }
        return parts.joined(separator: ", ")
    }

    // MARK: - Collapse and paging

    private var grabber: some View {
        Button { animateFold(expand: isCollapsed) } label: {
            Capsule()
                .fill(Color.secondary.opacity(0.35))
                .frame(width: 36, height: 5)
                .frame(maxWidth: .infinity, minHeight: 22)
                .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityLabel(collapsed ? "Mostrar el mes" : "Mostrar solo la semana")
    }

    // MARK: - Progressive collapse

    /// Day whose week stays in view when collapsing: the selected one if it's on the page; otherwise, the anchor.
    private var focusDay: Date {
        calendar.isDate(selectedDay, equalTo: anchor, toGranularity: isCollapsed ? .weekOfYear : .month) ? selectedDay : anchor
    }

    private func monthGridDays(_ month: Date) -> [Date] {
        let end = calendar.dateInterval(of: .month, for: month)?.end ?? month
        var day = calendar.startOfWeek(for: month)
        var days: [Date] = []
        while day < end || days.count % 7 != 0 {
            days.append(day)
            guard let next = calendar.date(byAdding: .day, value: 1, to: day) else { break }
            day = next
        }
        return days
    }

    private var foldSpan: CGFloat {
        CGFloat(max(monthGridDays(monthStart(of: focusDay)).count / 7 - 1, 1)) * rowHeight
    }

    /// Month of the focus day clipped to a height between one row and the whole month; the focus week moves up to the
    /// first row when collapsing (like Calendar).
    private func foldingGrid(_ progress: CGFloat) -> some View {
        let focus = focusDay
        let month = monthStart(of: focus)
        let days = monthGridDays(month)
        let rows = stride(from: 0, to: days.count, by: 7).map { Array(days[$0..<min($0 + 7, days.count)]) }
        let focusRow = (calendar.dateComponents([.day], from: days.first ?? month, to: calendar.startOfWeek(for: focus)).day ?? 0) / 7
        let height = rowHeight * (1 + CGFloat(rows.count - 1) * progress)
        return VStack(spacing: 0) {
            ForEach(rows, id: \.first) { row in
                HStack(spacing: 0) {
                    ForEach(row, id: \.self) { cell($0, month: month, monthMode: true) }
                }
            }
        }
        .offset(y: -CGFloat(focusRow) * rowHeight * (1 - progress))
        .frame(height: height, alignment: .top)
        .clipped()
    }

    /// iOS 17 fallback (on iOS 18+ a SwiftUI drag over the pager swallows its horizontal swipe).
    private var foldGesture: some Gesture {
        DragGesture(minimumDistance: 8)
            .onChanged { value in
                if dragIsVertical == nil {
                    dragIsVertical = abs(value.translation.height) > abs(value.translation.width)
                }
                guard dragIsVertical == true else { return }
                foldChanged(value.translation.height)
            }
            .onEnded { value in
                defer { dragIsVertical = nil }
                guard dragIsVertical == true else { return }
                foldEnded(value.translation.height, value.predictedEndTranslation.height)
            }
    }

    private func foldChanged(_ translation: CGFloat) {
        guard collapsible else { return }
        if dragProgress == nil { dragBase = isCollapsed ? 0 : 1 }
        dragProgress = min(max(dragBase + translation / foldSpan, 0), 1)
    }

    private func foldEnded(_ translation: CGFloat, _ predicted: CGFloat) {
        guard collapsible, dragProgress != nil else { return }
        finishFold(expand: dragBase + predicted / foldSpan > 0.5)
    }

    private func animateFold(expand: Bool) {
        guard collapsible else { return }
        dragBase = isCollapsed ? 0 : 1
        dragProgress = dragBase
        finishFold(expand: expand)
    }

    /// Finishes the collapse with a spring and, when done, sets the mode (week or month) with the focus in view.
    private func finishFold(expand: Bool) {
        let focus = focusDay
        withAnimation(.snappy(duration: 0.3)) { dragProgress = expand ? 1 : 0 }
        Task { @MainActor in
            try? await Task.sleep(for: .milliseconds(320))
            collapsed = !expand
            anchor = focus
            dragProgress = nil
        }
    }
}

/// Month and year picker (wheels) to jump far in the calendar.
struct MonthYearPicker: View {
    let calendar: Calendar
    let onPick: (Date) -> Void
    @State private var month: Int
    @State private var year: Int
    @Environment(\.dismiss) private var dismiss

    init(calendar: Calendar, initial: Date, onPick: @escaping (Date) -> Void) {
        self.calendar = calendar
        self.onPick = onPick
        _month = State(initialValue: calendar.component(.month, from: initial))
        _year = State(initialValue: calendar.component(.year, from: initial))
    }

    private var years: [Int] {
        let now = calendar.component(.year, from: Date())
        return Array((now - 10)...(now + 10))
    }

    var body: some View {
        NavigationStack {
            HStack(spacing: 0) {
                Picker("Mes", selection: $month) {
                    ForEach(1...12, id: \.self) { m in
                        Text(Calendar.current.standaloneMonthSymbols[m - 1].capitalizedFirst).tag(m)
                    }
                }
                Picker("Año", selection: $year) {
                    ForEach(years, id: \.self) { y in Text(verbatim: "\(y)").tag(y) }
                }
                .frame(width: 120)
            }
            .pickerStyle(.wheel)
            .padding(.horizontal)
            .navigationTitle("Ir a")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Group {
                    Button("Cancelar") { dismiss() }
                }.tint(.primary) }
                ToolbarItem(placement: .confirmationAction) {
                    Button("Ir") {
                        let date = calendar.date(from: DateComponents(year: year, month: month, day: 1)) ?? Date()
                        onPick(date)
                    }
                    .fontWeight(.semibold)
                }
            }
        }
    }
}

/// Vertical fold drag that never competes with the pager's horizontal swipe.
private struct FoldGestureModifier<G: Gesture>: ViewModifier {
    let legacy: G
    let onChange: (CGFloat) -> Void
    let onEnd: (CGFloat, CGFloat) -> Void

    func body(content: Content) -> some View {
        if #available(iOS 18.0, *) {
            content.gesture(VerticalPanGesture(onChange: onChange, onEnd: onEnd))
        } else {
            content.simultaneousGesture(legacy)
        }
    }
}

/// UIKit pan that only begins when the movement is mostly vertical, so horizontal swipes reach the page scroll view.
@available(iOS 18.0, *)
private struct VerticalPanGesture: UIGestureRecognizerRepresentable {
    let onChange: (CGFloat) -> Void
    /// Final translation and predicted end translation.
    let onEnd: (CGFloat, CGFloat) -> Void

    func makeCoordinator(converter: CoordinateSpaceConverter) -> Coordinator { Coordinator() }

    func makeUIGestureRecognizer(context: Context) -> UIPanGestureRecognizer {
        let pan = UIPanGestureRecognizer()
        pan.delegate = context.coordinator
        return pan
    }

    func handleUIGestureRecognizerAction(_ pan: UIPanGestureRecognizer, context: Context) {
        let translation = pan.translation(in: pan.view).y
        switch pan.state {
        case .began, .changed:
            onChange(translation)
        case .ended, .cancelled, .failed:
            onEnd(translation, translation + pan.velocity(in: pan.view).y * 0.2)
        default:
            break
        }
    }

    final class Coordinator: NSObject, UIGestureRecognizerDelegate {
        func gestureRecognizerShouldBegin(_ recognizer: UIGestureRecognizer) -> Bool {
            guard let pan = recognizer as? UIPanGestureRecognizer else { return false }
            let velocity = pan.velocity(in: pan.view)
            return abs(velocity.y) > abs(velocity.x)
        }

        func gestureRecognizer(_ recognizer: UIGestureRecognizer,
                               shouldRecognizeSimultaneouslyWith other: UIGestureRecognizer) -> Bool { true }
    }
}
