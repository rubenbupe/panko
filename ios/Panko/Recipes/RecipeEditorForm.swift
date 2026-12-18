import SwiftUI
import SwiftData
import PhotosUI
import PankoKit

/// Editable ingredient or step row. Sections store the title without the colon.
struct EditorLine: Identifiable, Equatable {
    var id = UUID()
    var text: String
    var isSection = false

    static func rows(_ text: String) -> [EditorLine] {
        Recipe.lines(text).map { line in
            IngredientParser.isSection(line)
                ? EditorLine(text: IngredientParser.sectionTitle(line), isSection: true)
                : EditorLine(text: line)
        }
    }

    static func text(_ rows: [EditorLine]) -> String {
        rows.compactMap { row in
            let t = row.text.replacingOccurrences(of: "\n", with: " ").trimmingCharacters(in: .whitespaces)
            guard !t.isEmpty else { return nil }
            return row.isSection ? (t.hasSuffix(":") ? t : t + ":") : t
        }
        .joined(separator: "\n")
    }
}

/// Recipe editor ("Add recipe" / "Edit recipe"): grouped form with
/// rows per ingredient and step (delete, reorder, add, sections, bulk edit, scan),
/// photos (main + additional), durations with a keypad, folders and tags.
struct RecipeEditorView: View {
    let recipe: Recipe?
    var onCreate: ((Recipe) -> Void)?

    @Environment(\.modelContext) private var context
    @Environment(\.dismiss) private var dismiss
    @Query(filter: #Predicate<RecipeCollection> { !$0.trashed && !$0.offSpace }, sort: \RecipeCollection.name)
    private var collections: [RecipeCollection]
    @Query(filter: #Predicate<Tag> { !$0.trashed && !$0.offSpace }, sort: \Tag.name) private var tags: [Tag]

    @State private var draft: RecipeDraft
    @State private var ingredients: [EditorLine]
    @State private var steps: [EditorLine]
    /// Photos as `PhotoStore` hashes; the first is the main one.
    @State private var photos: [String]
    @State private var initialSignature = ""
    @State private var servingsText: String

    @State private var pickerItems: [PhotosPickerItem] = []
    @State private var showCamera = false
    @State private var durationField: DurationField?
    @State private var bulkEdit: BulkTarget?
    @State private var scanTarget: BulkTarget?
    @State private var confirmDiscard = false
    @State private var duplicateOf: Recipe?
    @State private var saving = false
    /// Unsaved changes from an earlier session (`EditorDraftStore`), offered when the editor opens.
    @State private var storedDraft: EditorDraft?
    @State private var autosave: Task<Void, Never>?
    /// This editor has written its draft (so going back to no changes clears it).
    @State private var wroteDraft = false
    /// Opened empty or as the recipe itself (not prefilled by an import): only then a stored draft is offered.
    private let offersStoredDraft: Bool
    @Environment(\.scenePhase) private var scenePhase
    @FocusState private var focus: Field?

    enum Field: Hashable { case title, line(UUID) }
    enum DurationField: String, Identifiable { case prep, cook; var id: String { rawValue } }
    enum BulkTarget: String, Identifiable { case ingredients, steps; var id: String { rawValue } }

    init(recipe: Recipe?, draft: RecipeDraft? = nil, onCreate: ((Recipe) -> Void)? = nil) {
        self.recipe = recipe
        self.onCreate = onCreate
        let d = draft ?? recipe.map(RecipeDraft.init) ?? RecipeDraft()
        offersStoredDraft = recipe != nil || (d.title.isEmpty && d.ingredientsText.isEmpty && d.stepsText.isEmpty && d.sourceURL.isEmpty)
        _draft = State(initialValue: d)
        _ingredients = State(initialValue: EditorLine.rows(d.ingredientsText))
        _steps = State(initialValue: EditorLine.rows(d.stepsText))
        var hashes: [String] = []
        if let data = d.imageData { hashes.append(PhotoStore.save(data)) } else if let hash = d.imageHash { hashes.append(hash) }
        hashes += d.extraImageHashes.filter { !hashes.contains($0) }
        _photos = State(initialValue: hashes)
        _servingsText = State(initialValue: d.servings > 0 ? "\(d.servings)" : "")
    }

    private var isNew: Bool { recipe == nil }
    private var canSave: Bool { !draft.title.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty && !saving }

    /// Content fingerprint to know whether there are unsaved changes.
    private var signature: String {
        [draft.title, draft.summary, servingsText, "\(draft.prepMinutes)", "\(draft.cookMinutes)",
         EditorLine.text(ingredients), EditorLine.text(steps), draft.notes, draft.nutrition, draft.sourceURL,
         photos.joined(separator: ","), draft.collectionIDs.map(\.uuidString).joined(), draft.tagIDs.map(\.uuidString).joined()]
            .joined(separator: "\u{1}")
    }

    private var hasChanges: Bool { !initialSignature.isEmpty && signature != initialSignature }

    private var draftKey: String { EditorDraftStore.key(recipe: recipe?.id) }

    private var currentDraft: EditorDraft {
        EditorDraft(title: draft.title, summary: draft.summary, sourceURL: draft.sourceURL, sourceName: draft.sourceName,
                    servingsText: servingsText, prepMinutes: draft.prepMinutes, cookMinutes: draft.cookMinutes,
                    ingredientsText: EditorLine.text(ingredients), stepsText: EditorLine.text(steps),
                    notes: draft.notes, nutrition: draft.nutrition, photos: photos,
                    collectionIDs: draft.collectionIDs, tagIDs: draft.tagIDs)
    }

    /// Writes the draft (or clears it once the changes are undone). Not while the restore prompt is open.
    private func persistDraft() {
        guard storedDraft == nil, !saving else { return }
        if hasChanges {
            EditorDraftStore.save(currentDraft, key: draftKey)
            wroteDraft = true
        } else if wroteDraft {
            EditorDraftStore.clear(draftKey)
            wroteDraft = false
        }
    }

    private func scheduleAutosave() {
        autosave?.cancel()
        autosave = Task {
            try? await Task.sleep(for: .milliseconds(800))
            guard !Task.isCancelled else { return }
            persistDraft()
        }
    }

    private func discardDraft() {
        autosave?.cancel()
        EditorDraftStore.clear(draftKey)
        wroteDraft = false
    }

    private func restore(_ stored: EditorDraft) {
        draft.title = stored.title; draft.summary = stored.summary
        draft.sourceURL = stored.sourceURL; draft.sourceName = stored.sourceName
        servingsText = stored.servingsText
        draft.servings = Int(stored.servingsText) ?? 0
        draft.prepMinutes = stored.prepMinutes; draft.cookMinutes = stored.cookMinutes
        ingredients = EditorLine.rows(stored.ingredientsText)
        steps = EditorLine.rows(stored.stepsText)
        draft.notes = stored.notes; draft.nutrition = stored.nutrition
        // Photos are kept by hash; one whose file is gone (and that the recipe doesn't have) is dropped.
        photos = stored.photos.filter { PhotoStore.has($0) || photos.contains($0) }
        draft.collectionIDs = stored.collectionIDs; draft.tagIDs = stored.tagIDs
        wroteDraft = true
    }

    var body: some View {
        NavigationStack {
            List {
                nameSection
                timesSection
                linesSection(.ingredients)
                linesSection(.steps)
                Section("Notas") {
                    TextField("Añadir nota", text: $draft.notes, axis: .vertical)
                        .lineLimit(2...12)
                }
                Section {
                    TextField("Calorías: 320 kcal\nProteínas: 12 g", text: $draft.nutrition, axis: .vertical)
                        .lineLimit(2...12)
                } header: {
                    Text("Nutrición")
                } footer: {
                    Text("Un dato por línea.")
                }
                photosSection
                organizeSection
            }
            .listStyle(.insetGrouped)
            .environment(\.editMode, .constant(.active))
            .scrollDismissesKeyboard(.interactively)
            .navigationTitle(isNew ? "Añadir receta" : "Editar receta")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Group {
                    Button("Cancelar") { if hasChanges { confirmDiscard = true } else { dismiss() } }
                }.tint(.primary) }
                ToolbarItem(placement: .confirmationAction) {
                    Button(isNew ? "Añadir" : "Actualizar") { attemptSave() }
                        .fontWeight(.semibold)
                        .disabled(!canSave)
                }
            }
            // Buttons above the keyboard: our own bubbles, detached from the keyboard and on each side
            // (the system `.keyboard` bar bunched them together stuck to the keyboard).
            .safeAreaInset(edge: .bottom, spacing: 0) {
                if focus != nil { keyboardBar }
            }
            .interactiveDismissDisabled(hasChanges)
            .confirmationDialog("¿Descartar los cambios?", isPresented: $confirmDiscard, titleVisibility: .visible) {
                Button("Descartar cambios", role: .destructive) { discardDraft(); dismiss() }
                Button("Seguir editando", role: .cancel) {}
            }
            .confirmationDialog("Ya tienes esta receta", isPresented: Binding(get: { duplicateOf != nil }, set: { if !$0 { duplicateOf = nil } }),
                                titleVisibility: .visible) {
                Button("Guardar otra copia") { save() }
                Button("Cancelar", role: .cancel) {}
            } message: {
                Text("«\(duplicateOf?.title ?? "")» se importó desde la misma web.")
            }
            .sheet(item: $durationField) { field in
                DurationPickerSheet(title: field == .prep ? "Preparación" : "Cocción", confirmTitle: "OK", confirmIcon: "checkmark",
                                 includeSeconds: false,
                                 initialSeconds: (field == .prep ? draft.prepMinutes : draft.cookMinutes) * 60) { seconds in
                    if field == .prep { draft.prepMinutes = seconds / 60 } else { draft.cookMinutes = seconds / 60 }
                }
            }
            .sheet(item: $bulkEdit) { target in
                BulkEditSheet(title: target == .ingredients ? "Ingredientes" : "Pasos",
                              text: EditorLine.text(target == .ingredients ? ingredients : steps)) { text in
                    if target == .ingredients { ingredients = EditorLine.rows(text) } else { steps = EditorLine.rows(text) }
                }
            }
            .sheet(item: $scanTarget) { target in
                ScanImportView(mode: .lines(title: target == .ingredients ? String(localized: "Escanear ingredientes") : String(localized: "Escanear pasos")) { lines in
                    let rows = lines.map { line in
                        IngredientParser.isSection(line)
                            ? EditorLine(text: IngredientParser.sectionTitle(line), isSection: true)
                            : EditorLine(text: target == .steps ? Self.stripNumbering(line) : Self.stripBullet(line))
                    }
                    if target == .ingredients { ingredients += rows } else { steps += rows }
                })
            }
            .fullScreenCover(isPresented: $showCamera) {
                CameraPicker { image in addImages([image]) }.ignoresSafeArea()
            }
            .onChange(of: pickerItems) { _, items in
                guard !items.isEmpty else { return }
                Task {
                    var images: [UIImage] = []
                    for item in items {
                        if let data = try? await item.loadTransferable(type: Data.self), let image = UIImage(data: data) {
                            images.append(image)
                        }
                    }
                    pickerItems = []
                    addImages(images)
                }
            }
            .onChange(of: signature) { _, _ in scheduleAutosave() }
            .onChange(of: scenePhase) { _, phase in
                if phase != .active { autosave?.cancel(); persistDraft() }
            }
            .alert("Cambios sin guardar", isPresented: Binding(get: { storedDraft != nil }, set: { if !$0 { storedDraft = nil } })) {
                Button("Restaurar cambios sin guardar") {
                    if let stored = storedDraft { restore(stored) }
                    storedDraft = nil
                }
                Button("Descartar", role: .destructive) {
                    storedDraft = nil
                    discardDraft()
                }
            } message: {
                if let stored = storedDraft {
                    Text("Tienes cambios de \(stored.savedAt.formatted(date: .abbreviated, time: .shortened)) que no se guardaron.")
                }
            }
            .onAppear {
                if initialSignature.isEmpty {
                    initialSignature = signature
                    if offersStoredDraft, let stored = EditorDraftStore.load(draftKey) {
                        var same = currentDraft
                        same.savedAt = stored.savedAt
                        if stored != same { storedDraft = stored } else { EditorDraftStore.clear(draftKey) }
                    }
                }
                if storedDraft == nil, isNew && draft.title.isEmpty {
                    Task { try? await Task.sleep(for: .milliseconds(450)); focus = .title }
                }
            }
        }
    }

    private var keyboardBar: some View {
        HStack {
            if case .line(let id)? = focus {
                Button { addLine(after: id) } label: {
                    Label("Siguiente", systemImage: "plus")
                        .font(.body.weight(.semibold))
                        .padding(.horizontal, 16)
                        .frame(height: 44)
                        .glassCapsule()
                        .contentShape(Capsule())
                }
                .buttonStyle(.plain)
                .foregroundStyle(.tint)
            }
            Spacer()
            Button { focus = nil } label: {
                Text("OK")
                    .font(.body.weight(.semibold))
                    .padding(.horizontal, 20)
                    .frame(height: 44)
                    .glassCapsule()
                    .contentShape(Capsule())
            }
            .buttonStyle(.plain)
            .foregroundStyle(.tint)
        }
        .padding(.horizontal, 16)
        .padding(.top, 8)
        .padding(.bottom, 12)
        .transition(.opacity)
    }

    // MARK: - Sections

    private var nameSection: some View {
        Section {
            HStack {
                Text("Nombre")
                TextField("Obligatorio", text: $draft.title, axis: .vertical)
                    .multilineTextAlignment(.trailing)
                    .foregroundStyle(.tint)
                    .fontWeight(.medium)
                    .focused($focus, equals: .title)
                    .submitLabel(.done)
            }
            HStack {
                Text("Descripción")
                TextField("Opcional", text: $draft.summary, axis: .vertical)
                    .multilineTextAlignment(.trailing)
                    .foregroundStyle(.tint)
                    .lineLimit(1...4)
            }
        }
    }

    private var timesSection: some View {
        Section {
            HStack {
                Text("Raciones")
                TextField("Opcional", text: $servingsText)
                    .keyboardType(.numberPad)
                    .multilineTextAlignment(.trailing)
                    .foregroundStyle(.tint)
                    .onChange(of: servingsText) { _, value in
                        let digits = String(value.filter(\.isNumber).prefix(3))
                        if digits != value { servingsText = digits }
                        draft.servings = Int(digits) ?? 0
                    }
            }
            durationRow("Preparación", minutes: draft.prepMinutes) { durationField = .prep }
            durationRow("Cocción", minutes: draft.cookMinutes) { durationField = .cook }
        }
    }

    private func durationRow(_ title: LocalizedStringKey, minutes: Int, action: @escaping () -> Void) -> some View {
        Button(action: action) {
            HStack {
                Text(title).foregroundStyle(.primary)
                Spacer()
                Text(minutes > 0 ? Format.minutes(minutes) : String(localized: "Opcional"))
                    .foregroundStyle(minutes > 0 ? AnyShapeStyle(.tint) : AnyShapeStyle(.tertiary))
            }
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityValue(minutes > 0 ? Format.minutes(minutes) : String(localized: "Sin indicar"))
    }

    private func binding(_ target: BulkTarget) -> Binding<[EditorLine]> {
        target == .ingredients ? $ingredients : $steps
    }

    @ViewBuilder private func linesSection(_ target: BulkTarget) -> some View {
        let rows = binding(target)
        let isSteps = target == .steps
        Section {
            ForEach(rows) { $row in
                lineRow($row, isSteps: isSteps, number: isSteps ? stepNumber(row.id) : nil)
            }
            .onDelete { rows.wrappedValue.remove(atOffsets: $0) }
            .onMove { rows.wrappedValue.move(fromOffsets: $0, toOffset: $1) }
            HStack(spacing: 10) {
                Button {
                    let row = EditorLine(text: "")
                    rows.wrappedValue.append(row)
                    focusSoon(row.id)
                } label: {
                    Label(isSteps ? "Añadir paso" : "Añadir ingrediente", systemImage: "plus.circle.fill")
                        .font(.subheadline.weight(.semibold))
                        .lineLimit(1)
                        .minimumScaleFactor(0.8)
                        .frame(maxWidth: .infinity)
                        .frame(height: 38)
                        .background(Color(.tertiarySystemFill), in: Capsule())
                        .contentShape(Capsule())
                }
                .buttonStyle(.plain)
                .foregroundStyle(.secondary)
                Button { scanTarget = target } label: {
                    Image(systemName: "text.viewfinder")
                        .font(.subheadline.weight(.semibold))
                        .frame(width: 38, height: 38)
                        .background(Color(.tertiarySystemFill), in: Circle())
                        .contentShape(Circle())
                }
                .buttonStyle(.plain)
                .foregroundStyle(.secondary)
                .accessibilityLabel(isSteps ? "Escanear pasos" : "Escanear ingredientes")
                Menu {
                    Button { bulkEdit = target } label: { Label("Edición en bloque", systemImage: "text.alignleft") }
                    Button {
                        let row = EditorLine(text: "", isSection: true)
                        rows.wrappedValue.append(row)
                        focusSoon(row.id)
                    } label: { Label("Añadir sección", systemImage: "text.badge.plus") }
                    if !rows.wrappedValue.isEmpty {
                        DestructiveMenuButton(isSteps ? "Borrar todos los pasos" : "Borrar todos los ingredientes") {
                            rows.wrappedValue.removeAll()
                        }
                    }
                } label: {
                    Image(systemName: "ellipsis")
                        .font(.subheadline.weight(.bold))
                        .frame(width: 38, height: 38)
                        .background(Color(.tertiarySystemFill), in: Circle())
                        .contentShape(Circle())
                }
                .tint(.primary)
                .foregroundStyle(.secondary)
                .tint(.secondary)
                .macIconMenu()
                .accessibilityLabel(isSteps ? "Más opciones de pasos" : "Más opciones de ingredientes")
            }
            .listRowInsets(EdgeInsets(top: 8, leading: 12, bottom: 8, trailing: 12))
        } header: {
            Text(isSteps ? "Pasos" : "Ingredientes")
        } footer: {
            if rows.wrappedValue.isEmpty {
                Text(isSteps ? "Un paso por fila." : "Un ingrediente por fila, p. ej. «200 g de harina».")
            }
        }
    }

    private func stepNumber(_ id: UUID) -> Int? {
        var n = 0
        for row in steps {
            if !row.isSection { n += 1 }
            if row.id == id { return row.isSection ? nil : n }
        }
        return nil
    }

    @ViewBuilder
    private func lineRow(_ row: Binding<EditorLine>, isSteps: Bool, number: Int?) -> some View {
        if isSteps && !row.wrappedValue.isSection {
            // Top-aligned: the number centered on the first line (the baseline of an empty vertical
            // field isn't reliable on iOS 26).
            HStack(alignment: .top, spacing: 10) {
                Text("\(number ?? 0)")
                    .font(.footnote.weight(.bold))
                    .foregroundStyle(Color.onBrand)
                    .frame(width: 22, height: 22)
                    .background(Color.brand, in: Circle())
                    .frame(height: UIFont.preferredFont(forTextStyle: .body).lineHeight)
                TextField("Describe el paso", text: row.text, axis: .vertical)
                    .focused($focus, equals: .line(row.wrappedValue.id))
                    .lineLimit(1...20)
            }
        } else {
            lineRowSingle(row, isSteps: isSteps)
        }
    }

    private func lineRowSingle(_ row: Binding<EditorLine>, isSteps: Bool) -> some View {
        HStack(alignment: .firstTextBaseline, spacing: 10) {
            if row.wrappedValue.isSection {
                Image(systemName: "text.badge.plus").foregroundStyle(.secondary).font(.footnote)
                TextField("Nombre de la sección", text: row.text)
                    .font(.headline)
                    .foregroundStyle(.tint)
                    .focused($focus, equals: .line(row.wrappedValue.id))
                    .submitLabel(.next)
                    .onSubmit { addLine(after: row.wrappedValue.id) }
            } else {
                TextField("Ingrediente", text: row.text)
                    .focused($focus, equals: .line(row.wrappedValue.id))
                    .submitLabel(.next)
                    .onSubmit { addLine(after: row.wrappedValue.id) }
                    .overlay(alignment: .leading) {
                        // Quantity and unit in accent when the row isn't being edited.
                        if focus != .line(row.wrappedValue.id), !row.wrappedValue.text.isEmpty {
                            IngredientLineText(line: row.wrappedValue.text)
                                .lineLimit(1)
                                .frame(maxWidth: .infinity, alignment: .leading)
                                .background(Color.cardBackground)
                                .allowsHitTesting(false)
                        }
                    }
            }
        }
    }

    private var photosSection: some View {
        Section {
            if !photos.isEmpty {
                ScrollView(.horizontal, showsIndicators: false) {
                    HStack(spacing: 10) {
                        ForEach(Array(photos.enumerated()), id: \.element) { index, hash in
                            photoThumb(hash, index: index)
                        }
                    }
                    .padding(.vertical, 4)
                }
                .listRowInsets(EdgeInsets(top: 8, leading: 12, bottom: 8, trailing: 12))
            }
            HStack(spacing: 10) {
                PhotosPicker(selection: $pickerItems, maxSelectionCount: 10, matching: .images) {
                    Label("Añadir foto", systemImage: "photo.badge.plus")
                        .font(.subheadline.weight(.semibold))
                        .frame(maxWidth: .infinity)
                        .frame(height: 38)
                        .background(Color(.tertiarySystemFill), in: Capsule())
                }
                .buttonStyle(.plain)
                .foregroundStyle(.secondary)
                // No camera picker on Mac.
                if !ProcessInfo.isMac {
                    Button { showCamera = true } label: {
                        Image(systemName: "camera.fill")
                            .font(.subheadline.weight(.semibold))
                            .frame(width: 38, height: 38)
                            .background(Color(.tertiarySystemFill), in: Circle())
                    }
                    .buttonStyle(.plain)
                    .foregroundStyle(.secondary)
                    .disabled(!CameraPicker.isAvailable)
                    .opacity(CameraPicker.isAvailable ? 1 : 0.4)
                    .accessibilityLabel("Hacer foto")
                }
            }
            .listRowInsets(EdgeInsets(top: 8, leading: 12, bottom: 8, trailing: 12))
        } header: {
            Text("Fotos")
        }
    }

    private func photoThumb(_ hash: String, index: Int) -> some View {
        StoredPhoto(hash: hash, maxPixel: 360)
            .frame(width: 112, height: 112)
            .clipShape(RoundedRectangle(cornerRadius: 16, style: .continuous))
            .overlay(alignment: .bottomLeading) {
                if index == 0 {
                    Text("Principal")
                        .font(.caption2.weight(.bold))
                        .foregroundStyle(Color.onBrand)
                        .padding(.horizontal, 7).padding(.vertical, 3)
                        .background(Color.brand, in: Capsule())
                        .padding(6)
                }
            }
            .overlay(alignment: .topTrailing) {
                Button { withAnimation { photos.removeAll { $0 == hash } } } label: {
                    Image(systemName: "xmark.circle.fill")
                        .font(.title3)
                        .symbolRenderingMode(.palette)
                        .foregroundStyle(.white, .black.opacity(0.55))
                }
                .buttonStyle(.plain)
                .padding(4)
                .accessibilityLabel("Eliminar foto \(index + 1)")
            }
            .contentShape(.contextMenuPreview, RoundedRectangle(cornerRadius: 16, style: .continuous))
            .neutralContextMenu {
                if index > 0 {
                    Button { movePhoto(hash, to: 0) } label: { Label("Usar como principal", systemImage: "star") }
                    Button { movePhoto(hash, to: index - 1) } label: { Label("Mover a la izquierda", systemImage: "arrow.left") }
                }
                if index < photos.count - 1 {
                    Button { movePhoto(hash, to: index + 1) } label: { Label("Mover a la derecha", systemImage: "arrow.right") }
                }
                DestructiveMenuButton("Eliminar foto") { withAnimation { photos.removeAll { $0 == hash } } }
            }
            .draggable(hash)
            .dropDestination(for: String.self) { items, _ in
                guard let dragged = items.first, dragged != hash, photos.contains(dragged) else { return false }
                movePhoto(dragged, to: index)
                return true
            }
            .accessibilityLabel(index == 0 ? "Foto principal" : "Foto \(index + 1)")
    }

    private var organizeSection: some View {
        Section {
            HStack {
                Text("Web")
                TextField("Opcional", text: $draft.sourceURL)
                    .keyboardType(.URL)
                    .textInputAutocapitalization(.never)
                    .autocorrectionDisabled()
                    .multilineTextAlignment(.trailing)
                    .foregroundStyle(.tint)
            }
            NavigationLink {
                IDPickerList(title: "Carpetas", emptyText: "No hay carpetas todavía.", options: collections.map { ($0.id, $0.name, nil) }, selection: $draft.collectionIDs)
            } label: {
                LabeledContent("Carpetas") {
                    Text(summary(draft.collectionIDs, names: collections.map { ($0.id, $0.name) }))
                        .foregroundStyle(draft.collectionIDs.isEmpty ? AnyShapeStyle(.secondary) : AnyShapeStyle(.tint))
                }
            }
            NavigationLink {
                IDPickerList(title: "Etiquetas", emptyText: "No hay etiquetas todavía.", options: tags.map { ($0.id, $0.name, $0.tagColor) }, selection: $draft.tagIDs)
            } label: {
                LabeledContent("Etiquetas") {
                    Text(summary(draft.tagIDs, names: tags.map { ($0.id, $0.name) }))
                        .foregroundStyle(draft.tagIDs.isEmpty ? AnyShapeStyle(.secondary) : AnyShapeStyle(.tint))
                }
            }
        }
    }

    // MARK: - Actions

    private func focusSoon(_ id: UUID) {
        Task { try? await Task.sleep(for: .milliseconds(80)); focus = .line(id) }
    }

    private func addLine(after id: UUID) {
        for target in [BulkTarget.ingredients, .steps] {
            let rows = binding(target)
            if let index = rows.wrappedValue.firstIndex(where: { $0.id == id }) {
                let row = EditorLine(text: "")
                rows.wrappedValue.insert(row, at: index + 1)
                focusSoon(row.id)
                return
            }
        }
    }

    private func movePhoto(_ hash: String, to index: Int) {
        guard let from = photos.firstIndex(of: hash) else { return }
        withAnimation(.snappy) {
            photos.remove(at: from)
            photos.insert(hash, at: min(index, photos.count))
        }
    }

    private func addImages(_ images: [UIImage]) {
        for image in images {
            guard let jpeg = image.jpegForStorage() else { continue }
            let hash = PhotoStore.save(jpeg)
            if !photos.contains(hash) { photos.append(hash) }
        }
    }

    private func summary(_ ids: [UUID], names: [(UUID, String)]) -> String {
        let chosen = names.filter { ids.contains($0.0) }.map(\.1)
        if chosen.isEmpty { return String(localized: "Ninguna", comment: "ninguna carpeta o etiqueta elegida") }
        return chosen.count <= 2 ? chosen.joined(separator: ", ") : String(localized: "\(chosen.count) seleccionadas")
    }

    private func attemptSave() {
        guard canSave else { return }
        let url = draft.sourceURL.trimmingCharacters(in: .whitespacesAndNewlines)
        if isNew, !url.isEmpty {
            let existing = (try? context.fetch(FetchDescriptor<Recipe>(predicate: #Predicate { $0.sourceURL == url && !$0.trashed && !$0.offSpace }))) ?? []
            if let first = existing.first {
                duplicateOf = first
                return
            }
        }
        save()
    }

    private func save() {
        guard !saving else { return }
        saving = true
        draft.ingredientsText = EditorLine.text(ingredients)
        draft.stepsText = EditorLine.text(steps)
        draft.sourceURL = draft.sourceURL.trimmingCharacters(in: .whitespacesAndNewlines)
        draft.imageData = photos.first.flatMap(PhotoStore.data)
        draft.imageHash = draft.imageData.map(Hashing.sha256) ?? photos.first
        draft.extraImageHashes = Array(photos.dropFirst())
        let target = recipe ?? Recipe()
        if recipe == nil { context.insert(target) }
        draft.apply(to: target)
        try? context.save()
        discardDraft()
        dismiss()
        if recipe == nil { onCreate?(target) }
    }

    static func stripBullet(_ line: String) -> String {
        var s = Substring(line)
        while let f = s.first, "-•*·".contains(f) { s = s.dropFirst() }
        return s.trimmingCharacters(in: .whitespaces)
    }

    static func stripNumbering(_ line: String) -> String {
        let pattern = #"^\s*(?:(?:"# + Lexicons.alternation(Lexicons.merged.stepWords) + #")\s*)?\d+\s*[\.\):-]\s*"#
        let stripped = line.replacingOccurrences(of: pattern, with: "", options: [.regularExpression, .caseInsensitive])
        return stripBullet(stripped)
    }
}

/// "Bulk edit": the whole list as text, one line per item; "Sección:" for headers.
struct BulkEditSheet: View {
    let title: LocalizedStringKey
    @State var text: String
    let onDone: (String) -> Void
    @Environment(\.dismiss) private var dismiss
    @FocusState private var focused: Bool

    var body: some View {
        NavigationStack {
            VStack(alignment: .leading, spacing: 10) {
                Text("Una línea por elemento. Termina una línea con «:» para crear una sección.")
                    .font(.footnote)
                    .foregroundStyle(.secondary)
                TextEditor(text: $text)
                    .focused($focused)
                    .scrollContentBackground(.hidden)
                    .padding(10)
                    .background(Color.cardBackground, in: RoundedRectangle(cornerRadius: 16, style: .continuous))
            }
            .padding(16)
            .background(Color.screenBackground)
            .navigationTitle(title)
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Group { Button("Cancelar") { dismiss() } }.tint(.primary) }
                ToolbarItem(placement: .confirmationAction) {
                    Button("OK") {
                        onDone(text)
                        dismiss()
                    }
                    .fontWeight(.semibold)
                }
            }
            .onAppear { focused = true }
        }
    }
}

/// Multiple-selection list by id (folders / tags) for the editor.
struct IDPickerList: View {
    let title: LocalizedStringKey
    /// Text when there are no options (e.g. "No folders yet.").
    let emptyText: LocalizedStringKey
    let options: [(UUID, String, TagColor?)]
    @Binding var selection: [UUID]

    var body: some View {
        List {
            if options.isEmpty {
                Text(emptyText).foregroundStyle(.secondary)
            }
            ForEach(options, id: \.0) { id, name, color in
                Button {
                    if selection.contains(id) { selection.removeAll { $0 == id } } else { selection.append(id) }
                } label: {
                    HStack(spacing: 12) {
                        if let color {
                            TagIcon(color: color)
                        } else {
                            Image(systemName: "folder").foregroundStyle(.tint)
                        }
                        Text(name).foregroundStyle(.primary)
                        Spacer()
                        if selection.contains(id) {
                            Image(systemName: "checkmark").fontWeight(.semibold).foregroundStyle(.tint)
                        }
                    }
                }
            }
        }
        .navigationTitle(title)
        .navigationBarTitleDisplayMode(.inline)
    }
}
