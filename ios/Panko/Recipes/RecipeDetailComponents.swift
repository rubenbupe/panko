import SwiftUI
import PankoKit

// MARK: - Ingredient line (quantity + unit in accent, parentheses in gray)

struct IngredientLineText: View {
    let line: String
    var font: Font = .body

    var body: some View {
        Text(Self.attributed(line, font: font))
    }

    static func attributed(_ line: String, font: Font) -> AttributedString {
        let parsed = IngredientParser.parse(line)
        let text = parsed.original
        var result = AttributedString()

        let emphasisEnd = IngredientSplit.quantityEnd(parsed)
        if emphasisEnd > text.startIndex {
            var q = AttributedString(text[..<emphasisEnd])
            q.font = IngredientFormatStore.shared.format.boldQuantity ? font.weight(.semibold) : font
            q.foregroundColor = .brand
            result += q
        }
        result += styledRest(String(text[emphasisEnd...]), font: font)
        return result
    }

    /// Parenthesized text is shown smaller and in gray ("(cerdo y ternera)").
    static func styledRest(_ s: String, font: Font) -> AttributedString {
        var result = AttributedString()
        var rest = Substring(s)
        while let open = rest.firstIndex(of: "("), let close = rest[open...].firstIndex(of: ")") {
            var plain = AttributedString(rest[..<open])
            plain.font = font
            result += plain
            var note = AttributedString(rest[open...close])
            note.font = .subheadline
            note.foregroundColor = .secondary
            result += note
            rest = rest[rest.index(after: close)...]
        }
        var tail = AttributedString(rest)
        tail.font = font
        result += tail
        return result
    }
}

// MARK: - Quantity | name

/// Splits an ingredient line into quantity (with its unit, as written) and the rest
/// ("800 g" · "Garbanzos cocidos"), for the mise en place rows and the cook mode cards.
enum IngredientSplit {
    static func quantityEnd(_ parsed: ParsedIngredient) -> String.Index {
        let text = parsed.original
        var emphasisEnd = text.startIndex
        if let range = parsed.quantityRange {
            emphasisEnd = range.upperBound
            if parsed.unit != nil {
                // The unit as the user wrote it ("g", "cdas.", "tazas").
                var i = text[emphasisEnd...].firstIndex { $0 != " " } ?? emphasisEnd
                let unitStart = i
                while i < text.endIndex, text[i].isLetter { i = text.index(after: i) }
                if i > unitStart {
                    if i < text.endIndex, text[i] == "." { i = text.index(after: i) }
                    emphasisEnd = i
                }
            }
        }
        return emphasisEnd
    }

    /// (quantity, name). With no leading quantity, everything is the name.
    static func split(_ line: String) -> (quantity: String?, name: String) {
        let parsed = IngredientParser.parse(line)
        let text = parsed.original
        let end = quantityEnd(parsed)
        guard end > text.startIndex else { return (nil, text) }
        let quantity = text[..<end].trimmingCharacters(in: .whitespaces)
        var name = text[end...].trimmingCharacters(in: .whitespaces)
        if name.lowercased().hasPrefix("de ") { name = String(name.dropFirst(3)) }
        name = name.prefix(1).uppercased() + name.dropFirst()
        return (quantity.isEmpty ? nil : quantity, name.isEmpty ? text : name)
    }

    /// "**2 cdas** curry en polvo" for the current step's cards.
    static func chip(_ line: String) -> AttributedString {
        let parts = split(line)
        var result = AttributedString()
        if let quantity = parts.quantity {
            var q = AttributedString(quantity + " ")
            if IngredientFormatStore.shared.format.boldQuantity { q.inlinePresentationIntent = .stronglyEmphasized }
            result += q
        }
        let name = parts.quantity == nil ? parts.name : parts.name.prefix(1).lowercased() + parts.name.dropFirst()
        result += AttributedString(name)
        return result
    }
}

// MARK: - Step text with smart highlighting

/// Text of a step where ingredients (accent), durations (yellow, tap = timer)
/// and temperatures (orange-red) are highlighted. Ingredients show their quantity when tapped.
struct HighlightedStepText: View {
    let text: String
    /// Original ingredient lines (to detect mentions).
    let ingredientLines: [String]
    /// Displayed (scaled/converted) line for each ingredient index.
    let displayLine: (Int) -> String
    let onDuration: (Int) -> Void
    var font: Font = .body
    var wordSpacing: CGFloat = 4.4

    @State private var tooltip: Int?
    @AppStorage(Prefs.smartHighlights) private var smartHighlights = true

    private struct Piece: Identifiable {
        let id: Int
        let text: String
        let highlight: Int?
        let isFirstOfHighlight: Bool
    }

    var body: some View {
        if smartHighlights {
            highlighted
        } else {
            Text(text).font(font).frame(maxWidth: .infinity, alignment: .leading)
        }
    }

    private var highlighted: some View {
        let highlights = StepHighlighter.highlights(in: text, ingredients: ingredientLines)
        let words = Self.words(text, highlights: highlights)
        return FlowLayout(spacing: wordSpacing, lineSpacing: 4) {
            ForEach(Array(words.enumerated()), id: \.offset) { _, pieces in
                HStack(spacing: 0) {
                    ForEach(pieces) { piece in
                        pieceView(piece, highlights: highlights)
                    }
                }
                .fixedSize()
            }
        }
        .accessibilityElement(children: .combine)
        .accessibilityLabel(text)
    }

    @ViewBuilder
    private func pieceView(_ piece: Piece, highlights: [StepHighlight]) -> some View {
        if let index = piece.highlight {
            let h = highlights[index]
            switch h.kind {
            case .ingredient(let line):
                Button { tooltip = index } label: {
                    Text(piece.text).font(font.weight(.semibold)).foregroundStyle(.tint)
                }
                .buttonStyle(.plain)
                .popover(isPresented: Binding(get: { tooltip == index && piece.isFirstOfHighlight },
                                              set: { if !$0 { tooltip = nil } })) {
                    IngredientLineText(line: displayLine(line))
                        .padding(.horizontal, 16).padding(.vertical, 12)
                        .presentationCompactAdaptation(.popover)
                }
            case .duration(let seconds):
                Button { onDuration(seconds) } label: {
                    // One Text (icon inline) so the word keeps the line's text baseline.
                    (Text(Image(systemName: "timer")).font(font.weight(.semibold))
                        + Text(verbatim: "\u{2009}" + piece.text).font(font.weight(.semibold)))
                    .foregroundStyle(Color.groceryYellow)
                    .underline(pattern: .dot, color: Color.groceryYellow.opacity(0.6))
                }
                .buttonStyle(.plain)
                .accessibilityHint("Inicia un temporizador")
            case .temperature:
                Text(piece.text).font(font.weight(.semibold)).foregroundStyle(Color.temperatureRed)
            }
        } else {
            Text(piece.text).font(font)
        }
    }

    /// Splits the text into words (space-separated) and each word into pieces according to the highlights.
    private static func words(_ text: String, highlights: [StepHighlight]) -> [[Piece]] {
        var result: [[Piece]] = []
        var seenHighlights = Set<Int>()
        var pieceID = 0
        var i = text.startIndex
        while i < text.endIndex {
            while i < text.endIndex, text[i].isWhitespace { i = text.index(after: i) }
            guard i < text.endIndex else { break }
            var end = i
            while end < text.endIndex, !text[end].isWhitespace { end = text.index(after: end) }
            // Cuts within the word.
            var cuts: [String.Index] = [i, end]
            for h in highlights {
                if h.range.lowerBound > i && h.range.lowerBound < end { cuts.append(h.range.lowerBound) }
                if h.range.upperBound > i && h.range.upperBound < end { cuts.append(h.range.upperBound) }
            }
            cuts = Array(Set(cuts)).sorted()
            var pieces: [Piece] = []
            for (a, b) in zip(cuts, cuts.dropFirst()) {
                let index = highlights.firstIndex { $0.range.lowerBound <= a && b <= $0.range.upperBound }
                let first = index.map { seenHighlights.insert($0).inserted } ?? false
                pieces.append(Piece(id: pieceID, text: String(text[a..<b]), highlight: index, isFirstOfHighlight: first))
                pieceID += 1
            }
            // Multi-word durations and temperatures ("20 minutos", "180 ºC") aren't split.
            if let lastWord = result.last, let tail = lastWord.last, let head = pieces.first,
               let h = tail.highlight, h == head.highlight, highlights[h].kind != .ingredient(-1),
               !isIngredient(highlights[h].kind) {
                var merged = lastWord
                merged[merged.count - 1] = Piece(id: tail.id, text: tail.text + " " + head.text, highlight: h,
                                                 isFirstOfHighlight: tail.isFirstOfHighlight)
                merged.append(contentsOf: pieces.dropFirst())
                result[result.count - 1] = merged
            } else {
                result.append(pieces)
            }
            i = end
        }
        return result
    }

    private static func isIngredient(_ kind: StepHighlight.Kind) -> Bool {
        if case .ingredient = kind { return true }
        return false
    }
}

// MARK: - Scale panel

/// Recipe page scaling card (see `ScaleControls`).
struct ScalePanel: View {
    let recipe: Recipe
    @Binding var factor: Double

    var body: some View {
        ScaleControls(recipe: recipe, factor: $factor)
            .padding(16)
            .cardBackground()
    }
}

// The "Create timer" keypad and the timer cards live in Timers/TimerViews.swift.

// MARK: - Photo viewer

struct PhotoViewer: View {
    let recipe: Recipe
    /// The page shown: with a [cutout], page 0 is the cut-out dish and page n + 1 the recipe's photo n.
    @State var index: Int
    /// Cut-out dish mode: the dish the cover shows, as the first page (before every photo).
    var cutout: UIImage? = nil
    /// Global frame a page flies out of (and back into) on the page underneath. `.zero` = just fade.
    var sourceFrame: (Int) -> CGRect = { _ in .zero }
    /// The page shown when closing, so the cover behind matches the photo flying back.
    var onPage: (Int) -> Void = { _ in }
    var onClose: () -> Void

    private enum Phase { case entering, shown, leaving }
    @State private var phase = Phase.entering
    @State private var drag: CGSize = .zero
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    private var hashes: [String] { recipe.allImageHashes }
    private var pageCount: Int { hashes.count + (cutout == nil ? 0 : 1) }
    private var flySpring: Animation { reduceMotion ? .easeInOut(duration: 0.2) : .spring(response: 0.42, dampingFraction: 0.86) }
    /// Back to the cover: quicker than the way out.
    private var returnSpring: Animation { reduceMotion ? .easeInOut(duration: 0.2) : .spring(response: 0.3, dampingFraction: 0.9) }
    /// Closing with nothing to fly back to: the viewer fades out.
    @State private var fading = false
    /// 1 at rest, fading towards 0 as the photo is dragged down.
    private var dragFade: Double { max(0, 1 - Double(abs(drag.height)) / 400) }

    var body: some View {
        ZStack(alignment: .topLeading) {
            stage.ignoresSafeArea()
                .opacity(fading ? 0 : 1)
            // Inside the safe area (below the clock).
            closeButton
                .opacity(phase == .shown ? dragFade : 0)
        }
        .environment(\.colorScheme, .dark)
        .statusBarHidden()
        .onAppear(perform: enter)
        #if DEBUG
        .task {
            // -openPhoto: closes again after 2.5 s (to record both flights).
            guard LaunchArgs.has("-openPhoto") else { return }
            try? await Task.sleep(for: .seconds(2.5))
            leave()
        }
        #endif
    }

    private var stage: some View {
        GeometryReader { geo in
            let screen = CGRect(origin: .zero, size: geo.size)
            let origin = geo.frame(in: .global).origin
            ZStack {
                Color.black
                    .opacity(backdrop)
                    .ignoresSafeArea()
                // Paging between photos once the photo has landed.
                TabView(selection: $index) {
                    ForEach(0..<pageCount, id: \.self) { i in
                        Group {
                            if let image = image(i) {
                                Image(uiImage: image).resizable().scaledToFit()
                            } else {
                                ProgressView()
                            }
                        }
                        .offset(i == index ? drag : .zero)
                        .scaleEffect(i == index ? 1 - (1 - dragFade) * 0.25 : 1)
                        .tag(i)
                    }
                }
                .tabViewStyle(.page(indexDisplayMode: pageCount > 1 ? .always : .never))
                .ignoresSafeArea()
                .opacity(phase == .shown ? 1 : 0)
                .simultaneousGesture(dismissDrag)
                // The flying copy, only while entering/leaving.
                if phase != .shown, let image = flyingImage {
                    // Entering: cover → resting place; leaving: resting place (where the drag left it) → cover.
                    let atCover = phase == .entering ? !entered : returned
                    let rect = atCover ? source(in: origin) : landing(for: image.size, in: screen)
                    Image(uiImage: image)
                        .resizable()
                        .aspectRatio(contentMode: .fill)
                        .frame(width: rect.width, height: rect.height)
                        .clipped()
                        .position(x: rect.midX, y: rect.midY)
                        .ignoresSafeArea()
                        .allowsHitTesting(false)
                }
            }
        }
    }

    /// Entering: the photo has left the cover (animated). Leaving: it has gone back to the cover (animated).
    @State private var entered = false
    @State private var returned = false
    @State private var closed = false
    /// Decoded once per flight (not on every animation frame).
    @State private var flyingImage: UIImage?

    private var closeButton: some View {
        HStack {
                Button(action: leave) {
                    Image(systemName: "xmark")
                        .font(.system(size: 17, weight: .semibold))
                        .foregroundStyle(.white)
                        .frame(width: 44, height: 44)
                        .modifier(CloseDisc())
                }
                .accessibilityLabel("Cerrar")
                Spacer()
        }
        .padding(.horizontal, 16)
        .padding(.top, 8)
    }

    private var dismissDrag: some Gesture {
        DragGesture(minimumDistance: 14)
            .onChanged { value in
                guard phase == .shown, abs(value.translation.height) > abs(value.translation.width) else { return }
                drag = value.translation
            }
            .onEnded { value in
                guard phase == .shown else { return }
                if abs(value.translation.height) > 110 || abs(value.predictedEndTranslation.height) > 300 {
                    leave()
                } else {
                    withAnimation(flySpring) { drag = .zero }
                }
            }
    }

    // MARK: - Flight

    /// Black backdrop: fades in with the flight out of the cover and out with the flight back.
    private var backdrop: Double {
        switch phase {
        case .entering: entered ? 1 : 0
        case .shown: dragFade
        case .leaving: returned ? 0 : max(0, 1 - Double(abs(dragStart.height)) / 400)
        }
    }

    private static let flightDuration: Duration = .milliseconds(480)
    private static let returnDuration: Duration = .milliseconds(340)
    /// The frame the flight starts from or lands on, fixed for the whole flight.
    @State private var flightFrame: CGRect = .zero

    private func enter() {
        flyingImage = image(index)
        flightFrame = sourceFrame(index)
        // No cover to fly from (or the photo isn't decoded yet): just show the viewer.
        guard flightFrame != .zero, !reduceMotion, flyingImage != nil else { phase = .shown; return }
        Task { @MainActor in
            // One frame at the cover first, so there's something to animate from.
            try? await Task.sleep(for: .milliseconds(16))
            withAnimation(flySpring) { entered = true }
            // Timed instead of an animation completion (which doesn't always fire).
            try? await Task.sleep(for: Self.flightDuration)
            if phase == .entering { phase = .shown }
        }
    }

    private func leave() {
        guard phase == .shown else { return }
        onPage(index)
        flightFrame = sourceFrame(index)
        // The flying copy starts where the (possibly dragged) photo is and lands back on the cover.
        dragStart = drag
        flyingImage = image(index)
        guard flightFrame != .zero, !reduceMotion, flyingImage != nil else { fadeOut(); return }
        returned = false
        phase = .leaving
        Task { @MainActor in
            try? await Task.sleep(for: .milliseconds(16))
            withAnimation(returnSpring) { returned = true; drag = .zero }
            try? await Task.sleep(for: Self.returnDuration)
            close()
        }
    }

    /// Nothing on the page shows this photo (or motion is reduced): a quick fade instead of a flight.
    private func fadeOut() {
        Task { @MainActor in
            withAnimation(.easeOut(duration: 0.2)) { fading = true }
            try? await Task.sleep(for: .milliseconds(200))
            close()
        }
    }

    /// Dismisses the cover exactly once.
    private func close() {
        guard !closed else { return }
        closed = true
        onClose()
    }

    @State private var dragStart: CGSize = .zero

    /// The cover's frame in this view's coordinates.
    private func source(in origin: CGPoint) -> CGRect {
        flightFrame.offsetBy(dx: -origin.x, dy: -origin.y)
    }

    /// Where the photo rests in the viewer: aspect-fit, centered (offset by the drag when leaving).
    private func landing(for size: CGSize, in screen: CGRect) -> CGRect {
        guard size.width > 0, size.height > 0 else { return screen }
        let scale = min(screen.width / size.width, screen.height / size.height)
        let w = size.width * scale, h = size.height * scale
        var rect = CGRect(x: screen.midX - w / 2, y: screen.midY - h / 2, width: w, height: h)
        if phase == .leaving {
            let s = 1 - (1 - max(0, 1 - Double(abs(dragStart.height)) / 400)) * 0.25
            rect = rect.insetBy(dx: w * (1 - s) / 2, dy: h * (1 - s) / 2).offsetBy(dx: dragStart.width, dy: dragStart.height)
        }
        return rect
    }

    private struct CloseDisc: ViewModifier {
        func body(content: Content) -> some View {
            if #available(iOS 26, *) {
                content.glassEffect(.regular.interactive(), in: Circle())
            } else {
                content.background(.ultraThinMaterial, in: Circle())
            }
        }
    }

    private func image(_ page: Int) -> UIImage? {
        if let cutout, page == 0 { return cutout }
        let i = cutout == nil ? page : page - 1
        guard hashes.indices.contains(i) else { return nil }
        let hash = hashes[i]
        if i == 0, recipe.imageHash == hash, let data = recipe.imageData { return UIImage(data: data) }
        return PhotoStore.data(hash).flatMap(UIImage.init(data:))
    }
}
