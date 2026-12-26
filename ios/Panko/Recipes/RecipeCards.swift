import SwiftUI
import CoreImage
import PankoKit

// MARK: - Recipe card (tall photo that blurs progressively towards the bottom, with title and details over it)

struct RecipeCard: View {
    let recipe: Recipe
    var height: CGFloat = 190
    var selected: Bool?
    /// A selection ring without the selection mark (the Mac browser's selected card).
    var ring = false
    /// Set by the library grids: cutout cards when the account chose them (docs/ARCHITECTURE.md §4.6), in the design
    /// chosen in Settings → Recipe cards (§4.7).
    @Environment(\.cutoutCards) private var cutoutCards

    var body: some View {
        switch cutoutCards ? LibraryCardStyle.current : .photo {
        case .photo:
            photoCard(aspect: nil)
        case .aura:
            auraCard
        case .designed(let design):
            // Every card of a designed grid brings the room its dish rises into, photo ones too, so the rows line up.
            CardRoom(rise: design.overflowShare, aspect: design.aspect) { designedCard(design) }
        }
    }

    /// Selecting hides the pending badge (the selection mark takes the corner).
    private var pending: Bool { selected == nil && RecipeCutouts.state(recipe) == .pending }

    @ViewBuilder private var auraCard: some View {
        let busy = recipe.imageHash != nil && CutoutService.shared.isBusy(recipe.id)
        switch RecipeCutouts.state(recipe) {
        case .ready(let entry) where !busy && recipe.imageHash != nil:
            CutoutRecipeCard(recipe: recipe, entry: entry, reveal: false, selected: selected, ring: ring)
        case _ where busy:
            CutoutRecipeCard(recipe: recipe, entry: nil, reveal: true, selected: selected, ring: ring)
        default:
            // No cutout: the photo (or the no-photo art) as a rounded square over its aura; styles never mix.
            CutoutRecipeCard(info: CardInfo(recipe), plate: nil, tint: nil, tile: recipe, pending: pending,
                             selected: selected, ring: ring)
        }
    }

    @ViewBuilder private func designedCard(_ design: CardDesign) -> some View {
        let busy = recipe.imageHash != nil && CutoutService.shared.isBusy(recipe.id)
        switch RecipeCutouts.state(recipe) {
        case .ready(let entry) where !busy && entry.hash != nil && recipe.imageHash != nil:
            DesignedRecipeCard(info: CardInfo(recipe), plate: .blob(entry.hash!), tint: entry.tint, design: design,
                               selected: selected, ring: ring)
        default:
            // No ready cutout: the whole design, in the title's tint, with the photo (or the no-photo art) as a
            // rounded square where the dish would sit; the reveal arc around it while an AI request is in flight.
            DesignedRecipeCard(info: CardInfo(recipe), plate: nil, tint: CardPalette.titleTint(recipe.title), design: design,
                               tile: CardTile(recipe: recipe, reveal: busy), pending: !busy && pending,
                               selected: selected, ring: ring)
        }
    }

    private func photoCard(aspect: Double?) -> some View {
        PhotoRecipeCard(info: CardInfo(recipe), height: height, aspect: aspect, selected: selected, ring: ring) {
            RecipeImage(recipe: recipe, cornerRadius: 0, maxPixel: 700, artworkShift: RecipeArtwork.captionShift)
        }
    }
}

/// The photo card: the photo fills it and blurs towards the bottom under the caption. `height` tall, or of `aspect`
/// (width / height) in a cutout grid.
struct PhotoRecipeCard<Photo: View>: View {
    let info: CardInfo
    var height: CGFloat = 190
    var aspect: Double?
    var selected: Bool?
    var ring = false
    @ViewBuilder var photo: Photo

    @Environment(\.cardCaptionHidden) private var captionHidden
    private let radius: CGFloat = 22

    var body: some View {
        Color.clear
            .cardSize(height: height, aspect: aspect)
            .frame(maxWidth: .infinity)
            .background {
                photo.progressiveBlur(cardHeight: height)
            }
            .overlay(alignment: .bottomLeading) { RecipeCardCaption(info: info).opacity(captionHidden ? 0 : 1) }
            .overlay(alignment: .topTrailing) {
                if let selected {
                    SelectionMark(selected: selected).padding(10)
                }
            }
            .clipShape(RoundedRectangle(cornerRadius: radius, style: .continuous))
            .macHover(cornerRadius: radius)
            .overlay {
                if selected == true || ring {
                    RoundedRectangle(cornerRadius: radius, style: .continuous).strokeBorder(.tint, lineWidth: 3)
                }
            }
            .contentShape(RoundedRectangle(cornerRadius: radius, style: .continuous))
            .accessibilityElement(children: .combine)
    }
}

/// The photo card's caption (title, servings and time), shared by the cutout card so both show the same.
struct RecipeCardCaption: View {
    let info: CardInfo
    /// Two lines kept for the title (the cutout cards: titles and meta rows line up across a row).
    var reserveTitle = false

    var body: some View {
        VStack(alignment: .leading, spacing: 3) {
            // With `reserveTitle`, a one-line title sits right on the meta row (the spare line goes above it).
            ZStack(alignment: .bottomLeading) {
                if reserveTitle { Text(verbatim: "A\nA").lineLimit(2).hidden() }
                Text(info.title)
                    .lineLimit(2)
                    .multilineTextAlignment(.leading)
            }
            .font(.subheadline.weight(.bold))
            if info.servings > 0 || info.minutes > 0 {
                HStack(spacing: 10) {
                    if info.servings > 0 { Label("\(info.servings)", systemImage: "person.2.fill") }
                    if info.minutes > 0 { Label(Format.minutes(info.minutes), systemImage: "clock") }
                }
                .labelStyle(PillLabelStyle())
                .font(.caption.weight(.semibold))
                .opacity(0.9)
                .lineLimit(1)
            }
        }
        .photoCaption()
    }
}

extension View {
    /// A library card's size: `height` tall, or of `aspect` (width / height) in a cutout grid.
    @ViewBuilder func cardSize(height: CGFloat, aspect: Double?) -> some View {
        if let aspect { aspectRatio(aspect, contentMode: .fit) } else { frame(height: height) }
    }
}

// MARK: - Cutout card ("aura": the dish cut out, overflowing the top of a card whose background is the dish blurred)

extension EnvironmentValues {
    /// The grid shows cutout cards when the account chose them (only the library grids set it).
    @Entry var cutoutCards = false
}

enum CutoutLayout {
    /// How far the plate overflows the top of its card; grids leave this much room above each row.
    static let overflow: CGFloat = 34
    /// Gap between the plate's box and the title.
    static let gap: CGFloat = 6
    /// Side inset of the plate's box (the same as the title's).
    static let inset: CGFloat = 12
}

extension View {
    /// Room above a grid's first row and between rows for the aura plates that overflow their card (designed cards
    /// bring their own room, `CardRoom`).
    func cutoutGridRoom() -> some View { modifier(CutoutGridRoom()) }
}

private struct CutoutGridRoom: ViewModifier {
    func body(content: Content) -> some View {
        content.padding(.top, LibraryCardStyle.current == .aura ? CutoutLayout.overflow : 0)
    }
}

/// Row spacing of a library grid: `base`, plus the aura card's overflow room.
@MainActor func cutoutRowSpacing(_ base: CGFloat, enabled: Bool = true) -> CGFloat {
    enabled && LibraryCardStyle.current == .aura ? base + CutoutLayout.overflow : base
}

struct CutoutRecipeCard: View {
    let info: CardInfo
    /// The cutout (nil while revealing).
    let plate: CardImageRef?
    let tint: String?
    /// An AI cutout of this device is on its way: the sharp photo in a circle with an indeterminate arc.
    let reveal: Recipe?
    /// No cutout: this recipe's photo (or its no-photo art) as a rounded square on the bottom of the plate's box.
    var tile: Recipe?
    /// The cutout is on its way: the sparkle badge in the top-right corner.
    var pending = false
    var selected: Bool?
    var ring = false

    @Environment(\.cardCaptionHidden) private var captionHidden
    private let radius: CGFloat = 22

    init(recipe: Recipe, entry: Cutout.Entry?, reveal: Bool, selected: Bool? = nil, ring: Bool = false) {
        self.init(info: CardInfo(recipe), plate: entry?.hash.map(CardImageRef.blob), tint: entry?.tint,
                  reveal: reveal ? recipe : nil, selected: selected, ring: ring)
    }

    init(info: CardInfo, plate: CardImageRef?, tint: String?, reveal: Recipe? = nil, tile: Recipe? = nil, pending: Bool = false,
         selected: Bool? = nil, ring: Bool = false) {
        self.info = info
        self.plate = plate
        self.tint = tint
        self.reveal = reveal
        self.tile = tile
        self.pending = pending
        self.selected = selected
        self.ring = ring
    }

    /// Under the aura and while it loads: the cutout's tint, darkened (`Cutout.auraBase`); a warm brown without one.
    private var base: Color {
        let hex = tint.map(Cutout.auraBase) ?? "#4d3a26"
        return Color(UIColor(hex: UInt32(hex.dropFirst(), radix: 16) ?? 0x4d3a26))
    }

    /// The cover photo while revealing, the cutout otherwise.
    private var auraRef: CardImageRef? {
        if let reveal { return reveal.imageHash.map(CardImageRef.blob) }
        if let tile { return tile.imageHash.map(CardImageRef.blob) }
        return plate
    }

    var body: some View {
        VStack(alignment: .leading, spacing: CutoutLayout.gap) {
            // A square box inset like the title, at most as tall as the room from `overflow` above the card down to
            // the title; the plate sits on its bottom, so round dishes stick out of the card's top.
            GeometryReader { geo in
                let side = max(0, geo.size.width - 2 * CutoutLayout.inset)
                let box = min(side, geo.size.height + CutoutLayout.overflow)
                plateView
                    .frame(width: side, height: box)
                    .position(x: geo.size.width / 2, y: geo.size.height - box / 2)
            }
            .allowsHitTesting(false)
            RecipeCardCaption(info: info, reserveTitle: true).opacity(captionHidden ? 0 : 1)
        }
        // Square: the plate's square box fits just above the caption.
        .aspectRatio(1, contentMode: .fit)
        .frame(maxWidth: .infinity)
        .background {
            ZStack {
                base
                if let auraRef { CutoutAura(ref: auraRef) }
            }
            .clipShape(RoundedRectangle(cornerRadius: radius, style: .continuous))
        }
        .overlay(alignment: .topTrailing) {
            if let selected {
                SelectionMark(selected: selected).padding(10)
            } else if pending {
                CutoutPendingBadge().padding(8)
            }
        }
        .macHover(cornerRadius: radius)
        .overlay {
            if selected == true || ring {
                RoundedRectangle(cornerRadius: radius, style: .continuous).strokeBorder(.tint, lineWidth: 3)
            }
        }
        .contentShape(RoundedRectangle(cornerRadius: radius, style: .continuous))
        .accessibilityElement(children: .combine)
    }

    @ViewBuilder private var plateView: some View {
        if let reveal {
            CutoutReveal(recipe: reveal)
        } else if let tile {
            // A square on the bottom of the box (at most 144 pt), rounded 22 %, with a soft shadow.
            GeometryReader { geo in
                let side = min(geo.size.width, geo.size.height, 144)
                RecipeImage(recipe: tile, cornerRadius: side * 0.22, maxPixel: 500)
                    .frame(width: side, height: side)
                    .shadow(color: .black.opacity(0.3), radius: 8, y: 8)
                    .position(x: geo.size.width / 2, y: geo.size.height - side / 2)
            }
        } else if let plate {
            // On the bottom of its box, just above the title, whatever its shape.
            CutoutImage(ref: plate)
                .shadow(color: .black.opacity(0.35), radius: 4, y: 8)
                .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .bottom)
        }
    }
}

/// A cutout card's background: the image (cutout, or the cover photo while revealing) covering a square
/// `Cutout.auraOverscan` larger than the card on each side, blurred, saturated and darkened (docs/ARCHITECTURE.md §4.6).
/// The blurred image is computed once per hash, off the main thread, and cached: nothing is blurred while scrolling.
struct CutoutAura: View {
    let ref: CardImageRef
    @State private var image: UIImage?

    init(ref: CardImageRef) { self.ref = ref }
    init(hash: String) { self.ref = .blob(hash) }

    var body: some View {
        GeometryReader { geo in
            let side = max(geo.size.width, geo.size.height) * (1 + 2 * Cutout.auraOverscan)
            if let image {
                Image(uiImage: image)
                    .resizable()
                    .interpolation(.medium)
                    .frame(width: side, height: side)
                    .position(x: geo.size.width / 2, y: geo.size.height / 2)
                    .transition(.opacity)
            }
        }
        .task(id: ref) { await load() }
        .onReceive(NotificationCenter.default.publisher(for: .pankoPhotosChanged)) { _ in
            if image == nil { Task { await load() } }
        }
    }

    private static let side: CGFloat = 96

    private func load() async {
        let key = "aura-\(ref.key)"
        if let cached = ImageCache.shared.cached(key: key, maxPixel: Self.side) { image = cached; return }
        let r = ref
        guard let made = await Task.detached(priority: .utility, operation: { r.data().flatMap(Self.render) }).value
        else { return }
        ImageCache.shared.put(made, key: key, maxPixel: Self.side)
        withAnimation(.easeOut(duration: 0.25)) { image = made }
    }

    nonisolated private static let context = CIContext(options: [
        .workingColorSpace: CGColorSpace(name: CGColorSpace.sRGB)!, .outputColorSpace: CGColorSpace(name: CGColorSpace.sRGB)!,
    ])

    /// The image filling a `side` square (aspect fill), blurred (σ = `auraBlur` × side) and run through `auraMatrix`.
    nonisolated static func render(_ data: Data) -> UIImage? {
        guard let cg = ImageCache.downsample(data, maxPixel: side * 2)?.cgImage,
              let ctx = CGContext(data: nil, width: Int(side), height: Int(side), bitsPerComponent: 8, bytesPerRow: 0,
                                  space: CGColorSpace(name: CGColorSpace.sRGB)!,
                                  bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue)
        else { return nil }
        let w = CGFloat(cg.width), h = CGFloat(cg.height), scale = side / min(w, h)
        ctx.interpolationQuality = .high
        ctx.draw(cg, in: CGRect(x: (side - w * scale) / 2, y: (side - h * scale) / 2, width: w * scale, height: h * scale))
        guard let square = ctx.makeImage() else { return nil }
        let m = Cutout.auraMatrix().map { CGFloat($0) }
        let out = CIImage(cgImage: square)
            .clampedToExtent()
            .applyingGaussianBlur(sigma: Cutout.auraBlur * Double(side))
            .applyingFilter("CIColorMatrix", parameters: [
                "inputRVector": CIVector(x: m[0], y: m[1], z: m[2], w: m[3]),
                "inputGVector": CIVector(x: m[5], y: m[6], z: m[7], w: m[8]),
                "inputBVector": CIVector(x: m[10], y: m[11], z: m[12], w: m[13]),
                "inputAVector": CIVector(x: m[15], y: m[16], z: m[17], w: m[18]),
                "inputBiasVector": CIVector(x: m[4], y: m[9], z: m[14], w: m[19]),
            ])
            .cropped(to: CGRect(x: 0, y: 0, width: side, height: side))
        return context.createCGImage(out, from: out.extent).map { UIImage(cgImage: $0) }
    }
}

/// A stored cutout PNG, fitted, decoded off the main thread.
struct CutoutImage: View {
    let ref: CardImageRef
    @State private var image: UIImage?
    /// Fades and scales in when it arrives after loading (not when it was already cached).
    @State private var shown = true

    var body: some View {
        Group {
            if let image {
                Image(uiImage: image).resizable().scaledToFit()
                    .opacity(shown ? 1 : 0)
                    .scaleEffect(shown ? 1 : 0.9)
            } else {
                Color.clear
            }
        }
        .task(id: ref) { await load() }
        .onReceive(NotificationCenter.default.publisher(for: .pankoPhotosChanged)) { _ in
            if image == nil { Task { await load() } }
        }
    }

    private func load() async {
        let key = "cutout-\(ref.key)"
        if let cached = ImageCache.shared.cached(key: key, maxPixel: 600) { image = cached; return }
        shown = false
        let r = ref
        guard let data = await Task.detached(priority: .userInitiated, operation: { r.data() }).value else { return }
        let loaded = await ImageCache.shared.load(key: key, maxPixel: 600, data: data)
        withAnimation(.spring(duration: 0.5)) { image = loaded; shown = true }
    }
}

/// Placeholder while a single AI cutout is on its way ("3 · Revelado"): the photo, sharp, in a circle where the plate
/// goes, with a shadow and an indeterminate accent arc around it.
struct CutoutReveal: View {
    let recipe: Recipe

    var body: some View {
        ZStack {
            RecipeImage(recipe: recipe, cornerRadius: 0, maxPixel: 400)
                .clipShape(Circle())
                .scaleEffect(0.76)
                .shadow(color: .black.opacity(0.2), radius: 8, y: 8)
            CutoutRevealArc()
        }
        .aspectRatio(1, contentMode: .fit)
    }
}

/// The reveal's indeterminate accent arc on a faint ring (around the reveal's circle, or a designed card's tile).
struct CutoutRevealArc: View {
    @State private var spin = false
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    var body: some View {
        ZStack {
            Circle().stroke(Color.white.opacity(0.25), lineWidth: 3).padding(3)
            Circle()
                .trim(from: 0, to: 0.31)
                .stroke(Color.accentColor, style: StrokeStyle(lineWidth: 3, lineCap: .round))
                .padding(3)
                .rotationEffect(.degrees(spin ? 360 : 0))
                .animation(reduceMotion ? nil : .linear(duration: 1.33).repeatForever(autoreverses: false), value: spin)
        }
        .aspectRatio(1, contentMode: .fit)
        .onAppear { spin = true }
        .accessibilityElement()
        .accessibilityLabel(Text("Preparando el plato"))
    }
}

/// Small badge on a photo card whose cutout is on its way (a batch, or waiting to be finished).
struct CutoutPendingBadge: View {
    var body: some View {
        Image(systemName: "sparkles")
            .font(.caption.weight(.bold))
            .foregroundStyle(Color.accentColor)
            .frame(width: 28, height: 28)
            .background(.white.opacity(0.92), in: Circle())
            .shadow(color: .black.opacity(0.12), radius: 3, y: 2)
            .accessibilityLabel(Text("Recorte en camino"))
    }
}

// MARK: - Progressive blur (same as the web's .photo-card / .photo-caption)

extension View {
    /// Blurs the bottom of a card's photo progressively, from sharp to a 24 pt blur at the bottom
    /// edge, with a dark wash on top so white text stays legible (see `ProgressiveBlur`). Apply it to
    /// a view that exactly fills the card (an image already clipped to its frame).
    func progressiveBlur(cardHeight: CGFloat) -> some View {
        modifier(ProgressiveBlur(fraction: ProgressiveBlur.fraction(cardHeight: cardHeight)))
    }

    /// White, leading-aligned caption at the bottom of a card with a progressive blur.
    func photoCaption() -> some View {
        foregroundStyle(.white)
            .shadow(color: .black.opacity(0.25), radius: 8, y: 1)
            .frame(maxWidth: .infinity, alignment: .leading)
            .padding(.horizontal, 12)
            .padding(.bottom, 11)
    }
}

/// Resolve one view per card so the four blur bands share a single photo
/// load and update together when its thumbnail arrives.
struct ProgressiveBlur: ViewModifier {
    /// Part of the card's height (from the bottom) that blurs.
    let fraction: CGFloat

    /// The web's 7.5rem zone on a 11.875rem card: 120 pt, but at most 63 % of short cards.
    static func fraction(cardHeight: CGFloat) -> CGFloat {
        guard cardHeight > 0 else { return 0.63 }
        return min(120, cardHeight * 0.63) / cardHeight
    }

    /// Blur radius and its mask band: (location within the zone, opacity).
    private static let bands: [(radius: CGFloat, stops: [(CGFloat, Double)])] = [
        (2, [(0, 0), (0.2, 1), (0.4, 1), (0.6, 0)]),
        (5, [(0.2, 0), (0.4, 1), (0.6, 1), (0.8, 0)]),
        (11, [(0.4, 0), (0.6, 1), (0.8, 1), (1, 0)]),
        (24, [(0.6, 0), (0.8, 1), (1, 1)]),
    ]

    func body(content: Content) -> some View {
        let top = 1 - fraction
        GeometryReader { proxy in
            Canvas { context, size in
                guard let photo = context.resolveSymbol(id: 0) else { return }
                let bounds = CGRect(origin: .zero, size: size)
                context.draw(photo, in: bounds)
                for band in Self.bands {
                    var layer = context
                    let mask = Gradient(stops: band.stops.map {
                        .init(color: .black.opacity($0.1), location: top + fraction * $0.0)
                    })
                    layer.clipToLayer { clip in
                        clip.fill(Path(bounds), with: .linearGradient(mask, startPoint: .zero,
                                                                     endPoint: CGPoint(x: 0, y: size.height)))
                    }
                    layer.addFilter(.blur(radius: band.radius, options: .opaque))
                    layer.draw(photo, in: bounds)
                }
            } symbols: {
                content.frame(width: proxy.size.width, height: proxy.size.height).drawingGroup().tag(0)
            }
        }
        .overlay {
            LinearGradient(stops: [.init(color: .clear, location: top),
                                   .init(color: .black.opacity(0.18), location: top + fraction * 0.45),
                                   .init(color: .black.opacity(0.42), location: 1)],
                           startPoint: .top, endPoint: .bottom)
        }
        .accessibilityHidden(true)
    }
}

/// Pill with servings and total time. Not shown if there's no data.
struct MetaPill: View {
    let servings: Int
    let minutes: Int
    var onPhoto = true

    var body: some View {
        if servings > 0 || minutes > 0 {
            HStack(spacing: 10) {
                if servings > 0 {
                    Label("\(servings)", systemImage: "person.2.fill")
                }
                if minutes > 0 {
                    Label(Format.minutes(minutes), systemImage: "clock")
                }
            }
            .labelStyle(PillLabelStyle())
            .font(.footnote.weight(.semibold))
            .lineLimit(1)
            .padding(.horizontal, 10)
            .frame(height: 28)
            .modifier(PillBackground(onPhoto: onPhoto))
        }
    }
}

private struct PillBackground: ViewModifier {
    let onPhoto: Bool
    func body(content: Content) -> some View {
        if onPhoto {
            content
                .foregroundStyle(.white)
                .glassCapsule()
                .environment(\.colorScheme, .dark)
        } else {
            content
                .foregroundStyle(.secondary)
                .background(Color.raisedSurface, in: Capsule())
        }
    }
}

struct PillLabelStyle: LabelStyle {
    func makeBody(configuration: Configuration) -> some View {
        HStack(spacing: 4) {
            configuration.icon.imageScale(.small)
            configuration.title
        }
    }
}

struct SelectionMark: View {
    let selected: Bool
    var body: some View {
        ZStack {
            Circle().fill(selected ? AnyShapeStyle(Color.brand) : AnyShapeStyle(.black.opacity(0.25)))
            Circle().strokeBorder(.white, lineWidth: 2)
            if selected {
                Image(systemName: "checkmark").font(.system(size: 13, weight: .bold)).foregroundStyle(Color.onBrand)
            }
        }
        .frame(width: 26, height: 26)
    }
}

// MARK: - List row (105×90 thumbnail)

struct RecipeListRow: View {
    let recipe: Recipe
    var selected: Bool?

    var body: some View {
        HStack(spacing: 14) {
            if let selected {
                SelectionMark(selected: selected)
            }
            RecipeImage(recipe: recipe, cornerRadius: 0, maxPixel: 320)
            .frame(width: 105, height: 90)
            .clipShape(RoundedRectangle(cornerRadius: 14, style: .continuous))
            // The page zooms out of the photo (the cover is the shared element), not out of the whole row.
            .recipeZoomSource(recipe)
            VStack(alignment: .leading, spacing: 8) {
                Text(recipe.title)
                    .font(.headline)
                    .foregroundStyle(.primary)
                    .lineLimit(2)
                    .multilineTextAlignment(.leading)
                MetaPill(servings: recipe.servings, minutes: recipe.totalMinutes, onPhoto: false)
            }
            Spacer(minLength: 0)
        }
        .padding(.vertical, 12)
        .contentShape(Rectangle())
    }
}

// MARK: - Folder (illustration with cards peeking out)

struct FolderTile: View {
    let name: String
    let count: Int
    var previews: [Recipe] = []
    var entries: [RecipeLibrary.Entry]?
    var muted = false
    var selected = false

    var body: some View {
        VStack(spacing: 6) {
            FolderArt(previews: previews, entries: entries, muted: muted)
                .frame(width: FolderArt.size.width, height: FolderArt.size.height)
                .macHover()
                .padding(.vertical, 6)
                .frame(maxWidth: .infinity)
                .background {
                    if selected {
                        RoundedRectangle(cornerRadius: 16, style: .continuous).fill(.tint.opacity(0.16))
                    }
                }
            VStack(spacing: 2) {
                Text(name)
                    .font(.body.weight(.medium))
                    .foregroundStyle(.primary)
                    .lineLimit(1)
                    .minimumScaleFactor(0.75)
                Text(Format.recipes(count))
                    .font(.subheadline)
                    .foregroundStyle(.secondary)
            }
        }
        .contentShape(Rectangle())
        .accessibilityElement(children: .ignore)
        .accessibilityLabel("\(name), \(Format.recipes(count))")
    }
}

// MARK: - Tags and folders

/// Marker that represents a tag everywhere: the `tag.fill` symbol tinted with the tag's palette color.
struct TagIcon: View {
    let color: TagColor

    var body: some View {
        Image(systemName: "tag.fill")
            .foregroundStyle(color.color)
            .accessibilityHidden(true)
    }
}

/// Neutral capsule chip for a folder or a tag, in the app's iOS pill style (system fill, like
/// `FillCapsuleLabel`): primary-ink label, and color only on the leading glyph (the tag's color, or a
/// secondary folder glyph). Selected: solid accent fill with `onBrand` content.
struct LibraryChip: View {
    enum Kind {
        case folder
        case tag(TagColor)
    }

    let name: String
    let kind: Kind
    var selected = false

    var body: some View {
        HStack(spacing: 6) {
            Group {
                if selected {
                    Image(systemName: "checkmark").fontWeight(.bold).accessibilityHidden(true)
                } else {
                    switch kind {
                    case .folder: Image(systemName: "folder").foregroundStyle(.secondary).accessibilityHidden(true)
                    case .tag(let color): TagIcon(color: color)
                    }
                }
            }
            .font(.caption.weight(.semibold))
            Text(name)
                .font(.footnote.weight(.semibold))
                .lineLimit(1)
        }
        .foregroundStyle(selected ? Color.onBrand : Color.primary)
        .padding(.horizontal, 12)
        .frame(minHeight: 30)
        .background(selected ? AnyShapeStyle(Color.brand) : AnyShapeStyle(Color(.tertiarySystemFill)), in: Capsule())
        .contentShape(Capsule())
        .accessibilityAddTraits(selected ? .isSelected : [])
    }
}

/// Tag chip (a `LibraryChip` of kind `.tag`).
struct TagChip: View {
    let name: String
    let color: TagColor
    var selected = false

    var body: some View {
        LibraryChip(name: name, kind: .tag(color), selected: selected)
    }
}

/// Wrapping row layout (tag chips, step text).
struct FlowLayout: Layout {
    var spacing: CGFloat = 8
    var lineSpacing: CGFloat = 8

    func sizeThatFits(proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) -> CGSize {
        let rows = arrange(width: proposal.width ?? .infinity, subviews: subviews)
        let height = rows.map(\.height).reduce(0, +) + lineSpacing * CGFloat(max(rows.count - 1, 0))
        let width = rows.map(\.width).max() ?? 0
        return CGSize(width: proposal.width ?? width, height: height)
    }

    func placeSubviews(in bounds: CGRect, proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) {
        var y = bounds.minY
        for row in arrange(width: bounds.width, subviews: subviews) {
            var x = bounds.minX
            for item in row.items {
                subviews[item.index].place(at: CGPoint(x: x, y: y + row.baseline - item.baseline),
                                           proposal: ProposedViewSize(item.size))
                x += item.size.width + spacing
            }
            y += row.height + lineSpacing
        }
    }

    private struct Item { let index: Int; let size: CGSize; let baseline: CGFloat }
    private struct Row { var items: [Item] = []; var width: CGFloat = 0; var height: CGFloat = 0; var baseline: CGFloat = 0 }

    private func arrange(width: CGFloat, subviews: Subviews) -> [Row] {
        var rows: [Row] = [Row()]
        for (index, subview) in subviews.enumerated() {
            var size = subview.sizeThatFits(.unspecified)
            if size.width > width { size = subview.sizeThatFits(ProposedViewSize(width: width, height: nil)) }
            let dims = subview.dimensions(in: ProposedViewSize(size))
            let baseline = dims[VerticalAlignment.firstTextBaseline]
            let needed = rows[rows.count - 1].items.isEmpty ? size.width : rows[rows.count - 1].width + spacing + size.width
            if needed > width, !rows[rows.count - 1].items.isEmpty {
                rows.append(Row())
            }
            var row = rows[rows.count - 1]
            row.width = row.items.isEmpty ? size.width : row.width + spacing + size.width
            let above = max(row.baseline, baseline)
            let below = max(row.height - row.baseline, size.height - baseline)
            row.baseline = above
            row.height = above + below
            row.items.append(Item(index: index, size: size, baseline: baseline))
            rows[rows.count - 1] = row
        }
        return rows.filter { !$0.items.isEmpty }
    }
}
