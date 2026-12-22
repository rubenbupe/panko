import SwiftUI
import SwiftData
import PankoKit

/// A recipe within a cooking session (with its scale factor).
struct CookItem: Identifiable, Hashable {
    let recipe: Recipe
    var factor: Double = 1
    var id: UUID { recipe.id }

    static func == (a: CookItem, b: CookItem) -> Bool { a.id == b.id && a.factor == b.factor }
    func hash(into hasher: inout Hasher) { hasher.combine(id) }
}

/// Cooking session presentable with `fullScreenCover(item:)`.
struct CookSession: Identifiable {
    let id = UUID()
    var items: [CookItem]
    /// Step (0-based) of the first recipe to start at.
    var step: Int? = nil
}

/// Cook mode (iOS 26): follows the system appearance (or forces dark from Settings), bar
/// with ✕ and a glass capsule (steps · timer · add recipe · more), colored "1 of 6" capsule, large
/// step with smart highlighting that's swiped through, and an ingredients panel docked at the bottom that
/// can be dragged (with amount | servings | ingredient scaling and units). On wide screens the panel is a column.
struct CookModeView: View {
    @Environment(\.dismiss) private var dismiss
    @Environment(\.modelContext) private var context
    @Environment(\.scenePhase) private var scenePhase
    @AppStorage(Prefs.cookTextSize) private var textScale = 1.0
    @AppStorage(Prefs.keepScreenOn) private var keepScreenOn = true
    @AppStorage(Prefs.cookDarkBackground) private var forceDark = false
    @AppStorage(Prefs.handsFreeMode) private var handsFreeRaw = HandsFreeMode.off.rawValue
    @ScaledMetric(relativeTo: .title2) private var baseStepSize: CGFloat = 24

    @State private var items: [CookItem]
    /// Current recipe and step live in `CookSessionCenter` (shared with the Live Activity and Siri).
    @State private var session = CookSessionCenter.shared
    @State private var initialPages: [UUID: Int] = [:]
    @State private var initialCurrent = 0
    @State private var checked: [UUID: Set<Int>] = [:]
    @State private var units: UnitSystem
    @State private var shopping: ShoppingRequest?
    /// Units chosen for a specific ingredient (the row's "…" menu). Key: "<recipe>#<index>".
    @State private var ingredientUnits: [String: UnitSystem] = [:]
    @State private var scope: IngredientScope = .step
    @State private var showScale = false
    /// Ingredient whose amount the recipe is being scaled to (alert).
    @State private var adjusting: Int?
    @State private var detent: PanelDetent = .medium
    @State private var dragTranslation: CGFloat = 0
    @State private var showTimer = false
    @State private var showSteps = false
    @State private var showTable = LaunchArgs.has("-openTable")
    /// Ingredients panel visible (list button in the top bar).
    /// Hidden by default on phones; shown by default when it goes beside the steps (iPad, landscape) until the
    /// user toggles it.
    @State private var showIngredients = false
    @State private var ingredientsToggled = false
    @State private var showHandsFreeHelp = false
    @State private var addingRecipe = false
    @State private var cameraDenied = false
    @State private var toast: String?
    /// "How did it go?" sheet after finishing (one draft per recipe); the cook is logged even if skipped.
    @State private var finishDrafts: [CookFinishDraft] = []
    @State private var showFinish = false
    @State private var logged = false
    @State private var handsFree = HandsFreeController()
    /// Button pulses when hands-free mode acts (so you can see what it did).
    @State private var pulseNext = 0
    @State private var pulsePrevious = 0
    @State private var pulseIngredients = 0
    @Namespace private var scopeNamespace

    enum IngredientScope: String, CaseIterable, Identifiable {
        case all, step
        var id: String { rawValue }
        var title: String { self == .all ? String(localized: "Todos los ingredientes") : String(localized: "Paso actual") }
        var shortTitle: String { self == .all ? String(localized: "Todos") : String(localized: "Este paso") }
    }

    /// Heights of the docked ingredients panel (iPhone in portrait).
    enum PanelDetent: String { case peek, medium, large }

    /// Cooks one recipe. If it's part of a session closed halfway («Keep cooking»), that session comes back
    /// with this recipe showing.
    init(recipe: Recipe, factor: Double = 1, units: UnitSystem = .original) {
        if let resumed = CookResume.session(containing: recipe) {
            self.init(items: resumed.items, units: units, current: resumed.current, pages: resumed.pages)
        } else {
            self.init(items: [CookItem(recipe: recipe, factor: factor)], units: units)
        }
    }

    init(items: [CookItem], units: UnitSystem = .original, startStep: Int? = nil,
         current: Int = 0, pages: [UUID: Int] = [:]) {
        _items = State(initialValue: items)
        _units = State(initialValue: units)
        _initialCurrent = State(initialValue: current)
        _initialPages = State(initialValue: pages)
        if let startStep, let first = items.first { _initialPages = State(initialValue: [first.id: startStep]) }
        #if DEBUG
        if let step = LaunchArgs.value("-cookStep").flatMap(Int.init), let first = items.first {
            _initialPages = State(initialValue: [first.id: step])
        }
        if let raw = LaunchArgs.value("-cookScope"), let s = IngredientScope(rawValue: raw) { _scope = State(initialValue: s) }
        if let raw = LaunchArgs.value("-cookPanel"), let d = PanelDetent(rawValue: raw) { _detent = State(initialValue: d) }
        if LaunchArgs.has("-cookIngredients") { _detent = State(initialValue: .large) }
        if LaunchArgs.has("-cookScale") { _showScale = State(initialValue: true) }
        if LaunchArgs.has("-cookSteps") { _showSteps = State(initialValue: true) }
        if LaunchArgs.has("-handsFreeHelp") { _showHandsFreeHelp = State(initialValue: true) }
        #endif
    }

    /// A timer's title was tapped: goes to its recipe and step if that recipe is in this session.
    private func jump(to timer: PankoTimer) -> Bool {
        // Not in this session: nothing (opening the recipe from the root would end up behind cook mode).
        guard let id = timer.recipeID, let index = items.firstIndex(where: { $0.recipe.id == id }) else { return true }
        withAnimation(.snappy) {
            current = index
            if let step = timer.step { pages[id] = max(0, step - 1) }
        }
        return true
    }

    // MARK: - Derived state

    private var current: Int {
        get { session.current }
        nonmutating set { session.current = newValue }
    }
    private var pages: [UUID: Int] {
        get { session.pages }
        nonmutating set { session.pages = newValue }
    }

    private var item: CookItem { items[min(current, items.count - 1)] }
    private var recipe: Recipe { item.recipe }
    private var steps: [(text: String, section: String?)] {
        var section: String?
        var result: [(String, String?)] = []
        for line in recipe.stepLines {
            if IngredientParser.isSection(line) {
                section = IngredientParser.sectionTitle(line)
            } else {
                result.append((line, section))
            }
        }
        return result
    }
    private var page: Int { min(pages[recipe.id] ?? 0, max(steps.count - 1, 0)) }
    private var pageBinding: Binding<Int> {
        Binding(get: { page }, set: { pages[recipe.id] = $0 })
    }
    private var factorBinding: Binding<Double> {
        Binding(get: { item.factor }, set: { items[min(current, items.count - 1)].factor = $0 })
    }
    private var stepFont: Font { .system(size: baseStepSize * textScale, weight: .regular) }
    /// Always off on Mac: hands-free needs the camera, which the Mac build has no entitlement for.
    private var handsFreeMode: HandsFreeMode { ProcessInfo.isMac ? .off : HandsFreeMode(rawValue: handsFreeRaw) ?? .off }
    private var isLastStepOfSession: Bool { current == items.count - 1 && page >= steps.count - 1 }

    private func unitKey(_ index: Int) -> String { "\(recipe.id.uuidString)#\(index)" }

    private func displayLine(_ index: Int) -> String {
        RecipeActions.displayLine(recipe.ingredientLines[index], factor: item.factor,
                                  units: ingredientUnits[unitKey(index)] ?? units)
    }

    // MARK: - Body

    var body: some View {
        GeometryReader { geo in
            let wide = geo.size.width >= 700 || (geo.size.width > geo.size.height && geo.size.width >= 560)
            // The keyboard doesn't count: only the home indicator.
            let bottomInset = min(geo.safeAreaInsets.bottom, 40)
            let metrics = PanelMetrics(height: geo.size.height, topReserved: topReserved)
            let panelHeight = metrics.clamp(metrics.height(detent) - dragTranslation)
            ZStack(alignment: .bottom) {
                VStack(spacing: 0) {
                    topBar
                    if items.count > 1 { recipeSwitcher }
                    stepProgress
                    if wide {
                        HStack(alignment: .top, spacing: 20) {
                            if showIngredients {
                                ingredientsPanel(docked: false, bottomInset: 0)
                                    .frame(width: min(420, geo.size.width * 0.38))
                                    .padding(.bottom, 12)
                                    .transition(.move(edge: .leading).combined(with: .opacity))
                            }
                            VStack(spacing: 0) {
                                stepPane
                                navigationRow
                            }
                        }
                        .padding(.horizontal, 20)
                    } else {
                        stepPane
                        navigationRow
                        if showIngredients {
                            Color.clear.frame(height: min(panelHeight, metrics.height(.medium)))
                        }
                    }
                }
                if !wide, showIngredients {
                    ingredientsPanel(docked: true, bottomInset: bottomInset)
                        .frame(height: panelHeight + bottomInset - 8, alignment: .top)
                        .padding(.horizontal, 8)
                        .padding(.bottom, 8)
                        .offset(y: bottomInset)
                        .transition(.move(edge: .bottom))
                }
            }
            .animation(.snappy, value: current)
            .onChange(of: wide, initial: true) { _, wide in
                if !ingredientsToggled { showIngredients = wide }
            }
            .overlay {
                TimerStackView(topInset: topReserved + 4,
                               bottomInset: wide || !showIngredients ? 24 : min(panelHeight, metrics.height(.medium)) + 64,
                               trailingInset: 16,
                               onOpen: jump(to:),
                               followsScreenInsets: false)
            }
        }
        .background(Color.screenBackground.ignoresSafeArea())
        .overlay(alignment: .top) {
            if let toast {
                ToastView(text: toast, systemImage: "checkmark.circle.fill")
                    .padding(.top, topReserved)
                    .transition(.move(edge: .top).combined(with: .opacity))
            }
        }
        .preferredColorScheme(cookScheme)
        .sensoryFeedback(.impact(weight: .medium), trigger: handsFree.pulse)
        .sheet(item: $shopping) { request in
            AddToShoppingSheet(picks: request.picks) { count in
                flash(String(localized: "\(count) ingredientes añadidos a la compra"))
            }
            .preferredColorScheme(cookScheme)
        }
        .ingredientAdjustAlert(recipe: recipe, index: $adjusting, factor: factorBinding)
        .sheet(isPresented: $showTimer) {
            DurationPickerSheet { seconds in
                _ = TimerCenter.shared.start(seconds: seconds, recipe: recipe, step: steps.isEmpty ? nil : page + 1)
            }
            .preferredColorScheme(cookScheme)
        }
        .sheet(isPresented: $showSteps) {
            CookStepsSheet(title: recipe.title, steps: steps, current: page) { index in
                withAnimation(.snappy) { pageBinding.wrappedValue = index }
            }
            .preferredColorScheme(cookScheme)
        }
        .sheet(isPresented: $showTable) {
            TabularRecipeView(title: recipe.title, ingredientLines: recipe.ingredientLines, stepLines: recipe.stepLines,
                              displayLine: displayLine,
                              subtitle: RecipeActions.tabularSubtitle(factor: item.factor, units: units))
                .presentationDetents([.large])
                .preferredColorScheme(cookScheme)
        }
        .sheet(isPresented: $showFinish, onDismiss: { logCooked(); dismiss() }) {
            CookFinishSheet(drafts: $finishDrafts) { showFinish = false }
                .preferredColorScheme(cookScheme)
        }
        .sheet(isPresented: $showHandsFreeHelp) {
            HandsFreeHelpSheet(controller: handsFree).preferredColorScheme(cookScheme)
        }
        .sheet(isPresented: $addingRecipe) {
            RecipePickerSheet(title: String(localized: "Cocinar también"), excluded: Set(items.map(\.id))) { picked in
                items.append(CookItem(recipe: picked))
                current = items.count - 1
            }
            .preferredColorScheme(cookScheme)
        }
        .alert("Permite el acceso a la cámara", isPresented: $cameraDenied) {
            Button("Abrir Ajustes") {
                if let url = URL(string: UIApplication.openSettingsURLString) { UIApplication.shared.open(url) }
            }
            Button("Desactivar manos libres", role: .cancel) { handsFreeRaw = HandsFreeMode.off.rawValue }
        } message: {
            Text("El modo manos libres usa la cámara frontal para reconocer tus gestos. Actívala para Panko en Ajustes → Privacidad → Cámara.")
        }
        .onAppear {
            session.begin(recipes: items.map(\.recipe), current: initialCurrent, pages: initialPages)
            // For "Recently cooked" in Recipes.
            CookHistory.markCooked(items.map(\.id))
            if LaunchArgs.has("-finishCook") { finishCooking() }
            handsFree.onCommand = { handleHandsFree($0) }
            updateIdleTimer()
        }
        .onDisappear {
            handsFree.stop()
            UIApplication.shared.isIdleTimerDisabled = false
            // Closed halfway: offered as «Keep cooking» for a few hours. Finished: nothing to resume.
            CookHistory.saveResume(logged ? nil : resumeState)
            session.end()
        }
        // The camera only works with cook mode visible and the app in the foreground.
        .task(id: "\(handsFreeRaw)-\(scenePhase == .active)") {
            if scenePhase == .active {
                await handsFree.run(handsFreeMode)
                if handsFree.status == .denied { cameraDenied = true }
                if handsFree.status == .unavailable { flash(String(localized: "Manos libres no disponible en este dispositivo")) }
            } else {
                handsFree.stop()
            }
            updateIdleTimer()
        }
        .onReceive(NotificationCenter.default.publisher(for: UIDevice.orientationDidChangeNotification)) { _ in
            handsFree.refreshOrientation()
        }
        .onChange(of: keepScreenOn) { _, _ in updateIdleTimer() }
        .onChange(of: items) { _, value in session.updateRecipes(value.map(\.recipe)) }
        // Finished from the Live Activity or Siri: logged without asking.
        .onChange(of: session.finishRequested) { _, finished in
            if finished { finishDrafts = Self.drafts(items); logCooked(); dismiss() }
        }
    }

    /// Always an explicit scheme: with `nil`, SwiftUI doesn't undo the forced dark mode when it's turned off.
    private var cookScheme: ColorScheme {
        if forceDark { return .dark }
        let scene = UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }.first
        return scene?.screen.traitCollection.userInterfaceStyle == .dark ? .dark : .light
    }

    private var topReserved: CGFloat { 62 + (items.count > 1 ? 46 : 0) }

    // MARK: - Finish

    /// The session as it is now, to resume later.
    private var resumeState: CookHistory.Resume? {
        guard !items.isEmpty else { return nil }
        let stepCounts = items.map { $0.recipe.stepLines.filter { !IngredientParser.isSection($0) }.count }
        var pageMap: [String: Int] = [:]
        for item in items { if let page = pages[item.id] { pageMap[item.id.uuidString] = page } }
        return CookHistory.Resume(recipeIDs: items.map(\.id), factors: items.map(\.factor),
                                  current: min(current, items.count - 1), pages: pageMap,
                                  stepCounts: stepCounts, titles: items.map(\.recipe.title), closedAt: Date())
    }

    private static func drafts(_ items: [CookItem]) -> [CookFinishDraft] {
        items.map { item in
            let base = item.recipe.servings
            return CookFinishDraft(recipeID: item.id, title: item.recipe.title,
                                   servings: base > 0 ? max(1, Int((Double(base) * item.factor).rounded())) : 0)
        }
    }

    private func finishCooking() {
        finishDrafts = Self.drafts(items)
        showFinish = true
    }

    /// One `cookLog` per recipe in the session (once).
    private func logCooked() {
        guard !logged else { return }
        logged = true
        for draft in finishDrafts {
            context.insert(CookLog(recipeID: draft.recipeID, servings: draft.servings,
                                   note: draft.note.trimmingCharacters(in: .whitespacesAndNewlines)))
        }
        try? context.save()
    }

    private func updateIdleTimer() {
        UIApplication.shared.isIdleTimerDisabled = keepScreenOn || handsFree.isActive
    }

    // MARK: - Top bar

    private var topBar: some View {
        HStack(spacing: 10) {
            Button { dismiss() } label: {
                CookBarIcon(systemImage: "xmark").cookGlass(Circle())
            }
            .buttonStyle(.plain)
            .accessibilityLabel("Cerrar modo cocina")
            Spacer(minLength: 0)
            HStack(spacing: 0) {
                Button {
                    ingredientsToggled = true
                    withAnimation(.snappy) { showIngredients.toggle() }
                } label: {
                    // No background in any state.
                    CookBarIcon(systemImage: "list.bullet")
                }
                .accessibilityLabel(showIngredients ? "Ocultar ingredientes" : "Mostrar ingredientes")
                Button { showTimer = true } label: { CookBarIcon(systemImage: "timer") }
                    .accessibilityLabel("Crear temporizador")
                Button { addingRecipe = true } label: { CookBarIcon(systemImage: "plus") }
                    .accessibilityLabel("Cocinar otra receta a la vez")
                Menu { moreMenu } label: { CookBarIcon(systemImage: "ellipsis") }
                    .tint(.primary)
                    .accessibilityLabel("Más opciones")
            }
            .buttonStyle(.plain)
            .padding(.horizontal, 4)
            .cookGlass(Capsule())
        }
        .padding(.horizontal, 16)
        .padding(.top, 6)
        .padding(.bottom, 10)
    }

    @ViewBuilder private var moreMenu: some View {
        ControlGroup {
            Button { showSteps = true } label: { Label("Pasos", systemImage: "list.number") }
                .disabled(steps.isEmpty)
            Button { showTable = true } label: { Label("Tabla", systemImage: "tablecells") }
                .disabled(steps.isEmpty && recipe.ingredientLines.isEmpty)
        }
        .controlGroupStyle(.compactMenu)
        Section {
            Menu {
                ControlGroup {
                    Button { textScale = max(0.7, ((textScale - 0.1) * 10).rounded() / 10) } label: {
                        Label("A−", systemImage: "textformat.size.smaller")
                    }
                    .disabled(textScale <= 0.7)
                    Button { textScale = min(1.8, ((textScale + 0.1) * 10).rounded() / 10) } label: {
                        Label("A+", systemImage: "textformat.size.larger")
                    }
                    .disabled(textScale >= 1.8)
                }
                Button { textScale = 1 } label: {
                    Label("Restablecer (\(Int((textScale * 100).rounded())) %)", systemImage: "arrow.counterclockwise")
                }
                .disabled(textScale == 1)
                Section {
                    Toggle(isOn: $keepScreenOn) { Label("Mantener pantalla encendida", systemImage: "sun.max") }
                    Toggle(isOn: $forceDark) { Label("Fondo oscuro", systemImage: "moon") }
                }
            } label: {
                Label("Pantalla", systemImage: "textformat.size")
            }
            .tint(.primary)
            if !ProcessInfo.isMac {
            Menu {
                Picker("Modo manos libres", selection: $handsFreeRaw) {
                    ForEach(HandsFreeMode.allCases) { mode in
                        Label {
                            Text(mode.title)
                            if let subtitle = mode.subtitle { Text(subtitle) }
                        } icon: {
                            Image(systemName: mode.systemImage)
                        }
                        .tag(mode.rawValue)
                    }
                }
                .pickerStyle(.inline)
                Divider()
                Button { showHandsFreeHelp = true } label: { Label("Ayuda", systemImage: "questionmark.circle") }
            } label: {
                Label("Manos libres", systemImage: "hand.raised")
            }
            .tint(.primary)
            }
            Picker(selection: $units) {
                ForEach(UnitSystem.allCases) { Text($0.title).tag($0) }
            } label: { Label("Unidades", systemImage: "gauge.with.dots.needle.33percent") }
            .pickerStyle(.menu)
        }
        Section {
            Button { shopping = ShoppingRequest(picks: [ShoppingPick(recipe: recipe, factor: item.factor)]) } label: {
                Label("Añadir a la compra…", systemImage: "cart.badge.plus")
            }
            .disabled(recipe.ingredientLines.isEmpty)
            if items.count > 1 {
                DestructiveMenuButton(String(localized: "Quitar «\(recipe.title)»"), systemImage: "minus.circle") { remove(recipe.id) }
            }
            Button { finishCooking() } label: { Label("Terminar", systemImage: "checkmark.circle") }
        }
    }

    // MARK: - Recipe picker (several at once)

    private var recipeSwitcher: some View {
        ScrollViewReader { proxy in
            ScrollView(.horizontal, showsIndicators: false) {
                HStack(spacing: 8) {
                    ForEach(Array(items.enumerated()), id: \.element.id) { index, entry in
                        let selected = index == current
                        Button { current = index } label: {
                            HStack(spacing: 8) {
                                RecipeImage(recipe: entry.recipe, cornerRadius: 12, maxPixel: 120)
                                    .frame(width: 26, height: 26)
                                    .clipShape(Circle())
                                Text(entry.recipe.title).lineLimit(1).frame(maxWidth: 190, alignment: .leading).fixedSize(horizontal: false, vertical: true)
                                let total = entry.recipe.numberedSteps.count
                                if total > 0 {
                                    Text("\(min((pages[entry.id] ?? 0) + 1, total))/\(total)")
                                        .monospacedDigit()
                                        .foregroundStyle(.secondary)
                                }
                            }
                            .font(.subheadline.weight(.semibold))
                            .foregroundStyle(selected ? AnyShapeStyle(.primary) : AnyShapeStyle(.secondary))
                            .padding(.leading, 5).padding(.trailing, 13)
                            .frame(height: 36)
                            .background {
                                if selected {
                                    Capsule().fill(Color.cardBackground)
                                        .shadow(color: .black.opacity(0.08), radius: 6, y: 2)
                                } else {
                                    Capsule().fill(Color.primary.opacity(0.06))
                                }
                            }
                            .overlay { if selected { Capsule().strokeBorder(.tint, lineWidth: 1.5) } }
                        }
                        .buttonStyle(.plain)
                        .id(entry.id)
                        .neutralContextMenu {
                            DestructiveMenuButton(String(localized: "Quitar de la sesión"), systemImage: "minus.circle") { remove(entry.id) }
                        }
                        .accessibilityAddTraits(selected ? .isSelected : [])
                    }
                }
                .padding(.horizontal, 16)
                .padding(.vertical, 4)
            }
            .frame(height: 46)
            .onChange(of: current) { _, value in
                withAnimation { proxy.scrollTo(items[min(value, items.count - 1)].id, anchor: .center) }
            }
        }
    }

    private func remove(_ id: UUID) {
        guard items.count > 1, let index = items.firstIndex(where: { $0.id == id }) else { return }
        items.remove(at: index)
        current = min(current, items.count - 1)
    }

    // MARK: - Step

    private var stepPane: some View {
        Group {
            if steps.isEmpty {
                ContentUnavailableView("Sin pasos", systemImage: "list.number", description: Text("Esta receta no tiene pasos."))
                    .frame(maxHeight: .infinity)
            } else {
                TabView(selection: pageBinding) {
                    ForEach(Array(steps.enumerated()), id: \.offset) { index, step in
                        stepPage(index: index, text: step.text, section: step.section)
                            .tag(index)
                    }
                }
                .tabViewStyle(.page(indexDisplayMode: .never))
                .id(recipe.id)
            }
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity)
    }

    private func stepPage(index: Int, text: String, section: String?) -> some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 20) {
                VStack(alignment: .leading, spacing: 2) {
                    HStack(alignment: .firstTextBaseline, spacing: 6) {
                        Text(verbatim: "\(index + 1)")
                            .font(.system(size: 56, weight: .heavy, design: .rounded).monospacedDigit())
                            .foregroundStyle(.tint)
                        Text("de \(steps.count)")
                            .font(.title3.weight(.semibold).monospacedDigit())
                            .foregroundStyle(.secondary)
                    }
                    .accessibilityElement(children: .ignore)
                    .accessibilityLabel("Paso \(index + 1) de \(steps.count)")
                    if let section {
                        Text(section)
                            .font(.subheadline.weight(.semibold))
                            .textCase(.uppercase)
                            .foregroundStyle(.secondary)
                            .lineLimit(1)
                    }
                }
                HighlightedStepText(
                    text: text,
                    ingredientLines: recipe.ingredientLines,
                    displayLine: displayLine,
                    onDuration: { startTimer($0, step: index) },
                    font: stepFont,
                    wordSpacing: 6 * textScale
                )
                .frame(maxWidth: .infinity, alignment: .leading)
                if index == steps.count - 1, current < items.count - 1 {
                    Button { current += 1 } label: {
                        Label("Siguiente receta: \(items[current + 1].recipe.title)", systemImage: "arrow.right.circle.fill")
                            .font(.subheadline.weight(.semibold))
                            .lineLimit(1)
                            .padding(.horizontal, 14)
                            .frame(height: 36)
                            .background(Color.brand, in: Capsule())
                    }
                    .buttonStyle(.plain)
                    .foregroundStyle(Color.onBrand)
                    .padding(.top, 8)
                }
            }
            .padding(.horizontal, 28)
            .padding(.top, 12)
            .padding(.bottom, 24)
            .frame(maxWidth: 760, alignment: .leading)
            .frame(maxWidth: .infinity, alignment: .leading)
        }
        .scrollIndicators(.hidden)
    }

    /// Previous (small glass circle) and a wide Next / Finish button.
    @ViewBuilder private var navigationRow: some View {
        if !steps.isEmpty {
            HStack(spacing: 10) {
                Button { withAnimation(.snappy) { _ = session.previous() } } label: {
                    Image(systemName: "arrow.left")
                        .font(.system(size: 17, weight: .semibold))
                        .foregroundStyle(.primary)
                        .frame(width: 50, height: 50)
                        .cookGlass(Circle())
                        .handsFreePulse(pulsePrevious)
                }
                .buttonStyle(.plain)
                .disabled(page == 0 && current == 0)
                .opacity(page == 0 && current == 0 ? 0.35 : 1)
                .accessibilityLabel("Paso anterior")
                Button {
                    if isLastStepOfSession { finishCooking() } else { withAnimation(.snappy) { _ = session.next() } }
                } label: {
                    HStack(spacing: 8) {
                        Text(isLastStepOfSession ? "Terminar" : "Siguiente")
                        Image(systemName: isLastStepOfSession ? "checkmark" : "arrow.right")
                    }
                    .font(.headline)
                    .foregroundStyle(Color.onBrand)
                    .frame(maxWidth: .infinity)
                    .frame(height: 50)
                    .prominentGlass(Capsule())
                    .contentShape(Capsule())
                    .handsFreePulse(pulseNext, shape: Capsule())
                }
                .buttonStyle(.plain)
                .accessibilityLabel(isLastStepOfSession ? "Terminar" : "Paso siguiente")
            }
            .padding(.horizontal, 20)
            .padding(.vertical, 8)
        }
    }

    /// Segmented progress under the bar: one segment per step, filled up to the current one.
    @ViewBuilder private var stepProgress: some View {
        if steps.count > 1 {
            HStack(spacing: steps.count > 24 ? 0 : 4) {
                ForEach(0..<steps.count, id: \.self) { i in
                    Capsule()
                        .fill(i <= page ? AnyShapeStyle(.tint) : AnyShapeStyle(Color.primary.opacity(0.12)))
                        .frame(height: 4)
                }
            }
            .padding(.horizontal, 28)
            .padding(.bottom, 4)
            .animation(.snappy, value: page)
            .accessibilityElement()
            .accessibilityLabel("Paso \(page + 1) de \(steps.count)")
        }
    }


    private func startTimer(_ seconds: Int, step: Int) {
        guard TimerCenter.shared.startOrReveal(seconds: seconds, recipe: recipe, step: step + 1) else { return }
        flash(String(localized: "Temporizador de \(TimerDetector.label(seconds: seconds)) en marcha"))
    }

    // MARK: - Hands-free

    private func handleHandsFree(_ command: HandsFreeCommand) {
        switch command {
        case .next:
            pulseNext += 1
            withAnimation(.snappy) {
                if !session.next() { flash(String(localized: "Último paso")) }
            }
        case .previous:
            pulsePrevious += 1
            withAnimation(.snappy) { _ = session.previous() }
        case .toggleTimer:
            let candidates = TimerCenter.shared.timers.filter { $0.state != .finished }
            guard let timer = candidates.min(by: { $0.remaining() < $1.remaining() }) else {
                flash(String(localized: "No hay temporizadores"))
                return
            }
            let wasPaused = timer.state == .paused
            Task { await TimerCenter.shared.togglePause(timer.id) }
            flash(wasPaused ? String(localized: "Temporizador reanudado") : String(localized: "Temporizador en pausa"))
        case .toggleIngredients:
            pulseIngredients += 1
            withAnimation(.snappy) {
                if !showIngredients {
                    showIngredients = true; ingredientsToggled = true
                    detent = .large
                } else {
                    detent = detent == .large ? .peek : .large
                }
            }
        }
    }

    // MARK: - Ingredients

    private var stepIngredientIndices: Set<Int> {
        guard page < steps.count else { return [] }
        var result = Set<Int>()
        for h in StepHighlighter.highlights(in: steps[page].text, ingredients: recipe.ingredientLines) {
            if case .ingredient(let i) = h.kind { result.insert(i) }
        }
        return result
    }

    /// Ingredients panel: docked at the bottom and draggable (`docked`) or side column (wide screens).
    private func ingredientsPanel(docked: Bool, bottomInset: CGFloat) -> some View {
        let shape = RoundedRectangle(cornerRadius: docked ? 38 : 28, style: .continuous)
        return VStack(spacing: 0) {
            Group {
                if docked {
                    Capsule()
                        .fill(Color.secondary.opacity(0.35))
                        .frame(width: 36, height: 5)
                        .padding(.top, 7)
                        .frame(maxWidth: .infinity)
                        .contentShape(Rectangle())
                        .onTapGesture { cycleDetent() }
                } else {
                    Color.clear.frame(height: 10)
                }
                panelHeader
                    .handsFreePulse(pulseIngredients, shape: RoundedRectangle(cornerRadius: 16, style: .continuous), scale: 1.04)
                    .padding(.horizontal, 20)
                    .padding(.top, docked ? 6 : 8)
                    .padding(.bottom, 12)
            }
            .contentShape(Rectangle())
            .gesture(panelDrag, including: docked ? .all : .subviews)
            .zIndex(1)
            if showScale, !recipe.ingredientLines.isEmpty {
                CookScalePanel(recipe: recipe, factor: factorBinding)
                    .padding(.horizontal, 12)
                    .padding(.bottom, 6)
                    // No offset: when sliding in from the top it looked translucent over the header.
                    .transition(.asymmetric(insertion: .opacity.animation(.easeOut(duration: 0.2).delay(0.08)),
                                            removal: .opacity.animation(.easeIn(duration: 0.12))))
            }
            ingredientList(bottomInset: bottomInset)
        }
        .frame(maxHeight: .infinity, alignment: .top)
        .clipShape(shape)
        .background {
            shape.fill(Color.cardBackground)
                .shadow(color: .black.opacity(0.08), radius: 18, y: -2)
        }
        .overlay { shape.strokeBorder(Color.primary.opacity(0.07), lineWidth: 0.5) }
        .accessibilityAction(named: detent == .large ? "Contraer ingredientes" : "Expandir ingredientes") {
            withAnimation(.snappy) { detent = detent == .large ? .medium : .large }
        }
    }

    private var panelHeader: some View {
        HStack(spacing: 10) {
            scopeToggle
            Spacer(minLength: 4)
            Button {
                withAnimation(.snappy) {
                    showScale.toggle()
                    if showScale, detent == .peek { detent = .medium }
                }
            } label: {
                Image(systemName: "slider.horizontal.3")
                    .font(.system(size: 19, weight: .medium))
                    .foregroundStyle(showScale ? AnyShapeStyle(Color.onBrand) : AnyShapeStyle(.primary))
                    .frame(width: 46, height: 46)
                    .background {
                        if showScale {
                            Circle().fill(Color.brand)
                        } else {
                            Circle().strokeBorder(Color.primary.opacity(0.14), lineWidth: 1)
                        }
                    }
                    .contentShape(Circle())
            }
            .buttonStyle(.plain)
            .accessibilityLabel(showScale ? "Ocultar escalado" : "Escalar receta")
            .disabled(recipe.ingredientLines.isEmpty)
            Menu {
                Picker("Unidades", selection: $units) {
                    ForEach(UnitSystem.allCases) { Text($0.title).tag($0) }
                }
                if !ingredientUnits.isEmpty {
                    Button("Restablecer unidades por ingrediente") { ingredientUnits = [:] }
                }
                let done = checked[recipe.id]?.count ?? 0
                if done > 0 {
                    Section {
                        Button { checked[recipe.id] = [] } label: {
                            Label("Desmarcar todos (\(done))", systemImage: "checklist.unchecked")
                        }
                    }
                }
            } label: {
                Image(systemName: "gauge.with.dots.needle.33percent")
                    .font(.system(size: 19, weight: .medium))
                    .foregroundStyle(units == .original ? Color.primary : Color.brand)
                    .frame(width: 46, height: 46)
                    .background { Circle().strokeBorder(Color.primary.opacity(0.14), lineWidth: 1) }
                    .contentShape(Circle())
            }
            .tint(.primary)
            .tint(.primary)
            .macIconMenu()
            .accessibilityLabel("Unidades: \(units.title)")
        }
    }

    /// "This step | All" switch for the ingredients panel.
    private var scopeToggle: some View {
        HStack(spacing: 2) {
            ForEach([IngredientScope.step, .all]) { option in
                let selected = scope == option
                Button { withAnimation(.snappy(duration: 0.25)) { scope = option } } label: {
                    Text(option.shortTitle)
                        .font(.subheadline.weight(.semibold))
                        .foregroundStyle(selected ? AnyShapeStyle(.primary) : AnyShapeStyle(.secondary))
                        .lineLimit(1)
                        .padding(.horizontal, 14)
                        .frame(height: 36)
                        .background {
                            if selected {
                                Capsule().fill(Color.cardBackground)
                                    .shadow(color: .black.opacity(0.12), radius: 3, y: 1)
                                    .matchedGeometryEffect(id: "scope", in: scopeNamespace)
                            }
                        }
                        .contentShape(Capsule())
                }
                .buttonStyle(.plain)
                .accessibilityLabel(option.title)
                .accessibilityAddTraits(selected ? .isSelected : [])
            }
        }
        .padding(3)
        .background(Color.primary.opacity(0.07), in: Capsule())
    }

    private func ingredientList(bottomInset: CGFloat) -> some View {
        ScrollView {
            LazyVStack(alignment: .leading, spacing: 0) {
                let visible = scope == .all ? nil : stepIngredientIndices
                if recipe.ingredientLines.isEmpty {
                    Text("Sin ingredientes").foregroundStyle(.secondary).padding(.vertical, 8)
                } else if let visible, visible.isEmpty {
                    Text("Este paso no menciona ningún ingrediente.")
                        .foregroundStyle(.secondary)
                        .padding(.vertical, 8)
                }
                ForEach(Array(recipe.ingredientLines.enumerated()), id: \.offset) { index, line in
                    if IngredientParser.isSection(line) {
                        if visible == nil {
                            Text(IngredientParser.sectionTitle(line))
                                .font(.headline)
                                .foregroundStyle(.tint)
                                .padding(.top, index == 0 ? 4 : 16)
                                .padding(.bottom, 2)
                        }
                    } else if visible?.contains(index) ?? true {
                        ingredientRow(index)
                    }
                }
            }
            .padding(.leading, 20)
            .padding(.trailing, 12)
            .frame(maxWidth: .infinity, alignment: .leading)
        }
        .scrollIndicators(.hidden)
        .contentMargins(.bottom, bottomInset + 12, for: .scrollContent)
    }

    private func ingredientRow(_ index: Int) -> some View {
        let isChecked = checked[recipe.id]?.contains(index) ?? false
        return HStack(alignment: .center, spacing: 4) {
            Button {
                var set = checked[recipe.id] ?? []
                if isChecked { set.remove(index) } else { set.insert(index) }
                withAnimation(.snappy(duration: 0.2)) { checked[recipe.id] = set }
            } label: {
                HStack(alignment: .center, spacing: 14) {
                    ZStack {
                        RoundedRectangle(cornerRadius: 8, style: .continuous)
                            .fill(isChecked ? AnyShapeStyle(Color.brand) : AnyShapeStyle(Color(uiColor: .tertiarySystemFill)))
                        // Mac: visible edge, as a native checkbox.
                        if ProcessInfo.isMac && !isChecked {
                            RoundedRectangle(cornerRadius: 8, style: .continuous)
                                .strokeBorder(Color.secondary.opacity(0.45), lineWidth: 1)
                        }
                        if isChecked {
                            Image(systemName: "checkmark").font(.system(size: 14, weight: .bold)).foregroundStyle(Color.onBrand)
                        }
                    }
                    .frame(width: 28, height: 28)
                    IngredientLineText(line: displayLine(index), font: .system(size: 18 * min(textScale, 1.3)))
                        .multilineTextAlignment(.leading)
                        .strikethrough(isChecked, color: .secondary)
                        .opacity(isChecked ? 0.45 : 1)
                        .frame(maxWidth: .infinity, alignment: .leading)
                }
                .padding(.vertical, 11)
                .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            .accessibilityAddTraits(isChecked ? .isSelected : [])
            Menu { ingredientMenu(index) } label: {
                Image(systemName: "ellipsis")
                    .font(.body.weight(.semibold))
                    .foregroundStyle(.secondary)
                    .frame(width: 40, height: 40)
                    .contentShape(Rectangle())
            }
            .tint(.primary)
            .tint(.secondary)
            .macIconMenu()
            .accessibilityLabel("Más opciones del ingrediente")
        }
        .overlay(alignment: .bottom) {
            Rectangle().fill(Color(uiColor: .separator)).frame(height: 0.5).padding(.leading, 42)
        }
        .neutralContextMenu { ingredientMenu(index) }
    }

    @ViewBuilder private func ingredientMenu(_ index: Int) -> some View {
        let line = displayLine(index)
        ControlGroup {
            Button {
                ShoppingService.addLines([line], recipe: ShoppingService.ref(recipe), to: context)
                flash(String(localized: "Añadido a la compra"))
            } label: { Label("A la compra", systemImage: "cart.badge.plus") }
            if let q = IngredientParser.parse(recipe.ingredientLines[index]).quantity, q > 0 {
                Button { adjusting = index } label: { Label("Ajustar", systemImage: "slider.horizontal.3") }
                .accessibilityLabel("Ajustar cantidades a este ingrediente")
            }
            Button {
                UIPasteboard.general.string = line
                flash(String(localized: "Copiado"))
            } label: { Label("Copiar", systemImage: "doc.on.doc") }
        }
        .controlGroupStyle(.compactMenu)
        let scaled = Scaling.scaled(recipe.ingredientLines[index], factor: item.factor)
        if UnitConverter.convert(scaled, to: .metric) != scaled || UnitConverter.convert(scaled, to: .imperial) != scaled {
            Menu {
                Picker("Convertir unidades", selection: Binding(
                    get: { ingredientUnits[unitKey(index)] ?? units },
                    set: { ingredientUnits[unitKey(index)] = $0 })) {
                    ForEach(UnitSystem.allCases) { system in
                        Text("\(system.title): \(UnitConverter.convert(scaled, to: system))").tag(system)
                    }
                }
                .pickerStyle(.inline)
            } label: { Label("Convertir unidades", systemImage: "arrow.left.arrow.right") }
            .tint(.primary)
        }
    }

    // MARK: - Panel drag

    private var panelDrag: some Gesture {
        DragGesture(minimumDistance: 8, coordinateSpace: .global)
            .onChanged { value in dragTranslation = value.translation.height }
            .onEnded { value in
                let metrics = lastMetrics
                let projected = metrics.height(detent) - value.predictedEndTranslation.height
                let target = [PanelDetent.peek, .medium, .large].min {
                    abs(metrics.height($0) - projected) < abs(metrics.height($1) - projected)
                } ?? .medium
                withAnimation(.snappy) {
                    detent = target
                    dragTranslation = 0
                }
            }
    }

    private func cycleDetent() {
        withAnimation(.snappy) {
            switch detent {
            case .peek: detent = .medium
            case .medium: detent = .large
            case .large: detent = .peek
            }
        }
    }

    /// Metrics to resolve the drag destination (approximated with the screen; the panel only docks on iPhone).
    private var lastMetrics: PanelMetrics {
        let window = UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }.first?.keyWindow
        let height = (window?.bounds.height ?? 800) - (window?.safeAreaInsets.top ?? 0) - (window?.safeAreaInsets.bottom ?? 0)
        return PanelMetrics(height: height, topReserved: topReserved)
    }

    private func flash(_ text: String) {
        withAnimation(.snappy) { toast = text }
        Task {
            try? await Task.sleep(for: .seconds(1.8))
            withAnimation(.snappy) { if toast == text { toast = nil } }
        }
    }
}

/// Docked panel heights according to the available height (safe area).
private struct PanelMetrics {
    let height: CGFloat
    let topReserved: CGFloat

    var peek: CGFloat { 82 }
    var large: CGFloat { max(peek, height - topReserved + 2) }
    var medium: CGFloat { min(max(height * 0.40, 280), max(peek, height - topReserved - 140)) }

    func height(_ d: CookModeView.PanelDetent) -> CGFloat {
        switch d {
        case .peek: peek
        case .medium: medium
        case .large: large
        }
    }

    func clamp(_ value: CGFloat) -> CGFloat {
        // A bit of resistance beyond the ends.
        if value < peek { return peek - (peek - value) * 0.15 }
        if value > large { return large + (value - large) * 0.15 }
        return value
    }
}

/// Rebuilds a session closed halfway (`CookHistory.resume`) from the library.
@MainActor
enum CookResume {
    struct Session {
        var items: [CookItem]
        var current: Int
        var pages: [UUID: Int]
    }

    /// The remembered session if it includes `recipe`, showing that recipe.
    static func session(containing recipe: Recipe) -> Session? {
        guard let resume = CookHistory.resume, resume.recipeIDs.contains(recipe.id),
              let context = recipe.modelContext,
              let session = session(resume, in: context) else { return nil }
        var result = session
        result.current = session.items.firstIndex { $0.id == recipe.id } ?? session.current
        return result
    }

    /// The remembered session with the recipes that still exist (nil if none does).
    static func session(_ resume: CookHistory.Resume, in context: ModelContext) -> Session? {
        let ids = resume.recipeIDs
        let found = (try? context.fetch(FetchDescriptor<Recipe>(predicate: #Predicate { ids.contains($0.id) && !$0.trashed }))) ?? []
        var items: [CookItem] = []
        var current = 0
        for (index, id) in ids.enumerated() {
            guard let recipe = found.first(where: { $0.id == id }) else { continue }
            if index == resume.current { current = items.count }
            items.append(CookItem(recipe: recipe, factor: resume.factors.indices.contains(index) ? resume.factors[index] : 1))
        }
        guard !items.isEmpty else { return nil }
        let pages = resume.pageMap.filter { id, _ in items.contains { $0.id == id } }
        return Session(items: items, current: current, pages: pages)
    }
}
