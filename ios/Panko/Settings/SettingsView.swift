import SwiftUI
import SwiftData
import UniformTypeIdentifiers
import PankoKit

enum SettingsPage: String, Hashable, CaseIterable {
    case account, general, notifications, sync, language, accent, appIcon, data, feeds, about, cards
}

/// Settings in the style of the iOS Settings app: rows with colored icons and subpages.
struct SettingsView: View {
    var showsDone = false
    @Environment(\.dismiss) private var dismiss
    @Bindable private var sync = SyncEngine.shared
    @Bindable private var account = AccountStore.shared
    @AppStorage(AppAccent.storageKey) private var accent: AppAccent = .fallback
    @AppStorage(AppIconChoice.storageKey) private var iconChoice = AppIconChoice.auto
    @Query(filter: #Predicate<Feed> { !$0.trashed && !$0.offSpace }) private var feeds: [Feed]
    @State private var path: [SettingsPage] = {
        if LaunchArgs.has("-showAccent") { return [.accent] }
        return LaunchArgs.value("-openSettingsPage").flatMap(SettingsPage.init(rawValue:)).map { [$0] } ?? []
    }()

    var body: some View {
        NavigationStack(path: $path) {
            List {
                Section {
                    row(.account, "Cuenta", "person.crop.circle.fill", .indigo,
                        value: account.isSignedIn ? account.activeSpace?.displayName : String(localized: "Sin cuenta"))
                }
                Section {
                    row(.general, "General", "gearshape.fill", .gray)
                    row(.notifications, "Notificaciones", "bell.badge.fill", .red)
                    row(.sync, "Sincronización", "arrow.triangle.2.circlepath", .blue, value: syncSummary)
                    // The app language is the system's per-app setting (docs/I18N.md §2): the page lists the
                    // languages and opens that setting.
                    row(.language, "Idioma", "globe", .teal, value: Lexicons.languageName(PankoLanguage.uiLanguage))
                    row(.accent, "Color de la app", "paintpalette.fill", accent.color, value: accent.title)
                    row(.cards, "Tarjetas de recetas", "rectangle.grid.2x2.fill", .orange)
                    // Alternate app icons don't exist on Mac.
                    if !ProcessInfo.isMac {
                        row(.appIcon, "Icono de la app", "app.fill", .pink,
                            value: AppAccent(rawValue: iconChoice)?.title ?? String(localized: "Automático", comment: "icono a juego con el color"))
                    }
                }
                Section {
                    row(.data, "Importar / Exportar", "arrow.up.arrow.down", .orange)
                    row(.feeds, "Feeds de Descubrir", "safari.fill", .purple, value: feeds.isEmpty ? nil : "\(feeds.count)")
                }
                Section {
                    row(.about, "Acerca de Panko", "info.circle.fill", .green)
                }
                Section {
                    ResetSettingsButton()
                }
            }
            .navigationTitle("Ajustes")
            .navigationDestination(for: SettingsPage.self) { page in
                switch page {
                case .account: AccountSettingsView()
                case .general: GeneralSettingsView()
                case .notifications: NotificationSettingsView()
                case .sync: SyncSettingsView()
                case .language: LanguageSettingsView()
                case .accent: AccentPickerView()
                case .appIcon: AppIconPickerView()
                case .data: DataSettingsView()
                case .feeds: FeedsList().navigationTitle("Feeds de Descubrir").navigationBarTitleDisplayMode(.inline)
                case .about: AboutView()
                case .cards: CardDesignerView()
                }
            }
            .toolbar {
                if showsDone {
                    ToolbarItem(placement: .confirmationAction) { Button("OK") { dismiss() }.fontWeight(.semibold) }
                }
            }
        }
    }

    private var syncSummary: String {
        if account.isSignedIn { return SyncStatusText.short(sync.status, last: sync.lastSyncAt) }
        return String(localized: "Desactivada", comment: "sincronización desactivada")
    }

    private func row(_ page: SettingsPage, _ title: LocalizedStringKey, _ symbol: String, _ color: Color, value: String? = nil) -> some View {
        NavigationLink(value: page) {
            HStack {
                Label { Text(title) } icon: { SettingsIcon(systemImage: symbol, color: color) }
                Spacer()
                if let value { Text(value).foregroundStyle(.secondary) }
            }
        }
    }
}

/// Settings → General.
struct GeneralSettingsView: View {
    @AppStorage(Prefs.appTheme) private var theme: AppTheme = .system
    @AppStorage(Prefs.weekStart) private var weekStart = 2
    @AppStorage(Prefs.planDayTap) private var dayTap: PlanDayTap = .recipes
    @Query(PlanSections.descriptor) private var mealSectionRecords: [MealSection]
    @AppStorage(Prefs.showUnsorted) private var showUnsorted = true
    @AppStorage(Prefs.autoHideChecked) private var autoHide = false
    @AppStorage(Prefs.hideCheckedDelay) private var hideDelay: HideCheckedDelay = .instant
    @AppStorage(Prefs.clipboardDetection) private var clipboard = true
    @AppStorage(Prefs.detectFeedsOnImport) private var detectFeeds = true
    @AppStorage(Prefs.keepScreenOn) private var keepScreenOn = true
    @AppStorage(Prefs.cookDarkBackground) private var cookDark = false
    @AppStorage(Prefs.handsFreeMode) private var handsFreeRaw = HandsFreeMode.off.rawValue
    @AppStorage(Prefs.handsFreeSensitivity) private var sensitivity = 1.2
    @AppStorage(Prefs.cookTextSize) private var cookTextSize = 1.0
    @AppStorage(Prefs.units) private var units: UnitSystem = .original
    @AppStorage(Prefs.smartHighlights) private var smartHighlights = true
    @AppStorage(Prefs.showMetricEquivalent) private var metricEquivalent = true
    @AppStorage(Prefs.quantityStyle) private var quantityStyle: QuantityStyle = .fractions
    @AppStorage(Prefs.boldQuantity) private var boldQuantity = true
    @AppStorage(Prefs.showIngredientNotes) private var showNotes = true
    @AppStorage(Prefs.hiddenTabs) private var hiddenTabs = ""
    @State private var remindersSummary = RemindersSettingsView.summary

    var body: some View {
        Form {
            Section("Apariencia") {
                Picker("Tema", selection: $theme) {
                    ForEach(AppTheme.allCases) { Text($0.title).tag($0) }
                }
                // The Mac sidebar always lists every section: tab order and visibility don't apply.
                if !ProcessInfo.isMac {
                    NavigationLink {
                        TabsSettingsView()
                    } label: {
                        LabeledContent("Pestañas", value: tabsSummary)
                    }
                }
            }
            Section {
                Toggle("Mostrar «Sin carpeta»", isOn: $showUnsorted)
                Picker("Unidades por defecto", selection: $units) {
                    ForEach(UnitSystem.allCases) { Text($0.title).tag($0) }
                }
                Toggle(isOn: $metricEquivalent) {
                    Text("Mostrar equivalencia métrica")
                    Text("En «Original», añade en gris los gramos o mililitros de tazas, onzas y libras.")
                }
                Toggle(isOn: $smartHighlights) {
                    Text("Resaltado inteligente")
                    Text("Ingredientes, tiempos y temperaturas destacados en los pasos.")
                }
            } header: {
                Text("Recetas")
            }
            Section {
                Picker("Cantidades", selection: $quantityStyle) {
                    ForEach(QuantityStyle.allCases) { Text($0.title).tag($0) }
                }
                Toggle("Cantidad en negrita", isOn: $boldQuantity)
                Toggle("Notas entre paréntesis", isOn: $showNotes)
                IngredientFormatPreview()
            } header: {
                Text("Formato de ingredientes")
            }
            Section("Plan") {
                Picker("Empezar semana en", selection: $weekStart) {
                    ForEach(WeekStart.allCases) { Text($0.title).tag($0.rawValue) }
                }
                Picker("Al tocar un día", selection: $dayTap) {
                    ForEach(PlanDayTap.allCases) { Text($0.title).tag($0) }
                }
                NavigationLink {
                    PlanSectionsSettingsView()
                } label: {
                    LabeledContent("Secciones del plan", value: mealsSummary)
                }
            }
            Section {
                Toggle(isOn: $keepScreenOn) {
                    Text("Mantener pantalla encendida")
                    Text("La pantalla no se apaga mientras cocinas.")
                }
                Toggle(isOn: $cookDark) {
                    Text("Fondo oscuro al cocinar")
                    Text("Usa siempre la apariencia oscura en el modo cocina, aunque el sistema esté en modo claro.")
                }
                // Hands-free needs the camera, which the Mac build has no entitlement for.
                if !ProcessInfo.isMac {
                    Picker("Manos libres", selection: $handsFreeRaw) {
                        ForEach(HandsFreeMode.allCases) { Text($0.title).tag($0.rawValue) }
                    }
                }
                if !ProcessInfo.isMac, handsFreeRaw == HandsFreeMode.face.rawValue {
                    VStack(alignment: .leading, spacing: 6) {
                        Text("Sensibilidad del control facial")
                        Slider(value: $sensitivity, in: 0.6...2.2) {
                            Text("Sensibilidad")
                        } minimumValueLabel: {
                            Text("Marcado").font(.caption)
                        } maximumValueLabel: {
                            Text("Sutil").font(.caption)
                        }
                    }
                    .padding(.vertical, 2)
                }
                Stepper(value: $cookTextSize, in: 0.7...1.8, step: 0.1) {
                    LabeledContent("Tamaño del texto", value: "\(Int((cookTextSize * 100).rounded())) %")
                }
            } header: {
                Text("Modo cocina")
            }
            Section {
                Picker("Ocultar comprados", selection: hideBinding) {
                    ForEach(HideCheckedDelay.allCases) { Text($0.title).tag($0) }
                }
                NavigationLink {
                    RemindersSettingsView()
                } label: {
                    LabeledContent("Recordatorios", value: remindersSummary)
                }
                .onAppear { remindersSummary = RemindersSettingsView.summary }
            } header: {
                Text("Lista de la compra")
            }
            Section {
                Toggle(isOn: $clipboard) {
                    Text("Detección de recetas")
                    Text("Detecta enlaces web en el portapapeles.")
                }
                Toggle(isOn: $detectFeeds) {
                    Text("Detectar feeds al importar")
                    Text("Tras importar desde un enlace, ofrece seguir la web en Descubrir si tiene feed RSS.")
                }
            } header: {
                Text("Importación")
            }
        }
        .navigationTitle("General")
        .navigationBarTitleDisplayMode(.inline)
    }

    /// "Hide purchased" combines the usual toggle (`autoHideChecked`) with the delay.
    private var hideBinding: Binding<HideCheckedDelay> {
        Binding(get: { autoHide ? (hideDelay == .delayed ? .delayed : .instant) : .never },
                set: { value in
                    autoHide = value != .never
                    if value != .never { hideDelay = value }
                })
    }

    private var tabsSummary: String {
        let hidden = AppSection.hiddenTabs(hiddenTabs).count
        return hidden == 0 ? String(localized: "Todas", comment: "todas visibles (pestañas o secciones del plan)") : String(localized: "\(hidden) ocultas", comment: "pestañas ocultas")
    }

    private var mealsSummary: String { PlanSections.resolve(mealSectionRecords).count.formatted() }
}

/// Preview of the ingredient format with a sample line.
private struct IngredientFormatPreview: View {
    var body: some View {
        VStack(alignment: .leading, spacing: 4) {
            ForEach(["1 1/2 tazas de harina (tamizada)", "2 cdas aceite de oliva (virgen extra)"], id: \.self) { line in
                IngredientLineText(line: RecipeActions.displayLine(line, factor: 1, units: .original))
            }
        }
        .padding(.vertical, 4)
        .accessibilityElement(children: .combine)
        .accessibilityLabel("Vista previa")
    }
}

/// Settings → General → Tabs: drag to reorder and hide with the toggle.
struct TabsSettingsView: View {
    @AppStorage(Prefs.tabOrder) private var tabOrder = ""
    @AppStorage(Prefs.hiddenTabs) private var hiddenTabs = ""

    var body: some View {
        let order = AppSection.orderedTabs(tabOrder)
        let hidden = AppSection.hiddenTabs(hiddenTabs)
        List {
            Section {
                ForEach(order, id: \.self) { tab in
                    HStack(spacing: 12) {
                        SettingsIcon(systemImage: tab.systemImage, color: tab.tileColor)
                        if tab.canHideTab {
                            Toggle(tab.title, isOn: Binding(get: { !hidden.contains(tab) }, set: { setVisible(tab, $0) }))
                        } else {
                            Text(tab.title)
                            Spacer()
                            Text("Siempre visible").font(.subheadline).foregroundStyle(.secondary)
                        }
                    }
                }
                .onMove { from, to in
                    var list = order
                    list.move(fromOffsets: from, toOffset: to)
                    tabOrder = list.map(\.rawValue).joined(separator: ",")
                }
            }
            Section {
                Button("Restablecer") {
                    tabOrder = ""
                    hiddenTabs = ""
                }
                .disabled(tabOrder.isEmpty && hiddenTabs.isEmpty)
            }
        }
        .environment(\.editMode, .constant(.active))
        .navigationTitle("Pestañas")
        .navigationBarTitleDisplayMode(.inline)
    }

    private func setVisible(_ tab: AppSection, _ visible: Bool) {
        var set = AppSection.hiddenTabs(hiddenTabs)
        if visible { set.remove(tab) } else { set.insert(tab) }
        hiddenTabs = AppSection.allTabs.filter(set.contains).map(\.rawValue).joined(separator: ",")
    }
}

/// Settings → General → Plan sections (docs/ARCHITECTURE.md §4.5): the space's meal sections, shared by everyone in
/// the recipe book. Tap to rename, drag to reorder, delete (with confirmation; its entries move to no section), and
/// "Add section" at the end.
struct PlanSectionsSettingsView: View {
    @Environment(\.modelContext) private var context
    @Query(PlanSections.descriptor) private var records: [MealSection]
    @State private var renaming: PlanSection?
    @State private var deleting: PlanSection?
    @State private var adding = false
    @State private var name = ""

    var body: some View {
        let sections = PlanSections.resolve(records)
        List {
            Section {
                ForEach(sections) { section in
                    Button {
                        name = section.name
                        renaming = section
                    } label: {
                        Label(section.name, systemImage: section.symbol).foregroundStyle(.primary)
                    }
                    .accessibilityHint(Text("Renombrar sección"))
                }
                .onMove { from, to in
                    var list = sections
                    list.move(fromOffsets: from, toOffset: to)
                    PlanSections.saveOrder(list, in: context)
                }
                .onDelete { offsets in
                    deleting = offsets.first.map { sections[$0] }
                }
            } footer: {
                Text("Son las mismas para todos los que comparten el recetario. Arrástralas para cambiar el orden.")
            }
            Section {
                Button {
                    name = ""
                    adding = true
                } label: {
                    Label("Añadir sección al plan", systemImage: "plus")
                }
            }
        }
        .environment(\.editMode, .constant(.active))
        .navigationTitle("Secciones del plan")
        .navigationBarTitleDisplayMode(.inline)
        .alert("Renombrar sección", isPresented: Binding(get: { renaming != nil }, set: { if !$0 { renaming = nil } })) {
            TextField("Nombre", text: $name)
            Button("Cancelar", role: .cancel) {}
            Button("Guardar") {
                if let section = renaming { PlanSections.rename(section, to: name, in: context) }
            }
        }
        .alert("Nueva sección", isPresented: $adding) {
            TextField("Nombre", text: $name)
            Button("Cancelar", role: .cancel) {}
            Button("Añadir") { PlanSections.add(name, in: context) }
        }
        .confirmationDialog("¿Borrar «\(deleting?.name ?? "")»?",
                            isPresented: Binding(get: { deleting != nil }, set: { if !$0 { deleting = nil } }),
                            titleVisibility: .visible) {
            Button("Borrar sección", role: .destructive) {
                if let section = deleting { PlanSections.delete(section, in: context) }
                deleting = nil
            }
        } message: {
            Text("Se borra para todos los que comparten el recetario. Lo planificado en ella pasa a «Sin sección».")
        }
    }
}

/// Settings → Sync: the account's sync status.
struct SyncSettingsView: View {
    @Bindable private var sync = SyncEngine.shared
    @Bindable private var account = AccountStore.shared
    @Bindable private var realtime = RealtimeClient.shared

    var body: some View {
        Form {
            if account.isSignedIn {
                Section {
                    LabeledContent("Estado") {
                        HStack(spacing: 6) {
                            Circle().fill(statusColor).frame(width: 8, height: 8)
                            Text(SyncStatusText.short(sync.status, last: sync.lastSyncAt))
                        }
                    }
                    LabeledContent("Tiempo real", value: realtime.connected ? String(localized: "Conectado") : String(localized: "Desconectado"))
                    if let last = sync.lastSyncAt {
                        LabeledContent("Última sincronización") {
                            TimelineView(.periodic(from: .now, by: 30)) { _ in
                                Text(last.formatted(.relative(presentation: .named)))
                            }
                        }
                    }
                    if sync.pendingCount > 0 { LabeledContent("Cambios pendientes", value: "\(sync.pendingCount)") }
                    Button {
                        Task { await sync.syncAll() }
                    } label: {
                        HStack {
                            Text("Sincronizar ahora")
                            Spacer()
                            if sync.status == .syncing { ProgressView() }
                        }
                    }
                    .disabled(sync.status == .syncing)
                } footer: {
                    if case .failed(let error) = sync.status { Text("Error: \(error)").foregroundStyle(.red) }
                }
                if !sync.issues.isEmpty {
                    Section("Problemas") {
                        ForEach(sync.issues, id: \.self) { Text($0).font(.footnote) }
                    }
                }
            } else {
                Section {
                    NavigationLink("Iniciar sesión o crear cuenta") { AccountSettingsView() }
                }
            }
        }
        .navigationTitle("Sincronización")
        .navigationBarTitleDisplayMode(.inline)
    }

    private var statusColor: Color {
        switch sync.status {
        case .offline: .gray
        case .syncing: .orange
        case .failed: .red
        case .idle: .green
        }
    }
}

/// Settings → Import / Export (full `.panko` backup).
struct DataSettingsView: View {
    @Environment(\.modelContext) private var context
    @State private var exportDocument: PankoFile?
    @State private var showImporter = false
    @State private var message: String?

    var body: some View {
        Form {
            Section {
                Button {
                    do {
                        exportDocument = PankoFile(data: try BackupService.export(context: context))
                    } catch {
                        message = error.localizedDescription
                    }
                } label: { Label("Exportar copia (.panko)", systemImage: "square.and.arrow.up") }
                Button { showImporter = true } label: { Label("Importar copia (.panko)", systemImage: "square.and.arrow.down") }
            } footer: {
                Text("Toda tu biblioteca con sus fotos en un fichero .panko, que puedes abrir en la web o en las apps.")
            }
            Section {
                InstagramSessionRow()
            } header: {
                Text("Vídeos")
            } footer: {
                Text("Instagram pide sesión para importar reels.")
            }
            Section {
                AppArchiveImportRow()
            } header: {
                Text("Desde otra app")
            } footer: {
                Text("Paprika, Mela, Recipe Keeper, Mealie, Crouton o un fichero schema.org.")
            }
        }
        .navigationTitle("Importar / Exportar")
        .navigationBarTitleDisplayMode(.inline)
        .pankoFileExporter(document: $exportDocument, defaultFilename: PankoArchive.defaultName()) { error in
            message = error.localizedDescription
        }
        .pankoFileImporter(isPresented: $showImporter, allowedContentTypes: PankoFile.importableContentTypes) { result in
            do {
                let url = try result.get()
                let access = url.startAccessingSecurityScopedResource()
                defer { if access { url.stopAccessingSecurityScopedResource() } }
                let count = try BackupService.importData(try Data(contentsOf: url), into: context)
                message = String(localized: "Importadas \(count) recetas.")
            } catch {
                message = error.localizedDescription
            }
        }
        .alert(message ?? "", isPresented: Binding(get: { message != nil }, set: { if !$0 { message = nil } })) {
            Button("OK", role: .cancel) {}
        }
    }
}

/// Settings → About.
struct AboutView: View {
    @Query(filter: #Predicate<Recipe> { !$0.trashed && !$0.offSpace }) private var recipes: [Recipe]
    @Query(filter: #Predicate<RecipeCollection> { !$0.trashed && !$0.offSpace }) private var collections: [RecipeCollection]
    @Query(filter: #Predicate<MealPlanEntry> { !$0.trashed && !$0.offSpace }) private var plan: [MealPlanEntry]

    private var version: String {
        let info = Bundle.main.infoDictionary
        let v = info?["CFBundleShortVersionString"] as? String ?? "—"
        let b = info?["CFBundleVersion"] as? String ?? ""
        return b.isEmpty ? v : "\(v) (\(b))"
    }

    var body: some View {
        Form {
            Section {
                VStack(spacing: 10) {
                    Image(systemName: "frying.pan.fill")
                        .font(.system(size: 40))
                        .foregroundStyle(Color.onBrand)
                        .frame(width: 84, height: 84)
                        .background(Color.brand.gradient, in: RoundedRectangle(cornerRadius: 20, style: .continuous))
                    Text("Panko").font(.title2.weight(.bold))
                    Text("Tu recetario privado: recetas, plan de comidas y lista de la compra, sincronizados con tu propio servidor.")
                        .font(.subheadline)
                        .foregroundStyle(.secondary)
                        .multilineTextAlignment(.center)
                }
                .frame(maxWidth: .infinity)
                .padding(.vertical, 8)
            }
            Section {
                LabeledContent("Versión", value: version)
                LabeledContent("Recetas", value: "\(recipes.count)")
                LabeledContent("Carpetas", value: "\(collections.count)")
                LabeledContent("Entradas del plan", value: "\(plan.count)")
            }
        }
        .navigationTitle("Acerca de")
        .navigationBarTitleDisplayMode(.inline)
    }
}

extension UTType {
    /// `.panko` file (library archive or single recipe), declared in Info.plist.
    static let pankoArchive = UTType(exportedAs: "app.panko.archive")
}

/// `.panko` file for `fileExporter`/`fileImporter`.
struct PankoFile: FileDocument {
    static var readableContentTypes: [UTType] { [.pankoArchive] }
    /// What the import pickers accept: `.panko` plus legacy exports (plain JSON documents).
    static var importableContentTypes: [UTType] { [.pankoArchive, .json] }
    var data: Data
    init(data: Data) { self.data = data }
    init(configuration: ReadConfiguration) throws { data = configuration.file.regularFileContents ?? Data() }
    func fileWrapper(configuration: WriteConfiguration) throws -> FileWrapper { FileWrapper(regularFileWithContents: data) }
}

/// iOS-style settings icon (colored rounded square with a white glyph).
struct SettingsIcon: View {
    let systemImage: String
    let color: Color

    var body: some View {
        Image(systemName: systemImage)
            .font(.system(size: 14, weight: .semibold))
            .foregroundStyle(.white)
            .frame(width: 29, height: 29)
            .background(color, in: RoundedRectangle(cornerRadius: 7, style: .continuous))
    }
}

/// Settings → App color: grid of discs with a selection mark.
struct AccentPickerView: View {
    @AppStorage(AppAccent.storageKey) private var accent: AppAccent = .fallback

    private let columns = [GridItem(.adaptive(minimum: 84, maximum: 120), spacing: 16)]

    var body: some View {
        ScrollView {
            LazyVGrid(columns: columns, spacing: 22) {
                ForEach(AppAccent.allCases) { option in
                    Button {
                        withAnimation(.snappy) { accent = option }
                    } label: {
                        VStack(spacing: 8) {
                            ZStack {
                                Circle().fill(option.color.gradient)
                                    .frame(width: 58, height: 58)
                                if option == accent {
                                    Circle().strokeBorder(option.ink, lineWidth: 3)
                                        .frame(width: 70, height: 70)
                                    Image(systemName: "checkmark")
                                        .font(.title3.weight(.bold))
                                        .foregroundStyle(option.onAccent)
                                }
                            }
                            .frame(width: 72, height: 72)
                            Text(option.title)
                                .font(.subheadline.weight(option == accent ? .semibold : .regular))
                                .foregroundStyle(option == accent ? .primary : .secondary)
                                .lineLimit(1)
                                .minimumScaleFactor(0.8)
                        }
                    }
                    .buttonStyle(.plain)
                    .accessibilityLabel(option.title)
                    .accessibilityAddTraits(option == accent ? .isSelected : [])
                }
            }
            .padding(20)

            VStack(alignment: .leading, spacing: 12) {
                Text("Vista previa").font(.headline)
                // The same button as "Cook" on the recipe page (RecipeDetailView.actionRow).
                Button {} label: {
                    Label("Cocinar", systemImage: "play.fill")
                        .font(.headline)
                        .frame(maxWidth: .infinity, minHeight: 36)
                }
                .nativeProminentButton()
                .buttonBorderShape(.capsule)
                .controlSize(.large)
                .allowsHitTesting(false)
                .accessibilityHidden(true)
                Text("2 cdas").fontWeight(.semibold).foregroundStyle(.tint) + Text(" de aceite de oliva")
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            .padding(20)
            .cardBackground()
            .padding(.horizontal, 20)

            Spacer(minLength: 20)
        }
        .tint(accent.ink)
        .navigationTitle("Color de la app")
        .navigationBarTitleDisplayMode(.inline)
    }
}

/// Settings → App icon: matching the color (default) or a fixed one of your choice.
struct AppIconPickerView: View {
    @AppStorage(AppAccent.storageKey) private var accent: AppAccent = .fallback
    @AppStorage(AppIconChoice.storageKey) private var choice = AppIconChoice.auto

    private let columns = [GridItem(.adaptive(minimum: 84, maximum: 120), spacing: 16)]

    private var matching: Binding<Bool> {
        Binding(
            get: { AppAccent(rawValue: choice) == nil },
            set: { on in
                // Turning it off pins the current icon: nothing changes until you choose another.
                withAnimation(.snappy) { choice = on ? AppIconChoice.auto : accent.rawValue }
                AppIconSync.apply(AppIconChoice.effective)
            }
        )
    }

    private var selected: AppAccent { AppAccent(rawValue: choice) ?? accent }

    var body: some View {
        List {
            Section {
                Toggle("Igual que el color de la app", isOn: matching)
            }
            Section {
                LazyVGrid(columns: columns, spacing: 22) {
                    ForEach(AppAccent.allCases) { option in
                        Button {
                            withAnimation(.snappy) { choice = option.rawValue }
                            AppIconSync.apply(option)
                        } label: {
                            VStack(spacing: 8) {
                                Image(option.iconPreviewName)
                                    .resizable()
                                    .frame(width: 60, height: 60)
                                    .clipShape(RoundedRectangle(cornerRadius: 14, style: .continuous))
                                    .overlay {
                                        RoundedRectangle(cornerRadius: 14, style: .continuous)
                                            .strokeBorder(Color.primary.opacity(0.12), lineWidth: 0.5)
                                    }
                                    .padding(5)
                                    .overlay {
                                        if option == selected {
                                            RoundedRectangle(cornerRadius: 18, style: .continuous)
                                                .strokeBorder(Color.accentColor, lineWidth: 3)
                                        }
                                    }
                                    .frame(width: 72, height: 72)
                                Text(option.title)
                                    .font(.subheadline.weight(option == selected ? .semibold : .regular))
                                    .foregroundStyle(option == selected ? .primary : .secondary)
                                    .lineLimit(1)
                                    .minimumScaleFactor(0.8)
                            }
                        }
                        .buttonStyle(.plain)
                        .accessibilityLabel(option.title)
                        .accessibilityAddTraits(option == selected ? .isSelected : [])
                    }
                }
                .padding(.vertical, 8)
            } header: {
                Text("Iconos")
            }
        }
        .navigationTitle("Icono de la app")
        .navigationBarTitleDisplayMode(.inline)
    }
}
