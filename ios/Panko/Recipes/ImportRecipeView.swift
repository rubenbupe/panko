import SwiftUI
import SwiftData
import PankoKit

/// "From link…": URL (with clipboard detection) → `RecipeImporter` → editor to review.
struct ImportRecipeView: View {
    var folder: UUID? = nil
    var initialURL: String = ""
    /// Imports as soon as it appears (e.g. from the clipboard prompt or "Save recipe" in Discover).
    var autoStart = false
    var onCreate: (Recipe) -> Void

    @Environment(\.dismiss) private var dismiss
    @Environment(\.modelContext) private var context
    @AppStorage(Prefs.clipboardDetection) private var clipboardDetection = true
    @State private var urlText = ""
    @State private var isLoading = false
    @State private var error: String?
    @State private var draft: RecipeDraft?
    @State private var video: VideoCaptureResult?
    @State private var showInstagramLogin = false
    @State private var hasClipboardURL = false
    @State private var didStart = false
    /// Server-side AI import (fallback for links and videos, AR §8.9).
    @State private var aiRun = AIImportRun()
    @FocusState private var focused: Bool

    var body: some View {
        if let draft {
            RecipeEditorView(recipe: nil, draft: draft) { recipe in
                dismiss()
                onCreate(recipe)
                FeedOffer.shared.check(sourceURL: recipe.sourceURL ?? urlText, context: context)
            }
        } else if let aiDraft = aiRun.draft {
            RecipeEditorView(recipe: nil, draft: aiDraft) { recipe in
                dismiss()
                onCreate(recipe)
                FeedOffer.shared.check(sourceURL: recipe.sourceURL ?? urlText, context: context)
            }
        } else if aiRun.running {
            AIImportProgressView(run: aiRun, showsStage: video == nil) { if video == nil { dismiss() } }
        } else if let video {
            VideoCaptureReportView(result: withAIError(video)) {
                draft = VideoImportDraft.make(from: video, folder: folder)
            } onCancel: { dismiss() }
        } else {
            NavigationStack {
                ScrollView {
                    VStack(spacing: 18) {
                        Image(systemName: "safari")
                            .font(.system(size: 44, weight: .light))
                            .foregroundStyle(.tint)
                            .padding(.top, 24)
                        Text("Pega el enlace de una receta y Panko extraerá ingredientes, pasos, tiempos y fotos.")
                            .font(.subheadline)
                            .foregroundStyle(.secondary)
                            .multilineTextAlignment(.center)

                        if hasClipboardURL, urlText.isEmpty {
                            HStack(spacing: 10) {
                                Image(systemName: "doc.on.clipboard.fill").foregroundStyle(.tint)
                                VStack(alignment: .leading, spacing: 2) {
                                    Text("Enlace en el portapapeles").font(.subheadline.weight(.semibold))
                                    Text("Pégalo para importar la receta.").font(.footnote).foregroundStyle(.secondary)
                                }
                                Spacer(minLength: 0)
                                PasteButton(payloadType: String.self) { strings in
                                    guard let s = strings.first else { return }
                                    Task { @MainActor in
                                        urlText = s.trimmingCharacters(in: .whitespacesAndNewlines)
                                        runImport()
                                    }
                                }
                                .labelStyle(.titleOnly)
                                .buttonBorderShape(.capsule)
                                .tint(.accentColor)
                            }
                            .padding(12)
                            .background(.tint.opacity(0.12), in: RoundedRectangle(cornerRadius: 14, style: .continuous))
                        }

                        HStack {
                            TextField("https://…", text: $urlText)
                                .keyboardType(.URL)
                                .textContentType(.URL)
                                .textInputAutocapitalization(.never)
                                .autocorrectionDisabled()
                                .focused($focused)
                                .submitLabel(.go)
                                .onSubmit(runImport)
                            if !urlText.isEmpty {
                                Button { urlText = "" } label: { Image(systemName: "xmark.circle.fill").foregroundStyle(.tertiary) }
                                    .accessibilityLabel("Borrar")
                            }
                            PasteButton(payloadType: String.self) { strings in
                                if let s = strings.first { urlText = s.trimmingCharacters(in: .whitespacesAndNewlines) }
                            }
                            .labelStyle(.iconOnly)
                            .buttonBorderShape(.capsule)
                        }
                        .padding(12)
                        .background(Color.cardBackground, in: RoundedRectangle(cornerRadius: 14, style: .continuous))

                        if let error = error ?? aiRun.error {
                            Label(error, systemImage: "exclamationmark.triangle")
                                .font(.footnote)
                                .foregroundStyle(.red)
                            if VideoPlatform(urlString: urlText) == .instagram {
                                Button("Iniciar sesión en Instagram") { showInstagramLogin = true }
                                    .font(.footnote.weight(.semibold))
                            }
                        }

                        Button(action: runImport) {
                            Group {
                                if isLoading {
                                    HStack(spacing: 8) { ProgressView().tint(Color.onBrand); Text("Importando…") }
                                } else {
                                    Text("Importar")
                                }
                            }
                            .font(.headline)
                            .frame(maxWidth: .infinity)
                            .padding(.vertical, 6)
                        }
                        .accentProminentButton()
                        .buttonBorderShape(.capsule)
                        .controlSize(.large)
                        .disabled(urlText.trimmingCharacters(in: .whitespaces).isEmpty || isLoading)
                    }
                    .padding(.horizontal, 20)
                    .frame(maxWidth: 560)
                    .frame(maxWidth: .infinity)
                }
                .background(Color.screenBackground)
                .sheet(isPresented: $showInstagramLogin) { InstagramLoginView() }
                .navigationTitle("Importar desde enlace")
                .navigationBarTitleDisplayMode(.inline)
                .toolbar {
                    ToolbarItem(placement: .cancellationAction) { Group { Button("Cancelar") { dismiss() } }.tint(.primary) }
                }
                .task {
                    guard !didStart else { return }
                    didStart = true
                    if !initialURL.isEmpty { urlText = initialURL }
                    if autoStart, !urlText.isEmpty { runImport(); return }
                    if clipboardDetection, urlText.isEmpty {
                        hasClipboardURL = await ClipboardRecipeURL.hasWebURL()
                    }
                    focused = !hasClipboardURL
                }
            }
            .presentationDetents([.medium, .large])
        }
    }

    private func runImport() {
        guard !isLoading, !urlText.trimmingCharacters(in: .whitespaces).isEmpty else { return }
        error = nil
        isLoading = true
        focused = false
        Task {
            defer { isLoading = false }
            do {
                if VideoPlatform(urlString: urlText) != nil {
                    let captured = try await VideoCapture.capture(urlText)
                    video = captured
                    // With AI for video: what was captured is sent to the server; if it fails, the local report remains.
                    if AccountStore.shared.aiAllows("video") {
                        aiRun.start(folder: folder) { api in try await AIImport.videoInput(captured, api: api) }
                    }
                    return
                }
                do {
                    let (recipe, image) = try await RecipeImporter.fetch(urlText)
                    draft = await RecipeImportService.draft(from: recipe, imageData: image, folder: folder)
                } catch {
                    // No readable recipe on the phone: server AI fallback uploading the HTML (kind: page).
                    guard AccountStore.shared.aiAllows("urlFallback") else { throw error }
                    NSLog("[AI] Local import failed (\(error.localizedDescription)); falling back to AI")
                    let url = urlText
                    aiRun.start(folder: folder) { api in try await AIImport.pageInput(url: url, api: api) }
                }
            } catch {
                self.error = error.localizedDescription
            }
        }
    }

    /// The video report shows why AI didn't work (if it was tried).
    private func withAIError(_ result: VideoCaptureResult) -> VideoCaptureResult {
        guard let e = aiRun.error else { return result }
        var r = result
        r.notes.insert(String(localized: "IA: \(e)"), at: 0)
        return r
    }
}

/// "Recipe detection": checks whether the clipboard seems to contain a web URL without reading it
/// (doesn't trigger the iOS privacy alert); the content is only read with the system "Paste" button.
enum ClipboardRecipeURL {
    static func hasWebURL() async -> Bool {
        let board = UIPasteboard.general
        guard board.hasURLs || board.hasStrings else { return false }
        let key: PartialKeyPath<UIPasteboard.DetectedValues> = \.probableWebURL
        guard let found = try? await board.detectedPatterns(for: [key]) else { return false }
        return found.contains(key)
    }
}

extension RecipeDraft: Hashable, Identifiable {
    var id: String { title + sourceURL }
    static func == (a: RecipeDraft, b: RecipeDraft) -> Bool { a.id == b.id }
    func hash(into hasher: inout Hasher) { hasher.combine(id) }
}

/// Save imported recipes without going through the editor (Discover → "Save recipe").
enum RecipeImportService {
    /// Downloads the photos (main and additional, compressed) and builds the draft.
    /// `imageData`: main photo already downloaded, if any.
    static func draft(from recipe: ImportedRecipe, imageData: Data? = nil, folder: UUID? = nil) async -> RecipeDraft {
        var main = imageData
        if main == nil, let url = recipe.imageURL {
            main = await RecipeImporter.downloadImages([url]).first
        }
        let compressed = main.flatMap(UIImage.init(data:))?.jpegForStorage()
        let extras = await RecipeImporter.downloadImages(recipe.extraImageURLs)
            .compactMap { UIImage(data: $0)?.jpegForStorage() }
            .filter { $0 != compressed }
        return RecipeDraft(imported: recipe, imageData: compressed, extraImages: extras, folder: folder)
    }

    @MainActor
    static func save(_ draft: RecipeDraft, in context: ModelContext) -> Recipe {
        let recipe = Recipe()
        context.insert(recipe)
        draft.apply(to: recipe)
        try? context.save()
        return recipe
    }

    /// Key for comparing links: without scheme, `www.`, query, fragment or trailing slash.
    static func linkKey(_ string: String?) -> String? {
        guard let string, let url = URL(string: string.trimmingCharacters(in: .whitespacesAndNewlines)),
              let host = url.host?.lowercased() else { return nil }
        let bareHost = host.hasPrefix("www.") ? String(host.dropFirst(4)) : host
        var path = url.path
        while path.hasSuffix("/") { path.removeLast() }
        return bareHost + path
    }

    /// Recipe already saved with the same source link.
    static func existing(sourceURL: String?, in recipes: [Recipe]) -> Recipe? {
        guard let key = linkKey(sourceURL) else { return nil }
        return recipes.first { !$0.trashed && !$0.offSpace && linkKey($0.sourceURL) == key }
    }
}
