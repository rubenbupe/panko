import SwiftUI
import PankoKit

// MARK: - Designed cutout card (docs/ARCHITECTURE.md §4.7; web parts/DesignCard.tsx)

/// A recipe card drawn from a `CardDesign`: the background (solid, gradient or the dish's aura, with a pattern that
/// fades out towards the title), the cut-out dish placed by the design's geometry (never clipped by the card, at the
/// sides or at the top) and the caption. Every size is a share of the card's width, so all cards scale alike. The
/// sticker outline is made once per cutout, off the main thread, and cached: nothing is filtered while scrolling.
struct DesignedRecipeCard: View {
    let info: CardInfo
    /// The cutout (nil when the card shows a tile instead).
    let plate: CardImageRef?
    let tint: String?
    let design: CardDesign
    /// No ready cutout: the recipe's photo (or its no-photo art) as a rounded square where the dish would sit.
    var tile: CardTile?
    /// The cutout is on its way: the sparkle badge in the card's top-right corner.
    var pending = false
    var selected: Bool?
    /// A selection ring without the selection mark (the Mac browser's selected card).
    var ring = false

    @Environment(\.colorScheme) private var colorScheme
    @Environment(\.cardCaptionHidden) private var captionHidden
    @Environment(\.cardPressed) private var pressed
    @State private var hovered = false
    @State private var image: UIImage?
    /// The caption's height (pt) as laid out (the title always keeps two lines).
    @State private var captionHeight: CGFloat?

    private var dark: Bool {
        switch design.scheme {
        case .system: colorScheme == .dark
        case .light: false
        case .dark: true
        }
    }

    private var radius: CGFloat {
        switch design.corners {
        case .none: 0
        case .small: 12
        case .medium: 20
        case .large: 22
        }
    }

    private var shape: RoundedRectangle { RoundedRectangle(cornerRadius: radius, style: .continuous) }

    private var key: Bool { design.cardStyle == .key }
    /// Pressed as a key: `-keyCardsPressed` (debug) holds every key card down, for screenshots.
    private var keyDown: Bool { key && (pressed || Self.holdPressed) }
    private static let holdPressed = LaunchArgs.has("-keyCardsPressed")

    /// The background's aura: the cutout, or the tile's photo.
    private var auraRef: CardImageRef? {
        guard design.background == .aura else { return nil }
        if let tile { return tile.recipe.imageHash.map(CardImageRef.blob) }
        return plate
    }

    var body: some View {
        let colors = CardColorsCache.colors(design, tint: tint, dark: dark)
        GeometryReader { geo in
            let w = geo.size.width
            ZStack(alignment: .bottom) {
                CardDesignBackground(design: design, colors: colors, aura: auraRef, dark: dark)
                    .clipShape(shape)
                    .overlay {
                        if key { KeyCardFace(shape: shape, colors: colors, dark: dark, pressed: keyDown) }
                    }
                    .brightness(key && hovered ? 0.015 : 0)
                    .saturation(key && hovered ? 1.08 : 1)
                    .overlay {
                        if design.border {
                            shape.strokeBorder(dark ? Color.white.opacity(0.12) : Color.black.opacity(0.08), lineWidth: 1)
                        }
                    }
                plateView(width: w)
                    .frame(width: w, height: geo.size.height)
                    .allowsHitTesting(false)
                caption(width: w, colors: colors)
                    .opacity(captionHidden ? 0 : 1)
            }
            .frame(width: w, height: geo.size.height)
        }
        .aspectRatio(design.aspect, contentMode: .fit)
        .background {
            if key { KeyCardBody(radius: radius, colors: colors, dark: dark, pressed: keyDown, hovered: hovered) }
        }
        .overlay(alignment: .topTrailing) {
            if let selected {
                SelectionMark(selected: selected).padding(10)
            } else if pending {
                CutoutPendingBadge().padding(8)
            }
        }
        // A key card is a button: it sinks 1 pt when pressed (0.04 s) and comes back (0.18 s ease-out); it never
        // scales or lifts, so it takes the key hover instead of the Mac's generic one.
        .offset(y: keyDown ? 1 : 0)
        .animation(key ? (keyDown ? .linear(duration: 0.04) : .easeOut(duration: 0.18)) : nil, value: keyDown)
        .modifier(CardHover(key: key, radius: radius, hovered: $hovered))
        .overlay {
            if selected == true || ring { shape.strokeBorder(.tint, lineWidth: 3) }
        }
        .contentShape(shape)
        .accessibilityElement(children: .combine)
        .task(id: plate.map { PlateKey(ref: $0, share: design.outlineShare, color: design.outlineColor) }) {
            await loadPlate()
        }
        .onReceive(NotificationCenter.default.publisher(for: .pankoPhotosChanged)) { _ in
            if image == nil { Task { await loadPlate() } }
        }
    }

    // MARK: Plate

    private struct PlateKey: Hashable { let ref: CardImageRef; let share: Double; let color: String }

    private func loadPlate() async {
        guard let plate else { image = nil; return }
        let made = await CardPlateImages.plate(plate, share: design.outlineShare, color: design.outlineColor)
        if image == nil, made != nil {
            withAnimation(.spring(duration: 0.5)) { image = made }
        } else {
            image = made
        }
    }

    /// The caption's height as a share (%) of the card's width, measured once laid out (estimated until then).
    private func captionShare(width: CGFloat) -> Double {
        guard width > 0 else { return 30 }
        let measured = captionHeight
        return Double((measured ?? estimatedCaption(width: width)) / width * 100)
    }

    private func estimatedCaption(width: CGFloat) -> CGFloat {
        let s = CGFloat(design.textScale)
        let title = UIFont.systemFont(ofSize: 14 * s, weight: .bold).lineHeight * 2
        let meta = UIFont.systemFont(ofSize: 12 * s, weight: .semibold).lineHeight
        return title + meta + width * CGFloat(CardDesign.captionBottom + CardDesign.captionGap) / 100
    }

    @ViewBuilder private func plateView(width w: CGFloat) -> some View {
        if let tile, w > 0 {
            // exactly a square dish's box (same size, centre and overflow as a cutout of aspect 1), the card's corner a
            // step smaller, a hairline, and the design's shadow
            let f = design.plateFrame(imageAspect: 1, caption: captionShare(width: w))
            let unit = w / 100
            let side = CGFloat(f.width) * unit
            let corner = RoundedRectangle(cornerRadius: radius * 0.8, style: .continuous)
            ZStack {
                RecipeImage(recipe: tile.recipe, cornerRadius: radius * 0.8, maxPixel: 500)
                    .background(Color.black.opacity(0.06), in: corner)
                    .overlay { corner.strokeBorder(Color.black.opacity(0.08), lineWidth: 1) }
                    .modifier(PlateShadow(shadow: design.plateShadow, unit: unit))
                if tile.reveal {
                    CutoutRevealArc().padding(-side * 0.08)
                }
            }
            .frame(width: side, height: side)
            .rotationEffect(.degrees(design.rotation))
            .position(x: CGFloat(f.centerX) * unit, y: CGFloat(f.centerY) * unit)
        } else if let image, w > 0 {
            let aspect = Double(image.size.width / max(1, image.size.height))
            let f = design.plateFrame(imageAspect: aspect, caption: captionShare(width: w))
            let unit = w / 100
            Image(uiImage: image)
                .resizable()
                .interpolation(.medium)
                .frame(width: CGFloat(f.width) * unit, height: CGFloat(f.height) * unit)
                .modifier(PlateShadow(shadow: design.plateShadow, unit: unit))
                .rotationEffect(.degrees(design.rotation))
                .position(x: CGFloat(f.centerX) * unit, y: CGFloat(f.centerY) * unit)
                .transition(.opacity.combined(with: .scale(scale: 0.9)))
        }
    }

    // MARK: Caption

    private func caption(width w: CGFloat, colors: CardColors) -> some View {
        let center = design.align == .center
        // The title always keeps its two lines, so every card in a row gets the same plate and the same caption lines.
        return captionContent(width: w, colors: colors)
            .onGeometryChange(for: CGFloat.self) { $0.size.height } action: { captionHeight = $0 }
            .frame(maxWidth: .infinity, alignment: center ? .center : .leading)
    }

    private func captionContent(width w: CGFloat, colors: CardColors) -> some View {
        let s = CGFloat(design.textScale)
        let center = design.align == .center
        let servings = design.showServings ? info.servings : 0
        let minutes = design.showTime ? info.minutes : 0
        let cooked = design.showCooked ? info.cookedAt : nil
        return VStack(alignment: center ? .center : .leading, spacing: w * CGFloat(CardDesign.captionGap) / 100) {
            // Two lines reserved so the meta rows line up; a one-line title sits right on the meta (the spare line
            // goes above it).
            ZStack(alignment: center ? .bottom : .bottomLeading) {
                Text(verbatim: "A\nA").lineLimit(2).hidden()
                Text(info.title)
                    .foregroundStyle(Color(cardHex: colors.title))
                    .lineLimit(2)
                    .multilineTextAlignment(center ? .center : .leading)
            }
            .font(.system(size: 14 * s, weight: .bold))
            if servings > 0 || minutes > 0 {
                HStack(spacing: 8) {
                    if servings > 0 { Label("\(servings)", systemImage: "person.2.fill") }
                    if minutes > 0 { Label(Format.minutes(minutes), systemImage: "clock") }
                }
                .lineLimit(1)
            }
            if let cooked {
                Label {
                    Text("Cocinada \(cooked.formatted(.relative(presentation: .named)))")
                } icon: {
                    Image(systemName: "frying.pan")
                }
                .lineLimit(1)
            }
        }
        .labelStyle(PillLabelStyle())
        .font(.system(size: 12 * s, weight: .semibold))
        .foregroundStyle(Color(cardHex: colors.meta))
        .shadow(color: colors.shadowText ? .black.opacity(0.3) : .clear, radius: 4, y: 1)
        .padding(.horizontal, w * CGFloat(CardDesign.captionSide) / 100)
        .padding(.bottom, w * CGFloat(CardDesign.captionBottom) / 100)
        .frame(maxWidth: .infinity, alignment: center ? .center : .leading)
    }
}

/// What a designed card shows without a ready cutout: the recipe (its photo, or its no-photo art) and whether a single
/// AI request of this device is in flight (the reveal arc).
struct CardTile: Equatable {
    let recipe: Recipe
    let reveal: Bool

    static func == (a: CardTile, b: CardTile) -> Bool { a.recipe.id == b.recipe.id && a.reveal == b.reveal }
}

extension EnvironmentValues {
    /// The library cell holding the card is pressed (`LibraryCardButtonStyle`): a key card shows the button's press.
    @Entry var cardPressed = false
}

/// The library's cells: a plain button, except that a key card (§4.7 "Key style") gets the button's own press instead
/// of any dimming or scaling: the pressed state goes to the card through `cardPressed`.
struct LibraryCardButtonStyle: ButtonStyle {
    func makeBody(configuration: Configuration) -> some View {
        configuration.label.environment(\.cardPressed, configuration.isPressed)
    }
}

extension View {
    /// The library cells' button style: `LibraryCardButtonStyle` when the library shows key cards, else `.plain`.
    @MainActor @ViewBuilder func libraryCardButtonStyle() -> some View {
        if case .designed(let d) = LibraryCardStyle.current, d.cardStyle == .key {
            buttonStyle(LibraryCardButtonStyle())
        } else {
            buttonStyle(.plain)
        }
    }
}

/// Hover: the Mac's generic one for flat cards; for a key card only the key's own (brighter face, deeper shadow).
private struct CardHover: ViewModifier {
    let key: Bool
    let radius: CGFloat
    @Binding var hovered: Bool

    func body(content: Content) -> some View {
        if key {
            #if targetEnvironment(macCatalyst)
            content.onHover { h in withAnimation(.easeOut(duration: 0.18)) { hovered = h } }
            #else
            content
            #endif
        } else {
            content.macHover(cornerRadius: radius)
        }
    }
}

// MARK: - Key style (docs/ARCHITECTURE.md §4.7; web features.css `.design-card[data-key]`)

/// The key's body behind the card: the 1 pt rim just outside it and the drop shadow (in the key's colour in light, the
/// dark buttons' black one in dark), smaller when pressed and deeper on hover. SwiftUI's shadow radius is half the CSS
/// blur; negative spreads are approximated with a smaller opacity.
struct KeyCardBody: View {
    let radius: CGFloat
    let colors: CardColors
    let dark: Bool
    let pressed: Bool
    let hovered: Bool

    var body: some View {
        let glow = dark ? Color.black : Color(cardHex: colors.key)
        let rim = RoundedRectangle(cornerRadius: radius + 1, style: .continuous).fill(Color(cardHex: colors.keyRim)).padding(-1)
        if pressed {
            rim.shadow(color: glow.opacity(dark ? 0.3 : 0.2), radius: 1, y: 1)
        } else if hovered {
            rim.shadow(color: glow.opacity(dark ? 0.45 : 0.42), radius: dark ? 1 : 2, y: dark ? 1 : 2)
                .shadow(color: glow.opacity(dark ? 0.4 : 0.5), radius: dark ? 5 : 8, y: dark ? 6 : 12)
        } else {
            rim.shadow(color: glow.opacity(dark ? 0.3 : 0.4), radius: 1, y: 1)
                .shadow(color: glow.opacity(dark ? 0.3 : 0.45), radius: dark ? 3 : 6, y: dark ? 3 : 8)
        }
    }
}

/// Inside the card, over the background and its pattern: the lit lip at the top and the 2 pt foot band along the
/// bottom edge; pressed, only the band, flipped to the top.
struct KeyCardFace: View {
    let shape: RoundedRectangle
    let colors: CardColors
    let dark: Bool
    let pressed: Bool

    var body: some View {
        ZStack {
            if pressed {
                band(Color(cardHex: colors.keyBand), offset: 2)
            } else {
                band(Color(cardHex: colors.keyFoot), offset: -2)
                band(.white.opacity(dark ? 0.15 : 0.75), offset: 1)
                band(.white.opacity(dark ? 0.07 : 0.35), offset: 2).blur(radius: 0.5).padding(.horizontal, 1)
            }
        }
        .clipShape(shape)
        .allowsHitTesting(false)
    }

    /// CSS `inset 0 <offset> 0 color`: the card's shape minus itself moved by `offset` (down = a band at the top).
    private func band(_ color: Color, offset: CGFloat) -> some View {
        shape.fill(color).mask {
            ZStack {
                shape.fill(.black)
                shape.fill(.black).offset(y: offset).blendMode(.destinationOut)
            }
            .compositingGroup()
        }
    }
}

/// The plate's drop shadow: soft (blurred) or hard (offset, no blur), in shares of the card's width.
struct PlateShadow: ViewModifier {
    let shadow: (x: Double, y: Double, blur: Double, opacity: Double)?
    let unit: CGFloat

    func body(content: Content) -> some View {
        if let shadow {
            // SwiftUI's radius is half the CSS blur (as the aura card's y 8 / blur 8 → radius 4).
            content.shadow(color: .black.opacity(shadow.opacity), radius: CGFloat(shadow.blur / 2) * unit,
                           x: CGFloat(shadow.x) * unit, y: CGFloat(shadow.y) * unit)
        } else {
            content
        }
    }
}

/// `CardColors` is a few dozen OKLCH conversions: computed once per design, tint and scheme.
@MainActor enum CardColorsCache {
    private struct Key: Hashable { let design: CardDesign; let tint: String?; let dark: Bool }
    private static var cache: [Key: CardColors] = [:]

    static func colors(_ design: CardDesign, tint: String?, dark: Bool) -> CardColors {
        let key = Key(design: design, tint: tint, dark: dark)
        if let hit = cache[key] { return hit }
        if cache.count > 400 { cache.removeAll() }
        let made = CardColors(design: design, tint: tint, dark: dark)
        cache[key] = made
        return made
    }
}

// MARK: - Background and pattern

struct CardDesignBackground: View {
    let design: CardDesign
    let colors: CardColors
    /// The cutout to blur behind the card (background "aura").
    let aura: CardImageRef?
    let dark: Bool
    /// The row card (the meal plan): the gradient runs across it and the pattern fades out to the right, towards the
    /// text.
    var horizontal = false
    /// The row card: the pattern's period is the design's share of a card this wide, so a row keeps the big card's
    /// checks.
    var periodWidth: CGFloat?

    var body: some View {
        if let periodWidth {
            GeometryReader { geo in
                layers(period: design.patternScale * Double(periodWidth / max(geo.size.width, 1)))
            }
            .accessibilityHidden(true)
        } else {
            layers(period: design.patternScale).accessibilityHidden(true)
        }
    }

    private func layers(period: Double) -> some View {
        ZStack {
            if let end = colors.gradientEnd {
                LinearGradient(stops: [.init(color: Color(cardHex: colors.top), location: 0),
                                       .init(color: Color(cardHex: colors.bottom), location: end)],
                               startPoint: horizontal ? .leading : .top, endPoint: horizontal ? .trailing : .bottom)
            } else {
                Color(cardHex: colors.top)
            }
            if let aura { CutoutAura(ref: aura) }
            if design.pattern != .none {
                CardPattern(pattern: design.pattern, color: Color(cardHex: colors.checks), period: period)
                    .opacity(colors.patternOpacity)
                    .mask {
                        if horizontal {
                            LinearGradient(stops: [.init(color: .black, location: 0), .init(color: .black, location: 0.22),
                                                   .init(color: .clear, location: 0.62)],
                                           startPoint: .leading, endPoint: .trailing)
                        } else {
                            // opaque down to `fade − 40 %`, transparent at `fade`
                            let fade = design.patternFade / 100
                            LinearGradient(stops: [.init(color: .black, location: 0),
                                                   .init(color: .black, location: max(0, fade - 0.4)),
                                                   .init(color: .clear, location: fade)],
                                           startPoint: .top, endPoint: .bottom)
                        }
                    }
            }
        }
    }
}

/// The background pattern in the checks colour; `period` is a share (%) of the card's width.
struct CardPattern: View {
    let pattern: CardDesign.Pattern
    let color: Color
    let period: Double

    var body: some View {
        Canvas { ctx, size in
            let s = max(2, size.width * CGFloat(period) / 100)
            let half = s / 2
            switch pattern {
            case .none:
                break
            case .tablecloth:
                // gingham: vertical and horizontal stripes half a period wide, multiplied where they cross
                ctx.fill(verticalStripes(size, s, half), with: .color(color))
                var cross = ctx
                cross.blendMode = .multiply
                cross.fill(horizontalStripes(size, s, half), with: .color(color))
            case .stripes:
                ctx.fill(verticalStripes(size, s, half), with: .color(color))
            case .dots:
                // a disc of 22 % of the cell's farthest-corner radius, centred in each cell (as the web's radial gradient)
                let r = s * 0.22 * 0.7071
                var path = Path()
                var y: CGFloat = 0
                while y < size.height {
                    var x: CGFloat = 0
                    while x < size.width {
                        path.addEllipse(in: CGRect(x: x + half - r, y: y + half - r, width: 2 * r, height: 2 * r))
                        x += s
                    }
                    y += s
                }
                ctx.fill(path, with: .color(color))
            case .grid:
                let line = size.width * 0.005
                var path = Path()
                var x: CGFloat = 0
                while x < size.width { path.addRect(CGRect(x: x, y: 0, width: line, height: size.height)); x += s }
                var y: CGFloat = s
                while y < size.height + s { path.addRect(CGRect(x: 0, y: y - line, width: size.width, height: line)); y += s }
                ctx.fill(path, with: .color(color))
            }
        }
    }

    private func verticalStripes(_ size: CGSize, _ s: CGFloat, _ half: CGFloat) -> Path {
        var path = Path()
        var x: CGFloat = 0
        while x < size.width { path.addRect(CGRect(x: x, y: 0, width: half, height: size.height)); x += s }
        return path
    }

    /// From the bottom edge up (the web's `0deg` gradient).
    private func horizontalStripes(_ size: CGSize, _ s: CGFloat, _ half: CGFloat) -> Path {
        var path = Path()
        var y = size.height
        while y > -s { path.addRect(CGRect(x: 0, y: y - half, width: size.width, height: half)); y -= s }
        return path
    }
}

// MARK: - Plate images (cutout, or cutout with its sticker outline), cached

enum CardPlateImages {
    nonisolated(unsafe) private static let stickers: NSCache<NSString, UIImage> = {
        let c = NSCache<NSString, UIImage>()
        c.countLimit = 120
        return c
    }()

    /// The cutout, decoded off the main thread (the aura card's own cache), with its outline when `share` > 0.
    /// `maxPixel` is the long side it is decoded at: 600 for cards, more for the recipe page's cover.
    static func plate(_ ref: CardImageRef, share: Double, color: String, maxPixel: CGFloat = 600) async -> UIImage? {
        let cutoutKey = "cutout-\(ref.key)"
        var base = ImageCache.shared.cached(key: cutoutKey, maxPixel: maxPixel)
        if base == nil {
            guard let data = await Task.detached(priority: .userInitiated, operation: { ref.data() }).value else { return nil }
            base = await ImageCache.shared.load(key: cutoutKey, maxPixel: maxPixel, data: data)
        }
        guard let base, share > 0 else { return base }
        let key = stickerKey(ref, share: share, color: color, maxPixel: maxPixel)
        if let hit = stickers.object(forKey: key) { return hit }
        let made = await Task.detached(priority: .userInitiated) { sticker(base, share: share, color: color) }.value
        if let made { stickers.setObject(made, forKey: key) }
        return made ?? base
    }

    /// The plate if it is already decoded (and outlined), without waiting: what the recipe page shows on its first frame.
    static func cachedPlate(_ ref: CardImageRef, share: Double, color: String, maxPixel: CGFloat = 600) -> UIImage? {
        guard let base = ImageCache.shared.cached(key: "cutout-\(ref.key)", maxPixel: maxPixel) else { return nil }
        guard share > 0 else { return base }
        return stickers.object(forKey: stickerKey(ref, share: share, color: color, maxPixel: maxPixel))
    }

    private static func stickerKey(_ ref: CardImageRef, share: Double, color: String, maxPixel: CGFloat) -> NSString {
        let size = maxPixel == 600 ? "" : "@\(Int(maxPixel))"
        return "\(ref.key)|\(String(format: "%.4f", share))|\(color)\(size)" as NSString
    }

    /// The cutout with a solid outline following its silhouette: the silhouette in the outline colour stamped around
    /// a circle of the outline's radius (a dilation), then the dish on top (web `makeSticker`).
    nonisolated static func sticker(_ image: UIImage, share: Double, color: String) -> UIImage? {
        guard let cg = image.cgImage else { return nil }
        let w = cg.width, h = cg.height
        let r = max(1, Int((Double(w) * share).rounded()))
        let space = CGColorSpace(name: CGColorSpace.sRGB)!
        let info = CGImageAlphaInfo.premultipliedLast.rawValue
        guard let sil = CGContext(data: nil, width: w, height: h, bitsPerComponent: 8, bytesPerRow: 0, space: space, bitmapInfo: info),
              let out = CGContext(data: nil, width: w + 2 * r, height: h + 2 * r, bitsPerComponent: 8, bytesPerRow: 0, space: space, bitmapInfo: info)
        else { return nil }
        let rect = CGRect(x: 0, y: 0, width: w, height: h)
        sil.draw(cg, in: rect)
        sil.setBlendMode(.sourceIn)
        let (cr, cgreen, cb) = rgb(color)
        sil.setFillColor(red: cr, green: cgreen, blue: cb, alpha: 1)
        sil.fill(rect)
        guard let silhouette = sil.makeImage() else { return nil }
        let steps = 32
        for i in 0..<steps {
            let t = Double(i) / Double(steps) * 2 * .pi
            out.draw(silhouette, in: CGRect(x: Double(r) + cos(t) * Double(r), y: Double(r) + sin(t) * Double(r), width: Double(w), height: Double(h)))
        }
        let inner = CGRect(x: r, y: r, width: w, height: h)
        out.draw(silhouette, in: inner)
        out.draw(cg, in: inner)
        return out.makeImage().map { UIImage(cgImage: $0, scale: image.scale, orientation: .up) }
    }

    nonisolated private static func rgb(_ hex: String) -> (CGFloat, CGFloat, CGFloat) {
        let n = UInt32(hex.dropFirst(), radix: 16) ?? 0xffffff
        return (CGFloat((n >> 16) & 255) / 255, CGFloat((n >> 8) & 255) / 255, CGFloat(n & 255) / 255)
    }
}
