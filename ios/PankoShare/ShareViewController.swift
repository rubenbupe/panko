import UIKit
import UniformTypeIdentifiers
import PankoKit

/// "Share → Panko" extension.
/// - Photos, a PDF, a `.panko` file or plain text without a link: copied into the App Group's share inbox
///   (`ShareInbox`), then Panko opens at `panko://import?file=<token>` and runs its file import (scan, PDF, text or
///   `.panko`). Needs the App Group (paid Apple team, `PANKO_PAID_TEAM = YES`).
/// - A link (TikTok, Instagram, YouTube or any website): Panko opens at `panko://import?url=…`. This is all the
///   extension does without an App Group (free team): there is no shared container, everything goes in the URL.
final class ShareViewController: UIViewController {
    /// Exported by the app (Panko-Info.plist, docs/PANKO-FORMAT.md).
    private static let pankoType = "app.panko.archive"
    private static let maxImages = 10

    private lazy var inbox: URL? = ShareInbox.root(appGroup: Bundle.main.object(forInfoDictionaryKey: "PankoAppGroup") as? String)

    override func viewDidLoad() {
        super.viewDidLoad()
        view.backgroundColor = .clear
    }

    override func viewDidAppear(_ animated: Bool) {
        super.viewDidAppear(animated)
        Task { await handle() }
    }

    private var providers: [NSItemProvider] {
        (extensionContext?.inputItems as? [NSExtensionItem] ?? []).flatMap { $0.attachments ?? [] }
    }

    private func handle() async {
        if let inbox {
            ShareInbox.purge(in: inbox)
            let files = await sharedFiles()
            if !files.isEmpty { return await deposit(files, in: inbox) }
        }
        if let link = await sharedURL() { return await open(link: link) }
        if let inbox, let text = await sharedText() {
            return await deposit([ShareInbox.Item(name: "text.txt", source: .data(Data(text.utf8)))], in: inbox)
        }
        fail(String(localized: "No he encontrado ningún enlace en lo que has compartido."))
    }

    private func open(link: URL) async {
        var components = URLComponents()
        components.scheme = "panko"
        components.host = "import"
        components.queryItems = [URLQueryItem(name: "url", value: link.absoluteString)]
        guard let target = components.url else { return fail(String(localized: "Enlace no válido.")) }

        if await openContainingApp(target) {
            extensionContext?.completeRequest(returningItems: nil)
        } else {
            // Plan B: Panko detects links on the clipboard when it opens.
            UIPasteboard.general.url = link
            fail(String(localized: "He copiado el enlace. Abre Panko para importarlo."), title: String(localized: "Enlace copiado"))
        }
    }

    private func deposit(_ items: [ShareInbox.Item], in inbox: URL) async {
        guard let token = try? ShareInbox.deposit(items, in: inbox) else {
            return fail(String(localized: "No he podido leer lo que has compartido."))
        }
        if await openContainingApp(ShareInbox.importURL(token: token)) {
            extensionContext?.completeRequest(returningItems: nil)
        } else {
            // The files wait in the inbox (purged after a day); there is nothing to hand over on the clipboard.
            fail(String(localized: "No he podido abrir Panko. Ábrelo y vuelve a compartirlo."))
        }
    }

    /// Up to 10 images, or else the first PDF or `.panko` file. Copied while the provider's temporary file exists.
    private func sharedFiles() async -> [ShareInbox.Item] {
        var images: [ShareInbox.Item] = []
        for p in providers where p.hasItemConformingToTypeIdentifier(UTType.image.identifier) && images.count < Self.maxImages {
            if let item = await load(p, type: UTType.image.identifier) { images.append(item) }
        }
        if !images.isEmpty { return images }
        for type in [UTType.pdf.identifier, Self.pankoType] {
            for p in providers where p.hasItemConformingToTypeIdentifier(type) {
                if let item = await load(p, type: type) { return [item] }
            }
        }
        // Files app: a `.panko` file can arrive as a plain file URL when the type isn't registered yet.
        for p in providers where p.hasItemConformingToTypeIdentifier(UTType.fileURL.identifier) {
            if let url = try? await p.loadItem(forTypeIdentifier: UTType.fileURL.identifier) as? URL,
               url.isFileURL, url.pathExtension.lowercased() == "panko" {
                let access = url.startAccessingSecurityScopedResource()
                defer { if access { url.stopAccessingSecurityScopedResource() } }
                if let data = try? Data(contentsOf: url) { return [ShareInbox.Item(name: url.lastPathComponent, source: .data(data))] }
            }
        }
        return []
    }

    /// Reads the provider's file representation into memory (its temporary file is gone once the callback returns).
    private func load(_ provider: NSItemProvider, type: String) async -> ShareInbox.Item? {
        let fallbackExtension = UTType(type)?.preferredFilenameExtension
        return await withCheckedContinuation { c in
            _ = provider.loadFileRepresentation(forTypeIdentifier: type) { url, _ in
                guard let url, let data = try? Data(contentsOf: url) else { return c.resume(returning: nil) }
                let suggested = provider.suggestedName.map { name in
                    (name as NSString).pathExtension.isEmpty && !url.pathExtension.isEmpty ? "\(name).\(url.pathExtension)" : name
                }
                let name = ShareInbox.safeFileName(suggested ?? url.lastPathComponent, fallbackExtension: url.pathExtension.isEmpty ? fallbackExtension : url.pathExtension)
                c.resume(returning: ShareInbox.Item(name: name, source: .data(data)))
            }
        }
    }

    /// First http(s) link: URL attachment, or text with a link inside (TikTok and Instagram share text).
    private func sharedURL() async -> URL? {
        for p in providers where p.hasItemConformingToTypeIdentifier(UTType.url.identifier) {
            if let url = try? await p.loadItem(forTypeIdentifier: UTType.url.identifier) as? URL,
               ["http", "https"].contains(url.scheme?.lowercased() ?? "") { return url }
        }
        for p in providers where p.hasItemConformingToTypeIdentifier(UTType.plainText.identifier) {
            if let text = try? await p.loadItem(forTypeIdentifier: UTType.plainText.identifier) as? String,
               let url = Self.firstLink(in: text) { return url }
        }
        let texts = (extensionContext?.inputItems as? [NSExtensionItem] ?? []).compactMap { $0.attributedContentText?.string }
        return texts.lazy.compactMap(Self.firstLink).first
    }

    /// Shared plain text (a recipe copied from anywhere), when it has no link.
    private func sharedText() async -> String? {
        var parts: [String] = []
        for p in providers where p.hasItemConformingToTypeIdentifier(UTType.plainText.identifier) {
            if let text = try? await p.loadItem(forTypeIdentifier: UTType.plainText.identifier) as? String { parts.append(text) }
        }
        if parts.isEmpty {
            parts = (extensionContext?.inputItems as? [NSExtensionItem] ?? []).compactMap { $0.attributedContentText?.string }
        }
        let text = parts.joined(separator: "\n\n").trimmingCharacters(in: .whitespacesAndNewlines)
        return text.isEmpty ? nil : text
    }

    static func firstLink(in text: String) -> URL? {
        guard let detector = try? NSDataDetector(types: NSTextCheckingResult.CheckingType.link.rawValue) else { return nil }
        return detector.matches(in: text, range: NSRange(text.startIndex..., in: text))
            .compactMap(\.url).first { ["http", "https"].contains($0.scheme?.lowercased() ?? "") }
    }

    /// Extensions don't have `UIApplication.shared`; look for the application in the responder chain.
    @MainActor
    private func openContainingApp(_ url: URL) async -> Bool {
        #if targetEnvironment(macCatalyst)
        // macOS lets any extension open URLs through its context (there's no UIApplication in the chain).
        if let context = extensionContext {
            return await withCheckedContinuation { c in context.open(url) { c.resume(returning: $0) } }
        }
        #endif
        var responder: UIResponder? = self
        while let r = responder {
            if let app = r as? UIApplication {
                return await withCheckedContinuation { c in
                    app.open(url, options: [:]) { c.resume(returning: $0) }
                }
            }
            responder = r.next
        }
        return false
    }

    @MainActor
    private func fail(_ message: String, title: String = "Panko") {
        let alert = UIAlertController(title: title, message: message, preferredStyle: .alert)
        alert.addAction(UIAlertAction(title: String(localized: "OK"), style: .default) { [weak self] _ in
            self?.extensionContext?.completeRequest(returningItems: nil)
        })
        present(alert, animated: true)
    }
}
