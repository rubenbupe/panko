import SwiftUI
import SwiftData
import PankoKit

/// Recipe page: full-bleed photo (paged if there are several) with glass controls, serif title, details
/// line and link to the website; below, the ingredients and then the steps, in a single scroll. Below the title,
/// "Start". Adding ingredients to the shopping list goes through the ingredient picker sheet (menu).
/// On wide screens ingredients and steps go in two columns.
struct RecipeDetailView: View {
    @Bindable var recipe: Recipe
    @Environment(\.modelContext) private var context
    @Environment(\.dismiss) private var dismiss
    @Environment(\.openURL) private var openURL
    @Environment(\.openRecipe) private var openRecipe
    @Environment(\.horizontalSizeClass) private var sizeClass
    @Query(filter: #Predicate<Tag> { !$0.trashed && !$0.offSpace }, sort: \Tag.name) private var allTags: [Tag]

    @AppStorage("recipe.units") private var units: UnitSystem = .original
    /// Text size of the page (same steps as cook mode), per device.
    @AppStorage(Prefs.recipeTextSize) private var textScale = 1.0
    @AppStorage(Prefs.recipeKeepScreenOn) private var keepScreenOn = false
    @State private var factor: Double = 1
    @State private var showScale = LaunchArgs.has("-showScale")
    /// Ingredient whose amount the recipe is being scaled to (alert).
    @State private var adjusting: Int?
    @State private var sheet: RecipeSheet?
    @State private var showCook = false
    /// This recipe is in a cooking session closed halfway («Keep cooking»).
    @State private var resumable = false
    @State private var showTable = LaunchArgs.has("-openTable")
    @State private var showTimer = LaunchArgs.has("-showTimer")
    @State private var showActivity = false
    @State private var showRevisions = LaunchArgs.has("-openHistory")
    /// The viewer's page (with the cut-out dish as its first page, `viewerPage(forHero:)`).
    @State private var photoIndex: Int?
    /// The cut-out cover's dish (the viewer's first page) and where it sits on screen, for the flight.
    @State private var dishImage: UIImage?
    @State private var dishFrame = FrameBox()
    @State private var heroPage = 0
    @State private var confirmDelete = false
    @State private var pdfExport: RecipePDFExport?
    @State private var toast: String?
    @State private var width: CGFloat = 0
    @State private var titleVisibleInBar = false
    /// Global frame of the cover, where the photo viewer flies out from and back to. Kept in a plain box (not
    /// observed): it changes on every scroll frame, and storing it as state re-rendered the whole page while scrolling.
    @State private var heroFrame = FrameBox()
    /// Height of the status and navigation bars over the cover (where a cut-out dish must not go).
    @State private var barsHeight: CGFloat = 0
    /// Mac: window showing this recipe (menu bar commands act on the key window only).
    @State private var hostWindow: UIWindow?

    /// Two columns (ingredients | steps). The Mac detail column is narrower than an iPad screen.
    private var isWide: Bool { width >= (ProcessInfo.isMac ? 640 : 700) }
    private var hasPhoto: Bool { recipe.hasMainImage || !recipe.extraImageHashes.isEmpty }
    /// Height the (empty) large-title row reserves. The page uses a large title mode so search bars in the list
    /// underneath don't flash transparent on the way back; without a photo we pull the content up over that row.
    @ScaledMetric(relativeTo: .largeTitle) private var largeTitleRow: CGFloat = 51
    private var servings: Int { RecipeActions.scaledServings(recipe, factor: factor) }
    private var ingredientIndices: [Int] {
        recipe.ingredientLines.indices.filter { !IngredientParser.isSection(recipe.ingredientLines[$0]) }
    }

    var body: some View {
        ScrollViewReader { proxy in
            ScrollView {
                VStack(spacing: 0) {
                    if hasPhoto { hero }
                    content
                        .padding(.horizontal, 20)
                        // No large-title row on Mac: nothing to pull the content over.
                        .padding(.top, hasPhoto ? 22 : (ProcessInfo.isMac ? 16 : 8 - largeTitleRow))
                        .padding(.bottom, 32)
                        .frame(maxWidth: 1100)
                        .frame(maxWidth: .infinity)
                        .background {
                            // Only a full photo ends in the rounded sheet; a cut-out dish's design fades into the page.
                            if hasPhoto && !showsCutoutCover {
                                UnevenRoundedRectangle(topLeadingRadius: 28, topTrailingRadius: 28, style: .continuous)
                                    .fill(Color.screenBackground)
                            }
                        }
                        .padding(.top, hasPhoto ? -28 : 0)
                }
            }
            .ignoresSafeArea(edges: hasPhoto ? .top : [])
            .modifier(PullDownToDismiss { dismiss() })
            #if DEBUG
            .task {
                // -exportPDF: writes the PDF to Documents (to review it from the Mac).
                if LaunchArgs.has("-exportPDF") {
                    let docs = FileManager.default.urls(for: .documentDirectory, in: .userDomainMask)[0]
                    let url = try? await RecipePDFExport([recipe], container: context.container, factor: factor, units: units)
                        .writeFile(in: docs)
                    NSLog("[exportPDF] \(url?.path ?? "error")")
                }
            }
            #endif
            .task {
                // -scrollDetail <ingredients|steps|end>: for development screenshots.
                if let target = LaunchArgs.value("-scrollDetail") {
                    try? await Task.sleep(for: .milliseconds(600))
                    proxy.scrollTo(target, anchor: target == "end" ? .bottom : .top)
                }
            }
        }
        .onGeometryChange(for: CGFloat.self) { $0.size.width } action: { width = $0 }
        .onGeometryChange(for: CGFloat.self) { $0.safeAreaInsets.top } action: { barsHeight = $0 }
        .background(Color.screenBackground)
        .navigationTitle("")  // the title is already on screen
        // Not `.inline`: popping from an inline-title page back to a large-title list makes its search bar flash.
        .toolbarTitleDisplayMode(.inlineLarge)
        .toolbar { toolbar }
        .overlay(alignment: .bottom) {
            if let toast {
                ToastView(text: toast, systemImage: "checkmark.circle.fill")
                    .padding(.bottom, 24)
                    .transition(.move(edge: .bottom).combined(with: .opacity))
            }
        }
        .task { RecipeActions.markViewed(recipe, in: context) }
        .onAppear { refreshResumable() }
        .onReceive(NotificationCenter.default.publisher(for: CookHistory.didChange)) { _ in refreshResumable() }
        .task {
            // Opened from a card's context menu "Historial": go straight to the history.
            guard RecipeHistoryLink.pending == recipe.id else { return }
            RecipeHistoryLink.pending = nil
            try? await Task.sleep(for: .milliseconds(350))
            if historySpaceID != nil { showRevisions = true }
        }
        #if DEBUG
        .task {
            // -openPhoto: opens the photo viewer after 2 s (to record the flight).
            guard LaunchArgs.has("-openPhoto") else { return }
            try? await Task.sleep(for: .seconds(2))
            withoutAnimation { photoIndex = 0 }
        }
        #endif
        // a recipe moved to another space leaves this one: close its page
        .recipeActionHost(sheet: $sheet, deleting: .constant(nil)) { dismiss() }
        .pdfExport($pdfExport)
        .ingredientAdjustAlert(recipe: recipe, index: $adjusting, factor: $factor) {
            withAnimation(.snappy) { showScale = true }
        }
        .sheet(isPresented: $showTimer) {
            DurationPickerSheet { seconds in
                TimerCenter.shared.start(seconds: seconds, recipe: recipe)
                flash(String(localized: "Temporizador de \(TimerDetector.label(seconds: seconds)) en marcha"))
            }
        }
        .fullScreenCover(isPresented: $showCook) { CookModeView(recipe: recipe, factor: factor, units: units) }
        // "Keep screen on": while the page is open. Cook mode sets its own value and clears it when it closes.
        .onAppear { RecipePageAwake.open += 1; updateIdleTimer() }
        .onDisappear {
            RecipePageAwake.open -= 1
            if keepScreenOn, RecipePageAwake.open <= 0 { UIApplication.shared.isIdleTimerDisabled = false }
        }
        .onChange(of: keepScreenOn) { _, _ in updateIdleTimer() }
        .onChange(of: showCook) { _, cooking in if !cooking { updateIdleTimer() } }
        .background { if ProcessInfo.isMac { HostWindowReader(window: $hostWindow).frame(width: 0, height: 0) } }
        .onChange(of: AppRouter.shared.recipeCommand) { _, command in
            // Only the recipe in the key window (several windows can be open on Mac).
            guard ProcessInfo.isMac, let command, hostWindow?.isKeyWindow == true else { return }
            AppRouter.shared.recipeCommand = nil
            perform(command)
        }
        .sheet(isPresented: $showTable) {
            TabularRecipeView(title: recipe.title, ingredientLines: recipe.ingredientLines, stepLines: recipe.stepLines,
                              displayLine: { RecipeActions.displayLine(recipe.ingredientLines[$0], factor: factor, units: units) },
                              subtitle: RecipeActions.tabularSubtitle(factor: factor, units: units))
                .presentationDetents([.large])
        }
        .sheet(isPresented: $showActivity) {
            RecipeHistorySheet(recipe: recipe).presentationDetents([.medium, .large])
        }
        .navigationDestination(isPresented: $showRevisions) {
            if let spaceID = historySpaceID {
                RecipeRevisionsView(recipe: recipe, spaceID: spaceID) {
                    showRevisions = false
                    Task {
                        try? await Task.sleep(for: .milliseconds(450))
                        flash(String(localized: "Versión restaurada"))
                    }
                }
            }
        }
        .fullScreenCover(item: Binding(get: { photoIndex.map(PhotoIndex.init) }, set: { photoIndex = $0?.value })) { p in
            // Presented and dismissed without the system animation: the viewer flies the photo itself.
            let dish = cutoutCover == nil ? nil : dishImage
            PhotoViewer(recipe: recipe, index: p.value, cutout: dish,
                        sourceFrame: { page in
                            guard dish != nil else { return heroFrame.value }
                            // The dish flies from the dish; the cover photo has no page of its own here: it fades.
                            return page == 0 ? dishFrame.value : page == 1 ? .zero : heroFrame.value
                        },
                        onPage: { page in withoutAnimation { heroPage = dish == nil ? page : max(0, page - 1) } },
                        onClose: { withoutAnimation { photoIndex = nil } })
                .presentationBackground(.clear)
        }
        .confirmationDialog("¿Eliminar «\(recipe.title)»?", isPresented: $confirmDelete, titleVisibility: .visible) {
            Button("Eliminar receta", role: .destructive) {
                RecipeActions.delete([recipe], in: context)
                dismiss()
            }
        } message: {
            Text("Esta acción no se puede deshacer.")
        }
    }

    // MARK: - Photo

    private var heroHeight: CGFloat { ProcessInfo.isMac ? 240 : (sizeClass == .regular ? 400 : 330) }

    private var hero: some View {
        let hashes = recipe.allImageHashes
        return ZStack(alignment: .bottomTrailing) {
            if hashes.count > 1 {
                TabView(selection: $heroPage) {
                    ForEach(Array(hashes.enumerated()), id: \.offset) { index, hash in
                        heroPhoto(index: index, hash: hash).tag(index)
                    }
                }
                .tabViewStyle(.page(indexDisplayMode: .never))
                Text("\(heroPage + 1)/\(hashes.count)")
                    .font(.caption.weight(.semibold).monospacedDigit())
                    .foregroundStyle(.white)
                    .padding(.horizontal, 10)
                    .frame(height: 26)
                    .glassCapsule()
                    .environment(\.colorScheme, .dark)
                    .padding(.trailing, 16)
                    .padding(.bottom, 40)
                    .accessibilityLabel("Foto \(heroPage + 1) de \(hashes.count)")
            } else if let hash = hashes.first {
                heroPhoto(index: 0, hash: hash)
            }
        }
        .frame(height: heroHeight)
        .frame(maxWidth: .infinity)
        .overlay(alignment: .top) {
            // So the bar and the clock are readable over any photo (a cut-out dish's design is its own backdrop).
            if !showsCutoutCover {
                LinearGradient(colors: [.black.opacity(0.45), .black.opacity(0)], startPoint: .top, endPoint: .bottom)
                    .frame(height: 130)
                    .allowsHitTesting(false)
            }
        }
        .clipped()
        .onGeometryChange(for: CGRect.self) { $0.frame(in: .global) } action: { heroFrame.value = $0 }
        .accessibilityElement(children: .contain)
        .accessibilityLabel("Fotos de la receta")
    }

    /// The cover on screen is the cut-out dish (not another photo of the recipe).
    private var showsCutoutCover: Bool { heroPage == 0 && cutoutCover != nil }

    /// Cut-out dish mode and a ready cutout of the current cover: the cover is the dish on the library's card design.
    private var cutoutCover: (hash: String, tint: String?, style: LibraryCardStyle)? {
        let style = LibraryCardStyle.current
        guard style != .photo, recipe.imageHash != nil, !CutoutService.shared.isBusy(recipe.id),
              case .ready(let entry) = RecipeCutouts.state(recipe), let hash = entry.hash else { return nil }
        return (hash, entry.tint, style)
    }

    private func heroPhoto(index: Int, hash: String) -> some View {
        Button {
            // With the cut-out dish as the viewer's first page, the photos come after it.
            let viewerPage = cutoutCover != nil && dishImage != nil && index > 0 ? index + 1 : index
            withoutAnimation { photoIndex = viewerPage }
        } label: {
            Group {
                if index == 0, hash == recipe.imageHash, let cover = cutoutCover {
                    DetailCutoutCover(ref: .blob(cover.hash), tint: cover.tint, style: cover.style,
                                      topInset: barsHeight, bottomInset: 28, hidesDish: photoIndex != nil,
                                      onDish: { dishImage = $0 }, onDishFrame: { dishFrame.value = $0 })
                } else if index == 0, hash == recipe.imageHash {
                    RecipeImage(recipe: recipe, cornerRadius: 0, maxPixel: 1600)
                } else {
                    StoredPhoto(hash: hash, maxPixel: 1600)
                }
            }
            .frame(maxWidth: .infinity, maxHeight: .infinity)
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityLabel("Ver foto \(index + 1)")
    }

    // MARK: - Content

    @ViewBuilder private var content: some View {
        VStack(alignment: .leading, spacing: 18) {
            titleBlock
            CookLogLastNote(recipeID: recipe.id)
            if isWide {
                HStack(alignment: .top, spacing: 28) {
                    VStack(alignment: .leading, spacing: 18) { miseEnPlace }
                        .frame(width: min(420, (width - 68) * 0.42))
                    VStack(alignment: .leading, spacing: 18) {
                        Text("Pasos").font(.title3.weight(.bold)).id("steps")
                        stepsSection
                    }
                    .frame(maxWidth: .infinity, alignment: .leading)
                }
            } else {
                // Ingredients and, below, the steps: all in a single scroll (no tabs).
                miseEnPlace
                if !recipe.stepLines.isEmpty {
                    Text("Pasos").font(.title3.weight(.bold)).padding(.top, 8).id("steps")
                    stepsSection
                }
            }
            extras
        }
    }

    private var titleBlock: some View {
        VStack(alignment: .leading, spacing: 8) {
            Text(recipe.title)
                .font(.title.weight(.bold))
                .fixedSize(horizontal: false, vertical: true)
                .accessibilityAddTraits(.isHeader)
                .onGeometryChange(for: Bool.self) { proxy in
                    proxy.frame(in: .scrollView).maxY < (hasPhoto ? 100 : 0)
                } action: { hidden in
                    if hidden != titleVisibleInBar { withAnimation(.easeInOut(duration: 0.15)) { titleVisibleInBar = hidden } }
                }
            // Only with a link: a source name without a website ("Receta de casa"…) adds nothing.
            if recipe.sourceURL != nil, let source = sourceLabel {
                Button(action: openSource) {
                    HStack(spacing: 3) {
                        Text(source)
                        if recipe.sourceURL != nil { Image(systemName: "arrow.up.right").font(.footnote.weight(.semibold)) }
                    }
                    .font(.subheadline.weight(.medium))
                }
                .buttonStyle(.plain)
                .foregroundStyle(.tint)
                .disabled(recipe.sourceURL == nil)
                .accessibilityLabel(recipe.sourceURL == nil ? source : String(localized: "Abrir \(source)"))
            }
            if !recipe.summary.isEmpty {
                Text(LinkText.detect(recipe.summary))
                    .font(.body)
                    .foregroundStyle(.secondary)
                    .fixedSize(horizontal: false, vertical: true)
                    .padding(.top, 4)
            }
            if ProcessInfo.isMac {
                // Mac: one compact line (Cook · servings · times) instead of touch-size cards.
                HStack(spacing: 18) {
                    actionRow.fixedSize()
                    macInfoRow
                }
                .padding(.top, 8)
            } else {
                actionRow.padding(.top, 6)
                if recipe.servings > 0 || recipe.prepMinutes > 0 || recipe.cookMinutes > 0 { infoRow.padding(.top, 6) }
            }
        }
    }

    // MARK: - Actions ("Start")

    private var actionRow: some View {
        HStack(spacing: 14) {
            Button { showCook = true } label: {
                Label(resumable ? "Seguir cocinando" : "Cocinar", systemImage: "play.fill")
                    .font(.headline)
                    .frame(maxWidth: ProcessInfo.isMac ? nil : .infinity, minHeight: ProcessInfo.isMac ? 24 : 36)
                    .padding(.horizontal, ProcessInfo.isMac ? 14 : 0)
            }
            .nativeProminentButton()
            .buttonBorderShape(.capsule)
            .controlSize(.large)
            .disabled(recipe.numberedSteps.isEmpty)
        }
    }

    private func refreshResumable() {
        resumable = CookHistory.resume?.recipeIDs.contains(recipe.id) == true
    }

    // MARK: - Servings and times (as before the redesign)

    private var infoRow: some View {
        HStack(spacing: 12) {
            if recipe.servings > 0 {
                Button { withAnimation(.snappy) { showScale.toggle() } } label: {
                    VStack(spacing: 4) {
                        Image(systemName: "person.2.fill").foregroundStyle(.secondary)
                        Text("\(servings)").font(.headline).contentTransition(.numericText())
                    }
                    .frame(maxWidth: recipe.prepMinutes + recipe.cookMinutes > 0 ? 76 : .infinity)
                    .frame(height: 64)
                    .cardBackground(radius: 16)
                }
                .buttonStyle(.plain)
                .accessibilityLabel("\(servings) raciones")
                .accessibilityHint("Escalar la receta")
            }
            if recipe.prepMinutes + recipe.cookMinutes > 0 {
                HStack(spacing: 0) {
                    if recipe.prepMinutes > 0 { timeBox("Preparación", recipe.prepMinutes, symbol: "clock") }
                    if recipe.prepMinutes > 0 && recipe.cookMinutes > 0 {
                        Divider().frame(height: 34)
                    }
                    if recipe.cookMinutes > 0 { timeBox("Cocción", recipe.cookMinutes, symbol: "flame") }
                }
                .frame(maxWidth: .infinity)
                .frame(height: 64)
                .cardBackground(radius: 16)
            }
        }
    }

    /// Mac: servings and times as an inline metadata line; servings toggles the scale controls.
    private var macInfoRow: some View {
        HStack(spacing: 16) {
            if recipe.servings > 0 {
                Button { withAnimation(.snappy) { showScale.toggle() } } label: {
                    Label { Text("\(servings) raciones").contentTransition(.numericText()) } icon: { Image(systemName: "person.2") }
                }
                .buttonStyle(.plain)
                .macHover(cornerRadius: 6)
                .help(Text("Escalar la receta"))
            }
            if recipe.prepMinutes > 0 {
                Label { Text("Preparación") + Text(verbatim: " ") + Text(Format.minutes(recipe.prepMinutes)).fontWeight(.semibold) } icon: { Image(systemName: "clock") }
            }
            if recipe.cookMinutes > 0 {
                Label { Text("Cocción") + Text(verbatim: " ") + Text(Format.minutes(recipe.cookMinutes)).fontWeight(.semibold) } icon: { Image(systemName: "flame") }
            }
        }
        .font(.subheadline)
        .foregroundStyle(.secondary)
        .lineLimit(1)
    }

    /// Mac menu bar → Recipe menu.
    private func perform(_ command: RecipeCommand) {
        guard sheet == nil, !showCook else { return }
        switch command {
        case .cook: if !recipe.numberedSteps.isEmpty { showCook = true }
        case .edit: sheet = .edit(recipe)
        case .plan: sheet = .plan(recipe, servings: max(servings, 1))
        case .shopping: if !recipe.ingredientLines.isEmpty { sheet = .shopping([ShoppingPick(recipe: recipe, factor: factor)]) }
        case .organize: sheet = .organize([recipe])
        case .duplicate:
            let copy = RecipeActions.duplicate(recipe, in: context)
            flash(String(localized: "Receta duplicada"))
            openRecipe(copy)
        case .delete: confirmDelete = true
        }
    }

    private func timeBox(_ title: LocalizedStringKey, _ minutes: Int, symbol: String) -> some View {
        VStack(spacing: 4) {
            Image(systemName: symbol).foregroundStyle(.secondary)
            (Text(title).foregroundStyle(.secondary) + Text(verbatim: " ") + Text(Format.minutes(minutes)).fontWeight(.semibold))
                .font(.subheadline)
                .lineLimit(1)
                .minimumScaleFactor(0.8)
        }
        .frame(maxWidth: .infinity)
        .accessibilityElement(children: .combine)
    }

    private var sourceLabel: String? {
        if let name = recipe.sourceName, !name.isEmpty { return name }
        return recipe.sourceURL.flatMap { URL(string: $0)?.host?.replacingOccurrences(of: "www.", with: "") }
    }

    /// Opens the source website in the built-in browser (Safari inside the app).
    private func openSource() {
        guard let s = recipe.sourceURL, let url = URL(string: s), let scheme = url.scheme?.lowercased() else { return }
        if scheme == "http" || scheme == "https" { InAppBrowser.open(url) } else { openURL(url) }
    }

    // MARK: - Mise en place

    @ViewBuilder private var miseEnPlace: some View {
        VStack(alignment: .leading, spacing: 10) {
            Color.clear.frame(height: 0).id("ingredients")
            ViewThatFits(in: .horizontal) {
                HStack(spacing: 8) {
                    Text("Ingredientes").font(.title3.weight(.bold)).fixedSize()
                    Spacer(minLength: 4)
                    ingredientControls
                }
                VStack(alignment: .leading, spacing: 8) {
                    Text("Ingredientes").font(.title3.weight(.bold))
                    HStack(spacing: 8) { ingredientControls }
                }
            }
            if showScale, !recipe.ingredientLines.isEmpty {
                ScalePanel(recipe: recipe, factor: $factor)
                    // Appears in its slot (opens from the top) without sliding over the rest.
                    .transition(.asymmetric(insertion: .opacity.combined(with: .scale(scale: 0.96, anchor: .top)),
                                            removal: .opacity))
                    .zIndex(-1)
            }
            ingredientsCard
        }
    }

    /// "Scale" capsule (or "Original" with the panel open) and options capsule.
    @ViewBuilder private var ingredientControls: some View {
        if factor != 1 {
            Text("× " + QuantityFormatter.format(factor, unit: nil))
                .font(.subheadline.weight(.semibold))
                .foregroundStyle(.secondary)
        }
        Button {
            withAnimation(.snappy) {
                if showScale { factor = 1; showScale = false } else { showScale = true }
            }
        } label: { FillCapsuleLabel(title: showScale ? String(localized: "Original") : String(localized: "Escalar")) }
        .buttonStyle(.plain)
        .disabled(recipe.ingredientLines.isEmpty)
        Menu {
            Picker("Unidades", selection: $units) {
                ForEach(UnitSystem.allCases) { Text($0.title).tag($0) }
            }
            Section {
                Button {
                    UIPasteboard.general.string = RecipeActions.ingredientsText(recipe, factor: factor, units: units)
                    flash(String(localized: "Ingredientes copiados"))
                } label: { Label("Copiar ingredientes", systemImage: "doc.on.doc") }
            }
        } label: { FillCapsuleLabel(title: nil, systemImage: "slider.horizontal.3") }
        .tint(.primary)
        .tint(.secondary)
        .macIconMenu()
        .accessibilityLabel("Unidades y opciones")
        .disabled(recipe.ingredientLines.isEmpty)
    }

    @ViewBuilder private var servingsStepper: some View {
        if recipe.servings > 0 {
            HStack(spacing: 0) {
                Button { setServings(servings - 1) } label: {
                    Image(systemName: "minus").frame(width: 36, height: 34).contentShape(Rectangle())
                }
                .disabled(servings <= 1)
                .accessibilityLabel("Menos raciones")
                Text("\(servings) raciones")
                    .font(.subheadline.weight(.semibold).monospacedDigit())
                    .foregroundStyle(.primary)
                    .contentTransition(.numericText())
                    .frame(minWidth: 76)
                Button { setServings(servings + 1) } label: {
                    Image(systemName: "plus").frame(width: 36, height: 34).contentShape(Rectangle())
                }
                .disabled(servings >= 99)
                .accessibilityLabel("Más raciones")
            }
            .font(.body.weight(.semibold))
            .foregroundStyle(.tint)
            .buttonStyle(.plain)
            .background(Color.cardBackground, in: Capsule())
            .accessibilityElement(children: .contain)
        }
    }

    private func setServings(_ value: Int) {
        guard recipe.servings > 0 else { return }
        withAnimation(.snappy) { factor = Scaling.factor(original: recipe.servings, selected: min(max(value, 1), 99)) }
    }

    private var ingredientsCard: some View {
        VStack(alignment: .leading, spacing: 0) {
            if recipe.ingredientLines.isEmpty {
                Text("Sin ingredientes").foregroundStyle(.secondary).padding(.vertical, 12)
            }
            ForEach(Array(recipe.ingredientLines.enumerated()), id: \.offset) { index, line in
                if IngredientParser.isSection(line) {
                    Text(IngredientParser.sectionTitle(line))
                        .font(.subheadline.weight(.semibold))
                        .foregroundStyle(.secondary)
                        .textCase(.uppercase)
                        .padding(.top, index == 0 ? 12 : 18)
                        .padding(.bottom, 4)
                        .accessibilityAddTraits(.isHeader)
                } else {
                    ingredientRow(index, line: line)
                    if index < recipe.ingredientLines.count - 1, !IngredientParser.isSection(recipe.ingredientLines[index + 1]) {
                        Divider()
                    }
                }
            }
        }
        .padding(.horizontal, 14)
        .frame(maxWidth: .infinity, alignment: .leading)
        .cardBackground(radius: ProcessInfo.isMac ? 12 : 18)
    }

    private func ingredientRow(_ index: Int, line: String) -> some View {
        let display = RecipeActions.displayLine(line, factor: factor, units: units)
        let parts = IngredientSplit.split(display)
        return HStack(alignment: .firstTextBaseline, spacing: 12) {
            Text(IngredientLineText.styledRest(parts.name, font: scaledFont(.body)))
                .foregroundStyle(.primary)
                .multilineTextAlignment(.leading)
                .frame(maxWidth: .infinity, alignment: .leading)
            if let quantity = parts.quantity {
                Text(quantity)
                    .font(scaledFont(.subheadline, weight: IngredientFormatStore.shared.format.boldQuantity ? .semibold : .regular))
                    .foregroundStyle(.primary)
                    .multilineTextAlignment(.trailing)
            }
        }
        .padding(.vertical, ProcessInfo.isMac ? 7 : 12)
        .contentShape(Rectangle())
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(display)
        .neutralContextMenu {
            ControlGroup {
                Button {
                    ShoppingService.addLines([recipe.ingredientLines[index]], factor: factor, recipe: ShoppingService.ref(recipe), to: context)
                    flash(String(localized: "Añadido a la compra"))
                } label: { Label("A la compra", systemImage: "cart.badge.plus") }
                if let q = IngredientParser.parse(recipe.ingredientLines[index]).quantity, q > 0 {
                    Button { adjusting = index } label: { Label("Ajustar", systemImage: "slider.horizontal.3") }
                        .accessibilityLabel("Ajustar cantidades a este ingrediente")
                }
                Button {
                    UIPasteboard.general.string = display
                    flash(String(localized: "Copiado"))
                } label: { Label("Copiar", systemImage: "doc.on.doc") }
            }
            .controlGroupStyle(.compactMenu)
        }
    }

    // MARK: - Steps

    @ViewBuilder private var stepsSection: some View {
        if recipe.stepLines.isEmpty {
            Text("Esta receta no tiene pasos.").foregroundStyle(.secondary).padding(.vertical, 8)
        } else {
            VStack(alignment: .leading, spacing: ProcessInfo.isMac ? 8 : 12) {
                ForEach(Array(StepItem.items(recipe.stepLines).enumerated()), id: \.offset) { _, item in
                    if let number = item.number {
                        stepCard(number: number, text: item.text)
                    } else {
                        Text(item.text)
                            .font(.subheadline.weight(.semibold))
                            .foregroundStyle(.secondary)
                            .textCase(.uppercase)
                            .padding(.top, 8)
                            .accessibilityAddTraits(.isHeader)
                    }
                }
            }
        }
    }

    private func stepCard(number: Int, text: String) -> some View {
        HStack(alignment: .firstTextBaseline, spacing: 12) {
            Text("\(number)")
                .font(.subheadline.weight(.bold))
                .foregroundStyle(Color.onBrand)
                .frame(width: 28, height: 28)
                .background(Color.brand, in: Circle())
                .alignmentGuide(.firstTextBaseline) { $0[VerticalAlignment.center] + 6 }
            HighlightedStepText(
                text: text,
                ingredientLines: recipe.ingredientLines,
                displayLine: { RecipeActions.displayLine(recipe.ingredientLines[$0], factor: factor, units: units) },
                onDuration: { seconds in
                    // If that timer is already running, the stack expands it instead of duplicating it.
                    if TimerCenter.shared.startOrReveal(seconds: seconds, recipe: recipe, step: number) {
                        flash(String(localized: "Temporizador de \(TimerDetector.label(seconds: seconds)) en marcha"))
                    }
                },
                font: scaledFont(.body),
                wordSpacing: 4.4 * textScale
            )
            .frame(maxWidth: .infinity, alignment: .leading)
        }
        .padding(ProcessInfo.isMac ? 12 : 16)
        .frame(maxWidth: .infinity, alignment: .leading)
        .cardBackground(radius: ProcessInfo.isMac ? 12 : 18)
        .accessibilityElement(children: .contain)
        .accessibilityLabel("Paso \(number)")
    }

    // MARK: - Notes, nutrition, tags

    @ViewBuilder private var extras: some View {
        if !recipe.notes.isEmpty { notesSection }
        if !recipe.nutritionLines.isEmpty { nutritionSection }
        CookLogSection(recipeID: recipe.id)
        // folders aren't shown in the detail, only tags
        let tags = allTags.filter { recipe.tagIDs.contains($0.id) }
        if !tags.isEmpty {
            VStack(alignment: .leading, spacing: 10) {
                Text("Etiquetas")
                    .font(.title3.weight(.bold))
                FlowLayout(spacing: 8, lineSpacing: 8) {
                    ForEach(tags) { tag in
                        NavigationLink(value: RecipeFilter.tag(tag.id)) { TagChip(name: tag.name, color: tag.tagColor) }
                            .buttonStyle(.plain)
                    }
                }
            }
        }
        Color.clear.frame(height: 1).id("end")
    }

    private var notesSection: some View {
        VStack(alignment: .leading, spacing: 10) {
            Text("Notas").font(.title3.weight(.bold))
            Text(LinkText.detect(recipe.notes))
                .font(scaledFont(.body))
                .fixedSize(horizontal: false, vertical: true)
                .frame(maxWidth: .infinity, alignment: .leading)
                .padding(16)
                .background(alignment: .leading) {
                    Rectangle().fill(Color.brand.opacity(0.6)).frame(width: 3)
                }
                .background(Color.cardBackground)
                .clipShape(RoundedRectangle(cornerRadius: 18, style: .continuous))
        }
    }

    private var nutritionSection: some View {
        VStack(alignment: .leading, spacing: 10) {
            Text("Información nutricional").font(.title3.weight(.bold))
            VStack(spacing: 0) {
                ForEach(Array(recipe.nutritionLines.enumerated()), id: \.offset) { index, line in
                    // A lone ":" or "Calorías:" must not break (split omits empty pieces).
                    let parts = line.split(separator: ":", maxSplits: 1).map { $0.trimmingCharacters(in: .whitespaces) }
                    HStack {
                        Text(parts.first ?? line).foregroundStyle(parts.count > 1 ? .secondary : .primary)
                        Spacer()
                        if parts.count > 1 { Text(parts[1]).fontWeight(.semibold) }
                    }
                    .padding(.vertical, 10)
                    if index < recipe.nutritionLines.count - 1 { Divider() }
                }
            }
            .padding(.horizontal, 16)
            .padding(.vertical, 4)
            .cardBackground(radius: 18)
        }
    }

    // MARK: - Bar and menu

    @ToolbarContentBuilder private var toolbar: some ToolbarContent {
        ToolbarItemGroup(placement: .topBarTrailing) { Group {
            Menu { shareItems } label: {
                HeroDisc(systemImage: "square.and.arrow.up", onPhoto: hasPhoto && !titleVisibleInBar)
            }
            .tint(.primary)
            .accessibilityLabel("Compartir")
            Menu { recipeMenu } label: {
                HeroDisc(systemImage: "ellipsis", onPhoto: hasPhoto && !titleVisibleInBar)
            }
            .tint(.primary)
            .accessibilityLabel("Más opciones")
        }.tint(.primary) }
    }

    @ViewBuilder private var shareItems: some View {
        RecipeShareItems(recipe: recipe, factor: factor, units: units, exportPanko: { sheet = .exportPanko(recipe) }) {
            pdfExport = RecipePDFExport([recipe], container: context.container, factor: factor, units: units)
        }
    }

    @ViewBuilder private var recipeMenu: some View {
        ControlGroup {
            Button { sheet = .plan(recipe, servings: max(servings, 1)) } label: {
                Label("Al plan", systemImage: "calendar.badge.plus")
            }
            Button { sheet = .shopping([ShoppingPick(recipe: recipe, factor: factor)]) } label: {
                Label("A la compra", systemImage: "cart.badge.plus")
            }
            .disabled(recipe.ingredientLines.isEmpty)
            Button { showTimer = true } label: { Label("Temporizador", systemImage: "timer") }
        }
        .controlGroupStyle(.compactMenu)
        Section {
            Button { sheet = .edit(recipe) } label: { Label("Editar", systemImage: "pencil") }
            if historySpaceID != nil {
                Button { showRevisions = true } label: { Label("Historial", systemImage: "clock.arrow.circlepath") }
            }
            Button { sheet = .organize([recipe]) } label: { Label("Carpetas y etiquetas", systemImage: "tag") }
        }
        CutoutMenuItems(recipe: recipe, flash: flash)
        Section("Ver") {
            displayMenu
            Button { showTable = true } label: { Label("Vista tabular", systemImage: "tablecells") }
                .disabled(recipe.stepLines.isEmpty && recipe.ingredientLines.isEmpty)
            Button { showActivity = true } label: { Label("Actividad", systemImage: "chart.bar") }
            if recipe.sourceURL != nil {
                Button(action: openSource) { Label("Abrir la web", systemImage: "safari") }
            }
        }
        Section {
            Button {
                let copy = RecipeActions.duplicate(recipe, in: context)
                flash(String(localized: "Receta duplicada"))
                openRecipe(copy)
            } label: { Label("Duplicar", systemImage: "plus.square.on.square") }
            RecipeTransferMenuItems(recipes: [recipe], sheet: $sheet)
        }
        Section {
            DestructiveMenuButton("Eliminar", systemImage: "trash") { confirmDelete = true }
        }
    }

    private var historySpaceID: String? { RecipeHistoryLink.spaceID(for: recipe) }

    /// "Display": text size (A− / A+, same steps as cook mode) and keep the screen on.
    private var displayMenu: some View {
        Menu {
            ControlGroup {
                Button { textScale = Prefs.smallerText(textScale) } label: {
                    Label("A−", systemImage: "textformat.size.smaller")
                }
                .disabled(textScale <= Prefs.textSizeRange.lowerBound)
                Button { textScale = Prefs.largerText(textScale) } label: {
                    Label("A+", systemImage: "textformat.size.larger")
                }
                .disabled(textScale >= Prefs.textSizeRange.upperBound)
            }
            Button { textScale = 1 } label: {
                Label("Restablecer (\(Int((textScale * 100).rounded())) %)", systemImage: "arrow.counterclockwise")
            }
            .disabled(textScale == 1)
            Section {
                Toggle(isOn: $keepScreenOn) { Label("Mantener pantalla encendida", systemImage: "sun.max") }
            }
        } label: {
            Label("Pantalla", systemImage: "textformat.size")
        }
    }

    /// Dynamic Type size of `style` times the page's text size.
    private func scaledFont(_ style: UIFont.TextStyle, weight: Font.Weight = .regular) -> Font {
        .system(size: UIFont.preferredFont(forTextStyle: style).pointSize * textScale, weight: weight)
    }

    private func updateIdleTimer() {
        guard !showCook else { return }
        UIApplication.shared.isIdleTimerDisabled = keepScreenOn
    }

    private func flash(_ text: String) {
        withAnimation(.snappy) { toast = text }
        Task {
            try? await Task.sleep(for: .seconds(1.8))
            withAnimation(.snappy) { if toast == text { toast = nil } }
        }
    }
}

/// Runs `body` with system animations (e.g. full-screen cover presentation) disabled.
/// Recipe pages on screen (a pushed recipe appears before the previous one disappears).
@MainActor
private enum RecipePageAwake {
    static var open = 0
}

private func withoutAnimation(_ body: () -> Void) {
    var t = Transaction()
    t.disablesAnimations = true
    withTransaction(t, body)
}

/// Mutable holder SwiftUI doesn't observe: writing to it never invalidates the view.
private final class FrameBox {
    var value: CGRect = .zero
}

private struct PhotoIndex: Identifiable {
    let value: Int
    var id: Int { value }
}

/// Bar button over the photo: on iOS 26 the bar already provides the glass; before, a material disc
/// (over the photo) or the usual tinted disc.
struct HeroDisc: View {
    let systemImage: String
    var onPhoto: Bool
    var highlighted = false

    var body: some View {
        if #available(iOS 26, *) {
            Image(systemName: systemImage)
                .foregroundStyle(highlighted ? AnyShapeStyle(.tint) : AnyShapeStyle(.primary))
        } else if onPhoto {
            Image(systemName: systemImage)
                .font(.system(size: 15, weight: .semibold))
                .foregroundStyle(highlighted ? AnyShapeStyle(.tint) : AnyShapeStyle(.primary))
                .frame(width: 32, height: 32)
                .background(.ultraThinMaterial, in: Circle())
                .contentShape(Circle())
        } else {
            NavDisc(systemImage: systemImage)
        }
    }
}


/// Dismiss the recipe page by pulling down from the very top (iOS 18+): on release with enough stretch, it goes back.
private struct PullDownToDismiss: ViewModifier {
    let onDismiss: () -> Void
    /// Only whether the pull is past the threshold: a Bool changes twice per pull, so the modifier doesn't
    /// re-render on every scroll frame.
    @State private var pastThreshold = false
    @State private var fired = false
    private let threshold: CGFloat = 110

    func body(content: Content) -> some View {
        if #available(iOS 18, *) {
            content
                .onScrollGeometryChange(for: Bool.self) { geo in
                    -(geo.contentOffset.y + geo.contentInsets.top) > threshold
                } action: { _, value in pastThreshold = value }
                .onScrollPhaseChange { old, new in
                    if old == .interacting, new != .interacting, pastThreshold, !fired {
                        fired = true
                        onDismiss()
                    }
                }
                .sensoryFeedback(.impact(weight: .light), trigger: pastThreshold)
        } else {
            content
        }
    }
}
