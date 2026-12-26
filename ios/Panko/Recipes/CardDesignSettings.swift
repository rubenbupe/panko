import SwiftUI
import PankoKit

/// Settings → Recipe cards (docs/ARCHITECTURE.md §4.7; web parts/CardDesigner.tsx): a preview docked at the top, on its
/// own light or dark page, with sample dishes bundled with the app (never the user's recipes). First Card photos (photo
/// or cut-out dish); only with Cut-out dish the cutout method, the designs as small cards, the main controls, more
/// options and restore. Signed in, "Use these settings only on this device"; last, a footnote on where it's saved.
struct CardDesignerView: View {
    private var store: CardDesignStore { .shared }
    private var account: AccountStore { .shared }
    @Environment(\.colorScheme) private var colorScheme
    @Environment(\.horizontalSizeClass) private var sizeClass
    @State private var previewDark: Bool?
    /// `-cardDesignerMore` (debug): opens with more options shown and scrolled to the end (screenshots).
    @State private var more = LaunchArgs.has("-cardDesignerMore")
    @State private var toast: String?

    private var d: CardDesign { store.design }
    private var dark: Bool { previewDark ?? (colorScheme == .dark) }

    var body: some View {
        VStack(spacing: 0) {
            HStack {
                Text("Fotos de las tarjetas").font(.subheadline.weight(.semibold))
                Spacer()
                CardPhotosPicker()
                    .pickerStyle(.segmented)
                    .labelsHidden()
                    .fixedSize()
            }
            .padding(.horizontal, 20)
            .padding(.top, 10)
            preview
            ScrollViewReader { proxy in
            Form {
                if cutouts {
                    CutoutMethodSection()
                    designs
                    dish
                    background
                    card
                    Section {
                        Button {
                            withAnimation(.snappy) { more.toggle() }
                        } label: {
                            Label(more ? "Menos opciones" : "Más opciones", systemImage: "slider.horizontal.3")
                                .frame(maxWidth: .infinity)
                        }
                        .id("more")
                    }
                }
                Section {
                    if account.isSignedIn {
                        Toggle(isOn: Binding(get: { account.cardsDeviceOnly }, set: { account.setCardsDeviceOnly($0) })) {
                            Text("Usar estos ajustes solo en este dispositivo")
                            Text("Las fotos de las tarjetas, el método de recorte y el diseño se quedan en este dispositivo e ignoran tu cuenta.")
                        }
                        .accessibilityIdentifier("cards-device-only")
                    }
                } footer: {
                    Text(account.isSignedIn && account.cardsDeviceOnly ? footnoteDeviceOnly : footnote)
                }
                .id("end")
            }
            .task {
                guard LaunchArgs.has("-cardDesignerMore") else { return }
                try? await Task.sleep(for: .seconds(1))
                proxy.scrollTo("end", anchor: .bottom)
            }
            }
        }
        .background(Color.screenBackground)
        .navigationTitle("Tarjetas de recetas")
        #if !targetEnvironment(macCatalyst)
        .navigationBarTitleDisplayMode(.inline)
        #endif
        .overlay(alignment: .bottom) {
            if let toast {
                ToastView(text: toast, systemImage: "checkmark.circle.fill")
                    .padding(.bottom, 24)
                    .transition(.move(edge: .bottom).combined(with: .opacity))
            }
        }
    }

    private var cutouts: Bool { account.cardPhotos == .cutout }

    /// What the preview shows: with Card photos on Photo, the library's photo cards.
    private var shown: CardDesign {
        if cutouts { return d }
        var photo = CardDesign.base
        photo.kind = .photo
        return photo
    }

    private var footnote: LocalizedStringKey {
        "Con la sesión iniciada, las fotos de las tarjetas, el método de recorte y el diseño van con tu cuenta en todos tus dispositivos. Sin sesión, se guardan en este dispositivo."
    }

    private var footnoteDeviceOnly: LocalizedStringKey {
        "Estos ajustes solo se guardan en este dispositivo. Tus otros dispositivos siguen tu cuenta."
    }

    // MARK: Preview

    /// Two samples on phones (as in their grid), three on wider screens.
    private var sampleCount: Int { sizeClass == .regular ? 3 : 2 }

    private var preview: some View {
        VStack(spacing: 0) {
            // The light/dark switch has its own band; the plates rise into the room below it (designed cards bring
            // theirs, `CardRoom`; the aura card overflows its top by `CutoutLayout.overflow`).
            HStack {
                Spacer()
                Picker("Fondo de la vista previa", selection: Binding(get: { dark }, set: { v in withAnimation(.easeOut(duration: 0.2)) { previewDark = v } })) {
                    Text("Claro").tag(false)
                    Text("Oscuro").tag(true)
                }
                .pickerStyle(.segmented)
                .labelsHidden()
                .fixedSize()
            }
            .padding(8)
            HStack(alignment: .bottom, spacing: 12) {
                ForEach(CardSample.all.prefix(sampleCount)) { sample in
                    CardSampleView(sample: sample, design: shown)
                }
            }
            .padding(.horizontal, 14)
            .padding(.top, shown.kind == .aura ? CutoutLayout.overflow + 4 : 4)
            .padding(.bottom, 14)
        }
        .frame(maxWidth: sizeClass == .regular ? 640 : .infinity)
        .background(CardSample.page(dark: dark), in: RoundedRectangle(cornerRadius: 18, style: .continuous))
        .environment(\.colorScheme, dark ? .dark : .light)
        .accessibilityElement(children: .contain)
        .accessibilityLabel(Text("Vista previa"))
        .padding(.horizontal, 16)
        .padding(.vertical, 10)
        .frame(maxWidth: .infinity)
        .background(Color.screenBackground)
        .overlay(alignment: .bottom) { Divider() }
    }

    // MARK: Designs

    private var designs: some View {
        Section {
            LazyVGrid(columns: Array(repeating: GridItem(.flexible(), spacing: 10, alignment: .top), count: sizeClass == .regular ? 5 : 3),
                      spacing: 14) {
                ForEach(CardDesign.Preset.allCases, id: \.self) { preset in
                    PresetTile(name: Self.name(preset), design: preset.design, dark: dark, checked: store.stored.preset == preset) {
                        store.choose(preset)
                    }
                }
                if store.stored.preset == nil {
                    PresetTile(name: "Personalizado", design: d, dark: dark, checked: true) {}
                }
            }
            .padding(.vertical, 6)
        } header: {
            HStack {
                Text("Diseño")
                Spacer()
                if !store.stored.isDefault {
                    Button {
                        store.reset()
                        show(String(localized: "Diseño predeterminado restaurado"))
                    } label: {
                        Label("Restaurar", systemImage: "arrow.counterclockwise")
                    }
                    .font(.footnote.weight(.semibold))
                    .textCase(nil)
                }
            }
        }
    }

    static func name(_ preset: CardDesign.Preset?) -> LocalizedStringKey {
        switch preset {
        case .aura: "Aura"
        case .pastel: "Pastel"
        case .pastelKeys: "Teclas pastel"
        case .closeup: "Primer plano"
        case .sticker: "Pegatina"
        case .tablecloth: "Mantel"
        case .stickerTablecloth: "Pegatina y mantel"
        case .closeupTablecloth: "Primer plano y mantel"
        case nil: "Personalizado"
        }
    }

    private func show(_ text: String) {
        withAnimation(.snappy) { toast = text }
        Task {
            try? await Task.sleep(for: .seconds(2))
            withAnimation(.snappy) { if toast == text { toast = nil } }
        }
    }

    // MARK: Sections

    private func edit(_ change: (inout CardDesign) -> Void) { store.edit(change) }

    private var dish: some View {
        Section("Plato") {
            choice("Encuadre", d.framing, [(.centred, "Centrado"), (.closeup, "Primer plano"), (.side, "Lateral")]) { v in
                edit { x in
                    x.framing = v
                    if v == .closeup, x.size < 110 { x.size = 121; x.rotation = -14 }
                    if v == .centred, x.size > 110 { x.size = 92; x.rotation = 0 }
                }
            }
            slider("Tamaño", d.kind == .designed ? d.size : 92, 70...150, step: 1, { "\(Int($0)) %" }) { v in edit { $0.size = v } }
            toggle("El plato sale de la tarjeta", d.popOut) { v in edit { $0.popOut = v } }
            toggle("Contorno", d.outline) { v in edit { $0.outline = v } }
            if more && d.outline {
                slider("Grosor del contorno", d.outlineWidth, 0.5...5, step: 0.1, { String(format: "%.1f %%", $0) }) { v in edit { $0.outlineWidth = v } }
                swatches("Color del contorno", CardPalette.outlineColors, d.outlineColor) { v in edit { $0.outlineColor = v } }
            }
            choice("Sombra", d.shadow, [(.none, "Ninguna"), (.soft, "Suave"), (.hard, "Dura")]) { v in edit { $0.shadow = v } }
            if more && d.shadow != .none {
                slider("Intensidad de la sombra", (d.shadowStrength * 100).rounded(), 0...100, step: 1, { "\(Int($0)) %" }) { v in edit { $0.shadowStrength = v / 100 } }
            }
            if more {
                slider("Posición horizontal", d.offsetX, -40...40, step: 1, { "\(Int($0))" }) { v in edit { $0.offsetX = v } }
                slider("Posición vertical", d.offsetY, -40...40, step: 1, { "\(Int($0))" }) { v in edit { $0.offsetY = v } }
                slider("Giro", d.rotation, -45...45, step: 1, { "\(Int($0))°" }) { v in edit { $0.rotation = v } }
                if d.popOut {
                    slider("Sobresalir de la tarjeta", d.overflow, 0...30, step: 1, { "\(Int($0)) %" }) { v in edit { $0.overflow = v } }
                }
            }
        }
    }

    private var background: some View {
        Section("Fondo") {
            choice("Fondo", d.kind == .aura ? .aura : d.background, [(.solid, "Liso"), (.gradient, "Degradado"), (.aura, "Aura")]) { v in
                edit { $0.background = v }
            }
            choice("Color", d.colorSource, [(.auto, "De la receta"), (.fixed, "Fijo")]) { v in edit { $0.colorSource = v } }
            if d.colorSource == .auto {
                choice("Paleta", d.palette, [(.pastel, "Pastel"), (.natural, "Natural"), (.vivid, "Vivo"), (.neutral, "Neutro")]) { v in
                    edit { $0.palette = v }
                }
            } else {
                swatches("Color", CardPalette.fixedColors, d.fixedColor) { v in edit { $0.fixedColor = v } }
            }
            Picker("Estampado", selection: Binding(get: { d.pattern }, set: { v in edit { $0.pattern = v } })) {
                Text("Ninguno").tag(CardDesign.Pattern.none)
                Text("Mantel").tag(CardDesign.Pattern.tablecloth)
                Text("Rayas").tag(CardDesign.Pattern.stripes)
                Text("Lunares").tag(CardDesign.Pattern.dots)
                Text("Cuadrícula").tag(CardDesign.Pattern.grid)
            }
            if more && d.pattern != .none {
                slider("Escala del estampado", d.patternScale, 6...30, step: 1, { "\(Int($0)) %" }) { v in edit { $0.patternScale = v } }
                slider("Intensidad del estampado", (d.patternOpacity * 100).rounded(), 0...100, step: 1, { "\(Int($0)) %" }) { v in edit { $0.patternOpacity = v / 100 } }
                slider("Fundido del estampado", d.patternFade, 30...100, step: 1, { "\(Int($0)) %" }) { v in edit { $0.patternFade = v } }
            }
            if more {
                choice("Claro u oscuro", d.scheme, [(.system, "Sistema"), (.light, "Claro"), (.dark, "Oscuro")]) { v in edit { $0.scheme = v } }
            }
        }
    }

    private var card: some View {
        Section("Texto y tarjeta") {
            choice("Estilo de tarjeta", d.cardStyle, [(.flat, "Plana"), (.key, "Tecla")]) { v in edit { $0.cardStyle = v } }
            choice("Alineación del texto", d.align, [(.start, "Izquierda"), (.center, "Centro")]) { v in edit { $0.align = v } }
            if more {
                slider("Tamaño del texto", (d.textScale * 100).rounded(), 85...130, step: 5, { "\(Int($0)) %" }) { v in edit { $0.textScale = v / 100 } }
                choice("Color del texto", d.textColor, [(.auto, "Automático"), (.light, "Claro"), (.dark, "Oscuro")]) { v in edit { $0.textColor = v } }
                toggle("Raciones", d.showServings) { v in edit { $0.showServings = v } }
                toggle("Tiempo", d.showTime) { v in edit { $0.showTime = v } }
                toggle("Última vez cocinada", d.showCooked) { v in edit { $0.showCooked = v } }
                choice("Forma", d.aspect == 0.8 ? 0.8 : d.aspect == 0.75 ? 0.75 : 1.0,
                       [(1.0, "Cuadrada"), (0.8, LocalizedStringKey(stringLiteral: "4:5")), (0.75, LocalizedStringKey(stringLiteral: "3:4"))]) { v in
                    edit { $0.aspect = v }
                }
                choice("Esquinas", d.corners, [(.none, "Rectas"), (.small, "Pequeñas"), (.medium, "Medianas"), (.large, "Grandes")]) { v in
                    edit { $0.corners = v }
                }
                toggle("Borde de la tarjeta", d.border) { v in edit { $0.border = v } }
            }
        }
    }

    // MARK: Controls

    private func choice<T: Hashable>(_ title: LocalizedStringKey, _ value: T, _ options: [(T, LocalizedStringKey)],
                                     set: @escaping (T) -> Void) -> some View {
        VStack(alignment: .leading, spacing: 8) {
            Text(title)
            Picker(title, selection: Binding(get: { value }, set: set)) {
                ForEach(options.indices, id: \.self) { i in
                    Text(options[i].1).tag(options[i].0)
                }
            }
            .pickerStyle(.segmented)
            .labelsHidden()
        }
        .padding(.vertical, 2)
    }

    private func slider(_ title: LocalizedStringKey, _ value: Double, _ range: ClosedRange<Double>, step: Double,
                        _ format: @escaping (Double) -> String, set: @escaping (Double) -> Void) -> some View {
        let inverse = (1 / step).rounded()
        return VStack(alignment: .leading, spacing: 2) {
            HStack {
                Text(title)
                Spacer()
                Text(verbatim: format(value)).monospacedDigit().foregroundStyle(.secondary)
            }
            Slider(value: Binding(get: { value }, set: { v in set((v * inverse).rounded() / inverse) }), in: range, step: step) {
                Text(title)
            }
        }
    }

    private func toggle(_ title: LocalizedStringKey, _ value: Bool, set: @escaping (Bool) -> Void) -> some View {
        Toggle(title, isOn: Binding(get: { value }, set: set))
    }

    private func swatches(_ title: LocalizedStringKey, _ colors: [(id: String, hex: String)], _ value: String,
                          set: @escaping (String) -> Void) -> some View {
        HStack {
            Text(title)
            Spacer()
            HStack(spacing: 10) {
                ForEach(colors, id: \.id) { c in
                    let on = value.lowercased() == c.hex
                    Button { set(c.hex) } label: {
                        Circle()
                            .fill(Color(cardHex: c.hex))
                            .overlay { Circle().strokeBorder(Color.primary.opacity(0.15), lineWidth: 1) }
                            .frame(width: 26, height: 26)
                            .padding(3)
                            .overlay { if on { Circle().strokeBorder(.tint, lineWidth: 2) } }
                    }
                    .buttonStyle(.plain)
                    .accessibilityLabel(Text(Self.swatchName(c.id)))
                    .accessibilityAddTraits(on ? .isSelected : [])
                }
            }
        }
    }

    static func swatchName(_ id: String) -> LocalizedStringKey {
        switch id {
        case "cream": "Crema"
        case "sand": "Arena"
        case "sage": "Salvia"
        case "blush": "Rosa"
        case "sky": "Cielo"
        case "charcoal": "Carbón"
        default: "Blanco"
        }
    }
}

/// A design to pick, shown as a small card of that design (the ramen sample); its name under it.
private struct PresetTile: View {
    let name: LocalizedStringKey
    let design: CardDesign
    let dark: Bool
    let checked: Bool
    let action: () -> Void

    var body: some View {
        Button(action: action) {
            VStack(spacing: 6) {
                GeometryReader { geo in
                    let inner = max(0, geo.size.width - 16)
                    // the card at library size, shown at half (its text hidden: unreadable at that size)
                    CardSampleView(sample: CardSample.all[2], design: design)
                        .environment(\.cardCaptionHidden, true)
                        .frame(width: inner * 2)
                        .fixedSize(horizontal: false, vertical: true)
                        .scaleEffect(0.5, anchor: .bottom)
                        .frame(width: geo.size.width, height: geo.size.height - 8, alignment: .bottom)
                }
                .aspectRatio(1 / 1.3, contentMode: .fit)
                .background(CardSample.page(dark: dark))
                .environment(\.colorScheme, dark ? .dark : .light)
                .clipShape(RoundedRectangle(cornerRadius: 14, style: .continuous))
                .overlay {
                    RoundedRectangle(cornerRadius: 14, style: .continuous)
                        .strokeBorder(checked ? AnyShapeStyle(.tint) : AnyShapeStyle(Color.primary.opacity(0.12)), lineWidth: checked ? 2 : 1)
                }
                .allowsHitTesting(false)
                Text(name)
                    .font(.caption.weight(.semibold))
                    .foregroundStyle(checked ? .primary : .secondary)
                    .multilineTextAlignment(.center)
                    .lineLimit(2)
            }
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityAddTraits(checked ? [.isSelected] : [])
    }
}

// MARK: - Samples

/// The preview's dishes, bundled in `Resources/CardSamples` (the same files as the web's `public/card-samples`): never
/// the user's recipes. Cutouts of CC0 / public-domain photos; tints are the cutouts' own.
struct CardSample: Identifiable {
    let id: String
    let title: String
    let tint: String
    let servings: Int
    let minutes: Int
    var cookedDaysAgo: Int?

    static var all: [CardSample] {
        [
            CardSample(id: "roast-chicken", title: String(localized: "Pollo asado abierto con limón, ajo y romero"), tint: "#7b592a", servings: 4, minutes: 75),
            CardSample(id: "shakshuka", title: String(localized: "Shakshuka"), tint: "#6d4324", servings: 2, minutes: 30, cookedDaysAgo: 3),
            CardSample(id: "ramen", title: String(localized: "Ramen de miso"), tint: "#a8926b", servings: 2, minutes: 40),
        ]
    }

    var info: CardInfo {
        CardInfo(title: title, servings: servings, minutes: minutes,
                 cookedAt: cookedDaysAgo.map { Date().addingTimeInterval(-Double($0) * 86_400) })
    }

    /// The preview's own page behind the cards.
    static func page(dark: Bool) -> Color { Color(cardHex: dark ? "#161415" : "#f7f3ee") }

    /// The cover photos (for the photo design), read once.
    @MainActor static var photos: [String: Data] = [:]

    @MainActor func photo() -> Data? {
        if let hit = Self.photos[id] { return hit }
        let data = CardImageRef.bundled(id).data()
        Self.photos[id] = data
        return data
    }
}

/// A sample in a design, as the library would draw it (with the room its dish rises into).
struct CardSampleView: View {
    let sample: CardSample
    let design: CardDesign

    var body: some View {
        switch design.kind {
        case .photo:
            PhotoRecipeCard(info: sample.info, aspect: 1) {
                RecipeImage(data: sample.photo(), hash: "sample-\(sample.id)", cornerRadius: 0, maxPixel: 700)
            }
        case .aura:
            CutoutRecipeCard(info: sample.info, plate: .bundled("\(sample.id)-cutout"), tint: sample.tint)
        case .designed:
            CardRoom(rise: design.overflowShare, aspect: design.aspect) {
                DesignedRecipeCard(info: sample.info, plate: .bundled("\(sample.id)-cutout"), tint: sample.tint, design: design)
            }
        }
    }
}
