import SwiftUI
import PhotosUI
import Vision
import VisionKit
import PankoKit

// MARK: - OCR (Vision)

enum TextRecognizer {
    /// Recognizes text in images (Spanish and English) and returns the lines in reading order.
    static func recognize(_ images: [UIImage]) async -> [String] {
        var lines: [String] = []
        for image in images {
            lines += await recognize(image)
            lines.append("")
        }
        return lines
    }

    static func recognize(_ image: UIImage) async -> [String] {
        guard let cg = image.normalizedForOCR().cgImage else { return [] }
        return await withCheckedContinuation { continuation in
            DispatchQueue.global(qos: .userInitiated).async {
                let request = VNRecognizeTextRequest()
                request.recognitionLevel = .accurate
                request.usesLanguageCorrection = true
                // Recipe text may be in any language with a lexicon (es-ES, en-US…).
                request.recognitionLanguages = Lexicons.lexiconLanguages.map(Lexicons.defaultRegion)
                let handler = VNImageRequestHandler(cgImage: cg, options: [:])
                do {
                    try handler.perform([request])
                    let observations = (request.results ?? []).sorted { a, b in
                        // Top to bottom (Vision uses a bottom-left origin) and left to right.
                        abs(a.boundingBox.midY - b.boundingBox.midY) > 0.01
                            ? a.boundingBox.midY > b.boundingBox.midY
                            : a.boundingBox.minX < b.boundingBox.minX
                    }
                    continuation.resume(returning: observations.compactMap { $0.topCandidates(1).first?.string })
                } catch {
                    continuation.resume(returning: [])
                }
            }
        }
    }
}

extension UIImage {
    /// "up" orientation and a reasonable long side so Vision works fast.
    func normalizedForOCR(maxSide: CGFloat = 2400) -> UIImage {
        let scale = min(1, maxSide / max(size.width, size.height))
        let target = CGSize(width: size.width * scale, height: size.height * scale)
        let format = UIGraphicsImageRendererFormat()
        format.scale = 1
        return UIGraphicsImageRenderer(size: target, format: format).image { _ in draw(in: CGRect(origin: .zero, size: target)) }
    }
}

// MARK: - Camera and document scanner

/// VisionKit document scanner (crops and straightens pages).
struct DocumentScannerView: UIViewControllerRepresentable {
    var onFinish: ([UIImage]) -> Void
    var onCancel: () -> Void

    static var isSupported: Bool { VNDocumentCameraViewController.isSupported }

    func makeUIViewController(context: Context) -> VNDocumentCameraViewController {
        let vc = VNDocumentCameraViewController()
        vc.delegate = context.coordinator
        return vc
    }

    func updateUIViewController(_ vc: VNDocumentCameraViewController, context: Context) {}
    func makeCoordinator() -> Coordinator { Coordinator(self) }

    final class Coordinator: NSObject, VNDocumentCameraViewControllerDelegate {
        let parent: DocumentScannerView
        init(_ parent: DocumentScannerView) { self.parent = parent }

        func documentCameraViewController(_ controller: VNDocumentCameraViewController, didFinishWith scan: VNDocumentCameraScan) {
            parent.onFinish((0..<scan.pageCount).map { scan.imageOfPage(at: $0) })
        }
        func documentCameraViewControllerDidCancel(_ controller: VNDocumentCameraViewController) { parent.onCancel() }
        func documentCameraViewController(_ controller: VNDocumentCameraViewController, didFailWithError error: Error) { parent.onCancel() }
    }
}

/// System camera to take a photo (recipe photos in the editor).
struct CameraPicker: UIViewControllerRepresentable {
    var onImage: (UIImage) -> Void
    @Environment(\.dismiss) private var dismiss

    static var isAvailable: Bool { UIImagePickerController.isSourceTypeAvailable(.camera) }

    func makeUIViewController(context: Context) -> UIImagePickerController {
        let picker = UIImagePickerController()
        picker.sourceType = .camera
        picker.delegate = context.coordinator
        return picker
    }

    func updateUIViewController(_ vc: UIImagePickerController, context: Context) {}
    func makeCoordinator() -> Coordinator { Coordinator(self) }

    final class Coordinator: NSObject, UIImagePickerControllerDelegate, UINavigationControllerDelegate {
        let parent: CameraPicker
        init(_ parent: CameraPicker) { self.parent = parent }

        func imagePickerController(_ picker: UIImagePickerController, didFinishPickingMediaWithInfo info: [UIImagePickerController.InfoKey: Any]) {
            if let image = info[.originalImage] as? UIImage { parent.onImage(image) }
            parent.dismiss()
        }
        func imagePickerControllerDidCancel(_ picker: UIImagePickerController) { parent.dismiss() }
    }
}

// MARK: - Scan recipe / text

/// "Scan / From photo": camera (document scanner) or library photos → OCR → text review.
/// In recipe mode, the text goes through `TextRecipeParser` and the editor opens; in lines mode, the
/// recognized lines are returned ("Scan" button for ingredients and steps in the editor).
struct ScanImportView: View {
    enum Mode { case recipe(folder: UUID?), lines(title: String, onLines: ([String]) -> Void) }
    enum Source { case camera, library }

    let mode: Mode
    var initialSource: Source?
    /// Images or text already available (file shared with Panko): the source picker is skipped.
    var initialImages: [UIImage] = []
    var initialText: String?
    var onCreate: (Recipe) -> Void = { _ in }

    @Environment(\.dismiss) private var dismiss
    @State private var showScanner = false
    @State private var pickerItems: [PhotosPickerItem] = []
    @State private var showLibrary = false
    @State private var isRecognizing = false
    @State private var text = ""
    @State private var thumbnails: [UIImage] = []
    @State private var draft: RecipeDraft?
    @State private var didStart = false
    /// Original photos (for AI import) and the work in progress.
    @State private var sourceImages: [UIImage] = []
    @State private var aiRun = AIImportRun()

    private var isRecipe: Bool { if case .recipe = mode { true } else { false } }

    var body: some View {
        if let draft = draft ?? aiRun.draft {
            RecipeEditorView(recipe: nil, draft: draft) { recipe in
                dismiss()
                onCreate(recipe)
            }
        } else if aiRun.running {
            AIImportProgressView(run: aiRun) {}
        } else {
            NavigationStack {
                content
                    .frame(maxWidth: .infinity, maxHeight: .infinity)
                    .background(Color.screenBackground)
                    .navigationTitle(isRecipe ? String(localized: "Escanear receta") : modeTitle)
                    .navigationBarTitleDisplayMode(.inline)
                    .toolbar {
                        ToolbarItem(placement: .cancellationAction) { Group { Button("Cancelar") { dismiss() } }.tint(.primary) }
                        if !text.isEmpty {
                            ToolbarItem(placement: .confirmationAction) {
                                Button(isRecipe ? "Continuar" : "Añadir", action: finish).fontWeight(.semibold)
                            }
                        }
                    }
            }
            .fullScreenCover(isPresented: $showScanner) {
                DocumentScannerView { images in
                    showScanner = false
                    recognize(images)
                } onCancel: { showScanner = false }
                .ignoresSafeArea()
            }
            .photosPicker(isPresented: $showLibrary, selection: $pickerItems, maxSelectionCount: 6, matching: .images)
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
                    recognize(images)
                }
            }
            .task {
                guard !didStart else { return }
                didStart = true
                if let initialText, !initialText.isEmpty { text = initialText; return }
                if !initialImages.isEmpty { recognize(initialImages); return }
                switch initialSource {
                case .camera?: if DocumentScannerView.isSupported { showScanner = true }
                case .library?: showLibrary = true
                case nil: break
                }
            }
        }
    }

    private var modeTitle: String {
        if case .lines(let title, _) = mode { return title }
        return ""
    }

    @ViewBuilder private var content: some View {
        if isRecognizing {
            VStack(spacing: 14) {
                ProgressView().controlSize(.large)
                Text("Reconociendo texto…").foregroundStyle(.secondary)
            }
            .frame(maxWidth: .infinity, maxHeight: .infinity)
        } else if text.isEmpty {
            sourceChooser
        } else {
            review
        }
    }

    private var sourceChooser: some View {
        ScrollView {
            VStack(spacing: 18) {
                Image(systemName: "text.viewfinder")
                    .font(.system(size: 52, weight: .light))
                    .foregroundStyle(.tint)
                    .padding(.top, 28)
                Text(isRecipe
                     ? "Escanea la receta de un libro o una ficha, o elige fotos. Panko reconocerá el texto y separará ingredientes y pasos para que los revises."
                     : "Escanea o elige una foto con el texto. Cada línea reconocida se añadirá a la lista.")
                    .font(.subheadline)
                    .foregroundStyle(.secondary)
                    .multilineTextAlignment(.center)
                    .padding(.horizontal, 8)
                VStack(spacing: 12) {
                    // No document camera on Mac: only photos.
                    if !ProcessInfo.isMac {
                        sourceButton("Escanear con la cámara", systemImage: "doc.viewfinder", enabled: DocumentScannerView.isSupported) {
                            showScanner = true
                        }
                    }
                    sourceButton("Elegir fotos", systemImage: "photo.on.rectangle", enabled: true) { showLibrary = true }
                }
                if !DocumentScannerView.isSupported && !ProcessInfo.isMac {
                    Text("La cámara no está disponible en este dispositivo.")
                        .font(.footnote).foregroundStyle(.secondary)
                }
            }
            .padding(24)
            .frame(maxWidth: 520)
            .frame(maxWidth: .infinity)
        }
    }

    private func sourceButton(_ title: LocalizedStringKey, systemImage: String, enabled: Bool, action: @escaping () -> Void) -> some View {
        Button(action: action) {
            Label(title, systemImage: systemImage)
                .font(.headline)
                .foregroundStyle(.primary)
                .frame(maxWidth: .infinity)
                .frame(height: 54)
                .background(Color.primary.opacity(0.07), in: RoundedRectangle(cornerRadius: 16, style: .continuous))
                .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .disabled(!enabled)
        .opacity(enabled ? 1 : 0.45)
    }

    private var review: some View {
        VStack(alignment: .leading, spacing: 12) {
            if !thumbnails.isEmpty {
                ScrollView(.horizontal, showsIndicators: false) {
                    HStack(spacing: 8) {
                        ForEach(Array(thumbnails.enumerated()), id: \.offset) { _, image in
                            Image(uiImage: image).resizable().scaledToFill()
                                .frame(width: 54, height: 70)
                                .clipShape(RoundedRectangle(cornerRadius: 8, style: .continuous))
                        }
                    }
                }
            }
            Text(isRecipe
                 ? "Revisa el texto reconocido. Marca las secciones con «Ingredientes» y «Preparación» para que Panko las separe."
                 : "Revisa el texto: cada línea será un elemento.")
                .font(.footnote)
                .foregroundStyle(.secondary)
            TextEditor(text: $text)
                .scrollContentBackground(.hidden)
                .padding(10)
                .background(Color.cardBackground, in: RoundedRectangle(cornerRadius: 16, style: .continuous))
            if let error = aiRun.error {
                Label(error, systemImage: "exclamationmark.triangle").font(.footnote).foregroundStyle(.red)
            }
            HStack {
                Button { text = ""; thumbnails = []; sourceImages = [] } label: { Label("Volver a escanear", systemImage: "arrow.counterclockwise") }
                Spacer()
                // With AI for images (AR §6.6): the server reads the original photos instead of the recognized text.
                if isRecipe, !sourceImages.isEmpty, AccountStore.shared.aiAllows("image") {
                    Button {
                        let images = sourceImages
                        let folder: UUID? = if case .recipe(let f) = mode { f } else { nil }
                        aiRun.start(folder: folder) { api in try await AIImport.imageInput(images, api: api) }
                    } label: { Label("Extraer con IA", systemImage: "sparkles") }
                    .accessibilityIdentifier("scanAI")
                }
            }
            .font(.subheadline.weight(.semibold))
            if isRecipe, !sourceImages.isEmpty, AccountStore.shared.aiAllows("image"), let note = AIImport.quotaNote() {
                Text(note).font(.footnote).foregroundStyle(.secondary)
            }
        }
        .padding(16)
    }

    private func recognize(_ images: [UIImage]) {
        guard !images.isEmpty else { return }
        isRecognizing = true
        sourceImages = Array(images.prefix(6))
        thumbnails = images.map { $0.preparingThumbnail(of: CGSize(width: 120, height: 160)) ?? $0 }
        Task {
            let lines = await TextRecognizer.recognize(images)
            text = OCRTextCleaner.clean(lines)
            isRecognizing = false
            if text.isEmpty { text = " " }
        }
    }

    private func finish() {
        let clean = text.trimmingCharacters(in: .whitespacesAndNewlines)
        switch mode {
        case .recipe(let folder):
            draft = RecipeDraft(imported: TextRecipeParser.parse(clean), imageData: nil, folder: folder)
        case .lines(_, let onLines):
            onLines(clean.components(separatedBy: .newlines).map { $0.trimmingCharacters(in: .whitespaces) }.filter { !$0.isEmpty })
            dismiss()
        }
    }
}
