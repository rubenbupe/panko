import CoreImage
import SwiftData
import SwiftUI

/// Folder illustration: the folder back in the accent colour (grey for "No folder"), up to three recipe photos fanned
/// out of it with a pile underneath, behind a frosted front pocket. In Cut-out dish mode (Card photos on Cut-out dish
/// and a cutout design, as the library grid decides) a folder with ready cutouts shows up to three of its dishes
/// instead, as stickers (white outline) standing behind the front pocket, fanned; never mixed with photos.
struct FolderArt: View {
    let previews: [Recipe]
    let entries: [RecipeLibrary.Entry]?
    @Environment(\.modelContext) private var context
    var muted = false
    static let maxCards = 7
    static let maxDishes = 3
    nonisolated static let size = CGSize(width: 96, height: 74)
    nonisolated private static let back = FolderBackShape().path(in: CGRect(origin: .zero, size: size))

    @AppStorage(AppAccent.storageKey) private var accent: AppAccent = .fallback
    @Environment(\.colorScheme) private var scheme
    @Environment(\.displayScale) private var scale
    @State private var rendered: (Key, UIImage)?
    @State private var retry = 0
    @State private var missing = false

    private struct Card: Hashable {
        let id: UUID
        let hash: String?
        let initial: String?
    }

    private struct Key: Hashable {
        let cards: [Card]
        /// Ready cutout hashes (Cut-out dish mode); when present the cards are empty.
        let dishes: [String]
        let accent: AppAccent
        let dark: Bool
        let muted: Bool
        let scale: CGFloat
    }

    /// The dishes this tile shows: only in Cut-out dish mode, the first ready cutouts of the previewed recipes.
    private var dishes: [String] {
        guard LibraryCardStyle.current != .photo else { return [] }
        if let entries { return Array(entries.lazy.compactMap(\.cutout).prefix(Self.maxDishes)) }
        return Array(previews.lazy.compactMap(RecipeCutouts.readyHash).prefix(Self.maxDishes))
    }

    var body: some View {
        let dishes = dishes
        let cards = !dishes.isEmpty ? [] : entries?.prefix(Self.maxCards).map {
            Card(id: $0.id, hash: $0.imageHash, initial: $0.initial)
        } ?? previews.prefix(Self.maxCards).map {
            Card(id: $0.id, hash: $0.imageHash, initial: RecipeArtwork.initial(of: $0.title))
        }
        let key = Key(cards: cards, dishes: dishes, accent: accent, dark: scheme == .dark, muted: muted, scale: scale)
        return Group {
            if let rendered, rendered.0 == key {
                Image(uiImage: rendered.1).resizable()
            } else {
                Self.back.fill(muted ? Color.gray : accent.color)
            }
        }
        .shadow(color: .black.opacity(0.12), radius: 4, y: 2)
        .onReceive(NotificationCenter.default.publisher(for: .pankoPhotosChanged)) { _ in
            if missing { retry += 1 }
        }
        .task(id: RenderRequest(key: key, retry: retry)) {
            guard rendered?.0 != key || missing else { return }
            // Also listen while reading. A download can finish between fetching the
            // stored hashes and publishing the finished artwork.
            missing = key.cards.contains { $0.hash != nil } || !key.dishes.isEmpty
            let container = previews.first?.modelContext?.container ?? context.container
            var local: [UUID: Data] = [:]
            for recipe in previews.prefix(key.cards.isEmpty ? 0 : Self.maxCards) where recipe.imageHash == nil || recipe.modelContext == nil || recipe.hasChanges {
                local[recipe.id] = recipe.imageData
            }
            guard let result = await Renderer.shared.render(key, container: container, local: local) else { return }
            guard !Task.isCancelled else { return }
            missing = result.missing
            rendered = (key, result.image)
        }
    }

    private struct RenderRequest: Hashable {
        let key: Key
        let retry: Int
    }

    /// Serialize the visible grid's work so competing decoders do not saturate the
    /// CPU or hold multiple SwiftData readers while the user starts scrolling.
    private actor Renderer {
        static let shared = Renderer()

        func render(_ key: Key, container: ModelContainer?, local: [UUID: Data]) -> (image: UIImage, missing: Bool)? {
            guard !Task.isCancelled else { return nil }
            return autoreleasepool { FolderArt.render(key, container: container, local: local) }
        }
    }

    /// Build the complete illustration in a private context. Neither scrolling nor the
    /// arrival of another folder's photos needs to composite these layers again.
    nonisolated private static func render(_ key: Key, container: ModelContainer?, local: [UUID: Data]) -> (image: UIImage, missing: Bool) {
        let cache = ImageCache.shared
        if !key.dishes.isEmpty {
            // The cutout PNGs, through the same cache the cutout cards use (their own size here), as stickers.
            let dishes = key.dishes.map { hash in cache.image(key: "cutout-\(hash)", maxPixel: dishPixels) { PhotoStore.data(hash) } }
            let stickers = dishes.map { $0.map { CardPlateImages.sticker($0, share: stickerShare, color: "#FFFFFF") ?? $0 } }
            return (draw(key, images: [], dishes: stickers), dishes.contains { $0 == nil })
        }
        let needed = key.cards.filter { card in
            guard let hash = card.hash else { return local[card.id] == nil }
            return local[card.id] == nil && cache.cached(key: hash, maxPixel: 160) == nil
        }
        let reader = container.map { ModelContext($0) }
        let records = needed.isEmpty ? [] : StoreTrace.span("folderArt") { (try? reader?.fetch(Recipe.withIDs(needed.map(\.id)))) ?? [] }
        var missing = false
        let images = key.cards.map { card -> UIImage? in
            guard let hash = card.hash else {
                // Older local covers can have bytes without a hash.
                let data = local[card.id] ?? records.first { $0.id == card.id && $0.imageHash == nil }?.imageData
                return data.flatMap { ImageCache.downsample($0, maxPixel: 160) }
            }
            let image = cache.image(key: hash, maxPixel: 160) {
                local[card.id] ?? PhotoStore.data(hash) ?? records.first { $0.id == card.id && $0.imageHash == hash }?.imageData
            }
            if image == nil { missing = true }
            return image
        }

        return (draw(key, images: images, dishes: []), missing)
    }

    /// A dish's box (pt): square, its top `dishTop` below the art's top; the pocket hides its lower part.
    nonisolated private static let dishSide: CGFloat = 56
    nonisolated private static let dishTop: CGFloat = 4
    nonisolated private static let dishPixels: CGFloat = 200
    /// Where each dish goes (x offset, tilt, box side; same on Android and web): one in the middle; two side by side;
    /// three with the first in the middle and two smaller ones to its sides.
    nonisolated private static func dishSpots(_ n: Int) -> [(x: CGFloat, tilt: CGFloat, side: CGFloat)] {
        switch n {
        case 1: [(0, 0, dishSide)]
        case 2: [(-12, -6, 48), (12, 6, 48)]
        default: [(0, 0, dishSide), (-18, -9, 44), (18, 9, 44)]
        }
    }
    /// The sticker outline's share of the dish's width (web `FOLDER_STICKER_SHARE`).
    nonisolated private static let stickerShare = 0.045

    nonisolated private static func draw(_ key: Key, images: [UIImage?], dishes: [UIImage?]) -> UIImage {
        let format = UIGraphicsImageRendererFormat()
        format.scale = key.scale
        format.preferredRange = .standard
        let bounds = CGRect(origin: .zero, size: size)
        let renderer = UIGraphicsImageRenderer(bounds: bounds, format: format)
        let tint = key.muted ? UIColor.gray : key.accent.uiColor.resolvedColor(with: UITraitCollection(userInterfaceStyle: key.dark ? .dark : .light))
        let inside = renderer.image { output in
            let ctx = output.cgContext
            ctx.saveGState()
            ctx.addPath(back.cgPath)
            ctx.clip()
            tint.setFill()
            ctx.fill(bounds)
            gradient(ctx, bounds, [.black.withAlphaComponent(0.10), .black.withAlphaComponent(0.28)])
            ctx.restoreGState()

            func card(_ i: Int, x: CGFloat, y: CGFloat, tilt: CGFloat) {
                ctx.saveGState()
                defer { ctx.restoreGState() }
                ctx.translateBy(x: bounds.midX + x, y: bounds.maxY + y)
                ctx.rotate(by: tilt * .pi / 180)
                let rect = CGRect(x: -21, y: -42, width: 42, height: 42)
                let edge = UIBezierPath(roundedRect: rect, cornerRadius: 6)
                ctx.setShadow(offset: CGSize(width: 0, height: 0.5), blur: 1.5, color: UIColor.black.withAlphaComponent(0.18).cgColor)
                UIColor.white.setFill()
                edge.fill()
                ctx.setShadow(offset: .zero, blur: 0, color: nil)
                edge.addClip()
                if let image = images[i] {
                    let scale = 42 / min(image.size.width, image.size.height)
                    let w = image.size.width * scale, h = image.size.height * scale
                    image.draw(in: CGRect(x: -w / 2, y: -21 - h / 2, width: w, height: h))
                } else {
                    let colors = BrandPalette.gradient(key.accent.rawValue, dark: key.dark)
                    gradient(ctx, rect, colors.map { UIColor($0) })
                    let ink = UIColor(BrandPalette.artworkInk(key.accent.rawValue, dark: key.dark))
                    if let letter = key.cards[i].initial {
                        let base = UIFont.systemFont(ofSize: 17, weight: .semibold)
                        let font = UIFont(descriptor: base.fontDescriptor.withDesign(.serif) ?? base.fontDescriptor, size: 17)
                        let text = NSAttributedString(string: letter, attributes: [.font: font, .foregroundColor: ink])
                        text.draw(at: CGPoint(x: -text.size().width / 2, y: -21 - text.size().height / 2))
                    } else {
                        UIImage(systemName: "fork.knife")?.withTintColor(ink).draw(in: CGRect(x: -7, y: -28, width: 14, height: 14))
                    }
                }
                UIColor.white.setStroke()
                edge.lineWidth = 1.5
                edge.stroke()
            }
            // A dish: fitted in its box, hung from the box's top (every dish rises to the same height, whatever its
            // shape), tilted about the box's bottom, with a small drop shadow.
            func dish(_ image: UIImage, x: CGFloat, y: CGFloat, tilt: CGFloat, side: CGFloat) {
                ctx.saveGState()
                defer { ctx.restoreGState() }
                // Every box shares the middle dish's bottom, so the smaller side dishes sit a little lower.
                ctx.translateBy(x: bounds.midX + x, y: dishTop + dishSide + y)
                ctx.rotate(by: tilt * .pi / 180)
                let fit = side / max(image.size.width, image.size.height)
                let w = image.size.width * fit, h = image.size.height * fit
                ctx.setShadow(offset: CGSize(width: 0, height: 1), blur: 2, color: UIColor.black.withAlphaComponent(0.3).cgColor)
                image.draw(in: CGRect(x: -w / 2, y: -side, width: w, height: h))
            }
            let shown = dishes.compactMap { $0 }
            if !shown.isEmpty {
                // The first dish in the middle, on top; the others to its sides, smaller, lower and tilted outwards,
                // sized so even a wide dish stays inside the folder (the art is drawn into its own bounds).
                let spots = Self.dishSpots(shown.count)
                for i in (shown.count == 3 ? [1, 2, 0] : Array(shown.indices)) {
                    let spot = spots[i]
                    dish(shown[i], x: spot.x, y: spot.x == 0 ? -3 : 0, tilt: spot.tilt, side: spot.side)
                }
            }
            for i in images.indices.reversed() where i >= 3 {
                card(i, x: [-9, 10, 3, -4][i - 3], y: -14 + CGFloat(i - 3) * 2, tilt: [-5, 6, -2, 3][i - 3])
            }
            let fan = min(images.count, 3)
            for i in (fan == 3 ? [0, 2, 1] : Array(0..<fan)) {
                let step = CGFloat(i) - CGFloat(fan - 1) / 2
                card(i, x: step * 20, y: -22 + abs(step) * 3, tilt: step * 11)
            }
        }
        let image = renderer.image { output in
            let ctx = output.cgContext
            inside.draw(in: bounds)
            let pocket = CGRect(x: 0, y: 32, width: 96, height: 42)
            let edge = FolderPocketShape().path(in: CGRect(origin: .zero, size: pocket.size)).offsetBy(dx: 0, dy: 32).cgPath
            ctx.setShadow(offset: CGSize(width: 0, height: -1), blur: 2, color: UIColor.black.withAlphaComponent(0.25).cgColor)
            tint.setFill()
            ctx.addPath(edge)
            ctx.fillPath()
            ctx.setShadow(offset: .zero, blur: 0, color: nil)
            ctx.addPath(edge)
            ctx.clip()
            if let cg = inside.cgImage {
                let input = CIImage(cgImage: cg)
                let blurred = input.clampedToExtent().applyingGaussianBlur(sigma: 5 * key.scale)
                if let result = blurContext.createCGImage(blurred, from: input.extent) {
                    UIImage(cgImage: result).draw(in: bounds, blendMode: .normal, alpha: 0.7)
                }
            }
            gradient(ctx, pocket, [.white.withAlphaComponent(0.22), .white.withAlphaComponent(0)])
        }
        return image
    }

    nonisolated private static let blurContext = CIContext(options: [.useSoftwareRenderer: true])
    nonisolated private static func gradient(_ ctx: CGContext, _ rect: CGRect, _ colors: [UIColor]) {
        guard let gradient = CGGradient(colorsSpace: CGColorSpaceCreateDeviceRGB(), colors: colors.map(\.cgColor) as CFArray, locations: nil) else { return }
        ctx.drawLinearGradient(gradient, start: CGPoint(x: 0, y: rect.minY), end: CGPoint(x: 0, y: rect.maxY), options: [])
    }
}

/// Folder back: tab on the left that slopes down with a smooth curve to the top edge.
struct FolderBackShape: Shape {
    var tabWidth: CGFloat = 0.38
    var tabHeight: CGFloat = 9
    var radius: CGFloat = 9

    func path(in rect: CGRect) -> Path {
        let w = rect.width, h = rect.height, t = tabHeight, r = radius
        let tw = w * tabWidth, slope: CGFloat = 7, tabRadius: CGFloat = 6
        // Body: soft-cornered rectangle (continuous, like the rest of iOS) below the tab.
        let body = RoundedRectangle(cornerRadius: r, style: .continuous)
            .path(in: CGRect(x: 0, y: t, width: w, height: h - t))
        // Tab: covers the body's top-left corner and rises with a smooth slope.
        var tab = Path()
        tab.move(to: CGPoint(x: 0, y: t + r * 2))
        tab.addLine(to: CGPoint(x: 0, y: tabRadius))
        tab.addQuadCurve(to: CGPoint(x: tabRadius, y: 0), control: .zero)
        tab.addLine(to: CGPoint(x: tw - slope, y: 0))
        tab.addCurve(to: CGPoint(x: tw + slope, y: t),
                     control1: CGPoint(x: tw, y: 0), control2: CGPoint(x: tw, y: t))
        tab.addLine(to: CGPoint(x: tw + slope, y: t + r * 2))
        tab.closeSubpath()
        return body.union(tab)
    }
}

/// Front pocket: slightly narrower at the top than the bottom (perspective) and with rounded corners.
struct FolderPocketShape: Shape {
    func path(in rect: CGRect) -> Path {
        let w = rect.width, h = rect.height, inset: CGFloat = 1.5, rt: CGFloat = 7, rb: CGFloat = 9
        var p = Path()
        p.move(to: CGPoint(x: inset + rt, y: 0))
        p.addLine(to: CGPoint(x: w - inset - rt, y: 0))
        p.addQuadCurve(to: CGPoint(x: w - inset * 0.4, y: rt), control: CGPoint(x: w - inset, y: 0))
        p.addLine(to: CGPoint(x: w, y: h - rb))
        p.addQuadCurve(to: CGPoint(x: w - rb, y: h), control: CGPoint(x: w, y: h))
        p.addLine(to: CGPoint(x: rb, y: h))
        p.addQuadCurve(to: CGPoint(x: 0, y: h - rb), control: CGPoint(x: 0, y: h))
        p.addLine(to: CGPoint(x: inset * 0.4, y: rt))
        p.addQuadCurve(to: CGPoint(x: inset + rt, y: 0), control: CGPoint(x: inset, y: 0))
        p.closeSubpath()
        return p
    }
}
