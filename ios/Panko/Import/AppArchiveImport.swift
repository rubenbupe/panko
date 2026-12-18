import SwiftUI
import ImageIO
import PDFKit
import SwiftData
import UniformTypeIdentifiers
import PankoKit

/// Import from another app's export (Paprika, Mela, Recipe Keeper, Mealie, Crouton, schema.org).
/// See docs/IMPORTERS.md. Only adds: never overwrites or deletes. Processes recipe by recipe (a zip can weigh
/// hundreds of MB): the file is opened memory-mapped and each entry is read and converted when its turn comes.
@MainActor @Observable
final class AppArchiveImport {
    struct Summary {
        var imported = 0
        var skipped = 0
        var failed: [String] = []
        var cancelled = false
    }

    private(set) var total = 0
    private(set) var done = 0
    private(set) var running = false
    private(set) var summary: Summary?
    /// Detected format (for the "Importing from Paprika" title).
    private(set) var format: ImportFormat?
    /// None of the chosen files is recognized: the UI warns "We don't recognize this file".
    var unrecognized = false
    private var cancelRequested = false

    func cancel() { cancelRequested = true }
    func reset() { summary = nil; format = nil }

    /// The heavy lifting (inflate, JSON, decode and downscale photos) off the main thread.
    private struct Prepared: Sendable {
        let recipe: ArchiveRecipe
        let photos: [Data]
    }

    private enum Opened: Sendable {
        case plan(ImportPlan)
        case unknown
        case unreadable
    }

    func run(urls: [URL], context: ModelContext) async {
        guard !running else { return }
        running = true
        cancelRequested = false
        unrecognized = false
        summary = nil
        format = nil
        done = 0
        total = 0
        var result = Summary()
        let scoped = urls.filter { $0.startAccessingSecurityScopedResource() }
        defer {
            scoped.forEach { $0.stopAccessingSecurityScopedResource() }
            running = false
        }

        var plans: [ImportPlan] = []
        var unknown = 0
        for url in urls {
            let opened = await Task.detached(priority: .userInitiated) { () -> Opened in
                guard let data = try? Data(contentsOf: url, options: .alwaysMapped) else { return .unreadable }
                do {
                    return .plan(try ArchiveImporter.plan(fileName: url.lastPathComponent, data: data))
                } catch ArchiveImporter.Failure.unknownFormat {
                    return .unknown
                } catch {
                    return .unreadable
                }
            }.value
            switch opened {
            case .plan(let plan):
                plans.append(plan)
                if format == nil { format = plan.format }
            case .unknown:
                unknown += 1
                result.failed.append(url.lastPathComponent)
            case .unreadable:
                result.failed.append(url.lastPathComponent)
            }
        }
        if plans.isEmpty && unknown == urls.count {
            unrecognized = true
            return
        }
        let units = plans.flatMap(\.units)
        total = units.count

        var index = ImportIndex(context: context)
        for (n, unit) in units.enumerated() {
            if cancelRequested { result.cancelled = true; break }
            let outcomes = await Task.detached(priority: .userInitiated) { () -> [Result<Prepared, ImportFailure>] in
                unit.read().map { outcome in
                    switch outcome {
                    case .failure(let name): return .failure(ImportFailure(name: name))
                    case .recipe(let recipe):
                        var photos: [Data] = []
                        for bytes in recipe.photos + recipe.imagesBase64.compactMap({ Data(base64Encoded: $0, options: .ignoreUnknownCharacters) }) {
                            guard photos.count < ImportCommon.maxPhotos else { break }
                            autoreleasepool {
                                if let jpeg = Self.fullSizeJPEG(bytes) { photos.append(jpeg) }
                            }
                        }
                        return .success(Prepared(recipe: recipe, photos: photos))
                    }
                }
            }.value
            for outcome in outcomes {
                switch outcome {
                case .success(let p):
                    if insert(p, index: &index, context: context) { result.imported += 1 } else { result.skipped += 1 }
                case .failure(let f):
                    result.failed.append(f.name)
                }
            }
            done = n + 1
            if done % 20 == 0 { try? context.save() }
        }
        try? context.save()
        summary = result
    }

    private struct ImportFailure: Error, Sendable { let name: String }

    /// Photo ready to save (JPEG ≤ 1600 px, `PhotoLimits`). Not an image → nil.
    nonisolated private static func fullSizeJPEG(_ bytes: Data) -> Data? {
        PhotoLimits.storageJPEG(bytes)
    }

    /// What's already in the library: duplicates (§1), trash, tags and folders by name.
    private struct ImportIndex {
        var dedupe = ImportDedupe()
        var trashed: [UUID: Recipe] = [:]
        var tags: [String: Tag] = [:]
        var folders: [String: RecipeCollection] = [:]

        init(context: ModelContext) {
            for r in (try? context.fetch(FetchDescriptor<Recipe>())) ?? [] {
                if r.trashed { trashed[r.id] = r }
                dedupe.addExisting(id: r.id.uuidString, title: r.title, sourceURL: r.sourceURL, deleted: r.trashed)
            }
            for t in (try? context.fetch(FetchDescriptor<Tag>(predicate: #Predicate { !$0.trashed && !$0.offSpace }))) ?? [] {
                tags[ImportRules.normalized(t.name)] = t
            }
            let collections = (try? context.fetch(FetchDescriptor<RecipeCollection>(predicate: #Predicate { !$0.trashed && !$0.offSpace }))) ?? []
            for c in collections { folders[ImportRules.normalized(c.name)] = c }
        }
    }

    /// Returns false if the recipe was already there.
    private func insert(_ p: Prepared, index: inout ImportIndex, context: ModelContext) -> Bool {
        let a = p.recipe
        let decision = index.dedupe.decide(id: a.id?.uuidString, title: a.title, sourceURL: a.sourceURL)
        if decision == .skip { return false }
        var tagIDs: [UUID] = []
        for t in a.tags {
            let key = ImportRules.normalized(t.name)
            let tag: Tag
            if let existing = index.tags[key] {
                tag = existing
            } else {
                tag = Tag(name: t.name, color: TagColor(rawValue: t.color) ?? .blue)
                context.insert(tag)
                index.tags[key] = tag
            }
            if !tagIDs.contains(tag.id) { tagIDs.append(tag.id) }
        }
        var folderIDs: [UUID] = []
        for name in a.folders {
            let key = ImportRules.normalized(name)
            let folder: RecipeCollection
            if let existing = index.folders[key] {
                folder = existing
            } else {
                folder = RecipeCollection(name: name)
                context.insert(folder)
                index.folders[key] = folder
            }
            if !folderIDs.contains(folder.id) { folderIDs.append(folder.id) }
        }

        let restored = decision == .restore ? a.id.flatMap { index.trashed.removeValue(forKey: $0) } : nil
        let r = restored ?? Recipe()
        if let id = a.id { r.id = id }
        r.title = a.title.isEmpty ? String(localized: "Receta sin título") : a.title
        r.summary = a.summary
        r.servings = a.servings
        r.prepMinutes = a.prepMinutes
        r.cookMinutes = a.cookMinutes
        r.sourceURL = a.sourceURL
        r.sourceName = a.sourceName
        r.notes = a.notes
        r.nutrition = a.nutrition
        r.rating = a.rating
        r.isFavorite = a.isFavorite
        r.tagIDs = tagIDs
        r.collectionIDs = folderIDs
        r.ingredientsText = a.ingredientsText
        r.stepsText = a.stepsText
        r.setImage(p.photos.first)
        r.extraImageHashes = p.photos.dropFirst().map { PhotoStore.save($0) }
        if restored != nil {
            r.trashed = false
            r.touch()
        } else {
            r.createdAt = a.createdAt ?? Date()
            r.updatedAt = Date()
            context.insert(r)
        }
        return true
    }

    /// Supported formats with the file expected from each (unrecognized-file notice, §10).
    static var supportedFormats: String {
        [
            String(localized: "Exportación de Paprika (.paprikarecipes)"),
            String(localized: "Exportación de Mela (.melarecipes)"),
            String(localized: "Copia de Recipe Keeper (.zip)"),
            String(localized: "Exportación o copia de seguridad de Mealie (.zip)"),
            String(localized: "Exportación de Crouton (.zip)"),
            String(localized: "Fichero schema.org"),
        ].joined(separator: "\n")
    }
}

/// Settings → Import / Export row: "Import from another app".
struct AppArchiveImportRow: View {
    @Environment(\.modelContext) private var context
    @State private var importer = AppArchiveImport()
    @State private var picking = false

    var body: some View {
        Button { picking = true } label: { Label("Importar desde otra app", systemImage: "tray.and.arrow.down") }
            .disabled(importer.running)
            // Any file: .paprikarecipes/.melarecipes don't have a type the system knows.
            .pankoFileImporter(isPresented: $picking, allowedContentTypes: [.data], allowsMultipleSelection: true) { result in
                guard case .success(let urls) = result, !urls.isEmpty else { return }
                Task { await importer.run(urls: urls, context: context) }
            }
            #if DEBUG
            .task {
                if let path = LaunchArgs.value("-importArchive"), !importer.running, importer.summary == nil {
                    await importer.run(urls: [URL(fileURLWithPath: path)], context: context)
                }
            }
            #endif
            .sheet(isPresented: Binding(get: { importer.running || importer.summary != nil },
                                        set: { if !$0 { importer.reset() } })) {
                AppArchiveImportProgress(importer: importer)
                    .presentationDetents([.medium])
                    .interactiveDismissDisabled(importer.running)
            }
            .alert("No reconocemos este fichero", isPresented: $importer.unrecognized) {
                Button("OK", role: .cancel) {}
            } message: {
                Text(AppArchiveImport.supportedFormats)
            }
    }
}

struct AppArchiveImportProgress: View {
    let importer: AppArchiveImport
    @Environment(\.dismiss) private var dismiss

    private var title: String {
        if importer.summary != nil { return String(localized: "Importación terminada") }
        guard let format = importer.format else { return String(localized: "Importando…") }
        return String(localized: "Importando desde \(format.displayName)", comment: "título del progreso; el nombre es una app (Paprika, Mela…)")
    }

    var body: some View {
        NavigationStack {
            Group {
                if let s = importer.summary {
                    List {
                        Section {
                            LabeledContent("Importadas", value: "\(s.imported)")
                            LabeledContent("Ya estaban", value: "\(s.skipped)")
                            if !s.failed.isEmpty { LabeledContent("Con errores", value: "\(s.failed.count)") }
                        } footer: {
                            if s.cancelled { Text("Importación cancelada: lo importado hasta ese momento se ha guardado.") }
                        }
                        if !s.failed.isEmpty {
                            Section("No se pudieron leer") {
                                ForEach(Array(s.failed.enumerated()), id: \.offset) { Text($0.element).font(.subheadline) }
                            }
                        }
                    }
                } else {
                    VStack(spacing: 16) {
                        ProgressView(value: Double(importer.done), total: Double(max(importer.total, 1)))
                        Text(importer.total == 0 ? "Leyendo el fichero…" : "Importando \(importer.done) de \(importer.total)…")
                            .font(.subheadline)
                            .foregroundStyle(.secondary)
                            .monospacedDigit()
                    }
                    .padding(32)
                    .frame(maxHeight: .infinity)
                }
            }
            .navigationTitle(title)
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                if importer.summary != nil {
                    ToolbarItem(placement: .confirmationAction) { Button("OK") { dismiss() } }
                } else {
                    ToolbarItem(placement: .cancellationAction) { Group { Button("Cancelar", role: .cancel) { importer.cancel() } }.tint(.primary) }
                }
            }
        }
    }
}

/// File opened with Panko from the share sheet or Files.
/// `.panko` → backup import (a single recipe opens); images and PDF → text recognition and editor; any other file →
/// import from another app (the format is detected by content, §10).
struct SharedFileImportView: View {
    let url: URL
    /// Other photos shared with `url` (share extension): scanned together as one recipe.
    var moreImages: [URL] = []
    var onCreate: (Recipe) -> Void = { _ in }

    @Environment(\.modelContext) private var context
    @Environment(\.dismiss) private var dismiss
    @State private var archive = AppArchiveImport()
    @State private var scan: ScanInput?
    @State private var failure: String?
    @State private var done: String?

    private enum Kind { case archive, image, pdf, panko, text }
    private struct ScanInput { var images: [UIImage] = []; var text: String? }

    private var kind: Kind {
        if url.pathExtension.lowercased() == PankoArchive.fileExtension { return .panko }
        guard let type = UTType(filenameExtension: url.pathExtension.lowercased()) else { return .archive }
        if type.conforms(to: .pdf) { return .pdf }
        if type.conforms(to: .image) { return .image }
        if type.conforms(to: .plainText) { return .text }
        return .archive
    }

    var body: some View {
        Group {
            switch kind {
            case .archive:
                Group {
                    if archive.unrecognized {
                        ContentUnavailableView("No reconocemos este fichero", systemImage: "questionmark.folder",
                                               description: Text(AppArchiveImport.supportedFormats))
                    } else {
                        AppArchiveImportProgress(importer: archive)
                            .interactiveDismissDisabled(archive.running)
                    }
                }
                    .task {
                        guard !archive.running, archive.summary == nil, !archive.unrecognized else { return }
                        await archive.run(urls: [url], context: context)
                        Self.removeInboxCopy(url)
                    }
            case .panko:
                if let failure {
                    message(failure)
                } else if let done {
                    VStack(spacing: 16) {
                        ContentUnavailableView(done, systemImage: "checkmark.circle")
                        Button("OK") { dismiss() }.buttonStyle(.borderedProminent)
                    }
                    .padding(.bottom, 32)
                } else {
                    ProgressView("Leyendo el fichero…")
                        .frame(maxWidth: .infinity, maxHeight: .infinity)
                        .task { importPanko() }
                }
            case .image, .pdf, .text:
                if let scan {
                    ScanImportView(mode: .recipe(folder: nil), initialImages: scan.images, initialText: scan.text, onCreate: onCreate)
                } else if let failure {
                    message(failure)
                } else {
                    ProgressView("Leyendo el fichero…")
                        .frame(maxWidth: .infinity, maxHeight: .infinity)
                        .task { await load() }
                }
            }
        }
    }

    private func message(_ text: String) -> some View {
        ContentUnavailableView("No se puede importar", systemImage: "exclamationmark.triangle", description: Text(text))
    }

    private func importPanko() {
        let access = url.startAccessingSecurityScopedResource()
        defer {
            if access { url.stopAccessingSecurityScopedResource() }
            Self.removeInboxCopy(url)
        }
        do {
            let before = Set(((try? context.fetch(FetchDescriptor<Recipe>())) ?? []).map(\.id))
            let count = try BackupService.importData(try Data(contentsOf: url), into: context)
            if count == 1, let new = ((try? context.fetch(FetchDescriptor<Recipe>())) ?? []).first(where: { !before.contains($0.id) }) {
                dismiss()
                onCreate(new)
            } else {
                done = count == 0 ? String(localized: "No había recetas nuevas en el archivo.") : String(localized: "Importadas \(count) recetas.")
            }
        } catch {
            failure = String(localized: "No se pudo importar el archivo: \(error.localizedDescription)")
        }
    }

    private func load() async {
        let access = url.startAccessingSecurityScopedResource()
        defer {
            if access { url.stopAccessingSecurityScopedResource() }
            Self.removeInboxCopy(url)
        }
        if kind == .pdf {
            guard let document = PDFDocument(url: url) else { failure = String(localized: "El PDF no se puede abrir."); return }
            // PDF with text: used as-is. Scanned PDF (no text): its first pages are recognized.
            let text = (document.string ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
            if text.count > 40 { scan = ScanInput(text: text); return }
            var images: [UIImage] = []
            for i in 0..<min(document.pageCount, 6) {
                guard let page = document.page(at: i) else { continue }
                let box = page.bounds(for: .mediaBox)
                let scale = 2000 / max(box.width, box.height, 1)
                images.append(page.thumbnail(of: CGSize(width: box.width * scale, height: box.height * scale), for: .mediaBox))
            }
            if images.isEmpty { failure = String(localized: "El PDF está vacío.") } else { scan = ScanInput(images: images) }
        } else if kind == .text {
            // Text shared from another app (share extension): parsed like pasted text.
            let text = ((try? String(contentsOf: url, encoding: .utf8)) ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
            if text.isEmpty { failure = String(localized: "El texto está vacío.") } else { scan = ScanInput(text: text) }
        } else {
            guard let data = try? Data(contentsOf: url), let image = UIImage(data: data) else { failure = String(localized: "La imagen no se puede abrir."); return }
            var images = [image]
            for extra in moreImages {
                if let data = try? Data(contentsOf: extra), let more = UIImage(data: data) { images.append(more) }
                Self.removeInboxCopy(extra)
            }
            scan = ScanInput(images: images)
        }
    }

    /// iOS copies shared files to Documents/Inbox; they're deleted after use (an export can take hundreds of MB).
    static func removeInboxCopy(_ url: URL) {
        guard url.path.contains("/Inbox/") else { return }
        try? FileManager.default.removeItem(at: url)
    }
}
