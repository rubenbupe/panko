import SwiftUI
import SwiftData
import UIKit
import UniformTypeIdentifiers
import ImageIO
import PankoKit

/// Snapshot of a recipe ready to lay out as PDF (scaled and converted as on the recipe page).
/// Layout: docs/RECIPE-PDF.md (the same on iOS, Android and the web).
struct RecipePDFContent: Sendable {
    struct Line: Sendable {
        let text: String
        let isSection: Bool
        /// UTF-16 length of the leading quantity and unit (highlighted); 0 when there is none.
        var quantityLength: Int = 0
    }

    var title: String
    var source: String?
    var sourceURL: String?
    /// Main photo already downscaled (filled in in the background with `loadingImages()`).
    var imageData: Data?
    /// Original bytes pending downscaling, off the main thread.
    private var rawImage: Data?
    var servings: Int
    var prepMinutes: Int
    var cookMinutes: Int
    var summary: String
    var ingredients: [Line]
    /// Steps: `number == nil` is a section header.
    var steps: [(number: Int?, text: String)]
    var notes: String
    var nutrition: [String]
    /// Settings → Recipes → bold quantity.
    var boldQuantity: Bool

    @MainActor
    init(_ r: Recipe, factor: Double = 1, units: UnitSystem = .original) {
        title = r.title.isEmpty ? String(localized: "Receta") : r.title
        sourceURL = r.sourceURL
        source = (r.sourceName?.isEmpty == false ? r.sourceName : nil)
            ?? r.sourceURL.flatMap { URL(string: $0)?.host?.replacingOccurrences(of: "www.", with: "") }
        rawImage = r.imageData
        servings = RecipeActions.scaledServings(r, factor: factor)
        prepMinutes = r.prepMinutes
        cookMinutes = r.cookMinutes
        summary = r.summary.trimmingCharacters(in: .whitespacesAndNewlines)
        ingredients = r.ingredientLines.map { line in
            if IngredientParser.isSection(line) { return Line(text: IngredientParser.sectionTitle(line), isSection: true) }
            let text = RecipeActions.displayLine(line, factor: factor, units: units, format: RecipeActions.exportFormat)
            let parsed = IngredientParser.parse(text)
            let end = IngredientSplit.quantityEnd(parsed)
            return Line(text: parsed.original, isSection: false,
                        quantityLength: parsed.original[..<end].utf16.count)
        }
        steps = StepItem.items(r.stepLines).map { ($0.number, $0.text) }
        notes = r.notes.trimmingCharacters(in: .whitespacesAndNewlines)
        nutrition = r.nutritionLines
        boldQuantity = IngredientFormatStore.shared.format.boldQuantity
    }

    /// Loads and downscales the photo (call off the main thread).
    func loadingImages() -> RecipePDFContent {
        var copy = self
        copy.imageData = rawImage.flatMap { PDFImage.downsampled($0, maxPixel: 900) }
        copy.rawImage = nil
        return copy
    }

    /// Safe file name: `<title>.pdf`.
    static func fileName(_ title: String) -> String {
        let cleaned = title
            .components(separatedBy: CharacterSet(charactersIn: "/\\:?%*|\"<>\n\r\t"))
            .joined(separator: "-")
            .trimmingCharacters(in: .whitespacesAndNewlines)
        return (cleaned.isEmpty ? String(localized: "Receta") : String(cleaned.prefix(120))) + ".pdf"
    }
}

/// PDF exportable with `ShareLink`. Stores only identifiers: the recipe is read and the PDF generated
/// when sharing, not every time the menu is drawn.
struct RecipePDFExport: Identifiable, @unchecked Sendable {
    let id = UUID()
    let ids: [PersistentIdentifier]
    let container: ModelContainer
    var factor: Double = 1
    var units: UnitSystem = .original
    /// Document title (the recipe's, or "Recetas (n)" if several).
    let title: String

    @MainActor
    init(_ recipes: [Recipe], container: ModelContainer, factor: Double = 1, units: UnitSystem = .original) {
        ids = recipes.map(\.persistentModelID)
        self.container = container
        self.factor = factor
        self.units = units
        title = recipes.count == 1 ? recipes[0].title : String(localized: "Recetas (\(recipes.count))")
    }

    var fileName: String { RecipePDFContent.fileName(title) }

    @MainActor
    func contents() -> [RecipePDFContent] {
        ids.compactMap { container.mainContext.model(for: $0) as? Recipe }
            .map { RecipePDFContent($0, factor: factor, units: units) }
    }

    /// Writes the PDF to its own temporary folder (so the name doesn't clash) and returns the URL.
    func writeFile(in directory: URL? = nil) async throws -> URL {
        let recipes = await MainActor.run { contents() }
        let dir = directory ?? FileManager.default.temporaryDirectory
            .appendingPathComponent("pdf-\(UUID().uuidString)", isDirectory: true)
        try FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
        let url = dir.appendingPathComponent(fileName)
        let accent = await MainActor.run { RecipePDFRenderer.currentAccent() }
        let title = self.title
        // Lay out off the main thread: with large photos it can take a while.
        let data = await Task.detached(priority: .userInitiated) {
            RecipePDFRenderer(title: title, accent: accent).data(for: recipes.map { $0.loadingImages() })
        }.value
        try data.write(to: url, options: .atomic)
        return url
    }
}

/// Paginated A4 layout with `UIGraphicsPDFRenderer` (docs/RECIPE-PDF.md).
struct RecipePDFRenderer {
    var title: String
    var accent: UIColor

    @MainActor static func currentAccent() -> UIColor {
        AppAccent.current.uiColor.resolvedColor(with: UITraitCollection(userInterfaceStyle: .light))
    }

    static let page = CGRect(x: 0, y: 0, width: 595.28, height: 841.89)
    static let margin: CGFloat = 48

    func data(for recipes: [RecipePDFContent]) -> Data {
        let format = UIGraphicsPDFRendererFormat()
        format.documentInfo = [
            kCGPDFContextTitle as String: title,
            kCGPDFContextCreator as String: "Panko",
        ]
        let renderer = UIGraphicsPDFRenderer(bounds: Self.page, format: format)
        return renderer.pdfData { context in
            let writer = PageWriter(context: context, accent: accent)
            for recipe in recipes {
                writer.newPage()
                writer.draw(recipe)
            }
        }
    }
}

/// Spec colours (docs/RECIPE-PDF.md § Colours).
private enum PDFColor {
    static let ink = UIColor(red: 0x1C / 255, green: 0x1C / 255, blue: 0x1E / 255, alpha: 1)
    static let body = UIColor(red: 0x3A / 255, green: 0x3A / 255, blue: 0x3C / 255, alpha: 1)
    static let secondary = UIColor(red: 0x6E / 255, green: 0x6E / 255, blue: 0x73 / 255, alpha: 1)
    static let hairline = UIColor(red: 0xE5 / 255, green: 0xE5 / 255, blue: 0xEA / 255, alpha: 1)
}

private final class PageWriter {
    let context: UIGraphicsPDFRendererContext
    let accent: UIColor
    /// The accent as text colour (a deeper shade: pastels don't read on paper).
    let ink: UIColor
    /// Content over an accent fill.
    let onAccent: UIColor
    var y: CGFloat = 0
    var pageNumber = 0

    static let margin = RecipePDFRenderer.margin
    let left = RecipePDFRenderer.margin
    let width = RecipePDFRenderer.page.width - RecipePDFRenderer.margin * 2
    let top = RecipePDFRenderer.margin
    let bottom = RecipePDFRenderer.page.height - RecipePDFRenderer.margin

    init(context: UIGraphicsPDFRendererContext, accent: UIColor) {
        self.context = context
        self.accent = accent
        self.ink = AccentContrast.deepInk(accent)
        self.onAccent = AccentContrast.onAccent(accent)
    }

    // MARK: Pages

    func newPage() {
        context.beginPage()
        pageNumber += 1
        y = top
        // Footer: right-aligned, centred in the bottom margin.
        let footer = NSAttributedString(string: "Panko · \(pageNumber)", attributes: [
            .font: UIFont.systemFont(ofSize: 8, weight: .medium), .foregroundColor: PDFColor.secondary,
        ])
        let size = footer.size()
        footer.draw(at: CGPoint(x: left + width - size.width,
                                y: RecipePDFRenderer.page.height - Self.margin / 2 - size.height / 2))
    }

    /// Breaks the page if `height` points don't fit (never at the top of a page: that would loop).
    func ensure(_ height: CGFloat) {
        if y + height > bottom, y > top { newPage() }
    }

    // MARK: Text

    func height(_ text: NSAttributedString, width: CGFloat) -> CGFloat {
        ceil(text.boundingRect(with: CGSize(width: width, height: .greatestFiniteMagnitude),
                               options: [.usesLineFragmentOrigin], context: nil).height)
    }

    /// Draws text as one block (moved to the next page whole); only a block taller than a page is split by lines.
    /// `keepWith`: extra height that must fit below it (what follows a heading).
    func block(_ text: NSAttributedString, x: CGFloat? = nil, width: CGFloat? = nil, keepWith extra: CGFloat = 0,
               decorate: ((CGRect) -> Void)? = nil) {
        let x = x ?? left
        let w = width ?? self.width
        let h = height(text, width: w)
        if h > bottom - top {
            drawSplitting(text, x: x, width: w)
        } else {
            ensure(h + extra)
            let rect = CGRect(x: x, y: y, width: w, height: h)
            decorate?(rect)
            text.draw(with: rect, options: [.usesLineFragmentOrigin], context: nil)
            y += h
        }
    }

    /// Text taller than a page: distributed by lines with TextKit.
    private func drawSplitting(_ text: NSAttributedString, x: CGFloat, width: CGFloat) {
        let storage = NSTextStorage(attributedString: text)
        let layout = NSLayoutManager()
        storage.addLayoutManager(layout)
        let container = NSTextContainer(size: CGSize(width: width, height: .greatestFiniteMagnitude))
        container.lineFragmentPadding = 0
        layout.addTextContainer(container)
        layout.ensureLayout(for: container)
        var glyphIndex = 0
        while glyphIndex < layout.numberOfGlyphs {
            var lineRange = NSRange()
            let lineRect = layout.lineFragmentRect(forGlyphAt: glyphIndex, effectiveRange: &lineRange)
            ensure(lineRect.height)
            layout.drawGlyphs(forGlyphRange: lineRange, at: CGPoint(x: x, y: y - lineRect.minY))
            y += lineRect.height
            glyphIndex = NSMaxRange(lineRange)
        }
    }

    /// Text with a fixed line height (`lineHeight`, in points), as in the spec's typography table.
    func attributed(_ s: String, size: CGFloat, weight: UIFont.Weight = .regular, color: UIColor = PDFColor.ink,
                    lineHeight: CGFloat? = nil, tracking: CGFloat = 0, alignment: NSTextAlignment = .natural) -> NSMutableAttributedString {
        let font = UIFont.systemFont(ofSize: size, weight: weight)
        let paragraph = NSMutableParagraphStyle()
        let lh = lineHeight ?? ceil(font.lineHeight)
        paragraph.minimumLineHeight = lh
        paragraph.maximumLineHeight = lh
        paragraph.alignment = alignment
        var attributes: [NSAttributedString.Key: Any] = [
            .font: font, .foregroundColor: color, .paragraphStyle: paragraph,
            // Centres the glyphs in the fixed line height (TextKit puts the extra room above them).
            .baselineOffset: max(0, (lh - font.lineHeight) / 2),
        ]
        if tracking != 0 { attributes[.kern] = tracking }
        return NSMutableAttributedString(string: s, attributes: attributes)
    }

    /// Section heading: 16 pt, uppercase text, 4 pt, a 0.75 pt accent rule, 10 pt.
    func heading(_ s: String, keepWith: CGFloat) {
        let text = attributed(s.uppercased(), size: 10, weight: .bold, color: ink, lineHeight: 13, tracking: 0.8)
        let h = height(text, width: width)
        ensure(16 + h + 4.75 + 10 + keepWith)
        y += 16
        block(text)
        y += 4
        accent.withAlphaComponent(0.35).setFill()
        UIBezierPath(rect: CGRect(x: left, y: y, width: width, height: 0.75)).fill()
        y += 0.75 + 10
    }

    /// Ingredient or step group header: 11 pt semibold.
    func groupHeader(_ s: String, first: Bool, keepWith: CGFloat) {
        let text = attributed(s, size: 11, weight: .semibold, lineHeight: 15)
        let gap: CGFloat = first ? 0 : 6
        ensure(gap + height(text, width: width) + 4 + keepWith)
        y += gap
        block(text)
        y += 4
    }

    // MARK: Recipe

    func draw(_ r: RecipePDFContent) {
        header(r)

        if !r.ingredients.isEmpty {
            let lines = r.ingredients.map { line -> (Bool, NSAttributedString) in
                if line.isSection { return (true, attributed(line.text, size: 11, weight: .semibold, lineHeight: 15)) }
                let text = attributed(line.text, size: 11, lineHeight: 15.5)
                if line.quantityLength > 0 {
                    let range = NSRange(location: 0, length: min(line.quantityLength, text.length))
                    text.addAttribute(.foregroundColor, value: ink, range: range)
                    if r.boldQuantity { text.addAttribute(.font, value: UIFont.systemFont(ofSize: 11, weight: .semibold), range: range) }
                }
                return (false, text)
            }
            let firstItem = lines.first { !$0.0 }.map { height($0.1, width: width - 14) } ?? 0
            heading(String(localized: "Ingredientes"), keepWith: lines.first?.0 == true ? 15 + 4 + firstItem : firstItem)
            for (index, (isSection, text)) in lines.enumerated() {
                if isSection {
                    let next = lines.dropFirst(index + 1).first.map { height($0.1, width: width - 14) } ?? 0
                    groupHeader(text.string, first: index == 0, keepWith: next)
                } else {
                    block(text, x: left + 14, width: width - 14) { rect in
                        self.ink.setFill()
                        UIBezierPath(ovalIn: CGRect(x: self.left + 1, y: rect.minY + 15.5 / 2 - 2, width: 4, height: 4)).fill()
                    }
                    y += 5
                }
            }
        }

        if !r.steps.isEmpty {
            let texts = r.steps.map { step in
                step.number == nil ? attributed(step.text, size: 11, weight: .semibold, lineHeight: 15)
                    : attributed(step.text, size: 11, lineHeight: 15.5)
            }
            let firstStep = r.steps.firstIndex { $0.number != nil }.map { height(texts[$0], width: width - 28) } ?? 0
            heading(String(localized: "Pasos"), keepWith: r.steps.first?.number == nil ? 15 + 4 + firstStep : firstStep)
            for (index, step) in r.steps.enumerated() {
                if let number = step.number {
                    block(texts[index], x: left + 28, width: width - 28) { rect in
                        let disc = CGRect(x: self.left, y: rect.minY + 15.5 / 2 - 9, width: 18, height: 18)
                        self.accent.setFill()
                        UIBezierPath(ovalIn: disc).fill()
                        let n = NSAttributedString(string: "\(number)", attributes: [
                            .font: UIFont.systemFont(ofSize: 9, weight: .bold), .foregroundColor: self.onAccent,
                        ])
                        let size = n.size()
                        n.draw(at: CGPoint(x: disc.midX - size.width / 2, y: disc.midY - size.height / 2))
                    }
                    y += 9
                } else {
                    let next = index + 1 < texts.count ? height(texts[index + 1], width: width - 28) : 0
                    groupHeader(step.text, first: index == 0, keepWith: next)
                }
            }
        }

        if !r.notes.isEmpty {
            let text = attributed(r.notes, size: 11, color: PDFColor.body, lineHeight: 15.5)
            heading(String(localized: "Notas"), keepWith: min(height(text, width: width), 15.5 * 2))
            block(text)
        }

        if !r.nutrition.isEmpty {
            heading(String(localized: "Información nutricional"), keepWith: 22)
            let column: CGFloat = 260
            for (index, line) in r.nutrition.enumerated() {
                let parts = line.split(separator: ":", maxSplits: 1).map { $0.trimmingCharacters(in: .whitespaces) }
                let label = attributed(parts.first ?? line, size: 10.5, color: PDFColor.secondary, lineHeight: 14)
                let value = attributed(parts.count > 1 ? parts[1] : "", size: 10.5, weight: .semibold, lineHeight: 14,
                                       alignment: .right)
                let valueWidth = min(ceil(value.size().width) + 1, column / 2)
                let h = max(height(label, width: column - valueWidth - 12), height(value, width: valueWidth))
                ensure(h + 8)
                label.draw(with: CGRect(x: left, y: y + 4, width: column - valueWidth - 12, height: h),
                           options: .usesLineFragmentOrigin, context: nil)
                value.draw(with: CGRect(x: left + column - valueWidth, y: y + 4, width: valueWidth, height: h),
                           options: .usesLineFragmentOrigin, context: nil)
                y += h + 8
                if index < r.nutrition.count - 1 {
                    PDFColor.hairline.setFill()
                    UIBezierPath(rect: CGRect(x: left, y: y - 0.25, width: column, height: 0.5)).fill()
                }
            }
        }
    }

    /// Photo (190 × 142.5, left) and the text column: title, source, summary, meta row.
    private func header(_ r: RecipePDFContent) {
        let photo = r.imageData.flatMap { UIImage(data: $0) }
        let photoSize = CGSize(width: 190, height: 142.5)
        let textX = photo == nil ? left : left + photoSize.width + 20
        let textWidth = left + width - textX
        let startY = y

        if let image = photo {
            let rect = CGRect(origin: CGPoint(x: left, y: y), size: photoSize)
            UIGraphicsGetCurrentContext()?.saveGState()
            UIBezierPath(roundedRect: rect, cornerRadius: 10).addClip()
            let scale = max(rect.width / image.size.width, rect.height / image.size.height)
            let size = CGSize(width: image.size.width * scale, height: image.size.height * scale)
            image.draw(in: CGRect(x: rect.midX - size.width / 2, y: rect.midY - size.height / 2, width: size.width, height: size.height))
            UIGraphicsGetCurrentContext()?.restoreGState()
        }

        block(attributed(r.title, size: 22, weight: .bold, lineHeight: 25.3), x: textX, width: textWidth)
        if let source = r.source {
            let text = attributed(source, size: 10, weight: .semibold, color: ink, lineHeight: 13)
            y += 4
            block(text, x: textX, width: textWidth)
            // A link annotation over the text (a `.link` attribute would repaint it in the system blue).
            if let s = r.sourceURL, let url = URL(string: s) {
                let h = height(text, width: textWidth)
                context.setURL(url, for: CGRect(x: textX, y: y - h, width: min(ceil(text.size().width), textWidth), height: h))
            }
        }
        if !r.summary.isEmpty {
            y += 8
            block(attributed(r.summary, size: 10.5, color: PDFColor.body, lineHeight: 14.7), x: textX, width: textWidth)
        }

        var meta: [(String, String)] = []
        if r.servings > 0 { meta.append((String(localized: "Raciones"), "\(r.servings)")) }
        if r.prepMinutes > 0 { meta.append((String(localized: "Preparación", comment: "tiempo de preparación"), Format.minutes(r.prepMinutes))) }
        if r.cookMinutes > 0 { meta.append((String(localized: "Cocción", comment: "tiempo de cocción"), Format.minutes(r.cookMinutes))) }
        if r.prepMinutes > 0 && r.cookMinutes > 0 {
            meta.append((String(localized: "Total", comment: "tiempo total"), Format.minutes(r.prepMinutes + r.cookMinutes)))
        }
        if !meta.isEmpty {
            y += 12
            metaRow(meta, x: textX, width: textWidth)
        }

        y = max(y, photo == nil ? y : startY + photoSize.height) + 22
    }

    /// Label over value cells, 20 pt apart, wrapping when they don't fit.
    private func metaRow(_ items: [(String, String)], x: CGFloat, width: CGFloat) {
        let cellHeight: CGFloat = 10 + 2 + 15
        var cx = x
        for item in items {
            let label = attributed(item.0.uppercased(), size: 7.5, weight: .semibold, color: PDFColor.secondary, lineHeight: 10, tracking: 0.6)
            let value = attributed(item.1, size: 12, weight: .bold, lineHeight: 15)
            let w = ceil(max(label.size().width, value.size().width))
            if cx > x, cx + w > x + width {
                cx = x
                y += cellHeight + 8
            }
            label.draw(with: CGRect(x: cx, y: y, width: w + 2, height: 10), options: .usesLineFragmentOrigin, context: nil)
            value.draw(with: CGRect(x: cx, y: y + 12, width: w + 2, height: 15), options: .usesLineFragmentOrigin, context: nil)
            cx += w + 20
        }
        y += cellHeight
    }
}

/// Photo downscaled and re-compressed as JPEG: the PDF embeds the JPEG as-is (fast and light).
enum PDFImage {
    static func downsampled(_ data: Data, maxPixel: Int) -> Data? {
        guard let source = CGImageSourceCreateWithData(data as CFData, nil) else { return nil }
        let options: [CFString: Any] = [
            kCGImageSourceCreateThumbnailFromImageAlways: true,
            kCGImageSourceCreateThumbnailWithTransform: true,
            kCGImageSourceShouldCacheImmediately: true,
            kCGImageSourceThumbnailMaxPixelSize: maxPixel,
        ]
        guard let cg = CGImageSourceCreateThumbnailAtIndex(source, 0, options as CFDictionary) else { return nil }
        return UIImage(cgImage: cg).jpegData(compressionQuality: 0.8)
    }
}

/// Generates the PDF in the background with a progress alert and then opens the share sheet with the file.
struct PDFExportModifier: ViewModifier {
    @Binding var export: RecipePDFExport?
    @State private var fileURL: URL?
    @State private var failed = false

    func body(content: Content) -> some View {
        content
            .overlay {
                if export != nil {
                    ZStack {
                        Color.black.opacity(0.15).ignoresSafeArea()
                        VStack(spacing: 12) {
                            ProgressView().controlSize(.large)
                            Text("Generando PDF…").font(.subheadline.weight(.medium))
                        }
                        .padding(24)
                        .background(.regularMaterial, in: RoundedRectangle(cornerRadius: 20, style: .continuous))
                    }
                    .transition(.opacity)
                }
            }
            .task(id: export?.id) {
                guard let job = export else { return }
                do {
                    let url = try await job.writeFile()
                    export = nil
                    fileURL = url
                } catch {
                    export = nil
                    failed = true
                }
            }
            .sheet(item: Binding(get: { fileURL.map(ShareFile.init) }, set: { if $0 == nil { fileURL = nil } })) { file in
                ActivityView(items: [file.url])
                    .presentationDetents([.medium, .large])
                    .ignoresSafeArea()
            }
            .alert("No se pudo generar el PDF", isPresented: $failed) { Button("OK", role: .cancel) {} }
    }
}

private struct ShareFile: Identifiable {
    let url: URL
    var id: URL { url }
}

struct ActivityView: UIViewControllerRepresentable {
    let items: [Any]
    func makeUIViewController(context: Context) -> UIActivityViewController {
        UIActivityViewController(activityItems: items, applicationActivities: nil)
    }
    func updateUIViewController(_ controller: UIActivityViewController, context: Context) {}
}

extension View {
    func pdfExport(_ export: Binding<RecipePDFExport?>) -> some View {
        modifier(PDFExportModifier(export: export))
    }
}
