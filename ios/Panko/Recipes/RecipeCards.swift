import SwiftUI

// MARK: - Recipe card (tall photo that blurs progressively towards the bottom, with title and details over it)

struct RecipeCard: View {
    let recipe: Recipe
    var height: CGFloat = 190
    var selected: Bool?

    private let radius: CGFloat = 22

    var body: some View {
        Color.clear
            .frame(height: height)
            .frame(maxWidth: .infinity)
            .background {
                RecipeImage(recipe: recipe, cornerRadius: 0, maxPixel: 700, artworkShift: RecipeArtwork.captionShift)
                    .progressiveBlur(cardHeight: height)
            }
            .overlay(alignment: .bottomLeading) { caption }
            .overlay(alignment: .topTrailing) {
                if let selected {
                    SelectionMark(selected: selected).padding(10)
                }
            }
            .clipShape(RoundedRectangle(cornerRadius: radius, style: .continuous))
            .macHover(cornerRadius: radius)
            .overlay {
                if selected == true {
                    RoundedRectangle(cornerRadius: radius, style: .continuous).strokeBorder(.tint, lineWidth: 3)
                }
            }
            .contentShape(RoundedRectangle(cornerRadius: radius, style: .continuous))
            .accessibilityElement(children: .combine)
    }

    private var caption: some View {
        VStack(alignment: .leading, spacing: 3) {
            Text(recipe.title)
                .font(.subheadline.weight(.bold))
                .lineLimit(2)
                .multilineTextAlignment(.leading)
            if recipe.servings > 0 || recipe.totalMinutes > 0 {
                HStack(spacing: 10) {
                    if recipe.servings > 0 { Label("\(recipe.servings)", systemImage: "person.2.fill") }
                    if recipe.totalMinutes > 0 { Label(Format.minutes(recipe.totalMinutes), systemImage: "clock") }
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

/// Four copies of the content blurred at 2, 5, 11 and 24 pt, each masked to an overlapping band of
/// the bottom zone (like the web's stacked backdrop blurs), so the blur grows with no visible step.
/// The stack is flattened with `drawingGroup()`: it's rasterized once when the content changes, not
/// re-blurred while scrolling. The wash is drawn on top of it.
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
        ZStack {
            content
            ForEach(Self.bands.indices, id: \.self) { index in
                let band = Self.bands[index]
                // Flattened first: an opaque blur of a stack of translucent layers (the placeholder's
                // tint wash) would otherwise blur and make opaque each layer on its own.
                content
                    .compositingGroup()
                    .blur(radius: band.radius, opaque: true)
                    .mask {
                        LinearGradient(stops: band.stops.map { .init(color: .black.opacity($0.1), location: top + fraction * $0.0) },
                                       startPoint: .top, endPoint: .bottom)
                    }
            }
        }
        .drawingGroup()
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
    var muted = false
    var selected = false

    var body: some View {
        VStack(spacing: 6) {
            FolderArt(previews: previews, muted: muted)
                .frame(width: 96, height: 74)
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

struct FolderArt: View {
    let previews: [Recipe]
    var muted = false

    private var color: AnyShapeStyle { muted ? AnyShapeStyle(Color.gray) : AnyShapeStyle(Color.brand) }

    /// Up to three photos fanned out of the folder (none when empty), behind a blurred front pocket.
    var body: some View {
        let pocket: CGFloat = 42
        return ZStack(alignment: .bottom) {
            folderInside

            // Front pocket: a blurred copy of what's behind it (back + photos), tinted with the folder color.
            folderInside
                .blur(radius: 5)
                .background { Rectangle().fill(color) }  // so the blur doesn't fade out at the edges
                .overlay { Rectangle().fill(color).opacity(0.30) }
                .overlay {
                    LinearGradient(colors: [.white.opacity(0.22), .white.opacity(0)], startPoint: .top, endPoint: .bottom)
                        .frame(height: pocket)
                        .frame(maxHeight: .infinity, alignment: .bottom)
                }
                .mask {
                    FolderPocketShape()
                        .frame(height: pocket)
                        .frame(maxHeight: .infinity, alignment: .bottom)
                }
                .background {
                    // Edge shadow cast on the photos by the pocket.
                    FolderPocketShape()
                        .fill(.black.opacity(0.25))
                        .frame(height: pocket)
                        .blur(radius: 2)
                        .offset(y: -1)
                        .frame(maxHeight: .infinity, alignment: .bottom)
                }
        }
        // Rendered once into a single bitmap: the blurred pocket, masks and up to 14 photos per tile made every
        // visible folder an offscreen pass on each scroll frame.
        .drawingGroup()
        .shadow(color: .black.opacity(0.12), radius: 4, y: 2)
    }

    /// Cards drawn at most: three fanned on top plus a pile underneath (never more than the folder holds).
    static let maxCards = 7

    /// Folder back with the recipe photos: a pile low in the folder, mostly hidden by the pocket, and up to
    /// three fanned on top (what the front pocket blurs).
    private var folderInside: some View {
        let cards = Array(previews.prefix(Self.maxCards))
        let fan = Array(cards.prefix(3))
        let pile = Array(cards.dropFirst(3))
        return ZStack(alignment: .bottom) {
            FolderBackShape()
                .fill(color)
                .overlay {
                    FolderBackShape().fill(LinearGradient(colors: [.black.opacity(0.10), .black.opacity(0.28)],
                                                          startPoint: .top, endPoint: .bottom))
                }

            // Pile: slightly rotated and shifted, so the edges show between and around the fanned photos.
            ZStack {
                ForEach(Array(pile.enumerated().reversed()), id: \.offset) { index, recipe in
                    let tilt: [Double] = [-5, 6, -2, 3]
                    let shift: [CGFloat] = [-9, 10, 3, -4]
                    photo(recipe)
                        .rotationEffect(.degrees(tilt[index % tilt.count]), anchor: .bottom)
                        .offset(x: shift[index % shift.count], y: CGFloat(index) * 2)
                }
            }
            .offset(y: -14)

            ZStack {
                ForEach(Array(fan.enumerated()), id: \.offset) { index, recipe in
                    let step = Double(index) - Double(fan.count - 1) / 2
                    photo(recipe)
                        .rotationEffect(.degrees(step * 11), anchor: .bottom)
                        .offset(x: step * 20, y: abs(step) * 3)
                        .zIndex(step == 0 ? 1 : 0)
                }
            }
            .offset(y: -22)
        }
    }

    private func photo(_ recipe: Recipe) -> some View {
        RecipeImage(recipe: recipe, cornerRadius: 0, maxPixel: 160)
        .frame(width: 42, height: 42)
        .clipShape(RoundedRectangle(cornerRadius: 6, style: .continuous))
        .overlay(RoundedRectangle(cornerRadius: 6, style: .continuous).strokeBorder(.white, lineWidth: 1.5))
        .shadow(color: .black.opacity(0.18), radius: 1.5, y: 0.5)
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
