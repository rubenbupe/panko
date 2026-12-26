import SwiftUI
import PankoKit

/// The library cards' design (docs/ARCHITECTURE.md §4.7): the account's (`User.cardDesign`) when signed in, else this
/// device's. Every change is uploaded with `PATCH /v1/me`; the local copy (`UserDefaults["panko-card-design"]`, the same
/// JSON as the web and Android) always mirrors what's shown, so signing out or an older server keeps it. A device whose
/// account has no design yet uploads the one it has; a change that couldn't be uploaded (offline) is kept and sent
/// before the account's copy is adopted again. With "Use these settings only on this device" the account's design is
/// neither shown nor written. Observable, so every card follows a change at once.
@MainActor @Observable
final class CardDesignStore {
    static let shared = CardDesignStore()
    static let deviceOnlyKey = "panko-card-design-device-only"
    private static let unsentKey = "panko-card-design-unsent"

    /// What the cards show.
    private(set) var stored: StoredCardDesign
    /// This device's copy.
    @ObservationIgnored private var local: StoredCardDesign
    /// A change the account hasn't taken yet (kept across launches).
    @ObservationIgnored private var unsent: Bool {
        didSet { UserDefaults.standard.set(unsent, forKey: Self.unsentKey) }
    }
    @ObservationIgnored private var sending = false
    @ObservationIgnored private var edits = 0

    private init() {
        local = StoredCardDesign.read(UserDefaults.standard.string(forKey: StoredCardDesign.storageKey))
        stored = local
        unsent = UserDefaults.standard.bool(forKey: Self.unsentKey)
        refresh()
        // A session kept from before the design was synced (or changed elsewhere while the app was closed): ask once.
        if AccountStore.shared.isSignedIn {
            Task { await AccountStore.shared.refreshMe() }
        }
    }

    var design: CardDesign { stored.design }
    var deviceOnly: Bool { AccountStore.shared.cardsDeviceOnly }

    /// The account's design: absent (signed out, device-only, or a server without the field), none yet, or a value.
    private enum AccountDesign { case absent, none, value(JSONValue) }

    private var account: AccountDesign {
        let a = AccountStore.shared
        guard a.cardsFollowAccount, case .object(let user) = a.user, let v = user["cardDesign"] else { return .absent }
        if v.object != nil { return .value(v) }
        return v == .null ? .none : .absent
    }

    /// The account's user changed (sign in or out, `GET /v1/me`, a `PATCH` answer).
    func accountChanged() {
        upload()
        refresh()
    }

    /// The device-only switch changed (`AccountStore.setCardsDeviceOnly`).
    func deviceOnlyChanged() {
        if deviceOnly {
            // keep what's shown as this device's own
            saveLocal(stored)
        }
        unsent = false
        if !deviceOnly { upload() }
        refresh()
    }

    /// Shows the account's design (mirrored into the local copy) or this device's own.
    private func refresh() {
        if case .value(let v) = account, !unsent {
            let next = StoredCardDesign.read(value: v)
            if next != local { saveLocal(next) }
            if next != stored { stored = next }
        } else if stored != local {
            stored = local
        }
    }

    /// Uploads this device's design when the account has none yet (first run), or a change it hasn't taken yet.
    private func upload() {
        guard !sending else { return }
        let state = account
        if case .absent = state { return }
        if !unsent {
            // first run: only a design chosen here goes up (a fresh device leaves the account alone)
            guard case .none = state, UserDefaults.standard.string(forKey: StoredCardDesign.storageKey) != nil else { return }
        }
        unsent = true
        sending = true
        let at = edits
        let value = local.value
        Task {
            do {
                try await AccountStore.shared.uploadCardDesign(value)
                if at == edits { unsent = false }
            } catch {}
            sending = false
            if unsent && at != edits { upload() } else { refresh() }
        }
    }

    private func saveLocal(_ next: StoredCardDesign) {
        local = next
        UserDefaults.standard.set(next.json, forKey: StoredCardDesign.storageKey)
    }

    func set(_ next: StoredCardDesign) {
        guard next != stored else { return }
        saveLocal(next)
        stored = next
        if case .absent = account { return }
        edits += 1
        unsent = true
        upload()
    }

    func choose(_ preset: CardDesign.Preset) { set(StoredCardDesign(preset)) }

    /// A control changed (turns the design into custom unless it still equals a preset).
    func edit(_ change: (inout CardDesign) -> Void) { set(StoredCardDesign.edit(stored.design, change)) }

    func reset() { set(.default) }
}

/// What a library grid shows: with Card photos on Photo (or the photo design) photo cards and no room; the aura card
/// with its 34 pt rows (§4.6); or designed cards, each bringing the room its dish rises into.
enum LibraryCardStyle: Equatable {
    case photo, aura, designed(CardDesign)

    @MainActor static var current: LibraryCardStyle {
        guard AccountStore.shared.cardPhotos == .cutout else { return .photo }
        let design = CardDesignStore.shared.design
        switch design.kind {
        case .photo: return .photo
        case .aura: return .aura
        case .designed: return .designed(design)
        }
    }
}

/// What a card shows besides its images (a recipe, or one of the customiser's samples).
struct CardInfo: Equatable {
    var title: String
    var servings: Int
    var minutes: Int
    var cookedAt: Date?

    init(title: String, servings: Int, minutes: Int, cookedAt: Date? = nil) {
        self.title = title
        self.servings = servings
        self.minutes = minutes
        self.cookedAt = cookedAt
    }

    init(_ recipe: Recipe) {
        self.init(title: recipe.title, servings: recipe.servings, minutes: Self.minutes(recipe))
    }

    /// The recipe's total time as every platform shows it: its `totalTime`, else prep + cook. The local model keeps only
    /// prep and cook; a synced `totalTime` survives in the record's last known values (canonical JSON, read without
    /// parsing the whole record).
    static func minutes(_ recipe: Recipe) -> Int {
        let raw = recipe.fieldValues
        if let key = raw.range(of: #""totalTime":""#),
           let end = raw[key.upperBound...].firstIndex(of: "\""),
           let total = Durations.parseMinutes(String(raw[key.upperBound..<end])), total > 0 {
            return total
        }
        return recipe.totalMinutes
    }
}

/// An image a card draws: a stored blob, or a file bundled with the app (the customiser's samples).
enum CardImageRef: Hashable, Sendable {
    case blob(String)
    case bundled(String)

    var key: String {
        switch self {
        case .blob(let hash): hash
        case .bundled(let name): "bundle-\(name)"
        }
    }

    /// Read off the main thread.
    nonisolated func data() -> Data? {
        switch self {
        case .blob(let hash): PhotoStore.data(hash)
        case .bundled(let name): Bundle.main.url(forResource: name, withExtension: "webp").flatMap { try? Data(contentsOf: $0) }
        }
    }
}

extension EnvironmentValues {
    /// Cards drawn as small thumbnails (the customiser's design tiles) hide their caption.
    @Entry var cardCaptionHidden = false
}

extension Color {
    /// A `#rrggbb` colour of the card designs.
    init(cardHex hex: String) {
        self.init(uiColor: UIColor(hex: UInt32(hex.dropFirst(), radix: 16) ?? 0x808080))
    }
}

/// The room above a designed card for the dish that rises above it (`designOverflow` × the card's width): the card
/// sits at the bottom of a frame that much taller, so no list has to guess it and rows never overlap.
struct CardRoom<Content: View>: View {
    let rise: Double
    let aspect: Double
    @ViewBuilder var content: Content

    var body: some View {
        if rise <= 0 {
            content
        } else {
            ZStack(alignment: .bottom) {
                Color.clear
                content
            }
            .aspectRatio(1 / (1 / aspect + rise), contentMode: .fit)
        }
    }
}
