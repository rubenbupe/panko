import SwiftUI
import WebKit
import AVFoundation
import PankoKit

/// Recipe draft from what was captured from the video. Without AI: the description goes through the text parser;
/// if it has no ingredients, it stays as notes. Later, audio and frames will go to the server's AI import.
enum VideoImportDraft {
    static func make(from c: VideoCaptureResult, folder: UUID?) -> RecipeDraft {
        let caption = (c.caption ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
        // Photo carousel: the recipe is usually written on the images.
        let body = [c.photoText ?? "", caption].filter { !$0.isEmpty }.joined(separator: "\n\n")
        var recipe = TextRecipeParser.parse(body)
        if recipe.ingredientsText.isEmpty {
            recipe = ImportedRecipe()
            recipe.notes = body
        }
        if let transcript = c.transcript, !transcript.isEmpty {
            recipe.notes = [recipe.notes, String(localized: "Transcripción:") + "\n" + transcript].filter { !$0.isEmpty }.joined(separator: "\n\n")
        }
        let fallbackTitle = c.title ?? caption.components(separatedBy: .newlines).first ?? ""
        if recipe.title.isEmpty || recipe.title == caption || recipe.title == body { recipe.title = String(fallbackTitle.prefix(80)) }
        if recipe.title.isEmpty { recipe.title = String(localized: "Receta de \(c.platform.name)") }
        recipe.sourceURL = c.pageURL
        recipe.sourceName = c.author.map { "\(c.platform.name) · \($0)" } ?? c.platform.name
        let photo = c.photos.first?.jpegForStorage() ?? c.thumbnail.flatMap(PhotoLimits.storageJPEG) ?? c.frames.first?.jpegForStorage()
        return RecipeDraft(imported: recipe, imageData: photo, folder: folder)
    }
}

/// Report of what could be extracted from the video on the phone (prototype: to see what works on each platform).
struct VideoCaptureReportView: View {
    let result: VideoCaptureResult
    var onContinue: () -> Void
    var onCancel: () -> Void

    var body: some View {
        NavigationStack {
            List {
                Section {
                    HStack(spacing: 12) {
                        if let data = result.thumbnail, let image = UIImage(data: data) {
                            Image(uiImage: image).resizable().scaledToFill()
                                .frame(width: 56, height: 74)
                                .clipShape(RoundedRectangle(cornerRadius: 10, style: .continuous))
                        }
                        VStack(alignment: .leading, spacing: 2) {
                            Text(result.platform.name).font(.headline)
                            if let author = result.author { Text(author).font(.subheadline).foregroundStyle(.secondary) }
                            if let d = result.duration { Text(Self.time(d)).font(.footnote).foregroundStyle(.secondary).monospacedDigit() }
                        }
                    }
                }
                Section("Obtenido en el móvil") {
                    row("Descripción", ok: !(result.caption ?? "").isEmpty, detail: (result.caption?.count).map { String(localized: "\($0) caracteres") })
                    if result.platform == .youtube {
                        row("Subtítulos", ok: !(result.transcript ?? "").isEmpty, detail: (result.transcript?.count).map { String(localized: "\($0) caracteres") })
                    }
                    if !result.photos.isEmpty {
                        row("Fotos", ok: true, detail: "\(result.photos.count)")
                        row("Texto de las fotos", ok: result.photoText != nil, detail: result.photoText.map { String(localized: "\($0.count) caracteres") })
                    } else {
                    row("Vídeo descargado", ok: result.videoBytes != nil, detail: result.videoBytes.map(Self.size))
                    row("Audio extraído", ok: result.audioFile != nil, detail: result.audioBytes.map(Self.size))
                    row("Fotogramas", ok: !result.frames.isEmpty, detail: result.frames.isEmpty ? nil : "\(result.frames.count)")
                    }
                }
                if !result.frames.isEmpty || !result.photos.isEmpty {
                    Section {
                        ScrollView(.horizontal, showsIndicators: false) {
                            HStack(spacing: 8) {
                                ForEach(Array((result.photos.isEmpty ? result.frames : result.photos).enumerated()), id: \.offset) { _, frame in
                                    Image(uiImage: frame).resizable().scaledToFill()
                                        .frame(width: 72, height: 110)
                                        .clipShape(RoundedRectangle(cornerRadius: 8, style: .continuous))
                                }
                            }
                        }
                        .listRowInsets(EdgeInsets(top: 10, leading: 16, bottom: 10, trailing: 16))
                    }
                }
                if let audio = result.audioFile {
                    Section { AudioPreviewRow(url: audio) }
                }
                if let caption = result.caption, !caption.isEmpty {
                    Section("Descripción") { Text(caption).font(.subheadline).textSelection(.enabled) }
                }
                if let text = result.photoText {
                    Section("Texto de las fotos") { Text(text).font(.subheadline).lineLimit(20).textSelection(.enabled) }
                }
                if let transcript = result.transcript, !transcript.isEmpty {
                    Section("Subtítulos") { Text(transcript).font(.subheadline).lineLimit(12) }
                }
                if !result.notes.isEmpty {
                    Section("Avisos") { ForEach(result.notes, id: \.self) { Text($0).font(.footnote).foregroundStyle(.secondary) } }
                }
            }
            .navigationTitle(result.photos.isEmpty ? "Vídeo" : "Fotos")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Group { Button("Cancelar", action: onCancel) }.tint(.primary) }
                ToolbarItem(placement: .confirmationAction) { Button("Crear receta", action: onContinue).fontWeight(.semibold) }
            }
        }
    }

    private func row(_ title: LocalizedStringKey, ok: Bool, detail: String?) -> some View {
        HStack {
            Image(systemName: ok ? "checkmark.circle.fill" : "xmark.circle")
                .foregroundStyle(ok ? Color.green : Color.secondary)
            Text(title)
            Spacer()
            if let detail { Text(detail).foregroundStyle(.secondary).monospacedDigit() }
        }
    }

    static func size(_ bytes: Int) -> String { ByteCountFormatter.string(fromByteCount: Int64(bytes), countStyle: .file) }
    static func time(_ s: Double) -> String { String(format: "%d:%02d", Int(s) / 60, Int(s) % 60) }
}

/// Plays the extracted audio (to check it's the video's).
private struct AudioPreviewRow: View {
    let url: URL
    @State private var player: AVAudioPlayer?
    @State private var playing = false

    var body: some View {
        Button {
            if playing { player?.stop(); playing = false; return }
            try? AVAudioSession.sharedInstance().setCategory(.playback)
            player = try? AVAudioPlayer(contentsOf: url)
            playing = player?.play() ?? false
        } label: {
            Label(playing ? "Parar audio" : "Escuchar el audio extraído", systemImage: playing ? "stop.fill" : "play.fill")
        }
        .onDisappear { player?.stop() }
    }
}

/// Instagram sign-in inside Panko. The session stays in the phone's web view store
/// and is only used to read reels when importing; it's never sent to the Panko server.
struct InstagramLoginView: View {
    @Environment(\.dismiss) private var dismiss

    var body: some View {
        NavigationStack {
            InstagramWebView { dismiss() }
                .ignoresSafeArea(edges: .bottom)
                .navigationTitle("Instagram")
                .navigationBarTitleDisplayMode(.inline)
                .toolbar { ToolbarItem(placement: .cancellationAction) { Group { Button("Cerrar") { dismiss() } }.tint(.primary) } }
        }
    }

    /// Is there a saved Instagram session?
    @MainActor
    static func isLoggedIn() async -> Bool {
        await WKWebsiteDataStore.default().httpCookieStore.allCookies()
            .contains { $0.name == "sessionid" && $0.domain.contains("instagram.com") && ($0.expiresDate ?? .distantFuture) > Date() }
    }

    @MainActor
    static func logOut() async {
        let store = WKWebsiteDataStore.default()
        let records = await store.dataRecords(ofTypes: WKWebsiteDataStore.allWebsiteDataTypes())
        await store.removeData(ofTypes: WKWebsiteDataStore.allWebsiteDataTypes(),
                               for: records.filter { $0.displayName.contains("instagram") })
    }
}

private struct InstagramWebView: UIViewRepresentable {
    var onLoggedIn: () -> Void

    func makeCoordinator() -> Coordinator { Coordinator(onLoggedIn: onLoggedIn) }

    func makeUIView(context: Context) -> WKWebView {
        let config = WKWebViewConfiguration()
        config.websiteDataStore = .default()
        let web = WKWebView(frame: .zero, configuration: config)
        web.navigationDelegate = context.coordinator
        web.load(URLRequest(url: URL(string: "https://www.instagram.com/accounts/login/")!))
        return web
    }

    func updateUIView(_ uiView: WKWebView, context: Context) {}

    final class Coordinator: NSObject, WKNavigationDelegate {
        let onLoggedIn: () -> Void
        init(onLoggedIn: @escaping () -> Void) { self.onLoggedIn = onLoggedIn }

        func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
            Task { @MainActor in
                if await InstagramLoginView.isLoggedIn() { onLoggedIn() }
            }
        }
    }
}

/// Settings → Import / Export → Instagram.
struct InstagramSessionRow: View {
    @State private var loggedIn = false
    @State private var showLogin = false

    var body: some View {
        HStack {
            Label("Instagram", systemImage: "camera")
            Spacer()
            if loggedIn {
                Button("Cerrar sesión", role: .destructive) {
                    Task { await InstagramLoginView.logOut(); loggedIn = await InstagramLoginView.isLoggedIn() }
                }
            } else {
                Button("Iniciar sesión") { showLogin = true }
            }
        }
        .task { loggedIn = await InstagramLoginView.isLoggedIn() }
        .sheet(isPresented: $showLogin, onDismiss: { Task { loggedIn = await InstagramLoginView.isLoggedIn() } }) {
            InstagramLoginView()
        }
    }
}
