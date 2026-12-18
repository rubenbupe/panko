import SwiftUI
import UniformTypeIdentifiers
import PankoKit

/// Server-side AI import (AR §6.8, §8): uploads (`/v1/uploads`), job (`/v1/imports`), progress via SSE
/// (`import` event) with fallback polling, and the result (Panko Recipe JSON with photos already stored as
/// space blobs) converted into a `RecipeDraft` for the editor. Options are only shown if `AccountStore.aiAllows(kind)`.
enum AIImport {
    struct Failure: LocalizedError {
        var code: String
        var message: String
        var errorDescription: String? { message }
    }

    // MARK: Inputs

    /// Link fallback: page downloaded on the phone (`kind: page`) or, if that failed, `kind: url`.
    static func pageInput(url: String, api: PankoAPI) async throws -> JSONValue {
        guard let u = URL(string: url.trimmingCharacters(in: .whitespacesAndNewlines)) else {
            throw Failure(code: "invalid", message: String(localized: "El enlace no es válido."))
        }
        var request = URLRequest(url: u, timeoutInterval: 20)
        request.setValue(VideoCapture.userAgent, forHTTPHeaderField: "User-Agent")
        request.setValue("text/html,application/xhtml+xml", forHTTPHeaderField: "Accept")
        guard let (data, response) = try? await URLSession.shared.data(for: request),
              let http = response as? HTTPURLResponse, (200..<300).contains(http.statusCode),
              (http.value(forHTTPHeaderField: "Content-Type") ?? "text/html").contains("html"),
              let html = String(data: data, encoding: .utf8) ?? String(data: data, encoding: .isoLatin1) else {
            // Couldn't download here: the server tries it as a last resort (AR §8.9).
            return ["kind": "url", "url": .string(u.absoluteString)]
        }
        if data.count <= 1_900_000 {
            return ["kind": "page", "url": .string(u.absoluteString), "html": .string(html)]
        }
        let id = try await api.upload(kind: "html", contentType: "text/html", data: data, filename: "page.html")
        return ["kind": "page", "url": .string(u.absoluteString), "uploadId": .string(id)]
    }

    /// Photos of a recipe (1–6), e.g. pages of a book.
    static func imageInput(_ images: [UIImage], api: PankoAPI) async throws -> JSONValue {
        var ids: [JSONValue] = []
        for (i, image) in images.prefix(6).enumerated() {
            guard let data = image.resizedForUpload(maxSide: 2400).jpegData(compressionQuality: 0.85) else { continue }
            ids.append(.string(try await api.upload(kind: "image", contentType: "image/jpeg", data: data, filename: "foto-\(i + 1).jpg")))
        }
        guard !ids.isEmpty else { throw Failure(code: "invalid", message: String(localized: "No hay fotos que enviar.")) }
        return ["kind": "image", "uploadIds": .array(ids)]
    }

    static func pdfInput(_ data: Data, filename: String, api: PankoAPI) async throws -> JSONValue {
        let id = try await api.upload(kind: "pdf", contentType: "application/pdf", data: data, filename: filename)
        return ["kind": "file", "uploadId": .string(id)]
    }

    /// Video with what was captured on the phone (VideoCapture): description, subtitles, m4a audio, frames and thumbnail.
    /// TikTok photo carousels go as frames (the server reads them the same) and their OCR is appended to the description.
    static func videoInput(_ c: VideoCaptureResult, api: PankoAPI) async throws -> JSONValue {
        var input: [String: JSONValue] = ["kind": "video", "url": .string(c.pageURL.absoluteString)]
        switch c.platform {
        case .youtube: input["platform"] = "youtube"
        case .tiktok: input["platform"] = "tiktok"
        case .instagram: input["platform"] = "instagram"
        }
        if let t = c.title?.nilIfBlank { input["title"] = .string(String(t.prefix(1000))) }
        if let a = c.author?.nilIfBlank { input["author"] = .string(String(a.prefix(300))) }
        let caption = [c.caption ?? "", c.photoText ?? ""].compactMap(\.nilIfBlank).joined(separator: "\n\n")
        if !caption.isEmpty { input["caption"] = .string(String(caption.prefix(50_000))) }
        if let t = c.transcript?.nilIfBlank { input["transcript"] = .string(String(t.prefix(500_000))) }
        if let d = c.duration { input["durationSec"] = .number(d.rounded()) }
        if let file = c.audioFile, let data = try? Data(contentsOf: file), data.count <= 25_000_000 {
            input["audioUploadId"] = .string(try await api.upload(kind: "audio", contentType: "audio/mp4", data: data, filename: "audio.m4a"))
        }
        let frames = c.photos.isEmpty ? c.frames : c.photos
        var frameIDs: [JSONValue] = []
        for (i, frame) in frames.prefix(12).enumerated() {
            guard let data = frame.jpegUnder(bytes: 1_900_000) else { continue }
            frameIDs.append(.string(try await api.upload(kind: "frames", contentType: "image/jpeg", data: data, filename: "frame-\(i + 1).jpg")))
        }
        if !frameIDs.isEmpty {
            input["frameUploadIds"] = .array(frameIDs)
            // Approximate timestamps: frames spread across the duration (carousels: no timestamps).
            if c.photos.isEmpty, let d = c.duration, d > 0 {
                let n = Double(frameIDs.count)
                var times: [JSONValue] = []
                for i in 0..<frameIDs.count {
                    let t: Double = (Double(i) + 0.5) * d / n
                    times.append(.number((t * 10).rounded() / 10))
                }
                input["frameTimesSec"] = .array(times)
            }
        }
        if let thumb = c.thumbnail, let image = UIImage(data: thumb), let data = image.jpegUnder(bytes: 5_000_000) {
            input["thumbnailUploadId"] = .string(try await api.upload(kind: "image", contentType: "image/jpeg", data: data, filename: "miniatura.jpg"))
        }
        return .object(input)
    }

    // MARK: Job

    /// Creates the job and waits for it to finish. `input` is built with a session already (uploads need `api`).
    @MainActor
    static func run(folder: UUID?, progress: @escaping (String) -> Void,
                    input build: (PankoAPI) async throws -> JSONValue) async throws -> RecipeDraft {
        let account = AccountStore.shared
        guard let api = account.api, account.isSignedIn else {
            throw Failure(code: "signed_out", message: String(localized: "Inicia sesión para usar la importación con IA."))
        }
        guard let space = account.activeSpace, space.canWrite else {
            throw Failure(code: "forbidden", message: String(localized: "No puedes añadir recetas en este espacio."))
        }
        progress(stageTitle("uploading"))
        let input = try await build(api)
        var body: [String: JSONValue] = ["spaceId": .string(space.id), "input": input,
                                         "locale": .string(AccountStore.localeTag), "options": ["ai": true, "save": false]]
        body["units"] = .string(unitsPreference)
        let job: JSONValue
        do {
            job = try await api.createImport(.object(body), idempotencyKey: UUID().uuidString.lowercased())
        } catch let e as PankoAPIError {
            throw failure(e)
        }
        NSLog("[AI] Job \(job["id"]?.string ?? "?") created (\(input["kind"]?.string ?? "?"))")

        let done = try await follow(job, api: api, progress: progress)
        Task { await account.refreshCapabilities() } // remaining quota
        guard let recipe = done["result"]?["recipe"] else { throw Failure(code: "internal", message: String(localized: "El servidor no devolvió la receta.")) }
        progress(stageTitle("saving_images"))
        return await draft(from: recipe, spaceID: space.id, api: api, folder: folder)
    }

    /// Follows an import job until it finishes (SSE `import` with fallback polling: 2 s for the first 30 s,
    /// then 5 s). Returns the `Job` on `done`; throws `Failure` if it fails or is cancelled. Cancelling the task cancels the job.
    @MainActor
    static func follow(_ job: JSONValue, api: PankoAPI, progress: @escaping (String) -> Void) async throws -> JSONValue {
        let account = AccountStore.shared
        guard let jobID = job["id"]?.string else { throw Failure(code: "internal", message: String(localized: "Respuesta inesperada del servidor.")) }
        let wake = AsyncStream<Void>.makeStream(bufferingPolicy: .bufferingNewest(1))
        let listener = RealtimeClient.shared.addImportListener { data in
            guard data["jobId"]?.string == jobID else { return }
            if let stage = data["stage"]?.string { progress(stageTitle(stage)) }
            if let status = data["status"]?.string, ["done", "failed", "canceled"].contains(status) { wake.continuation.yield() }
        }
        defer { RealtimeClient.shared.removeImportListener(listener) }

        let started = Date()
        var current = job
        while true {
            if let stage = current["stage"]?.string { progress(stageTitle(stage)) }
            switch current["status"]?.string {
            case "done":
                NSLog("[AI] Job \(jobID) done (\(current["result"]?["method"]?.string ?? "?"), cached: \(current["cached"]?.bool == true))")
                return current
            case "failed", "canceled":
                let code = current["error"]?["code"]?.string ?? "internal"
                if code == "ai_not_allowed" { account.markAINotAllowed() }
                NSLog("[AI] Job \(jobID) failed: \(code)")
                throw Failure(code: code, message: message(code: code, fallback: current["error"]?["message"]?.string))
            default:
                break
            }
            let wait: Double = Date().timeIntervalSince(started) < 30 ? 2 : 5
            await withTaskGroup(of: Void.self) { group in
                group.addTask { try? await Task.sleep(for: .seconds(wait)) }
                group.addTask { var it = wake.stream.makeAsyncIterator(); _ = await it.next() }
                await group.next()
                group.cancelAll()
            }
            if Task.isCancelled {
                try? await api.cancelImport(jobID)
                throw CancellationError()
            }
            do { current = try await api.importJob(jobID) } catch let e as PankoAPIError where e.status == 0 {
                continue // momentarily offline: retry
            } catch let e as PankoAPIError { throw failure(e) }
        }
    }

    /// App units setting; "original" → the system one (AR §6.8).
    static var unitsPreference: String {
        let pref = UnitSystem(rawValue: UserDefaults.standard.string(forKey: Prefs.units) ?? "") ?? .original
        switch pref {
        case .metric: return "metric"
        case .imperial: return "imperial"
        // by region, whatever the language: US customary in the US, Liberia and Myanmar; metric elsewhere
        // (the UK's mixed system counts as metric, like core's defaultUnitsForLocale)
        case .original: return ["US", "LR", "MM"].contains(Locale.current.region?.identifier ?? "") ? "imperial" : "metric"
        }
    }

    /// Panko Recipe JSON → draft. Photos are already in the space (blobs): they're downloaded for the editor.
    @MainActor
    static func draft(from recipe: JSONValue, spaceID: String, api: PankoAPI, folder: UUID?) async -> RecipeDraft {
        let flat = RecordFormat.localData(.recipe, values: recipe.object ?? [:])
        var d = RecipeDraft()
        d.title = flat["title"]?.string ?? ""
        d.summary = flat["summary"]?.string ?? ""
        d.sourceURL = flat["sourceUrl"]?.string ?? ""
        d.sourceName = flat["sourceName"]?.string ?? ""
        d.servings = (flat["servings"]?.int).flatMap { $0 > 0 ? $0 : nil } ?? 4
        d.prepMinutes = flat["prepMinutes"]?.int ?? 0
        d.cookMinutes = flat["cookMinutes"]?.int ?? 0
        d.ingredientsText = flat["ingredientsText"]?.string ?? ""
        d.stepsText = flat["stepsText"]?.string ?? ""
        d.notes = flat["notes"]?.string ?? ""
        d.nutrition = flat["nutrition"]?.string ?? ""
        d.collectionIDs = folder.map { [$0] } ?? []
        let hashes = (recipe["images"]?.array ?? []).compactMap { $0["hash"]?.string }
        for (i, hash) in hashes.prefix(10).enumerated() {
            guard let data = try? await api.getBlob(spaceId: spaceID, hash: hash) else {
                if i == 0 { d.imageHash = hash } else { d.extraImageHashes.append(hash) } // will be downloaded on sync
                continue
            }
            if i == 0 { d.imageData = data; d.imageHash = hash } else { d.extraImageHashes.append(PhotoStore.save(data)) }
        }
        return d
    }

    // MARK: Texts

    @MainActor
    static func failure(_ e: PankoAPIError) -> Failure {
        switch (e.status, e.code) {
        case (403, "ai_not_allowed"):
            AccountStore.shared.markAINotAllowed()
            return Failure(code: "ai_not_allowed", message: String(localized: "Tu cuenta no tiene la importación con IA activada."))
        case (429, "quota_exceeded"):
            return Failure(code: "quota_exceeded", message: String(localized: "Has agotado la importación con IA de hoy. Vuelve a intentarlo mañana."))
        case (429, _):
            return Failure(code: "rate_limited", message: String(localized: "Demasiadas importaciones seguidas. Espera un momento."))
        case (0, _):
            return Failure(code: "network", message: String(localized: "No hay conexión con el servidor."))
        default:
            return Failure(code: e.code, message: e.message.isEmpty ? String(localized: "No se pudo importar la receta.") : e.message)
        }
    }

    static func message(code: String, fallback: String?) -> String {
        switch code {
        case "not_a_recipe": String(localized: "No se ha encontrado ninguna receta.")
        case "fetch_failed": String(localized: "No se pudo descargar el contenido.")
        case "blocked_url": String(localized: "Ese enlace no se puede importar.")
        case "too_large": String(localized: "El archivo es demasiado grande.")
        case "timeout": String(localized: "La importación ha tardado demasiado. Inténtalo de nuevo.")
        case "unsupported_media": String(localized: "Ese tipo de archivo no se puede importar.")
        case "video_unavailable": String(localized: "El vídeo no está disponible (puede ser privado).")
        case "extraction_failed": String(localized: "No se pudo extraer la receta.")
        case "ai_not_allowed": String(localized: "Tu cuenta no tiene la importación con IA activada.")
        case "quota_exceeded": String(localized: "Has agotado la importación con IA de hoy. Vuelve a intentarlo mañana.")
        case "canceled": String(localized: "Importación cancelada.")
        default: fallback ?? String(localized: "No se pudo importar la receta.")
        }
    }

    static func stageTitle(_ stage: String) -> String {
        switch stage {
        case "uploading": String(localized: "Enviando…")
        case "fetching_page": String(localized: "Descargando la página…")
        case "reading_client_content", "reading_structured_data", "reading_metadata", "reading_description": String(localized: "Leyendo el contenido…")
        case "selecting_frames", "reading_frames": String(localized: "Mirando los fotogramas…")
        case "ocr": String(localized: "Leyendo el texto…")
        case "ai_extraction", "ai_escalation": String(localized: "Extrayendo la receta con IA…")
        case "validating": String(localized: "Revisando la receta…")
        case "saving_images", "saving_recipe": String(localized: "Guardando las fotos…")
        default: String(localized: "Importando…")
        }
    }

    /// Quota line when few are left (≤ 5).
    @MainActor
    static func quotaNote(_ kind: String = "ai") -> String? {
        guard let n = AccountStore.shared.quotaRemaining(kind), n <= 5 else { return nil }
        return n == 0 ? String(localized: "No te quedan importaciones con IA hoy.") : String(localized: "Te quedan \(n) importaciones con IA hoy.")
    }
}

private extension String {
    var nilIfBlank: String? {
        let t = trimmingCharacters(in: .whitespacesAndNewlines)
        return t.isEmpty ? nil : t
    }
}

extension UIImage {
    func resizedForUpload(maxSide: CGFloat) -> UIImage {
        let longest = max(size.width, size.height)
        guard longest > maxSide else { return self }
        let scale = maxSide / longest
        let target = CGSize(width: (size.width * scale).rounded(), height: (size.height * scale).rounded())
        let format = UIGraphicsImageRendererFormat()
        format.scale = 1
        return UIGraphicsImageRenderer(size: target, format: format).image { _ in draw(in: CGRect(origin: .zero, size: target)) }
    }

    /// JPEG under `bytes`, lowering size and quality if needed.
    func jpegUnder(bytes: Int) -> Data? {
        var side: CGFloat = 1600
        while side >= 400 {
            for q in [0.8, 0.6] as [CGFloat] {
                if let d = resizedForUpload(maxSide: side).jpegData(compressionQuality: q), d.count <= bytes { return d }
            }
            side *= 0.75
        }
        return nil
    }
}

/// AI import state for the screens (progress, error, draft).
@MainActor
@Observable
final class AIImportRun {
    var running = false
    var stage = ""
    var error: String?
    var draft: RecipeDraft?
    private var task: Task<Void, Never>?

    func start(folder: UUID?, input: @escaping (PankoAPI) async throws -> JSONValue) {
        guard !running else { return }
        running = true
        error = nil
        stage = AIImport.stageTitle("uploading")
        task = Task {
            defer { running = false }
            do {
                draft = try await AIImport.run(folder: folder, progress: { [weak self] in self?.stage = $0 }, input: input)
            } catch is CancellationError {
            } catch {
                self.error = error.localizedDescription
            }
        }
    }

    func cancel() {
        task?.cancel()
        task = nil
        running = false
    }
}

/// AI import progress screen.
struct AIImportProgressView: View {
    let run: AIImportRun
    var title: LocalizedStringKey = "Importando con IA"
    /// Videos show only the loader (no step-by-step text).
    var showsStage = true
    var onCancel: () -> Void

    var body: some View {
        NavigationStack {
            VStack(spacing: 16) {
                Image(systemName: "sparkles")
                    .font(.system(size: 44, weight: .light))
                    .foregroundStyle(.tint)
                    .symbolEffect(.pulse, isActive: run.running)
                ProgressView()
                if showsStage {
                    Text(run.stage).font(.subheadline).foregroundStyle(.secondary).multilineTextAlignment(.center)
                }
            }
            .padding(24)
            .frame(maxWidth: .infinity, maxHeight: .infinity)
            .background(Color.screenBackground)
            .navigationTitle(title)
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Group {
                    Button("Cancelar") { run.cancel(); onCancel() }
                }.tint(.primary) }
            }
        }
        .accessibilityIdentifier("aiImportProgress")
    }
}

/// "From PDF…" (only with AI for files): picks the PDF and opens the editor with the extracted recipe.
struct PDFImportView: View {
    var folder: UUID?
    var onCreate: (Recipe) -> Void

    @Environment(\.dismiss) private var dismiss
    @State private var run = AIImportRun()
    @State private var showPicker = true
    @State private var didPick = false

    var body: some View {
        if let draft = run.draft {
            RecipeEditorView(recipe: nil, draft: draft) { recipe in
                dismiss()
                onCreate(recipe)
            }
        } else if run.running {
            AIImportProgressView(run: run) { dismiss() }
        } else {
            NavigationStack {
                VStack(spacing: 16) {
                    Image(systemName: "doc.richtext")
                        .font(.system(size: 44, weight: .light))
                        .foregroundStyle(.tint)
                    Text("Elige un PDF con una receta. Panko la extraerá con IA para que la revises.")
                        .font(.subheadline).foregroundStyle(.secondary).multilineTextAlignment(.center)
                    if let error = run.error {
                        Label(error, systemImage: "exclamationmark.triangle").font(.footnote).foregroundStyle(.red)
                    }
                    if let note = AIImport.quotaNote() { Text(note).font(.footnote).foregroundStyle(.secondary) }
                    Button("Elegir PDF") { showPicker = true }
                        .accentProminentButton().buttonBorderShape(.capsule).controlSize(.large)
                }
                .padding(24)
                .frame(maxWidth: .infinity, maxHeight: .infinity)
                .background(Color.screenBackground)
                .navigationTitle("Desde PDF")
                .navigationBarTitleDisplayMode(.inline)
                .toolbar { ToolbarItem(placement: .cancellationAction) { Group { Button("Cancelar") { dismiss() } }.tint(.primary) } }
            }
            .pankoFileImporter(isPresented: $showPicker, allowedContentTypes: [.pdf]) { result in
                guard case .success(let url) = result else { return }
                let access = url.startAccessingSecurityScopedResource()
                defer { if access { url.stopAccessingSecurityScopedResource() } }
                guard let data = try? Data(contentsOf: url) else { run.error = String(localized: "No se pudo leer el PDF."); return }
                guard data.count <= 25_000_000 else { run.error = String(localized: "El PDF es demasiado grande (máximo 25 MB)."); return }
                let name = url.lastPathComponent
                run.start(folder: folder) { api in try await AIImport.pdfInput(data, filename: name, api: api) }
            }
        }
    }
}
