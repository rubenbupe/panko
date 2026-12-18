import SwiftUI
import UniformTypeIdentifiers
#if targetEnvironment(macCatalyst)
import UIKit
#endif

extension View {
    /// `.fileImporter` that also works on Mac. On Mac Catalyst SwiftUI's importer silently does nothing when
    /// another importer/exporter lives in the same hierarchy or when it is attached inside a list row, so
    /// there the system open panel is presented directly from the key window.
    func pankoFileImporter(isPresented: Binding<Bool>, allowedContentTypes: [UTType],
                           onCompletion: @escaping (Result<URL, Error>) -> Void) -> some View {
        modifier(PankoFileImporter(isPresented: isPresented, types: allowedContentTypes, multiple: false) { result in
            onCompletion(result.flatMap { urls in
                urls.first.map(Result.success) ?? .failure(CocoaError(.userCancelled))
            })
        })
    }

    func pankoFileImporter(isPresented: Binding<Bool>, allowedContentTypes: [UTType], allowsMultipleSelection: Bool,
                           onCompletion: @escaping (Result<[URL], Error>) -> Void) -> some View {
        modifier(PankoFileImporter(isPresented: isPresented, types: allowedContentTypes,
                                   multiple: allowsMultipleSelection, onCompletion: onCompletion))
    }
}

extension View {
    /// `.fileExporter` for a `.panko` file that also works on Mac (see `pankoFileImporter`).
    func pankoFileExporter(document: Binding<PankoFile?>, defaultFilename: String,
                           onError: @escaping (Error) -> Void) -> some View {
        modifier(PankoFileExporter(document: document, filename: defaultFilename, onError: onError))
    }
}

private struct PankoFileExporter: ViewModifier {
    @Binding var document: PankoFile?
    let filename: String
    let onError: (Error) -> Void

    func body(content: Content) -> some View {
        #if targetEnvironment(macCatalyst)
        content.onChange(of: document != nil) { _, presented in
            guard presented, let data = document?.data else { return }
            let url = FileManager.default.temporaryDirectory
                .appendingPathComponent(filename).appendingPathExtension(for: .pankoArchive)
            do {
                try data.write(to: url, options: .atomic)
            } catch {
                document = nil
                onError(error)
                return
            }
            MacDocumentPicker.present(UIDocumentPickerViewController(forExporting: [url], asCopy: true)) { _ in
                document = nil
                try? FileManager.default.removeItem(at: url)
            }
        }
        #else
        content.fileExporter(isPresented: Binding(get: { document != nil }, set: { if !$0 { document = nil } }),
                             document: document, contentType: .pankoArchive, defaultFilename: filename) { result in
            if case .failure(let error) = result { onError(error) }
        }
        #endif
    }
}

private struct PankoFileImporter: ViewModifier {
    @Binding var isPresented: Bool
    let types: [UTType]
    let multiple: Bool
    let onCompletion: (Result<[URL], Error>) -> Void

    func body(content: Content) -> some View {
        #if targetEnvironment(macCatalyst)
        content.onChange(of: isPresented) { _, presented in
            guard presented else { return }
            let picker = UIDocumentPickerViewController(forOpeningContentTypes: types, asCopy: true)
            picker.allowsMultipleSelection = multiple
            MacDocumentPicker.present(picker) { urls in
                isPresented = false
                if let urls { onCompletion(.success(urls)) }
            }
        }
        #else
        content.fileImporter(isPresented: $isPresented, allowedContentTypes: types,
                             allowsMultipleSelection: multiple, onCompletion: onCompletion)
        #endif
    }
}

#if targetEnvironment(macCatalyst)
/// Presents the system open/save panel. Opened files are copied into the app's sandbox (`asCopy`), so
/// callers can read them without security-scoped access.
@MainActor
private final class MacDocumentPicker: NSObject, UIDocumentPickerDelegate {
    private static var current: MacDocumentPicker?
    private let completion: ([URL]?) -> Void

    private init(completion: @escaping ([URL]?) -> Void) {
        self.completion = completion
    }

    static func present(_ picker: UIDocumentPickerViewController, completion: @escaping ([URL]?) -> Void) {
        guard let presenter = topViewController() else {
            completion(nil)
            return
        }
        let delegate = MacDocumentPicker(completion: completion)
        picker.delegate = delegate
        current = delegate
        presenter.present(picker, animated: true)
    }

    private static func topViewController() -> UIViewController? {
        let scenes = UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }
        let windows = scenes.sorted { a, _ in a.activationState == .foregroundActive }.flatMap(\.windows)
        var top = (windows.first(where: \.isKeyWindow) ?? windows.first)?.rootViewController
        while let presented = top?.presentedViewController, !presented.isBeingDismissed { top = presented }
        return top
    }

    func documentPicker(_ controller: UIDocumentPickerViewController, didPickDocumentsAt urls: [URL]) {
        finish(urls)
    }

    func documentPickerWasCancelled(_ controller: UIDocumentPickerViewController) {
        finish(nil)
    }

    private func finish(_ urls: [URL]?) {
        completion(urls)
        Self.current = nil
    }
}
#endif
