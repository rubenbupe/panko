import SwiftUI
import SwiftData
import PankoKit

// Recipe edit history (server `record_revisions`): list of revisions grouped by day, detail with the changes of
// each field and "Restore this version", which is applied as a new local edit carrying `restoredFrom`.

// MARK: - Entry point

@MainActor
enum RecipeHistoryLink {
    /// Recipe whose history should open as soon as its page appears (from a card's context menu).
    static var pending: UUID?

    /// Space whose server history the recipe has: signed in and the recipe synced in one of the account's spaces.
    static func spaceID(for recipe: Recipe) -> String? {
        let account = AccountStore.shared
        guard account.isSignedIn, let id = recipe.spaceID, account.spaces.contains(where: { $0.id == id }) else { return nil }
        return id
    }
}

// MARK: - Model

@MainActor
struct RecipeRevision: Identifiable, Hashable {
    let id: String
    let createdAt: Date
    let userID: String
    let userName: String?
    let deviceName: String?
    let changed: [String]
    let restoredFrom: String?

    init?(_ v: JSONValue) {
        guard let id = v["id"]?.string else { return nil }
        self.id = id.lowercased()
        createdAt = Date(timeIntervalSince1970: (v["createdAt"]?.number ?? 0) / 1000)
        userID = v["user"]?["id"]?.string ?? ""
        userName = v["user"]?["name"]?.string?.revNonEmpty
        deviceName = v["device"]?["name"]?.string?.revNonEmpty
        changed = v["changed"]?.array?.compactMap(\.string) ?? []
        restoredFrom = v["restoredFrom"]?.string?.lowercased()
    }

    static let markers: Set<String> = ["created", "deleted", "restored"]

    var isMine: Bool { userID == AccountStore.shared.userID }
    var isCreated: Bool { changed.contains("created") }
    var isDeleted: Bool { changed.contains("deleted") }
    var isRestoredFromTrash: Bool { changed.contains("restored") }
    /// Real fields (without lifecycle markers), in display order.
    var fields: [String] { RevisionFields.ordered(changed.filter { !Self.markers.contains($0) }) }

    /// "Tú" for the current user; otherwise their name.
    var authorName: String {
        if isMine { return String(localized: "Tú", comment: "historial: autor de la edición es el usuario actual") }
        return userName ?? String(localized: "Alguien", comment: "historial: autor sin nombre")
    }

    /// One line in human words. `restoredDate`: date of the revision it restores (if known).
    func summary(restoredDate: Date?) -> String {
        if isCreated { return String(localized: "Creó la receta", comment: "historial") }
        if isDeleted { return String(localized: "Movió a la papelera", comment: "historial") }
        if isRestoredFromTrash { return String(localized: "Recuperó de la papelera", comment: "historial") }
        if restoredFrom != nil {
            if let restoredDate {
                let d = restoredDate.formatted(.dateTime.day().month(.abbreviated))
                return String(localized: "Restauró una versión del \(d)", comment: "historial: fecha corta («3 dic»)")
            }
            return String(localized: "Restauró una versión anterior", comment: "historial")
        }
        let names = fields.map { RevisionFields.label($0).localizedLowercase }
        guard !names.isEmpty else { return String(localized: "Editó la receta", comment: "historial") }
        let list: String
        if names.count > 3 {
            let rest = names.count - 2
            list = String(localized: "\(names[0]), \(names[1]) y \(rest) más", comment: "historial: lista de campos recortada")
        } else {
            list = names.formatted(.list(type: .and))
        }
        return String(localized: "Cambió \(list)", comment: "historial: «Cambió ingredientes y pasos»")
    }
}

/// Field names, order and how to show their values.
enum RevisionFields {
    static let order = ["title", "summary", "notes", "language", "source", "author", "yield", "prepTime", "cookTime", "totalTime",
                        "ingredients", "steps", "nutrition", "images", "video", "categories", "cuisines", "rating",
                        "collectionIds", "tagIds", "isFavorite"]

    /// Recipe order; unknown fields last, in server order.
    static func ordered(_ fields: [String]) -> [String] {
        fields.enumerated()
            .sorted { (order.firstIndex(of: $0.element) ?? order.count, $0.offset) < (order.firstIndex(of: $1.element) ?? order.count, $1.offset) }
            .map(\.element)
    }

    static func label(_ field: String) -> String {
        switch field {
        case "title": String(localized: "Título")
        case "summary": String(localized: "Descripción")
        case "notes": String(localized: "Notas")
        case "language": String(localized: "Idioma")
        case "source": String(localized: "Fuente", comment: "historial: origen de la receta")
        case "author": String(localized: "Autor")
        case "yield": String(localized: "Raciones")
        case "prepTime": String(localized: "Preparación")
        case "cookTime": String(localized: "Cocción")
        case "totalTime": String(localized: "Tiempo total")
        case "ingredients": String(localized: "Ingredientes")
        case "steps": String(localized: "Pasos")
        case "nutrition": String(localized: "Nutrición")
        case "images": String(localized: "Fotos")
        case "video": String(localized: "Vídeo")
        case "categories": String(localized: "Categorías")
        case "cuisines": String(localized: "Cocinas", comment: "historial: tipos de cocina («española»)")
        case "rating": String(localized: "Valoración")
        case "collectionIds": String(localized: "Carpetas")
        case "tagIds": String(localized: "Etiquetas")
        default: field
        }
    }

    enum Kind { case text, lines, images, ids }

    static func kind(_ field: String) -> Kind {
        switch field {
        case "ingredients", "steps": .lines
        case "images": .images
        case "collectionIds", "tagIds": .ids
        default: .text
        }
    }

    /// Display text of a scalar value; nil = empty.
    static func text(_ field: String, _ v: JSONValue?) -> String? {
        guard let v, !v.isNull else { return nil }
        switch field {
        case "source", "video":
            return (v["url"]?.string?.revNonEmpty ?? v["name"]?.string?.revNonEmpty)
        case "author":
            return v["name"]?.string?.revNonEmpty
        case "yield":
            if let t = v["text"]?.string?.revNonEmpty { return t }
            return v["servings"]?.int.map { String(localized: "\($0) raciones") }
        case "prepTime", "cookTime", "totalTime":
            guard let m = Durations.parseMinutes(v.string), m > 0 else { return nil }
            return Format.minutes(m)
        case "rating":
            guard let n = v.int, n > 0 else { return nil }
            return String(repeating: "★", count: min(n, 5)) + String(repeating: "☆", count: max(0, 5 - n))
        case "nutrition":
            return RecordFormat.nutritionToText(v).revNonEmpty
        case "categories", "cuisines":
            let items = v.array?.compactMap(\.string) ?? []
            return items.isEmpty ? nil : items.formatted(.list(type: .and))
        default:
            if let s = v.string { return s.trimmingCharacters(in: .whitespacesAndNewlines).revNonEmpty }
            if let n = v.number { return n.formatted() }
            return v.canon
        }
    }

    /// Ingredients/steps flattened to lines: section headers as "Name:".
    static func lines(_ v: JSONValue?) -> [String] { Sections.fromSections(v?.array ?? []) }

    static func hashes(_ v: JSONValue?) -> [String] { (v?.array ?? []).compactMap { $0["hash"]?.string } }

    static func ids(_ v: JSONValue?) -> [String] { (v?.array ?? []).compactMap { $0.string?.lowercased() } }
}

// MARK: - Line diff

enum LineDiff {
    enum Op: Equatable { case same(String), added(String), removed(String) }

    /// LCS diff of two line lists (removed lines before added ones within each change).
    static func diff(_ a: [String], _ b: [String]) -> [Op] {
        let n = a.count, m = b.count
        guard n * m <= 4_000_000 else { return a.map(Op.removed) + b.map(Op.added) }
        var lcs = Array(repeating: Array(repeating: 0, count: m + 1), count: n + 1)
        for i in stride(from: n - 1, through: 0, by: -1) {
            for j in stride(from: m - 1, through: 0, by: -1) {
                lcs[i][j] = a[i] == b[j] ? lcs[i + 1][j + 1] + 1 : max(lcs[i + 1][j], lcs[i][j + 1])
            }
        }
        var out: [Op] = [], i = 0, j = 0
        while i < n || j < m {
            if i < n, j < m, a[i] == b[j] { out.append(.same(a[i])); i += 1; j += 1 }
            else if i < n, j == m || lcs[i + 1][j] >= lcs[i][j + 1] { out.append(.removed(a[i])); i += 1 }
            else { out.append(.added(b[j])); j += 1 }
        }
        return out
    }

    enum Block: Identifiable {
        case line(Int, Op)
        case collapsed(Int, [String])
        var id: Int { switch self { case .line(let i, _), .collapsed(let i, _): i } }
    }

    /// Unchanged runs keep one line of context on each side; the rest collapses (if it hides 2 lines or more).
    static func blocks(_ ops: [Op], context: Int = 1) -> [Block] {
        var out: [Block] = []
        var i = 0
        while i < ops.count {
            guard case .same = ops[i] else { out.append(.line(i, ops[i])); i += 1; continue }
            var j = i
            while j < ops.count, case .same = ops[j] { j += 1 }
            let lead = i == 0 ? 0 : context, trail = j == ops.count ? 0 : context
            let hidden = (j - i) - lead - trail
            if hidden >= 2 {
                for k in i..<(i + lead) { out.append(.line(k, ops[k])) }
                let texts = ops[(i + lead)..<(j - trail)].compactMap { op -> String? in if case .same(let s) = op { s } else { nil } }
                out.append(.collapsed(i + lead, texts))
                for k in (j - trail)..<j { out.append(.line(k, ops[k])) }
            } else {
                for k in i..<j { out.append(.line(k, ops[k])) }
            }
            i = j
        }
        return out
    }
}

// MARK: - Shared bits

/// Photo of a revision: local if we have it, otherwise downloaded from the space (and cached in `PhotoStore`).
private struct RevisionPhoto: View {
    let hash: String
    let spaceID: String
    @State private var image: UIImage?
    @State private var failed = false

    var body: some View {
        Color.clear
            .overlay {
                if let image {
                    Image(uiImage: image).resizable().scaledToFill()
                } else if failed {
                    PlaceholderTile(iconSize: 18, systemImage: "photo")
                } else {
                    ProgressView()
                }
            }
            .clipped()
            .task(id: hash) { await load() }
    }

    private func load() async {
        if let img = ImageCache.shared.image(key: hash, maxPixel: 300, data: { PhotoStore.data(hash) }) { image = img; return }
        guard let api = AccountStore.shared.api,
              let data = try? await api.getBlob(spaceId: spaceID, hash: hash), Hashing.sha256(data) == hash else {
            failed = true
            return
        }
        PhotoStore.save(data, hash: hash)
        image = ImageCache.shared.image(key: hash, maxPixel: 300, data: { data }) ?? UIImage(data: data)
        if image == nil { failed = true }
    }
}

/// Full-screen message (empty, error, offline).
private struct RevisionMessage: View {
    let title: String
    let message: String
    let systemImage: String
    var retry: (() -> Void)?

    var body: some View {
        ContentUnavailableView {
            Label(title, systemImage: systemImage)
        } description: {
            Text(message)
        } actions: {
            if let retry { Button("Reintentar", action: retry).accentProminentButton().buttonBorderShape(.capsule) }
        }
    }
}

private func isOffline(_ error: Error) -> Bool { (error as? PankoAPIError)?.isNetwork == true }

// MARK: - History list

/// "Historial" page of a recipe (pushed from its ⋯ menu).
struct RecipeRevisionsView: View {
    let recipe: Recipe
    let spaceID: String
    /// Called after restoring a version (the recipe pops back and shows "Versión restaurada").
    var onRestored: () -> Void

    @State private var revisions: [RecipeRevision] = []
    @State private var cursor: String?
    @State private var loading = false
    @State private var loaded = false
    @State private var error: Error?
    @State private var moreError = false
    /// `-openRevision <n>` (DEBUG): opens the n-th revision once loaded (screenshots).
    @State private var openRevision: RecipeRevision?

    private var canWrite: Bool {
        AccountStore.shared.spaces.first { $0.id == spaceID }?.canWrite ?? false
    }

    private struct Day: Identifiable {
        let id: Date
        let items: [RecipeRevision]
    }

    private var days: [Day] {
        let cal = Calendar.current
        var out: [Day] = []
        for r in revisions {
            let d = cal.startOfDay(for: r.createdAt)
            if out.last?.id == d { out[out.count - 1] = Day(id: d, items: out[out.count - 1].items + [r]) }
            else { out.append(Day(id: d, items: [r])) }
        }
        return out
    }

    var body: some View {
        Group {
            if !loaded, let error {
                if isOffline(error) {
                    RevisionMessage(title: String(localized: "Sin conexión"), message: String(localized: "Conéctate para ver el historial."),
                                    systemImage: "wifi.slash") { reload() }
                } else {
                    RevisionMessage(title: String(localized: "No se pudo cargar el historial"), message: error.localizedDescription,
                                    systemImage: "exclamationmark.triangle") { reload() }
                }
            } else if !loaded {
                ProgressView().frame(maxWidth: .infinity, maxHeight: .infinity)
            } else if revisions.isEmpty {
                RevisionMessage(title: String(localized: "Sin historial todavía"),
                                message: String(localized: "Los cambios de esta receta aparecerán aquí."),
                                systemImage: "clock.arrow.circlepath")
            } else {
                list
            }
        }
        .background(Color.screenBackground)
        .navigationTitle("Historial")
        .navigationBarTitleDisplayMode(.inline)
        .task {
            if !loaded { await load(reset: true) }
            #if DEBUG
            if let n = LaunchArgs.value("-openRevision").flatMap(Int.init), n < revisions.count { openRevision = revisions[n] }
            #endif
        }
        .navigationDestination(item: $openRevision) { r in
            RecipeRevisionDetailView(recipe: recipe, spaceID: spaceID, revision: r, canWrite: canWrite,
                                     restoredDate: restoredDate(r), onRestored: onRestored)
        }
    }

    private var list: some View {
        List {
            ForEach(days) { day in
                Section {
                    ForEach(day.items) { r in
                        NavigationLink {
                            RecipeRevisionDetailView(recipe: recipe, spaceID: spaceID, revision: r, canWrite: canWrite,
                                                     restoredDate: restoredDate(r), onRestored: onRestored)
                        } label: {
                            row(r)
                        }
                        .onAppear { if r.id == revisions.last?.id { Task { await load(reset: false) } } }
                    }
                } header: {
                    Text(Self.dayTitle(day.id))
                }
            }
            if cursor != nil || moreError {
                HStack {
                    Spacer()
                    if moreError {
                        Button("Reintentar") { Task { await load(reset: false) } }
                    } else {
                        ProgressView()
                    }
                    Spacer()
                }
                .listRowBackground(Color.clear)
                .onAppear { Task { await load(reset: false) } }
            }
        }
        .listStyle(.insetGrouped)
        .refreshable { await load(reset: true) }
    }

    private func restoredDate(_ r: RecipeRevision) -> Date? {
        r.restoredFrom.flatMap { id in revisions.first { $0.id == id }?.createdAt }
    }

    private func row(_ r: RecipeRevision) -> some View {
        VStack(alignment: .leading, spacing: 3) {
            HStack(alignment: .firstTextBaseline, spacing: 6) {
                Text(r.authorName).font(.subheadline.weight(.semibold)).lineLimit(1)
                Text(Self.time(r.createdAt)).font(.footnote).foregroundStyle(.secondary).lineLimit(1)
            }
            Text(r.summary(restoredDate: restoredDate(r)))
                .font(.subheadline)
                .lineLimit(1)
            if let device = r.deviceName {
                Text(device)
                    .font(.caption)
                    .foregroundStyle(.secondary)
                    .lineLimit(1)
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding(.vertical, 2)
        .accessibilityElement(children: .combine)
    }

    static func dayTitle(_ day: Date) -> String {
        let cal = Calendar.current
        if cal.isDateInToday(day) { return String(localized: "Hoy") }
        if cal.isDateInYesterday(day) { return String(localized: "Ayer") }
        let sameYear = cal.isDate(day, equalTo: Date(), toGranularity: .year)
        return sameYear ? day.formatted(.dateTime.weekday(.wide).day().month(.wide))
            : day.formatted(.dateTime.weekday(.wide).day().month(.wide).year())
    }

    /// Relative today ("hace 5 min"), time of day otherwise (the day is in the section header).
    static func time(_ date: Date) -> String {
        if Calendar.current.isDateInToday(date) {
            if Date().timeIntervalSince(date) < 60 { return String(localized: "ahora mismo", comment: "historial: hace menos de un minuto") }
            return date.formatted(.relative(presentation: .named, unitsStyle: .abbreviated))
        }
        return date.formatted(date: .omitted, time: .shortened)
    }

    private func reload() {
        error = nil
        Task { await load(reset: true) }
    }

    private func load(reset: Bool) async {
        guard !loading, reset || cursor != nil else { return }
        guard let api = AccountStore.shared.api else { return }
        loading = true
        defer { loading = false }
        do {
            let resp = try await api.revisions(spaceId: spaceID, type: RecordKind.recipe.rawValue,
                                               recordId: SyncEngine.idString(recipe.id), cursor: reset ? nil : cursor, limit: 30)
            let page = resp["revisions"]?.array?.compactMap(RecipeRevision.init) ?? []
            if reset { revisions = page } else {
                let known = Set(revisions.map(\.id))
                revisions += page.filter { !known.contains($0.id) }
            }
            cursor = resp["nextCursor"]?.string
            loaded = true
            error = nil
            moreError = false
        } catch let e as PankoAPIError where e.status == 404 {
            // Not uploaded yet (or no history recorded): empty.
            revisions = []
            cursor = nil
            loaded = true
        } catch {
            if loaded { moreError = !reset } else { self.error = error }
        }
    }
}

// MARK: - Revision detail

struct RecipeRevisionDetailView: View {
    let recipe: Recipe
    let spaceID: String
    let revision: RecipeRevision
    let canWrite: Bool
    let restoredDate: Date?
    var onRestored: () -> Void

    @Query(sort: \Tag.name) private var tags: [Tag]
    @Query(sort: \RecipeCollection.name) private var collections: [RecipeCollection]
    @State private var before: [String: JSONValue] = [:]
    @State private var after: [String: JSONValue] = [:]
    @State private var fields: [String: JSONValue]?
    @State private var error: Error?
    @State private var confirm = false
    @State private var expanded: Set<String> = []
    @State private var restoreFailed = false
    @State private var toast: String?

    private var canRestore: Bool { canWrite && !revision.isDeleted && fields != nil }

    var body: some View {
        Group {
            if let fields {
                content(fields)
            } else if let error {
                if isOffline(error) {
                    RevisionMessage(title: String(localized: "Sin conexión"), message: String(localized: "Conéctate para ver el historial."),
                                    systemImage: "wifi.slash") { retry() }
                } else {
                    RevisionMessage(title: String(localized: "No se pudo cargar el historial"), message: error.localizedDescription,
                                    systemImage: "exclamationmark.triangle") { retry() }
                }
            } else {
                ProgressView().frame(maxWidth: .infinity, maxHeight: .infinity)
            }
        }
        .background(Color.screenBackground)
        .navigationTitle(revision.createdAt.formatted(.dateTime.day().month(.abbreviated).hour().minute()))
        .navigationBarTitleDisplayMode(.inline)
        .task {
            if fields == nil { await load() }
            #if DEBUG
            // -restoreRevision: shows the confirmation (and `-restoreRevision confirm` restores) for screenshots.
            if let mode = LaunchArgs.value("-restoreRevision"), fields != nil {
                try? await Task.sleep(for: .seconds(1.5))
                if mode == "confirm" { restore() } else { confirm = true }
            }
            #endif
        }
        .confirmationDialog("¿Restaurar esta versión?", isPresented: $confirm, titleVisibility: .visible) {
            Button("Restaurar") { restore() }
        } message: {
            Text("Se guardará como una edición nueva; no se pierde nada.")
        }
        .alert("No se pudo restaurar la versión", isPresented: $restoreFailed) { Button("OK", role: .cancel) {} }
        .overlay(alignment: .bottom) {
            if let toast {
                ToastView(text: toast, systemImage: "checkmark.circle.fill")
                    .padding(.bottom, 96)
                    .transition(.move(edge: .bottom).combined(with: .opacity))
            }
        }
    }

    private func content(_ fields: [String: JSONValue]) -> some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 16) {
                header
                if revision.isCreated {
                    createdCard(fields)
                } else {
                    if revision.isDeleted || revision.isRestoredFromTrash || revision.restoredFrom != nil {
                        card {
                            Label(revision.summary(restoredDate: restoredDate), systemImage: revision.isDeleted ? "trash" : "arrow.uturn.backward")
                                .font(.subheadline.weight(.medium))
                                .frame(maxWidth: .infinity, alignment: .leading)
                        }
                    }
                    ForEach(revision.fields, id: \.self) { f in fieldSection(f) }
                }
            }
            .padding(.horizontal, 16)
            .padding(.vertical, 12)
            .frame(maxWidth: 760)
            .frame(maxWidth: .infinity)
        }
        .safeAreaInset(edge: .bottom) {
            VStack(spacing: 6) {
                Button { confirm = true } label: {
                    Label("Restaurar esta versión", systemImage: "clock.arrow.circlepath")
                        .font(.body.weight(.semibold))
                        .frame(maxWidth: 520)
                        .padding(.vertical, 6)
                }
                .nativeProminentButton()
                .buttonBorderShape(.capsule)
                .disabled(!canRestore)
                if !canWrite {
                    Text("Solo puedes ver este espacio")
                        .font(.footnote)
                        .foregroundStyle(.secondary)
                        .padding(.horizontal, 12)
                        .padding(.vertical, 6)
                        .glassCapsule()
                }
            }
            // Floats over the content (no opaque band): the scroll runs under it and the inset keeps the end reachable.
            .padding(.horizontal, 16)
            .padding(.top, 8)
            .padding(.bottom, 8)
            .frame(maxWidth: .infinity)
        }
    }

    private var header: some View {
        VStack(alignment: .leading, spacing: 2) {
            Text(revision.authorName).font(.headline)
            Text(revision.createdAt.formatted(.dateTime.weekday(.wide).day().month(.wide).year().hour().minute()))
                .font(.subheadline).foregroundStyle(.secondary)
            if let device = revision.deviceName {
                Text(device).font(.footnote).foregroundStyle(.secondary)
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .accessibilityElement(children: .combine)
    }

    private func card<C: View>(@ViewBuilder _ content: () -> C) -> some View {
        content()
            .padding(14)
            .frame(maxWidth: .infinity, alignment: .leading)
            .cardBackground(radius: 16)
    }

    private func sectionTitle(_ text: String) -> some View {
        Text(text).font(.footnote.weight(.semibold)).foregroundStyle(.secondary).textCase(.uppercase)
            .padding(.leading, 4)
            .accessibilityAddTraits(.isHeader)
    }

    // MARK: Created

    private func createdCard(_ fields: [String: JSONValue]) -> some View {
        let title = RevisionFields.text("title", fields["title"]) ?? "—"
        let ingredients = (fields["ingredients"]?.array ?? []).reduce(0) { $0 + ($1["items"]?.array?.count ?? 0) }
        let steps = (fields["steps"]?.array ?? []).reduce(0) { $0 + ($1["items"]?.array?.count ?? 0) }
        let hashes = RevisionFields.hashes(fields["images"])
        return VStack(alignment: .leading, spacing: 8) {
            sectionTitle(String(localized: "Creó la receta"))
            card {
                HStack(spacing: 12) {
                    if let first = hashes.first {
                        RevisionPhoto(hash: first, spaceID: spaceID)
                            .frame(width: 64, height: 64)
                            .clipShape(RoundedRectangle(cornerRadius: 12, style: .continuous))
                    }
                    VStack(alignment: .leading, spacing: 4) {
                        Text(title).font(.headline)
                        Text(String(localized: "\(ingredients) ingredientes") + " · " + String(localized: "\(steps) pasos")).font(.subheadline).foregroundStyle(.secondary)
                    }
                    Spacer(minLength: 0)
                }
            }
        }
    }

    // MARK: Fields

    @ViewBuilder private func fieldSection(_ f: String) -> some View {
        VStack(alignment: .leading, spacing: 8) {
            sectionTitle(RevisionFields.label(f))
            card {
                switch RevisionFields.kind(f) {
                case .text: textChange(f)
                case .lines: linesChange(f)
                case .images: imagesChange()
                case .ids: idsChange(f)
                }
            }
        }
    }

    private func textChange(_ f: String) -> some View {
        let old = RevisionFields.text(f, before[f]), new = RevisionFields.text(f, after[f])
        return VStack(alignment: .leading, spacing: 10) {
            valueRow(String(localized: "Antes"), old, symbol: "−", color: .red)
            Divider()
            valueRow(String(localized: "Después"), new, symbol: "+", color: .green)
        }
    }

    private func valueRow(_ label: String, _ value: String?, symbol: String, color: Color) -> some View {
        HStack(alignment: .top, spacing: 10) {
            RoundedRectangle(cornerRadius: 1.5).fill(color).frame(width: 3)
            VStack(alignment: .leading, spacing: 2) {
                Text(label).font(.caption.weight(.semibold)).foregroundStyle(.secondary)
                Text(value ?? "—")
                    .font(.body)
                    .foregroundStyle(value == nil ? .secondary : .primary)
                    .textSelection(.enabled)
                    .frame(maxWidth: .infinity, alignment: .leading)
            }
        }
        .fixedSize(horizontal: false, vertical: true)
        .accessibilityElement(children: .combine)
    }

    private func linesChange(_ f: String) -> some View {
        let ops = LineDiff.diff(RevisionFields.lines(before[f]), RevisionFields.lines(after[f]))
        let blocks = LineDiff.blocks(ops)
        return VStack(alignment: .leading, spacing: 4) {
            if ops.isEmpty {
                Text("—").foregroundStyle(.secondary)
            }
            ForEach(blocks) { block in
                switch block {
                case .line(_, let op): diffLine(op)
                case .collapsed(let i, let texts):
                    let key = "\(f)-\(i)"
                    if expanded.contains(key) {
                        ForEach(Array(texts.enumerated()), id: \.offset) { _, t in diffLine(.same(t)) }
                    } else {
                        Button {
                            withAnimation(.snappy) { _ = expanded.insert(key) }
                        } label: {
                            Label(String(localized: "\(texts.count) líneas sin cambios"), systemImage: "ellipsis")
                                .font(.footnote)
                                .foregroundStyle(.secondary)
                                .padding(.vertical, 4)
                                .frame(maxWidth: .infinity, alignment: .leading)
                        }
                        .buttonStyle(.plain)
                        .accessibilityHint(Text("Muestra las líneas sin cambios"))
                    }
                }
            }
        }
    }

    private func diffLine(_ op: LineDiff.Op) -> some View {
        let (text, symbol, color, a11y): (String, String, Color?, String) = switch op {
        case .same(let t): (t, " ", nil, t)
        case .added(let t): (t, "+", .green, String(localized: "Añadido: \(t)"))
        case .removed(let t): (t, "−", .red, String(localized: "Eliminado: \(t)"))
        }
        let header = text.hasSuffix(":")
        return HStack(alignment: .top, spacing: 8) {
            RoundedRectangle(cornerRadius: 1.5).fill(color ?? .clear).frame(width: 3)
            Text(symbol)
                .font(.body.monospaced().weight(.bold))
                .foregroundStyle(color ?? .secondary)
                .frame(width: 12)
            Text(text)
                .font(header ? .body.weight(.semibold) : .body)
                .foregroundStyle(color == nil ? .secondary : .primary)
                .strikethrough(op == .removed(text), color: .secondary)
                .frame(maxWidth: .infinity, alignment: .leading)
        }
        .padding(.vertical, 2)
        .fixedSize(horizontal: false, vertical: true)
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(a11y)
    }

    private func imagesChange() -> some View {
        let old = RevisionFields.hashes(before["images"]), new = RevisionFields.hashes(after["images"])
        return VStack(alignment: .leading, spacing: 10) {
            imageStrip(String(localized: "Antes"), old, color: .red)
            Divider()
            imageStrip(String(localized: "Después"), new, color: .green)
        }
    }

    private func imageStrip(_ label: String, _ hashes: [String], color: Color) -> some View {
        HStack(alignment: .top, spacing: 10) {
            RoundedRectangle(cornerRadius: 1.5).fill(color).frame(width: 3)
            VStack(alignment: .leading, spacing: 6) {
                Text(label).font(.caption.weight(.semibold)).foregroundStyle(.secondary)
                if hashes.isEmpty {
                    Text("—").foregroundStyle(.secondary)
                } else {
                    ScrollView(.horizontal, showsIndicators: false) {
                        HStack(spacing: 8) {
                            ForEach(Array(hashes.enumerated()), id: \.offset) { i, h in
                                RevisionPhoto(hash: h, spaceID: spaceID)
                                    .frame(width: 72, height: 72)
                                    .clipShape(RoundedRectangle(cornerRadius: 12, style: .continuous))
                                    .overlay(alignment: .topLeading) {
                                        if i == 0 {
                                            Image(systemName: "star.fill").font(.caption2).foregroundStyle(.white)
                                                .padding(4).background(.black.opacity(0.55), in: Circle()).padding(4)
                                        }
                                    }
                                    .accessibilityLabel(i == 0 ? Text("Foto de portada") : Text("Foto \(i + 1)"))
                            }
                        }
                    }
                }
            }
        }
    }

    private func idsChange(_ f: String) -> some View {
        let old = RevisionFields.ids(before[f]), new = RevisionFields.ids(after[f])
        let added = new.filter { !old.contains($0) }, removed = old.filter { !new.contains($0) }
        return VStack(alignment: .leading, spacing: 4) {
            if added.isEmpty && removed.isEmpty { Text("—").foregroundStyle(.secondary) }
            ForEach(removed, id: \.self) { diffLine(.removed(name(f, $0))) }
            ForEach(added, id: \.self) { diffLine(.added(name(f, $0))) }
        }
    }

    private func name(_ field: String, _ id: String) -> String {
        if field == "tagIds" {
            return tags.first { $0.id.uuidString.lowercased() == id && !$0.trashed }?.name
                ?? String(localized: "Etiqueta eliminada")
        }
        return collections.first { $0.id.uuidString.lowercased() == id && !$0.trashed }?.name
            ?? String(localized: "Carpeta eliminada")
    }

    // MARK: Loading and restoring

    private func retry() {
        error = nil
        Task { await load() }
    }

    private func load() async {
        guard let api = AccountStore.shared.api else { return }
        do {
            let resp = try await api.revision(spaceId: spaceID, type: RecordKind.recipe.rawValue,
                                              recordId: SyncEngine.idString(recipe.id), revisionId: revision.id)
            before = resp["before"]?.object ?? [:]
            after = resp["after"]?.object ?? [:]
            fields = resp["fields"]?.object ?? [:]
        } catch {
            self.error = error
        }
    }

    private func restore() {
        guard let fields, !fields.isEmpty else { restoreFailed = true; return }
        switch SyncEngine.shared.restore(recipe, fields: fields, revisionID: revision.id) {
        case .restored: onRestored()
        case .unchanged: flash(String(localized: "La receta ya es igual a esta versión"))
        case .failed: restoreFailed = true
        }
    }

    private func flash(_ text: String) {
        withAnimation(.snappy) { toast = text }
        Task {
            try? await Task.sleep(for: .seconds(2.2))
            withAnimation(.snappy) { if toast == text { toast = nil } }
        }
    }
}

private extension String {
    var revNonEmpty: String? { isEmpty ? nil : self }
}
