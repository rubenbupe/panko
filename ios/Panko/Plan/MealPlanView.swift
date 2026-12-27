import SwiftUI
import SwiftData
import PankoKit

/// Meal plan: compact calendar on top (week by default, or month, with dots per meal) and below,
/// that week's days grouped by section. Swiping horizontally changes week (list and calendar
/// stay in sync); tapping a day scrolls it into view. "+" menus (Note / Random recipe / New recipe,
/// each with its section) and "…" per day, drag to move and week actions.
struct MealPlanView: View {
    @Environment(\.modelContext) private var context
    @Namespace private var zoom
    @Environment(\.horizontalSizeClass) private var horizontalSizeClass
    @Environment(\.dynamicTypeSize) private var dynamicTypeSize
    @Query(filter: #Predicate<MealPlanEntry> { !$0.trashed && !$0.offSpace }) private var entries: [MealPlanEntry]
    @Query(filter: #Predicate<Recipe> { !$0.trashed && !$0.offSpace }) private var recipes: [Recipe]
    @AppStorage(Prefs.weekStart) private var weekStartPref = 2
    // Week view by default (new key so the previous value isn't inherited).
    @AppStorage("planCalendarWeekView") private var calendarCollapsed = true
    @AppStorage(Prefs.planDayTap) private var dayTap: PlanDayTap = .recipes
    /// The space's `mealSection` records (deleted ones too): `sections` resolves them.
    @Query(PlanSections.descriptor) private var sectionRecords: [MealSection]
    private var sections: [PlanSection] { PlanSections.resolve(sectionRecords) }

    @State private var selectedDay = Calendar.planner.startOfDay(for: Date())
    @State private var calendarAnchor = Calendar.planner.startOfDay(for: Date())
    /// Week shown by the list (its first day).
    @State private var listWeek = Calendar.planner.startOfWeek(for: Date())
    /// Center of the week page window (few live views; re-centers when nearing an end).
    /// Visible page of the week carousel (index from the current week). Set by the finger or by code.
    @State private var weekScrollID: Int? = 0
    /// The carousel is already placed on its initial week: before that, its "settling" is ignored.
    @State private var weekPagerReady = false
    /// Day to scroll the list of its week to (executed by the page that contains it).
    /// Starts at today: this week's page scrolls to today on appear.
    @State private var scrollRequest: ScrollRequest? = ScrollRequest(key: DayKey.key(Date()))

    @State private var picker: PlanPicker?
    @State private var showMonthPicker = false

    private var calendarTitle: String {
        PlanCalendarCard.title(calendar: calendar, anchor: calendarAnchor, selectedDay: selectedDay,
                               weekMode: calendarCollapsed && !sideBySide)
    }

    @State private var noteEditor: NoteTarget?
    @State private var moving: MealPlanEntry?
    @State private var shopping: ShoppingRequest?
    @State private var generating: Date?
    @State private var clearingWeek: Date?
    @State private var clearingDay: Date?
    @State private var cook: CookSession?
    @State private var toast: String?
    @State private var path = NavigationPath()

    @ScaledMetric(relativeTo: .footnote) private var sectionColumnWidth: CGFloat = 74

    private var calendar: Calendar { _ = weekStartPref; return Calendar.planner }
    /// Cached recipe index: it used to be rebuilt on every row and scrolling was janky.
    @State private var recipesByID: [UUID: Recipe] = [:]
    private func rebuildRecipeIndex() {
        recipesByID = Dictionary(recipes.map { ($0.id, $0) }, uniquingKeysWith: { a, _ in a })
    }
    private var isRegular: Bool { horizontalSizeClass == .regular }
    /// Calendar and list side by side (iPad with enough width); set by `layout(sideBySide:)`.
    @State private var sideBySide = false

    /// Entries per day, sorted (`sortIndex`, `createdAt`). Computed once per render.
    private var entriesByDay: [String: [MealPlanEntry]] {
        Dictionary(grouping: entries, by: \.day).mapValues {
            $0.sorted { ($0.sortIndex, $0.createdAt) < ($1.sortIndex, $1.createdAt) }
        }
    }

    var body: some View {
        NavigationStack(path: $path) {
            content
                .background(Color.screenBackground)
                .navigationTitle("Plan")
                .navigationBarTitleDisplayMode(.inline)
                .modifier(HidesNavigationTitle(active: !sideBySide)) // the month picker takes its place
                .navigationDestination(for: Recipe.self) { RecipeDetailView(recipe: $0).recipeZoomDestination($0) }
                .navigationDestination(for: RecipeFilter.self) { RecipeListScreen(filter: $0) }
                .toolbar {
                    if !sideBySide {
                        ToolbarItem(placement: .topBarLeading) { Group {
                            // Month picker in the header (replaces the "Plan" title).
                            Button { showMonthPicker = true } label: {
                                // Wrapped in an HStack so the bar renders it as a custom view and keeps the side padding.
                                HStack(spacing: 0) {
                                    Text(calendarTitle)
                                        .font(.headline)
                                        .foregroundStyle(.primary)
                                        .contentTransition(.numericText())
                                        .fixedSize()
                                }
                                .padding(.horizontal, 16)
                            }
                            .buttonStyle(.plain)
                            .accessibilityLabel("\(calendarTitle). Elegir mes y año")
                        }.tint(.primary) }
                    }
                    ToolbarItemGroup(placement: .topBarTrailing) { Group {
                        Button { goToToday() } label: { TodayIcon(day: calendar.component(.day, from: Date())) }
                            .accessibilityLabel("Ir a hoy")
                        Menu { weekMenu(calendar.startOfWeek(for: selectedDay)) } label: { NavDisc(systemImage: "ellipsis") }
                        .tint(.primary)
                            .accessibilityLabel("Opciones de la semana")
                    }.tint(.primary) }
                }
                .sheet(isPresented: $showMonthPicker) {
                    MonthYearPicker(calendar: calendar, initial: calendarAnchor) { month in
                        showMonthPicker = false
                        select(month)
                    }
                    .presentationDetents([.height(320)])
                }
                .sheet(item: $picker) { target in
                    RecipePickerSheet(title: target.title) { recipe in pick(recipe, for: target) }
                }
                .sheet(item: $noteEditor) { target in
                    NoteEditorSheet(target: target) { text in saveNote(text, target: target) }
                }
                .sheet(item: $moving) { entry in
                    MoveEntrySheet(entry: entry) { day in
                        move(entry, toDay: day, before: nil)
                        flash(String(localized: "Movido al \(Self.dayTitle(day))"))
                    }
                }
                .sheet(item: $shopping) { request in
                    AddToShoppingSheet(picks: request.picks) { count in
                        flash(String(localized: "\(count) ingredientes añadidos a la compra"))
                    }
                }
                .sheet(item: $generating) { week in
                    GenerateWeekSheet(week: week, days: days(of: week)) { count in
                        flash(count == 0 ? String(localized: "No había días libres") : String(localized: "Plan generado: \(count) recetas"))
                    }
                }
                .confirmationDialog("¿Vaciar la semana?", isPresented: Binding(get: { clearingWeek != nil }, set: { if !$0 { clearingWeek = nil } }),
                                    titleVisibility: .visible) {
                    Button("Vaciar semana", role: .destructive) {
                        if let week = clearingWeek { clear(days(of: week)) }
                        clearingWeek = nil
                    }
                } message: {
                    Text("Se quitarán todas las recetas y notas de la semana del \(clearingWeek.map(Self.shortDate) ?? "").")
                }
                .confirmationDialog("¿Quitar las recetas del día?", isPresented: Binding(get: { clearingDay != nil }, set: { if !$0 { clearingDay = nil } }),
                                    titleVisibility: .visible) {
                    Button("Quitar recetas", role: .destructive) {
                        if let day = clearingDay { clear([day]) }
                        clearingDay = nil
                    }
                }
                .fullScreenCover(item: $cook) { session in
                    CookModeView(items: session.items, units: UnitSystem(rawValue: UserDefaults.standard.string(forKey: Prefs.units) ?? "") ?? .original)
                }
                .overlay(alignment: .bottom) {
                    if let toast {
                        ToastView(text: toast, systemImage: "checkmark.circle.fill")
                            .padding(.bottom, 16)
                            .transition(.move(edge: .bottom).combined(with: .opacity))
                    }
                }
        }
        .environment(\.openRecipe) { path.append($0) }
        .handlesRecipePush(section: .plan) { path.append($0) }
        .environment(\.recipeZoomNamespace, zoom)
        .onAppear(perform: rebuildRecipeIndex)
        .onChange(of: recipes) { _, _ in rebuildRecipeIndex() }
    }

    // MARK: - Layout

    private var content: some View {
        GeometryReader { geometry in
            let grid = Self.showsWeekGrid(width: geometry.size.width, accessibility: dynamicTypeSize.isAccessibilitySize)
            let wide = !grid && isRegular && geometry.size.width >= 820
            layout(wide: wide, grid: grid, bottomInset: geometry.safeAreaInsets.bottom, width: geometry.size.width)
                .onAppear { sideBySide = wide }
                .onChange(of: wide) { _, value in sideBySide = value }
        }
    }

    /// The week calendar (docs/ARCHITECTURE.md §4.8) when the plan is at least 1000 pt wide (iPad in landscape or a big
    /// one in portrait, Mac windows; it follows rotation, split view and resizing), each day column still at least
    /// 130 pt, and the text isn't an accessibility size. Otherwise the agenda.
    static let weekGridMinWidth: CGFloat = 1000
    static let weekGridMinColumn: CGFloat = 130
    static let weekGridPadding: CGFloat = 16
    static let weekGridSpacing: CGFloat = 6

    static func showsWeekGrid(width: CGFloat, accessibility: Bool) -> Bool {
        guard !accessibility, width >= weekGridMinWidth else { return false }
        let column = (width - 2 * weekGridPadding - 6 * weekGridSpacing) / 7
        return column >= weekGridMinColumn
    }

    @ViewBuilder private func layout(wide: Bool, grid: Bool, bottomInset: CGFloat, width: CGFloat) -> some View {
        let byDay = entriesByDay
        if wide {
            // iPad: calendar in a fixed column on the left and the list of days on the right.
            HStack(alignment: .top, spacing: 0) {
                ScrollView {
                    calendarCard(byDay, collapsible: false)
                        .padding(16)
                }
                .frame(width: 360)
                dayList(byDay, bottomInset: bottomInset, width: width)
            }
        } else {
            VStack(spacing: 0) {
                // White header extending to the top (behind the bar); the list scrolls underneath.
                calendarCard(byDay, collapsible: true)
                    .frame(maxWidth: 760)
                    .padding(.horizontal, 8)
                    .frame(maxWidth: .infinity)
                    .background {
                        Color.cardBackground
                            .shadow(color: .black.opacity(0.06), radius: 8, y: 3)
                            .ignoresSafeArea(edges: [.top, .horizontal])
                    }
                    .zIndex(1)
                dayList(byDay, bottomInset: bottomInset, width: width, grid: grid)
            }
        }
    }

    private func calendarCard(_ byDay: [String: [MealPlanEntry]], collapsible: Bool) -> some View {
        PlanCalendarCard(calendar: calendar, selectedDay: selectedDay, anchor: $calendarAnchor,
                         collapsed: $calendarCollapsed, collapsible: collapsible, showsHeader: !collapsible,
                         counts: byDay.mapValues(\.count)) { day in
            select(day)
            if dayTap == .notes { openNotes(day) }
        }
        .onChange(of: calendarAnchor) { _, anchor in calendarMoved(to: anchor) }
    }

    /// Ten years in each direction; `LazyHStack` only creates the visible pages.
    private static let weekRange = -520...520

    private var thisWeek: Date { calendar.startOfWeek(for: Date()) }

    private func weekIndex(_ date: Date) -> Int {
        let days = calendar.dateComponents([.day], from: thisWeek, to: calendar.startOfWeek(for: date)).day ?? 0
        return Int((Double(days) / 7).rounded())
    }

    private func weekStart(_ index: Int) -> Date {
        calendar.date(byAdding: .weekOfYear, value: index, to: thisWeek) ?? thisWeek
    }

    /// Weeks in horizontal pages (following the finger); each page is the vertical list of its 7 days.
    /// `grid`: each page is the week calendar instead of the list of days.
    private func dayList(_ byDay: [String: [MealPlanEntry]], bottomInset: CGFloat, width: CGFloat, grid: Bool = false) -> some View {
        // Paged horizontal carousel (native SwiftUI): each page is a week's vertical list.
        // Extends to the bottom (goes behind the tab bar) with the inset as content margin.
        ScrollView(.horizontal) {
            LazyHStack(spacing: 0) {
                ForEach(Self.weekRange, id: \.self) { index in
                    Group {
                        if grid {
                            weekGrid(weekStart(index), byDay: byDay)
                        } else {
                            weekPage(weekStart(index), byDay: byDay)
                        }
                    }
                        .contentMargins(.bottom, bottomInset + 16, for: .scrollContent)
                        .containerRelativeFrame(.horizontal)
                        .id(index)
                }
            }
            .scrollTargetLayout()
        }
        .scrollIndicators(.hidden)
        .scrollTargetBehavior(.paging)
        .scrollPosition(id: $weekScrollID)
        .modifier(WeekPagingTracker(range: Self.weekRange, fallbackID: weekScrollID) { index in
            guard weekPagerReady else { return }
            weekSwiped(to: index)
        })
        // Pages as wide as the screen: with the side safe areas of a phone in landscape as content insets, the
        // paging would stop short and show a slice of the next week. Each page still keeps them as padding.
        .ignoresSafeArea(.container, edges: [.bottom, .horizontal])
        // A new width (rotation, split view) keeps the old offset in points, which lands between pages and
        // reads as a week years away: rebuild the carousel so it opens on the week shown.
        .id(width.rounded())
        .onAppear {
            weekPagerReady = false
            weekScrollID = weekIndex(listWeek)
            Task { @MainActor in
                // On load, the list goes to today (after the first layout).
                try? await Task.sleep(for: .milliseconds(80))
                if calendar.isDate(Date(), equalTo: listWeek, toGranularity: .weekOfYear) {
                    scrollRequest = ScrollRequest(key: DayKey.key(selectedDay))
                }
                try? await Task.sleep(for: .milliseconds(520))
                weekPagerReady = true
            }
        }
        .onChange(of: listWeek) { _, week in
            let index = weekIndex(week)
            guard weekScrollID != index else { return }
            if let current = weekScrollID, abs(current - index) <= 1 {
                withAnimation(.smooth(duration: 0.35)) { weekScrollID = index }
            } else {
                weekScrollID = index // long jump: go directly
            }
        }
        .task {
            #if DEBUG
            // -planSelectDay yyyy-MM-dd: simulates tapping that day in the calendar (tests and screenshots).
            if let raw = LaunchArgs.value("-planSelectDay"), let day = DayKey.date(raw) {
                try? await Task.sleep(for: .seconds(1))
                select(day)
                if LaunchArgs.value("-planThenToday") != nil {
                    try? await Task.sleep(for: .seconds(2))
                    goToToday()
                }
            }
            #endif
        }
    }

    private func weekPage(_ week: Date, byDay: [String: [MealPlanEntry]]) -> some View {
        let weekDays = days(of: week)
        let keys = Set(weekDays.map(DayKey.key))
        return ScrollViewReader { proxy in
            ScrollView {
                LazyVStack(alignment: .leading, spacing: 0) {
                    ForEach(weekDays, id: \.self) { day in
                        daySection(day, list: byDay[DayKey.key(day)] ?? [])
                            .id(DayKey.key(day))
                    }
                }
                .padding(.horizontal, 16)
                .padding(.bottom, 32)
                .frame(maxWidth: 760)
                .frame(maxWidth: .infinity)
            }
            .onChange(of: scrollRequest) { _, request in
                guard let request, keys.contains(request.key) else { return }
                withAnimation(.smooth(duration: 0.4)) { proxy.scrollTo(request.key, anchor: .top) }
            }
            .onAppear {
                // Page just created when jumping weeks: goes straight to the requested day.
                if let request = scrollRequest, keys.contains(request.key) { proxy.scrollTo(request.key, anchor: .top) }
            }
        }
    }

    // MARK: - Week calendar (wide screens)

    /// The week as a grid (docs/ARCHITECTURE.md §4.8, like the web's): the days as seven equal columns under a pinned
    /// header (weekday, date, today badged, the day's "…"), the sections (custom ones included, "No section" last) as
    /// rows with their name above, several entries per cell as square cards; an empty cell is a dashed slot with its
    /// "+". Entries drag between cells.
    private func weekGrid(_ week: Date, byDay: [String: [MealPlanEntry]]) -> some View {
        let weekDays = days(of: week)
        let rows: [PlanSection?] = sections.map { Optional($0) } + [nil]
        let sections = sections
        return ScrollView {
            LazyVStack(alignment: .leading, spacing: 14, pinnedViews: [.sectionHeaders]) {
                Section {
                    ForEach(rows, id: \.self) { meal in
                        VStack(alignment: .leading, spacing: 6) {
                            Text(meal?.name ?? String(localized: "Sin sección"))
                                .font(.footnote.weight(.bold))
                                .textCase(.uppercase)
                                .foregroundStyle(.secondary)
                                .lineLimit(1)
                                .padding(.leading, 4)
                                .accessibilityAddTraits(.isHeader)
                            HStack(alignment: .top, spacing: Self.weekGridSpacing) {
                                ForEach(weekDays, id: \.self) { day in
                                    let list = (byDay[DayKey.key(day)] ?? []).filter {
                                        PlanSections.effective($0.meal, in: sections) == meal?.ref
                                    }
                                    gridCell(day, meal: meal, list: list)
                                        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .top)
                                }
                            }
                            .fixedSize(horizontal: false, vertical: true)
                        }
                    }
                } header: {
                    HStack(alignment: .center, spacing: Self.weekGridSpacing) {
                        ForEach(weekDays, id: \.self) { day in
                            gridDayHeader(day, list: byDay[DayKey.key(day)] ?? [])
                                .frame(maxWidth: .infinity)
                        }
                    }
                    .padding(.vertical, 6)
                    .background(Color.screenBackground)
                }
            }
            .padding(.horizontal, Self.weekGridPadding)
            .padding(.top, 8)
            .padding(.bottom, 32)
        }
    }

    private func gridDayHeader(_ day: Date, list: [MealPlanEntry]) -> some View {
        let isToday = calendar.isDateInToday(day)
        let isPast = day < calendar.startOfDay(for: Date())
        // Weekday in the system language (the `.weekday` index doesn't depend on the locale).
        let weekday = Calendar.current.shortWeekdaySymbols[calendar.component(.weekday, from: day) - 1].capitalizedFirst
        let number = Text(verbatim: "\(calendar.component(.day, from: day))")
            .font(.title2.weight(.heavy))
            .monospacedDigit()
            .foregroundStyle(isToday ? AnyShapeStyle(.tint) : isPast ? AnyShapeStyle(.secondary) : AnyShapeStyle(.primary))
        return HStack(alignment: .center, spacing: 2) {
            VStack(alignment: .leading, spacing: 0) {
                Text(verbatim: weekday)
                    .font(.footnote.weight(.semibold))
                    .foregroundStyle(isToday ? AnyShapeStyle(.tint) : AnyShapeStyle(.secondary))
                    .lineLimit(1)
                // the "Today" badge only when it fits beside the date
                ViewThatFits(in: .horizontal) {
                    HStack(spacing: 6) {
                        number
                        if isToday {
                            Text("Hoy")
                                .font(.caption.weight(.bold))
                                .foregroundStyle(Color.onBrand)
                                .lineLimit(1)
                                .fixedSize()
                                .padding(.horizontal, 7).padding(.vertical, 2)
                                .background(Color.brand, in: Capsule())
                        }
                    }
                    number
                }
            }
            .accessibilityElement(children: .ignore)
            .accessibilityLabel(Text(isToday ? "\(Self.dayTitle(day)), \(String(localized: "Hoy"))" : Self.dayTitle(day)))
            .accessibilityAddTraits(.isHeader)
            Spacer(minLength: 0)
            Menu { dayMenu(day) } label: { headerDisc("ellipsis", dimmed: list.isEmpty) }
                .tint(.primary)
                .macIconMenu()
                .disabled(list.isEmpty)
                .accessibilityLabel("Más opciones del \(Self.dayTitle(day))")
        }
        .padding(.leading, 4)
    }

    /// A day's section: its entries as square cards (notes as note cards) and a "+"; empty, a dashed slot with the "+".
    /// The whole cell is a drop target (to the end of the section); an entry is one too (before it).
    private func gridCell(_ day: Date, meal: PlanSection?, list: [MealPlanEntry]) -> some View {
        let isToday = calendar.isDateInToday(day)
        return VStack(spacing: 6) {
            ForEach(list) { entry in entryRow(entry, day: day, layout: .square) }
            gridAddButton(day, meal: meal, empty: list.isEmpty)
        }
        .padding(4)
        .frame(maxWidth: .infinity, alignment: .top)
        .background {
            if isToday { RoundedRectangle(cornerRadius: 14, style: .continuous).fill(Color.brand.opacity(0.08)) }
        }
        .contentShape(Rectangle())
        .dropDestination(for: String.self) { items, _ in dropInCell(items, day: day, meal: meal?.ref) }
    }

    /// The cell's "+": Recipe, Random recipe and Note, straight into this day and section.
    private func gridAddButton(_ day: Date, meal: PlanSection?, empty: Bool) -> some View {
        let name = meal?.name ?? String(localized: "Sin sección")
        return Menu {
            Button { picker = .add(day: day, meal: meal?.ref, mealName: meal?.name) } label: { Label("Receta", systemImage: "plus.circle") }
            Button { addRandom(day: day, meal: meal?.ref) } label: { Label("Receta aleatoria", systemImage: "dice") }
                .disabled(recipes.isEmpty)
            Button { noteEditor = .new(day: day, meal: meal?.ref) } label: { Label("Nota", systemImage: "square.and.pencil") }
        } label: {
            Image(systemName: "plus")
                .font(.system(size: 13, weight: .bold))
                .foregroundStyle(.secondary)
                .frame(maxWidth: .infinity, minHeight: empty ? 64 : 30)
                .overlay {
                    if empty {
                        RoundedRectangle(cornerRadius: 14, style: .continuous)
                            .strokeBorder(Color.secondary.opacity(0.35), style: StrokeStyle(lineWidth: 1.5, dash: [5, 4]))
                    }
                }
                .contentShape(Rectangle())
        }
        .tint(.primary)
        .menuIndicator(.hidden)
        .accessibilityLabel(Text("Añadir a \(name)") + Text(verbatim: ", \(Self.dayTitle(day))"))
    }

    /// Dropped on a cell's free space: to the end of that day and section.
    private func dropInCell(_ items: [String], day: Date, meal: String?) -> Bool {
        guard let raw = items.first, let id = UUID(uuidString: raw),
              let entry = entries.first(where: { $0.id == id }) else { return false }
        withAnimation(.snappy) {
            entry.meal = meal
            move(entry, toDay: day, before: nil)
        }
        return true
    }

    // MARK: - Calendar ↔ list

    /// Swiping the list's week: the selected day becomes today if it falls in it; otherwise, the same weekday.
    private func weekSwiped(to index: Int) {
        let week = weekStart(index)
        guard !calendar.isDate(week, inSameDayAs: listWeek) else { return }
        listWeek = week
        let today = calendar.startOfDay(for: Date())
        let offset = calendar.dateComponents([.day], from: calendar.startOfWeek(for: selectedDay), to: selectedDay).day ?? 0
        let day = calendar.isDate(today, equalTo: week, toGranularity: .weekOfYear)
            ? today : (calendar.date(byAdding: .day, value: offset, to: week) ?? week)
        withAnimation(.snappy) {
            selectedDay = day
            if !calendar.isDate(day, equalTo: calendarAnchor, toGranularity: calendarGranularity) { calendarAnchor = day }
        }
    }

    private var calendarGranularity: Calendar.Component { calendarCollapsed && !sideBySide ? .weekOfYear : .month }

    /// The calendar (in week view) changed week via finger or chevrons: the list follows.
    private func calendarMoved(to anchor: Date) {
        guard calendarCollapsed, !sideBySide else { return }
        let week = calendar.startOfWeek(for: anchor)
        guard !calendar.isDate(week, inSameDayAs: listWeek) else { return }
        moveList(to: week)
    }

    /// Moves the list to `week` (the carousel animates if it's the adjacent one and jumps directly if it's far).
    private func moveList(to week: Date) {
        listWeek = week
    }

    private func select(_ day: Date) {
        let day = calendar.startOfDay(for: day)
        withAnimation(.snappy) { selectedDay = day }
        if !calendar.isDate(day, equalTo: calendarAnchor, toGranularity: calendarGranularity) {
            withAnimation(.snappy) { calendarAnchor = day }
        }
        let week = calendar.startOfWeek(for: day)
        scrollRequest = ScrollRequest(key: DayKey.key(day))
        if !calendar.isDate(week, inSameDayAs: listWeek) { moveList(to: week) }
    }

    /// Settings → Plan → "When tapping a day: Open day notes": edits the day's first note or creates a new one.
    private func openNotes(_ day: Date) {
        if let note = entries(on: day).first(where: \.isNote) {
            noteEditor = .edit(note)
        } else {
            noteEditor = .new(day: calendar.startOfDay(for: day), meal: nil)
        }
    }

    private func goToToday() {
        select(Date())
    }

    // MARK: - Weeks

    private func days(of week: Date) -> [Date] {
        (0..<7).compactMap { calendar.date(byAdding: .day, value: $0, to: week) }
    }

    private func weekTitle(_ week: Date) -> String {
        let current = calendar.startOfWeek(for: Date())
        if week == current { return String(localized: "Esta semana") }
        if week == calendar.date(byAdding: .weekOfYear, value: 1, to: current) { return String(localized: "La próxima semana") }
        if week == calendar.date(byAdding: .weekOfYear, value: -1, to: current) { return String(localized: "La semana pasada") }
        return String(localized: "Semana del \(Self.shortDate(week))")
    }

    @ViewBuilder private func weekMenu(_ week: Date) -> some View {
        let weekDays = days(of: week)
        let hasRecipes = weekDays.contains { !recipeEntries(on: $0).isEmpty }
        let hasAny = weekDays.contains { !self.entries(on: $0).isEmpty }
        Section(weekTitle(week)) {
            ControlGroup {
                Button { cookDays(weekDays) } label: { Label("Cocinar", systemImage: "play") }
                    .disabled(!hasRecipes)
                Button { addToShopping(weekDays) } label: { Label("A la compra", systemImage: "cart.badge.plus") }
                    .disabled(!hasRecipes)
                Button { generating = week } label: { Label("Generar", systemImage: "sparkles") }
                    .disabled(recipes.isEmpty)
            }
            .controlGroupStyle(.compactMenu)
        }
        Section {
            DestructiveMenuButton(String(localized: "Vaciar semana"), systemImage: "trash") { clearingWeek = week }
                .disabled(!hasAny)
        }
    }

    // MARK: - Day

    private func entries(on day: Date) -> [MealPlanEntry] {
        let key = DayKey.key(day)
        return entries.filter { $0.day == key }.sorted { ($0.sortIndex, $0.createdAt) < ($1.sortIndex, $1.createdAt) }
    }

    private func recipeEntries(on day: Date) -> [MealPlanEntry] {
        entries(on: day).filter { !$0.isNote && $0.recipeID.flatMap { recipesByID[$0] } != nil }
    }

    /// Entries without a section (or in a missing/deleted one) first and then by the space's sections in order,
    /// each group by `sortIndex`.
    private func groups(_ list: [MealPlanEntry]) -> [(meal: PlanSection?, entries: [MealPlanEntry])] {
        let sections = sections
        var result: [(PlanSection?, [MealPlanEntry])] = []
        let none = list.filter { PlanSections.effective($0.meal, in: sections) == nil }
        if !none.isEmpty { result.append((nil, none)) }
        for section in sections {
            let inMeal = list.filter { PlanSections.effective($0.meal, in: sections) == section.ref }
            if !inMeal.isEmpty { result.append((section, inMeal)) }
        }
        return result
    }

    private func daySection(_ day: Date, list: [MealPlanEntry]) -> some View {
        // The header calendar already shows the month: no month separator in the weekly list.
        let isFirstOfMonth = false
        return VStack(alignment: .leading, spacing: 10) {
            dayHeader(day, list: list)
            // Empty day: a dashed slot with its "+" (the same menu as the header's).
            if list.isEmpty {
                emptyDayButton(day)
            } else {
                dayGroups(day, list: list)
            }
        }
        .padding(.top, isFirstOfMonth ? 8 : 18)
        .padding(.bottom, 4)
        .contentShape(Rectangle())
        .dropDestination(for: String.self) { items, _ in drop(items, day: day, before: nil, meal: nil) }
    }

    private func monthSeparator(_ day: Date) -> some View {
        // Month names in the system language (the plan calendar only sets the first weekday).
        let month = Calendar.current.standaloneMonthSymbols[calendar.component(.month, from: day) - 1].capitalizedFirst
        let year = calendar.component(.year, from: day)
        return HStack(spacing: 10) {
            Text(verbatim: "\(month) \(year)")
                .font(.footnote.weight(.semibold))
                .foregroundStyle(.secondary)
                .textCase(.uppercase)
                .fixedSize()
            Rectangle().fill(Color.secondary.opacity(0.25)).frame(height: 1)
        }
        .padding(.top, 14)
        .accessibilityAddTraits(.isHeader)
    }

    private func dayHeader(_ day: Date, list: [MealPlanEntry]) -> some View {
        let isToday = calendar.isDateInToday(day)
        let isPast = day < calendar.startOfDay(for: Date())
        // Day name in the system language (the `.weekday` index doesn't depend on the locale).
        let weekday = Calendar.current.weekdaySymbols[calendar.component(.weekday, from: day) - 1].capitalizedFirst
        return HStack(alignment: .center, spacing: 6) {
            VStack(alignment: .leading, spacing: 1) {
                HStack(spacing: 8) {
                    Text(verbatim: "\(weekday) \(calendar.component(.day, from: day))")
                        .font(.title3.weight(.bold))
                        .foregroundStyle(isToday ? AnyShapeStyle(.tint) : isPast ? AnyShapeStyle(.secondary) : AnyShapeStyle(.primary))
                    if isToday {
                        Text("Hoy")
                            .font(.caption.weight(.bold))
                            .foregroundStyle(Color.onBrand)
                            .padding(.horizontal, 7).padding(.vertical, 2)
                            .background(Color.brand, in: Capsule())
                    }
                }
            }
            .accessibilityElement(children: .combine)
            .accessibilityAddTraits(.isHeader)
            Spacer(minLength: 4)
            Menu { addMenu(day) } label: { headerDisc("plus") }
            .tint(.primary)
            .macIconMenu()
                .accessibilityLabel("Añadir al \(Self.dayTitle(day))")
            Menu { dayMenu(day) } label: { headerDisc("ellipsis", dimmed: list.isEmpty) }
            .tint(.primary)
            .macIconMenu()
                .disabled(list.isEmpty)
                .accessibilityLabel("Más opciones del \(Self.dayTitle(day))")
        }
        .padding(.leading, 4)
    }

    private func headerDisc(_ symbol: String, dimmed: Bool = false) -> some View {
        Image(systemName: symbol)
            .font(.system(size: 13, weight: .bold))
            .foregroundStyle(.secondary)
            .frame(width: 30, height: 30)
            .background(Color(.tertiarySystemFill), in: Circle())
            .opacity(dimmed ? 0.4 : 1)
            .frame(width: 40, height: 40)
            .contentShape(Rectangle())
    }

    private func emptyDayButton(_ day: Date) -> some View {
        Menu { addMenu(day) } label: {
            Label("Añadir", systemImage: "plus")
                .font(.subheadline.weight(.medium))
                .foregroundStyle(.secondary)
                .padding(.horizontal, 14)
                .frame(maxWidth: .infinity, minHeight: 44, alignment: .leading)
                .overlay {
                    RoundedRectangle(cornerRadius: 14, style: .continuous)
                        .strokeBorder(Color.secondary.opacity(0.35), style: StrokeStyle(lineWidth: 1.5, dash: [5, 4]))
                }
                .contentShape(Rectangle())
        }
        .tint(.primary)
        .accessibilityLabel("Añadir al \(Self.dayTitle(day))")
    }

    /// Groups by section. With normal text sizes, the section goes in a narrow column on the
    /// left; with accessibility sizes, as a label above the group.
    @ViewBuilder private func dayGroups(_ day: Date, list: [MealPlanEntry]) -> some View {
        let groups = groups(list)
        // Section as a label above its group (as on Android), not in a column on the left.
        let column = false
        VStack(alignment: .leading, spacing: 10) {
            ForEach(groups, id: \.meal) { group in
                if column {
                    HStack(alignment: .top, spacing: 8) {
                        sectionLabel(group.meal, day: day, first: group.entries.first)
                            .frame(width: sectionColumnWidth, alignment: .leading)
                            .padding(.top, group.entries.first?.isNote == true ? 11 : 20)
                        entryStack(group.entries, day: day)
                    }
                } else {
                    VStack(alignment: .leading, spacing: 6) {
                        if let meal = group.meal {
                            // the section's name with its "+" on the right
                            HStack(spacing: 6) {
                                sectionLabel(group.meal, day: day, first: group.entries.first)
                                Spacer(minLength: 4)
                                Button {
                                    picker = .add(day: day, meal: meal.ref, mealName: meal.name)
                                } label: {
                                    Image(systemName: "plus")
                                        .font(.system(size: 12, weight: .bold))
                                        .foregroundStyle(.secondary)
                                        .frame(width: 28, height: 28)
                                        .background(Color(.tertiarySystemFill), in: Circle())
                                        .frame(width: 40, height: 32)
                                        .contentShape(Rectangle())
                                }
                                .buttonStyle(.plain)
                                .accessibilityLabel(Text("Añadir a \(meal.name)"))
                            }
                            .padding(.leading, 6)
                            .padding(.top, 2)
                        }
                        entryStack(group.entries, day: day)
                    }
                }
            }
        }
    }

    private func sectionLabel(_ meal: PlanSection?, day: Date, first: MealPlanEntry?) -> some View {
        Text(meal?.name ?? "")
            .font(.subheadline.weight(.semibold))
            // Only today's are colored; the rest, neutral.
            .foregroundStyle(calendar.isDateInToday(day) ? AnyShapeStyle(.tint) : AnyShapeStyle(.secondary))
            .lineLimit(2)
            .minimumScaleFactor(0.85)
            .accessibilityAddTraits(.isHeader)
            .dropDestination(for: String.self) { items, _ in
                guard let meal else { return false }
                return drop(items, day: day, before: first, meal: meal.ref)
            }
    }

    /// A section's entries, as the library's small (row) cards: one per line on phones; on wider screens (iPad, Mac) as
    /// many side by side as fit.
    @ViewBuilder private func entryStack(_ list: [MealPlanEntry], day: Date) -> some View {
        if isRegular && !dynamicTypeSize.isAccessibilitySize {
            LazyVGrid(columns: [GridItem(.adaptive(minimum: 260), spacing: 8, alignment: .top)], alignment: .leading, spacing: 8) {
                ForEach(list) { entry in entryRow(entry, day: day) }
            }
        } else {
            VStack(alignment: .leading, spacing: 6) {
                ForEach(list) { entry in entryRow(entry, day: day) }
            }
            .frame(maxWidth: .infinity, alignment: .leading)
        }
    }

    // MARK: - Day menus

    /// "+": Note, Random recipe and New recipe; each asks for the section first.
    @ViewBuilder private func addMenu(_ day: Date) -> some View {
        Menu {
            sectionChoices { meal in picker = .add(day: day, meal: meal, mealName: PlanSections.name(of: meal, in: sections)) }
        } label: { Label("Receta", systemImage: "plus.circle") }
        .tint(.primary)
        Menu {
            sectionChoices { meal in addRandom(day: day, meal: meal) }
        } label: { Label("Receta aleatoria", systemImage: "dice") }
        .tint(.primary)
            .disabled(recipes.isEmpty)
        Menu {
            sectionChoices { meal in noteEditor = .new(day: day, meal: meal) }
        } label: { Label("Nota", systemImage: "square.and.pencil") }
        .tint(.primary)
    }

    @ViewBuilder private func sectionChoices(_ action: @escaping (String?) -> Void) -> some View {
        ForEach(sections) { section in
            Button { action(section.ref) } label: { Label(section.name, systemImage: section.symbol) }
        }
        Section {
            Button { action(nil) } label: { Label("Sin sección", systemImage: "tray") }
        }
    }

    @ViewBuilder private func dayMenu(_ day: Date) -> some View {
        let recipeList = recipeEntries(on: day)
        Button { cookDays([day]) } label: { Label("Empezar", systemImage: "play") }
            .disabled(recipeList.isEmpty)
        Button { addToShopping([day]) } label: { Label("Añadir a la compra…", systemImage: "cart.badge.plus") }
            .disabled(recipeList.isEmpty)
        if recipeList.count == 1, let only = recipeList.first {
            Button { picker = .replace(only) } label: { Label("Cambiar receta", systemImage: "arrow.left.arrow.right") }
        }
        Section {
            DestructiveMenuButton(entries(on: day).count == 1 ? String(localized: "Quitar") : String(localized: "Quitar todo"), systemImage: "minus.circle") {
                clearingDay = day
            }
        }
    }

    // MARK: - Entries

    @ViewBuilder private func entryRow(_ entry: MealPlanEntry, day: Date, layout: SmallCardLayout = .row) -> some View {
        let recipe = entry.recipeID.flatMap { recipesByID[$0] }
        Group {
            if entry.isNote {
                noteRow(entry)
                    .lineLimit(layout == .square ? 5 : nil)
            } else {
                recipeRow(entry, recipe: recipe, layout: layout)
            }
        }
        .neutralContextMenu { entryMenu(entry, recipe: recipe) }
        .draggable(entry.id.uuidString) {
            // lifted: the entry with a light elevation
            HStack(spacing: 8) {
                if let recipe { RecipeThumbnail(recipe: recipe, side: 32).clipShape(RoundedRectangle(cornerRadius: 7, style: .continuous)) }
                Text(recipe?.title ?? entry.title).lineLimit(1)
            }
            .padding(8)
            .background(.regularMaterial, in: RoundedRectangle(cornerRadius: 12))
            .shadow(color: .black.opacity(0.18), radius: 8, y: 4)
        }
        .dropDestination(for: String.self) { items, _ in drop(items, day: day, before: entry, meal: entry.meal) }
    }

    /// The recipe as the library's small card (its design, the planned servings); a deleted one keeps its title.
    @ViewBuilder private func recipeRow(_ entry: MealPlanEntry, recipe: Recipe?, layout: SmallCardLayout = .row) -> some View {
        if let recipe {
            NavigationLink(value: recipe) { SmallRecipeCard(recipe: recipe, servings: entry.servings, layout: layout) }
                .buttonStyle(.plain)
                .recipeZoomSource(recipe)
        } else {
            SmallRecipeCard(info: CardInfo(title: entry.title, servings: entry.servings, minutes: 0), plate: nil, tint: nil,
                            style: .current, note: String(localized: "Receta eliminada"), layout: layout) {
                RecipeArtwork(title: entry.title)
            }
        }
    }

    private func noteRow(_ entry: MealPlanEntry) -> some View {
        Button { noteEditor = .edit(entry) } label: {
            PlanNoteCard(text: entry.title)
        }
        .buttonStyle(.plain)
        .accessibilityLabel("Nota: \(entry.title)")
        .accessibilityHint("Toca para editarla")
    }

    @ViewBuilder private func entryMenu(_ entry: MealPlanEntry, recipe: Recipe?) -> some View {
        if let recipe {
            ControlGroup {
                Button { cookOne(entry, recipe: recipe) } label: { Label("Cocinar", systemImage: "play") }
                Button { shopping = ShoppingRequest(picks: [ShoppingPick(recipe: recipe, servings: entry.servings)]) } label: {
                    Label("A la compra", systemImage: "cart.badge.plus")
                }
                .disabled(recipe.ingredientLines.isEmpty)
                Button { path.append(recipe) } label: { Label("Abrir", systemImage: "book") }
            }
            .controlGroupStyle(.compactMenu)
        } else if entry.isNote {
            Button { noteEditor = .edit(entry) } label: { Label("Editar nota", systemImage: "pencil") }
        } else {
            // The recipe was deleted: let the user point the entry at another one instead of leaving it orphaned.
            Button { picker = .replace(entry) } label: { Label("Elegir otra receta", systemImage: "arrow.left.arrow.right") }
        }
        Section {
            Menu {
                ForEach(moveTargets(for: entry), id: \.self) { day in
                    Button(dayName(day)) {
                        withAnimation(.snappy) { move(entry, toDay: day, before: nil) }
                        flash(String(localized: "Movido al \(Self.dayTitle(day))"))
                    }
                }
                Section {
                    Button { moving = entry } label: { Label("Otro día…", systemImage: "calendar") }
                }
            } label: { Label("Mover a", systemImage: "arrow.right.circle") }
            Menu {
                Picker("Sección", selection: Binding(get: { PlanSections.effective(entry.meal, in: sections) }, set: { setMeal(entry, $0) })) {
                    Text("Sin sección").tag(String?.none)
                    ForEach(sections) { Label($0.name, systemImage: $0.symbol).tag(String?.some($0.ref)) }
                }
            } label: { Label("Sección", systemImage: "list.bullet.indent") }
            .tint(.primary)
            if recipe != nil {
                Button { picker = .replace(entry) } label: { Label("Cambiar receta", systemImage: "arrow.left.arrow.right") }
            }
        }
        Section {
            DestructiveMenuButton(entry.isNote ? String(localized: "Quitar nota") : String(localized: "Quitar del plan"), systemImage: "minus.circle") {
                entry.softDelete()
                try? context.save()
            }
        }
    }

    /// The next seven days (from today, or from the entry's day if it's later), without the entry's own day.
    private func moveTargets(for entry: MealPlanEntry) -> [Date] {
        let cal = Calendar.planner
        let today = cal.startOfDay(for: Date())
        let current = DayKey.date(entry.day).map { cal.startOfDay(for: $0) }
        return (0..<8).compactMap { cal.date(byAdding: .day, value: $0, to: today) }
            .filter { $0 != current }
            .prefix(7)
            .map { $0 }
    }

    private func dayName(_ day: Date) -> String {
        let cal = Calendar.planner
        if cal.isDateInToday(day) { return String(localized: "Hoy") }
        if cal.isDateInTomorrow(day) { return String(localized: "Mañana") }
        return day.formatted(.dateTime.weekday(.wide).day()).capitalized(with: .current)
    }

    // MARK: - Actions

    private func pick(_ recipe: Recipe, for target: PlanPicker) {
        switch target {
        case .add(let day, let meal, _):
            PlanService.add(recipe: recipe, day: DayKey.key(day), meal: meal, servings: max(recipe.servings, 0), context: context)
        case .replace(let entry):
            entry.recipeID = recipe.id
            entry.title = recipe.title
            entry.servings = recipe.servings
            entry.touch()
            try? context.save()
        }
    }

    private func addRandom(day: Date, meal: String?) {
        let week = calendar.startOfWeek(for: day)
        let planned = Set(days(of: week).flatMap { entries(on: $0) }.compactMap(\.recipeID))
        let candidates = recipes.filter { !planned.contains($0.id) }
        guard let recipe = (candidates.isEmpty ? recipes : candidates).randomElement() else { return }
        PlanService.add(recipe: recipe, day: DayKey.key(day), meal: meal, servings: recipe.servings, context: context)
        flash(String(localized: "«\(recipe.title)»", comment: "Aviso con el título de la receta añadida al azar, entre comillas"))
    }

    private func saveNote(_ text: String, target: NoteTarget) {
        let trimmed = text.trimmingCharacters(in: .whitespacesAndNewlines)
        switch target {
        case .new(let day, let meal):
            guard !trimmed.isEmpty else { return }
            PlanService.addNote(trimmed, day: DayKey.key(day), meal: meal, context: context)
        case .edit(let entry):
            if trimmed.isEmpty { entry.softDelete() } else { entry.title = trimmed; entry.touch() }
            try? context.save()
        }
    }

    private func setMeal(_ entry: MealPlanEntry, _ meal: String?) {
        guard PlanSections.effective(entry.meal, in: sections) != meal else { return }
        entry.meal = meal
        entry.sortIndex = PlanService.nextSortIndex(day: entry.day, context: context)
        entry.touch()
        try? context.save()
    }

    private func drop(_ items: [String], day: Date, before target: MealPlanEntry?, meal: String?) -> Bool {
        guard let raw = items.first, let id = UUID(uuidString: raw),
              let entry = entries.first(where: { $0.id == id }), entry.id != target?.id else { return false }
        withAnimation(.snappy) {
            if let target { entry.meal = PlanSections.effective(target.meal, in: sections) } else if let meal { entry.meal = meal }
            move(entry, toDay: day, before: target)
        }
        return true
    }

    /// Moves the entry to `day` (before `before` or at the end) and renumbers the day's order.
    private func move(_ entry: MealPlanEntry, toDay day: Date, before: MealPlanEntry?) {
        let key = DayKey.key(day)
        var list = entries(on: day).filter { $0.id != entry.id }
        if let before, let index = list.firstIndex(where: { $0.id == before.id }) {
            list.insert(entry, at: index)
        } else {
            list.append(entry)
        }
        if entry.day != key { entry.day = key; entry.touch() }
        for (index, e) in list.enumerated() where e.sortIndex != index || e.id == entry.id {
            e.sortIndex = index
            e.touch()
        }
        try? context.save()
    }

    private func clear(_ days: [Date]) {
        for day in days { for e in entries(on: day) { e.softDelete() } }
        try? context.save()
    }

    /// Opens the ingredient picker with the recipes planned on those days.
    private func addToShopping(_ days: [Date]) {
        let picks = days.flatMap { day in
            recipeEntries(on: day).compactMap { entry in
                entry.recipeID.flatMap { recipesByID[$0] }.map { ShoppingPick(recipe: $0, servings: entry.servings) }
            }
        }
        if picks.isEmpty { flash(String(localized: "No hay recetas")) } else { shopping = ShoppingRequest(picks: picks) }
    }

    private func cookOne(_ entry: MealPlanEntry, recipe: Recipe) {
        cook = CookSession(items: [CookItem(recipe: recipe, factor: Scaling.factor(original: recipe.servings, selected: entry.servings))])
    }

    private func cookDays(_ days: [Date]) {
        var items: [CookItem] = []
        for day in days {
            for entry in recipeEntries(on: day) {
                guard let recipe = entry.recipeID.flatMap({ recipesByID[$0] }), !items.contains(where: { $0.id == recipe.id }) else { continue }
                items.append(CookItem(recipe: recipe, factor: Scaling.factor(original: recipe.servings, selected: entry.servings)))
            }
        }
        if !items.isEmpty { cook = CookSession(items: items) }
    }

    private func flash(_ text: String) {
        withAnimation(.snappy) { toast = text }
        Task {
            try? await Task.sleep(for: .seconds(1.8))
            withAnimation(.snappy) { if toast == text { toast = nil } }
        }
    }

    // MARK: - Formatting

    /// "35 min · 4 servings"; "Recipe deleted" if the recipe no longer exists.
    static func meta(_ entry: MealPlanEntry, recipe: Recipe?) -> String? {
        guard let recipe else { return String(localized: "Receta eliminada") }
        var parts: [String] = []
        if recipe.totalMinutes > 0 { parts.append(Format.minutes(recipe.totalMinutes)) }
        if entry.servings > 0 { parts.append(String(localized: "\(entry.servings) raciones")) }
        return parts.isEmpty ? nil : parts.joined(separator: " · ")
    }

    static func summary(recipes: Int, notes: Int) -> String {
        var parts: [String] = []
        if recipes > 0 { parts.append(String(localized: "\(recipes) recetas")) }
        if notes > 0 { parts.append(String(localized: "\(notes) notas")) }
        return parts.isEmpty ? String(localized: "Sin planes") : parts.joined(separator: " · ")
    }

    static func dateLabel(_ day: Date) -> String {
        let sameYear = Calendar.current.component(.year, from: day) == Calendar.current.component(.year, from: Date())
        let style = sameYear ? Date.FormatStyle.dateTime.day().month(.abbreviated) : .dateTime.day().month(.abbreviated).year()
        return day.formatted(style)
    }

    static func shortDate(_ day: Date) -> String { day.formatted(.dateTime.day().month(.abbreviated)) }

    static func dayTitle(_ day: Date) -> String {
        day.formatted(.dateTime.weekday(.wide).day().month(.abbreviated))
    }
}

/// Detects the week the carousel settles on after release. On iOS 18+ it's computed from the offset once
/// still (more reliable than the `scrollPosition` id with paging); on iOS 17, from the id itself.
private struct WeekPagingTracker: ViewModifier {
    let range: ClosedRange<Int>
    let fallbackID: Int?
    let onSettle: (Int) -> Void
    @State private var page: CGFloat = 0
    @State private var width: CGFloat = 0
    /// The user is dragging or the carousel is decelerating: only then can it settle on another week.
    @State private var moving = false

    func body(content: Content) -> some View {
        if #available(iOS 18, *) {
            content
                .onScrollGeometryChange(for: CGSize.self) { geo in
                    CGSize(width: geo.contentOffset.x, height: geo.containerSize.width)
                } action: { _, value in
                    // A new width keeps the old offset for a moment: that ratio isn't a page.
                    guard value.height == width else { width = value.height; return }
                    page = value.width / max(value.height, 1)
                }
                .onScrollPhaseChange { _, phase in
                    if phase == .interacting || phase == .decelerating { moving = true }
                    if phase == .idle, moving {
                        moving = false
                        onSettle(range.lowerBound + Int(page.rounded()))
                    }
                }
        } else {
            content.onChange(of: fallbackID) { _, id in if let id { onSettle(id) } }
        }
    }
}

/// iOS 18+: removes the bar title (it's still used for child screens' Back button).
private struct HidesNavigationTitle: ViewModifier {
    let active: Bool
    func body(content: Content) -> some View {
        if #available(iOS 18, *), active {
            content.toolbar(removing: .title)
        } else {
            content
        }
    }
}

/// "Today" icon: a calendar with the day number (like Calendar's).
private struct TodayIcon: View {
    let day: Int
    var body: some View {
        ZStack(alignment: .top) {
            RoundedRectangle(cornerRadius: 5, style: .continuous)
                .strokeBorder(lineWidth: 1.7)
            Rectangle()
                .frame(height: 4.5)
                .clipShape(UnevenRoundedRectangle(topLeadingRadius: 5, topTrailingRadius: 5, style: .continuous))
            Text(verbatim: "\(day)")
                .font(.system(size: 10.5, weight: .bold, design: .rounded))
                .monospacedDigit()
                .padding(.top, 5.5)
        }
        .frame(width: 21, height: 20)
        .accessibilityHidden(true)
    }
}

private struct ScrollRequest: Equatable {
    let id = UUID()
    let key: String
}

// MARK: - Helper types

enum PlanPicker: Identifiable {
    /// `meal`: the section's ref; `mealName`: its name (for the title).
    case add(day: Date, meal: String?, mealName: String?)
    case replace(MealPlanEntry)

    var id: String {
        switch self {
        case .add(let day, let meal, _): "add-\(DayKey.key(day))-\(meal ?? "")"
        case .replace(let e): "replace-\(e.id)"
        }
    }

    var title: String {
        switch self {
        case .add(let day, _, let mealName):
            let d = day.formatted(.dateTime.weekday(.wide).day()).capitalizedFirst
            return mealName.map { "\($0) · \(d)" } ?? d
        case .replace: return String(localized: "Cambiar receta")
        }
    }
}

enum NoteTarget: Identifiable {
    case new(day: Date, meal: String?)
    case edit(MealPlanEntry)

    var id: String {
        switch self {
        case .new(let day, let meal): "note-\(DayKey.key(day))-\(meal ?? "")"
        case .edit(let e): "note-\(e.id)"
        }
    }
}

/// "Add note" / "Edit note": small sheet with a text field.
struct NoteEditorSheet: View {
    let target: NoteTarget
    let onSave: (String) -> Void
    @Environment(\.dismiss) private var dismiss
    @State private var text = ""
    @FocusState private var focused: Bool

    var body: some View {
        NavigationStack {
            VStack(spacing: 12) {
                TextField("p. ej. Cena fuera con amigos", text: $text, axis: .vertical)
                    .lineLimit(2...6)
                    .focused($focused)
                    .padding(14)
                    .background(Color.cardBackground, in: RoundedRectangle(cornerRadius: 16, style: .continuous))
                Spacer(minLength: 0)
            }
            .padding(16)
            .background(Color.screenBackground)
            .navigationTitle(isNew ? "Añadir nota" : "Editar nota")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Group { Button("Cancelar") { dismiss() } }.tint(.primary) }
                ToolbarItem(placement: .confirmationAction) {
                    Button(isNew ? "Añadir" : "OK") {
                        onSave(text)
                        dismiss()
                    }
                    .fontWeight(.semibold)
                    .disabled(isNew && text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
                }
            }
            .onAppear {
                if case .edit(let e) = target { text = e.title }
                focused = true
            }
        }
        .presentationDetents([.height(240)])
    }

    private var isNew: Bool { if case .new = target { true } else { false } }
}

/// "Move to another day": calendar.
struct MoveEntrySheet: View {
    let entry: MealPlanEntry
    let onMove: (Date) -> Void
    @Environment(\.dismiss) private var dismiss
    @State private var date = Date()

    var body: some View {
        NavigationStack {
            DatePicker("Día", selection: $date, displayedComponents: .date)
                .datePickerStyle(.graphical)
                .environment(\.calendar, Calendar.planner)
                .padding(.horizontal)
                .navigationTitle("Mover «\(entry.title)»")
                .navigationBarTitleDisplayMode(.inline)
                .toolbar {
                    ToolbarItem(placement: .cancellationAction) { Group { Button("Cancelar") { dismiss() } }.tint(.primary) }
                    ToolbarItem(placement: .confirmationAction) {
                        Button("Mover") {
                            onMove(date)
                            dismiss()
                        }
                        .fontWeight(.semibold)
                    }
                }
                .onAppear { date = DayKey.date(entry.day) ?? Date() }
        }
        .presentationDetents([.medium, .large])
    }
}

/// "Generate week": random recipes for days without recipes, optionally from a folder or tag.
struct GenerateWeekSheet: View {
    let week: Date
    let days: [Date]
    let onDone: (Int) -> Void

    @Environment(\.modelContext) private var context
    @Environment(\.dismiss) private var dismiss
    @Query(filter: #Predicate<Recipe> { !$0.trashed && !$0.offSpace }) private var recipes: [Recipe]
    @Query(filter: #Predicate<MealPlanEntry> { !$0.trashed && !$0.offSpace }) private var entries: [MealPlanEntry]
    @Query(filter: #Predicate<RecipeCollection> { !$0.trashed && !$0.offSpace }, sort: \RecipeCollection.name)
    private var collections: [RecipeCollection]
    @Query(filter: #Predicate<Tag> { !$0.trashed && !$0.offSpace }, sort: \Tag.name) private var tags: [Tag]

    @State private var source: RecipeFilter = .all
    @Query(PlanSections.descriptor) private var sectionRecords: [MealSection]
    private var sections: [PlanSection] { PlanSections.resolve(sectionRecords) }
    /// Section ref; dinner by default (the last section if the space has no dinner).
    @State private var meal: String? = Meal.dinner.rawValue
    @State private var onlyEmpty = true
    @State private var skipPast = true

    private var pool: [Recipe] { recipes.filter { source.matches($0) } }

    private var targetDays: [Date] {
        let today = Calendar.planner.startOfDay(for: Date())
        return days.filter { day in
            if skipPast && day < today { return false }
            let key = DayKey.key(day)
            let dayEntries = entries.filter { $0.day == key && !$0.isNote }
            if onlyEmpty {
                return meal.map { m in !dayEntries.contains { PlanSections.effective($0.meal, in: sections) == m } } ?? dayEntries.isEmpty
            }
            return true
        }
    }

    var body: some View {
        NavigationStack {
            Form {
                Section {
                    Picker("Recetas de", selection: $source) {
                        Text("Todas las recetas").tag(RecipeFilter.all)
                        if !collections.isEmpty {
                            Section("Carpetas") {
                                ForEach(collections) { Text($0.name).tag(RecipeFilter.folder($0.id)) }
                            }
                        }
                        if !tags.isEmpty {
                            Section("Etiquetas") {
                                ForEach(tags) { Text($0.name).tag(RecipeFilter.tag($0.id)) }
                            }
                        }
                    }
                    Picker("Sección", selection: $meal) {
                        Text("Sin sección").tag(String?.none)
                        ForEach(sections) { Label($0.name, systemImage: $0.symbol).tag(String?.some($0.ref)) }
                    }
                    .onAppear {
                        if let m = meal, PlanSections.section(of: m, in: sections) == nil { meal = sections.last?.ref }
                    }
                } footer: {
                    Text("\(pool.count) recetas disponibles.")
                }
                Section {
                    Toggle("Solo días sin receta", isOn: $onlyEmpty)
                    Toggle("Saltar días pasados", isOn: $skipPast)
                } footer: {
                    if targetDays.isEmpty {
                        Text("No hay días que rellenar.")
                    } else {
                        Text("Se añadirá una receta a \(targetDays.count) días, sin repetir si es posible.")
                    }
                }
            }
            .navigationTitle("Generar semana")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Group { Button("Cancelar") { dismiss() } }.tint(.primary) }
                ToolbarItem(placement: .confirmationAction) {
                    Button("Generar", action: generate)
                        .fontWeight(.semibold)
                        .disabled(pool.isEmpty || targetDays.isEmpty)
                }
            }
        }
        .presentationDetents([.medium, .large])
    }

    private func generate() {
        let weekKeys = Set(days.map(DayKey.key))
        let alreadyPlanned = Set(entries.filter { weekKeys.contains($0.day) }.compactMap(\.recipeID))
        var bag = pool.filter { !alreadyPlanned.contains($0.id) }.shuffled()
        var count = 0
        for day in targetDays {
            if bag.isEmpty { bag = pool.shuffled() }
            guard let recipe = bag.popLast() else { break }
            PlanService.add(recipe: recipe, day: DayKey.key(day), meal: meal, servings: recipe.servings, context: context)
            count += 1
        }
        onDone(count)
        dismiss()
    }
}

extension Date: @retroactive Identifiable {
    public var id: TimeInterval { timeIntervalSince1970 }
}

extension String {
    var capitalizedFirst: String { prefix(1).uppercased() + dropFirst() }
}

/// A note in the plan: a neutral card with the note icon.
struct PlanNoteCard: View {
    let text: String

    var body: some View {
        HStack(alignment: .firstTextBaseline, spacing: 8) {
            Image(systemName: "note.text")
                .font(.subheadline.weight(.semibold))
                .foregroundStyle(.secondary)
                .accessibilityHidden(true)
            Text(text)
                .font(.subheadline)
                .foregroundStyle(.primary)
                .multilineTextAlignment(.leading)
            Spacer(minLength: 0)
        }
        .padding(.horizontal, 12)
        .padding(.vertical, 10)
        .background(Color(.tertiarySystemFill), in: RoundedRectangle(cornerRadius: 15, style: .continuous))
        .contentShape(RoundedRectangle(cornerRadius: 15, style: .continuous))
    }
}
