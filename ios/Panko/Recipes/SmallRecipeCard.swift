import NaturalLanguage
import SwiftUI
import PankoKit

// MARK: - The library card as a row (docs/ARCHITECTURE.md §4.8; web parts/DesignCard.tsx SmallRecipeCard, Android
// ui/components/SmallRecipeCard.kt)

/// The meal plan's card sizes (docs/ARCHITECTURE.md §4.8).
enum SmallCardLayout {
    /// The dish (or the photo tile) on the left, the title and meta beside it (the agenda).
    case row
    /// ≈198:160, the dish large at the top-right, rotated −10° and clipped by the card, the title and meta at the
    /// bottom-left (the week calendar on wide screens).
    case square
}

/// The library card's small sizes, used by the meal plan: the same design as the recipe book's cards (the photo card,
/// the aura card or the designed card with its colours, background, pattern, key style, border, outline, shadow,
/// scheme and text), radius 15 pt, laid out as a row (the dish, or the photo, or the no-photo art, on the left, the
/// title, two lines, and meta beside it; the pattern fades out towards the text) or as a square (`SmallCardLayout`).
/// Nothing here makes a cutout.
struct SmallRecipeCard<Photo: View>: View {
    let info: CardInfo
    /// The ready cutout, or nil (the card shows the photo tile instead).
    let plate: CardImageRef?
    let tint: String?
    /// The library's style (`LibraryCardStyle.current`).
    let style: LibraryCardStyle
    /// The cover photo, for the aura behind an aura card without a cutout.
    var cover: CardImageRef?
    /// Replaces the meta (e.g. "Recipe deleted").
    var note: String?
    var layout: SmallCardLayout = .row
    /// The cover photo (or the no-photo art), filling the frame it's given.
    @ViewBuilder var photo: () -> Photo

    @Environment(\.colorScheme) private var colorScheme
    @Environment(\.cardPressed) private var pressed
    @State private var image: UIImage?
    @ScaledMetric(relativeTo: .subheadline) private var titleSize: CGFloat = 14
    @ScaledMetric(relativeTo: .footnote) private var metaSize: CGFloat = 12
    @ScaledMetric(relativeTo: .body) private var minHeight: CGFloat = 72
    @ScaledMetric(relativeTo: .body) private var side: CGFloat = 60

    static var radius: CGFloat { 15 }
    private var shape: RoundedRectangle { RoundedRectangle(cornerRadius: Self.radius, style: .continuous) }

    private var design: CardDesign? {
        if case .designed(let d) = style { return d }
        return nil
    }

    private var dark: Bool {
        switch design?.scheme ?? .system {
        case .system: colorScheme == .dark
        case .light: false
        case .dark: true
        }
    }

    private var colors: CardColors? {
        design.map { CardColorsCache.colors($0, tint: tint ?? CardPalette.titleTint(info.title), dark: dark) }
    }

    private var key: Bool { design?.cardStyle == .key }

    var body: some View {
        Group {
            switch layout {
            case .row: row
            case .square: square
            }
        }
        .task(id: plate.map { PlateKey(ref: $0, share: design?.outlineShare ?? 0, color: design?.outlineColor ?? "#ffffff") }) {
            await loadPlate()
        }
        .onReceive(NotificationCenter.default.publisher(for: .pankoPhotosChanged)) { _ in
            if image == nil { Task { await loadPlate() } }
        }
    }

    private var row: some View {
        HStack(spacing: 10) {
            media
            VStack(alignment: .leading, spacing: 2) {
                title
                meta
            }
            Spacer(minLength: 0)
        }
        .padding(.vertical, 6)
        .padding(.leading, 6)
        .padding(.trailing, 12)
        .frame(maxWidth: .infinity, minHeight: minHeight, alignment: .leading)
        .background { background }
        .overlay { border }
        .background {
            if key, let colors {
                KeyCardBody(radius: Self.radius, colors: colors, dark: dark, pressed: pressed, hovered: false)
            }
        }
        .offset(y: key && pressed ? 1 : 0)
        .contentShape(shape)
        .accessibilityElement(children: .combine)
    }

    /// The square (docs/ARCHITECTURE.md §4.8): the background top to bottom (the pattern fading towards the title); the
    /// text at the bottom-left (12 pt padding), the title (13 pt bold, three lines at most) in a left column
    /// T = min(0.6 W, 100) wide and the meta below it across the card; the dish never under the text: its box a square of side
    /// s = min(W − T, H − R) (R = 16 + 16 × textScale, the meta's band) centred at (W − 0.419 s, 0.419 s) and rotated
    /// −10°, so it leaves the card at the top-right (clipped) and stays right of the title and above the meta. Without a
    /// cutout (and on photo cards) the photo is an upright rounded square in that corner, 10 pt in.
    private var square: some View {
        Color.clear
            .aspectRatio(198.0 / 160.0, contentMode: .fit)
            .frame(maxWidth: .infinity)
            .overlay {
                GeometryReader { geo in
                    let w = geo.size.width, h = geo.size.height
                    let column = Self.squareTextColumn(width: w)
                    let band = 16 + 16 * textScale
                    ZStack(alignment: .bottomLeading) {
                        squareMedia(width: w, height: h, column: column, band: band)
                        // the title in its column, left of the dish; the meta below the dish, across the card
                        VStack(alignment: .leading, spacing: 2) {
                            title
                                .frame(maxWidth: max(0, column - 16), alignment: .leading)
                            meta
                        }
                        .padding(.vertical, 12)
                        .padding(.horizontal, 12)
                        .frame(maxWidth: .infinity, alignment: .leading)
                    }
                    .frame(width: w, height: h, alignment: .bottomLeading)
                }
            }
            .background { squareBackground }
            .clipShape(shape)
            .overlay { border }
            .background {
                if key, let colors {
                    KeyCardBody(radius: Self.radius, colors: colors, dark: dark, pressed: pressed, hovered: false)
                }
            }
            .offset(y: key && pressed ? 1 : 0)
            .contentShape(shape)
            .accessibilityElement(children: .combine)
    }

    /// The square's text column (pt): the title's width plus its padding and a gap; the dish stays right of it.
    static func squareTextColumn(width w: CGFloat) -> CGFloat { min(0.6 * w, 100) }

    @ViewBuilder private func squareMedia(width w: CGFloat, height h: CGFloat, column: CGFloat, band: CGFloat) -> some View {
        let s = max(0, min(w - column, h - band))
        let center = CGPoint(x: w - 0.419 * s, y: 0.419 * s)
        if style != .photo, let image {
            Image(uiImage: image)
                .resizable()
                .interpolation(.medium)
                .scaledToFit()
                .frame(width: s, height: s)
                .modifier(dishShadow(unit: 1.2))
                .rotationEffect(.degrees(-10))
                .position(center)
                .accessibilityHidden(true)
        } else {
            // no cutout, or a photo card: the photo (or the no-photo art) as an upright rounded square in the corner
            let t = max(0, min(w - column - 10, h - band - 10))
            let corner = RoundedRectangle(cornerRadius: Self.radius * 0.8, style: .continuous)
            photo()
                .frame(width: t, height: t)
                .clipShape(corner)
                .background(Color.black.opacity(0.06), in: corner)
                .overlay { corner.strokeBorder(Color.black.opacity(0.08), lineWidth: 1) }
                .modifier(dishShadow(unit: 1.2))
                .position(x: w - 10 - t / 2, y: 10 + t / 2)
                .accessibilityHidden(true)
        }
    }

    @ViewBuilder private var squareBackground: some View {
        switch style {
        case .photo, .aura:
            background
        case .designed(let d):
            if let colors {
                CardDesignBackground(design: d, colors: colors, aura: d.background == .aura ? (plate ?? cover) : nil, dark: dark,
                                     periodWidth: 192)
                    .clipShape(shape)
                    .overlay { if key { KeyCardFace(shape: shape, colors: colors, dark: dark, pressed: pressed) } }
            }
        }
    }

    private struct PlateKey: Hashable { let ref: CardImageRef; let share: Double; let color: String }

    private func loadPlate() async {
        guard let plate, style != .photo else { image = nil; return }
        image = await CardPlateImages.plate(plate, share: design?.outlineShare ?? 0, color: design?.outlineColor ?? "#ffffff")
    }

    // MARK: Parts

    @ViewBuilder private var media: some View {
        Group {
            if style != .photo, let image {
                Image(uiImage: image)
                    .resizable()
                    .interpolation(.medium)
                    .scaledToFit()
                    .padding(side * 0.04)
                    .modifier(dishShadow(unit: 1))
            } else {
                let inner = style == .photo ? side : side - 8
                let corner = RoundedRectangle(cornerRadius: Self.radius * 0.8, style: .continuous)
                photo()
                    .frame(width: inner, height: inner)
                    .clipShape(corner)
                    .background(Color.black.opacity(0.06), in: corner)
                    .overlay { corner.strokeBorder(Color.black.opacity(0.08), lineWidth: 1) }
                    .modifier(dishShadow(unit: 1))
            }
        }
        .frame(width: side, height: side)
        .accessibilityHidden(true)
    }

    /// The design's soft or hard shadow (the aura card's own soft one), at the size of a small card (`unit` 1 for the
    /// row; the square's dish is bigger).
    private func dishShadow(unit: CGFloat) -> PlateShadow {
        switch style {
        case .photo: PlateShadow(shadow: nil, unit: 1)
        case .aura: PlateShadow(shadow: (x: 0, y: 4, blur: 6, opacity: 0.35), unit: unit)
        case .designed(let d): PlateShadow(shadow: d.plateShadow, unit: 0.9 * unit)
        }
    }

    @ViewBuilder private var background: some View {
        switch style {
        case .photo:
            shape.fill(Color.cardBackground)
        case .aura:
            ZStack {
                Color(UIColor(hex: UInt32((tint.map(Cutout.auraBase) ?? "#4d3a26").dropFirst(), radix: 16) ?? 0x4d3a26))
                if let ref = plate ?? cover { CutoutAura(ref: ref) }
            }
            .clipShape(shape)
            .accessibilityHidden(true)
        case .designed(let d):
            if let colors {
                CardDesignBackground(design: d, colors: colors, aura: d.background == .aura ? (plate ?? cover) : nil, dark: dark,
                                     horizontal: true, periodWidth: 180)
                    .clipShape(shape)
                    .overlay { if key { KeyCardFace(shape: shape, colors: colors, dark: dark, pressed: pressed) } }
            }
        }
    }

    @ViewBuilder private var border: some View {
        switch style {
        case .photo: shape.strokeBorder(Color.primary.opacity(0.08), lineWidth: 1)
        case .aura: EmptyView()
        case .designed(let d):
            if d.border { shape.strokeBorder(dark ? Color.white.opacity(0.12) : Color.black.opacity(0.08), lineWidth: 1) }
        }
    }

    private var textScale: CGFloat { CGFloat(design?.textScale ?? 1) }

    private var titleColor: Color {
        switch style {
        case .photo: .primary
        case .aura: .white
        case .designed: Color(cardHex: colors?.title ?? "#000000")
        }
    }

    private var metaColor: Color {
        switch style {
        case .photo: .secondary
        case .aura: .white.opacity(0.88)
        case .designed: Color(cardHex: colors?.meta ?? "#000000")
        }
    }

    private var textShadow: Bool { style == .aura || colors?.shadowText == true }


    private var title: some View {
        Text(layout == .square ? TitleHyphenation.hyphenated(info.title) : info.title)
            // the square's narrow column: a point smaller, so common words fit a line
            .font(.system(size: (layout == .square ? titleSize - 1 : titleSize) * textScale, weight: .bold))
            .foregroundStyle(titleColor)
            .lineLimit(layout == .square ? 3 : 2)
            .multilineTextAlignment(.leading)
            .shadow(color: textShadow ? .black.opacity(0.3) : .clear, radius: 4, y: 1)
    }

    /// People + the planned servings, then the clock + the recipe's time; a missing value is left out.
    @ViewBuilder private var meta: some View {
        let servings = design?.showServings == false ? 0 : info.servings
        let minutes = design?.showTime == false ? 0 : info.minutes
        Group {
            if let note {
                Text(note)
            } else if servings > 0 || minutes > 0 {
                HStack(spacing: 8) {
                    if servings > 0 {
                        Label("\(servings)", systemImage: "person.2.fill")
                            .accessibilityLabel(Text("\(servings) raciones"))
                    }
                    if minutes > 0 { Label(Format.minutes(minutes), systemImage: "clock") }
                }
                .labelStyle(PillLabelStyle())
            }
        }
        .lineLimit(1)
        .font(.system(size: metaSize * textScale, weight: .semibold))
        .foregroundStyle(metaColor)
        .shadow(color: textShadow ? .black.opacity(0.3) : .clear, radius: 4, y: 1)
    }
}

extension SmallRecipeCard where Photo == RecipeImage {
    /// A recipe in the library's current style, with `servings` instead of the recipe's (the plan's planned ones).
    @MainActor init(recipe: Recipe, servings: Int, style: LibraryCardStyle? = nil, layout: SmallCardLayout = .row) {
        let style = style ?? .current
        var plate: CardImageRef?
        var tint: String?
        let busy = recipe.imageHash != nil && CutoutService.shared.isBusy(recipe.id)
        if style != .photo, !busy, recipe.imageHash != nil, case .ready(let cut) = RecipeCutouts.state(recipe), let hash = cut.hash {
            plate = .blob(hash)
            tint = cut.tint
        }
        self.init(info: CardInfo(title: recipe.title, servings: servings, minutes: CardInfo.minutes(recipe)),
                  plate: plate, tint: tint, style: style, cover: recipe.imageHash.map(CardImageRef.blob), layout: layout) {
            RecipeImage(recipe: recipe, cornerRadius: 0, maxPixel: 500)
        }
    }
}

// MARK: - Previews (sample dishes only)

#Preview("Small cards") {
    let samples = CardSample.all
    ScrollView {
        VStack(alignment: .leading, spacing: 8) {
            let styles: [LibraryCardStyle] = [.designed(CardDesign.Preset.tablecloth.design), .aura, .photo]
            ForEach(styles.indices, id: \.self) { i in
                let style = styles[i]
                ForEach(samples) { s in
                    SmallRecipeCard(info: s.info, plate: style == .photo ? nil : .bundled("\(s.id)-cutout"), tint: s.tint, style: style) {
                        RecipeImage(data: s.photo(), hash: "sample-\(s.id)", cornerRadius: 0, maxPixel: 500)
                    }
                }
            }
        }
        .padding()
    }
}

#Preview("Square cards") {
    let samples = CardSample.all
    ScrollView {
        let styles: [LibraryCardStyle] = [.designed(CardDesign.Preset.tablecloth.design), .aura, .photo]
        Grid(horizontalSpacing: 8, verticalSpacing: 8) {
            ForEach(styles.indices, id: \.self) { i in
                let style = styles[i]
                GridRow {
                    ForEach(samples) { s in
                        SmallRecipeCard(info: s.info, plate: style == .photo ? nil : .bundled("\(s.id)-cutout"), tint: s.tint, style: style,
                                        layout: .square) {
                            RecipeImage(data: s.photo(), hash: "sample-\(s.id)", cornerRadius: 0, maxPixel: 500)
                        }
                        .frame(width: 150)
                    }
                }
            }
        }
        .padding()
    }
}

/// Soft hyphens for the square card's narrow title column (SwiftUI `Text` has no automatic hyphenation).
enum TitleHyphenation {
    nonisolated(unsafe) private static let cache = NSCache<NSString, NSString>()

    /// The title with soft hyphens where the language allows (the square's narrow column breaks a long word with a
    /// hyphen, not anywhere). Words under six letters are left alone.
    static func hyphenated(_ text: String) -> String {
        if let hit = cache.object(forKey: text as NSString) { return hit as String }
        // the title's own language when it can be told (a recipe in English in a Spanish app), else the app's
        let language = text.count >= 8 ? NLLanguageRecognizer.dominantLanguage(for: text)?.rawValue : nil
        let candidates = [language.map(Locale.init(identifier:)), Locale.current, Locale(identifier: "en")].compactMap { $0 }
        guard let locale = candidates.map({ $0 as CFLocale }).first(where: CFStringIsHyphenationAvailableForLocale) else { return text }
        let ns = text as NSString
        var out = ""
        var start = 0
        ns.enumerateSubstrings(in: NSRange(location: 0, length: ns.length), options: .byWords) { word, range, _, _ in
            out += ns.substring(with: NSRange(location: start, length: range.location - start))
            guard let word, range.length >= 6 else {
                out += ns.substring(with: range)
                start = range.location + range.length
                return
            }
            var cuts: [Int] = []
            var index = word.utf16.count
            let cf = word as CFString
            while index > 0 {
                let at = CFStringGetHyphenationLocationBeforeIndex(cf, index, CFRange(location: 0, length: word.utf16.count), 0, locale, nil)
                guard at != kCFNotFound, at > 1, at < index else { break }
                if at < word.utf16.count - 1 { cuts.append(at) }
                index = at
            }
            var piece = word as NSString
            for cut in cuts { piece = piece.replacingCharacters(in: NSRange(location: cut, length: 0), with: "\u{00AD}") as NSString }
            out += piece as String
            start = range.location + range.length
        }
        out += ns.substring(from: start)
        cache.setObject(out as NSString, forKey: text as NSString)
        return out
    }
}
