import Foundation
import SwiftUI
import Security
import PankoKit

/// User space (AR §6.5).
struct SpaceInfo: Codable, Identifiable, Hashable {
    var id: String
    var name: String
    var kind: String
    var role: String
    var epoch: String?
    var seq: Int
    var memberCount: Int

    init?(_ v: JSONValue) {
        guard let id = v["id"]?.string else { return nil }
        self.id = id
        name = v["name"]?.string ?? ""
        kind = v["kind"]?.string ?? "shared"
        role = v["role"]?.string ?? "viewer"
        epoch = v["epoch"]?.string
        seq = v["seq"]?.int ?? 0
        memberCount = v["memberCount"]?.int ?? 1
    }

    var isPersonal: Bool { kind == "personal" }
    var canWrite: Bool { role != "viewer" }
    /// Personal spaces can't be shared (the server refuses invites to them).
    var canInvite: Bool { !isPersonal && role != "viewer" }
    var isOwner: Bool { role == "owner" }
    var displayName: String { isPersonal ? String(localized: "Mis recetas", comment: "nombre del espacio personal") : name }
    var roleTitle: String { AccountStore.roleTitle(role) }
}

/// Device token in the keychain (AR §3.3): `kSecAttrAccessibleAfterFirstUnlock` so it can sync in
/// the background. Uses the keychain group shared with the extension if it exists.
enum TokenKeychain {
    private static let account = "panko.session.token"
    private static let service = "panko.account"
    private static let group: String? = {
        let g = Bundle.main.infoDictionary?["PankoKeychainGroup"] as? String
        return (g?.isEmpty == false && g?.hasPrefix("$(") == false) ? g : nil
    }()

    private static func query(group: String?) -> [String: Any] {
        var q: [String: Any] = [kSecClass as String: kSecClassGenericPassword,
                                kSecAttrService as String: service,
                                kSecAttrAccount as String: account]
        if let group { q[kSecAttrAccessGroup as String] = group }
        return q
    }

    /// Shared group first; if the signing profile doesn't allow it (simulator, free team), the app's keychain.
    private static var candidates: [String?] { group.map { [$0, nil] } ?? [nil] }

    static func read() -> String? {
        for g in candidates {
            var q = query(group: g)
            q[kSecReturnData as String] = true
            q[kSecMatchLimit as String] = kSecMatchLimitOne
            var out: CFTypeRef?
            if SecItemCopyMatching(q as CFDictionary, &out) == errSecSuccess, let d = out as? Data {
                return String(data: d, encoding: .utf8)
            }
        }
        return nil
    }

    static func write(_ token: String) {
        delete()
        let attrs: [String: Any] = [kSecValueData as String: Data(token.utf8),
                                    kSecAttrAccessible as String: kSecAttrAccessibleAfterFirstUnlock]
        for g in candidates {
            let status = SecItemAdd(query(group: g).merging(attrs) { _, b in b } as CFDictionary, nil)
            if status == errSecSuccess, read() == token { return }
            NSLog("[Account] Keychain (group \(g ?? "app")): could not save the token (\(status))")
            SecItemDelete(query(group: g) as CFDictionary)
        }
    }

    static func delete() { for g in candidates { SecItemDelete(query(group: g) as CFDictionary) } }
}

/// account (AR §3, §6.3–6.6): session, spaces, active space and cached capabilities. The app never blocks:
/// without a session everything works locally.
@MainActor
@Observable
final class AccountStore {
    static let shared = AccountStore()

    /// Maximum age in days of a capabilities cache (AR §6.6 `CAPABILITIES_MAX_STALE`).
    static let capabilitiesMaxStale: TimeInterval = 7 * 24 * 3600

    private let defaults = UserDefaults.standard
    /// With `@Observable`, `didSet` also runs during `init`: ignored until it finishes.
    @ObservationIgnored private var ready = false

    /// Server URL (`PUBLIC_URL`). Defaults to the last one used or `PankoDefaultServer` from Info.plist.
    var serverURL: String {
        didSet { defaults.set(serverURL, forKey: "account.server") }
    }
    private(set) var token: String?
    private(set) var user: JSONValue = .null {
        // the card design follows the account's copy (docs/ARCHITECTURE.md §4.7)
        didSet { if ready { CardDesignStore.shared.accountChanged() } }
    }
    private(set) var spaces: [SpaceInfo] = []
    private(set) var capabilities: JSONValue = .null
    private(set) var capabilitiesFetchedAt: Date?
    private(set) var spacesFetchedAt: Date?
    var activeSpaceID: String? {
        didSet {
            guard ready else { return }
            defaults.set(activeSpaceID, forKey: "account.activeSpace")
            if oldValue != activeSpaceID { SyncEngine.shared.activeSpaceChanged() }
        }
    }
    /// Pending notice for the UI ("You've been signed out on this device"…).
    var notice: String?
    /// Invitation opened via link (`panko://invite/{token}`), waiting for the UI to show it.
    var pendingInvite: String?
    /// After joining a space by invitation with un-uploaded local recipes: ask for the destination (AR §5.9).
    var pendingAdoption: SpaceInfo?
    /// The account was just deleted on the server: the UI asks whether to keep a copy on this device. Persisted
    /// (`account.deletedPersonal`, the personal space id or "") so the question survives a relaunch.
    var pendingDeletionChoice = false
    private var deletedPersonalSpaceID: String? {
        didSet { defaults.set(deletedPersonalSpaceID, forKey: "account.deletedPersonal") }
    }

    private init() {
        let info = Bundle.main.infoDictionary?["PankoDefaultServer"] as? String
        serverURL = defaults.string(forKey: "account.server") ?? info ?? "http://localhost:8080"
        token = TokenKeychain.read()
        if token != nil {
            user = defaults.data(forKey: "account.user").flatMap { try? JSONValue.parse($0) } ?? .null
            spaces = (defaults.data(forKey: "account.spaces").flatMap { try? JSONDecoder().decode([SpaceInfo].self, from: $0) }) ?? []
            if let cache = defaults.data(forKey: "account.capabilities").flatMap({ try? JSONValue.parse($0) }),
               cache["userId"]?.string == user["id"]?.string {
                capabilities = cache["capabilities"] ?? .null
                capabilitiesFetchedAt = cache["fetchedAt"]?.number.map { Date(timeIntervalSince1970: $0 / 1000) }
            }
        }
        activeSpaceID = defaults.string(forKey: "account.activeSpace")
        if token == nil, let deleted = defaults.string(forKey: "account.deletedPersonal") {
            deletedPersonalSpaceID = deleted
            pendingDeletionChoice = true
        }
        #if DEBUG
        if let url = LaunchArgs.value("-serverURL") { serverURL = url }
        #endif
        ready = true
    }

    // MARK: State

    var isSignedIn: Bool { token != nil && user["id"]?.string != nil }
    var userID: String? { user["id"]?.string }
    var userName: String { user["name"]?.string ?? "" }
    var email: String { user["email"]?.string ?? "" }
    var emailVerified: Bool { user["emailVerified"]?.bool ?? true }
    var personalSpaceID: String? { user["personalSpaceId"]?.string ?? spaces.first(where: \.isPersonal)?.id }
    var activeSpace: SpaceInfo? { spaces.first { $0.id == activeSpaceID } ?? spaces.first(where: \.isPersonal) }

    var api: PankoAPI? {
        guard let base = PankoAPI.normalizeServer(serverURL) else { return nil }
        return PankoAPI(baseURL: base, token: token, client: "ios", version: Self.appVersion)
    }

    static var appVersion: String {
        let info = Bundle.main.infoDictionary ?? [:]
        let v = info["CFBundleShortVersionString"] as? String ?? "1.0.0"
        let b = info["CFBundleVersion"] as? String ?? "1"
        return "\(v) (\(b))"
    }

    static var deviceName: String {
        let model = UIDevice.current.model
        return UIDevice.current.name == model ? "\(model) (Panko iOS)" : UIDevice.current.name
    }

    nonisolated static func roleTitle(_ role: String) -> String {
        switch role {
        case "owner": String(localized: "Propietario", comment: "rol en un espacio")
        case "editor": String(localized: "Puede editar", comment: "rol en un espacio")
        default: String(localized: "Solo lectura", comment: "rol en un espacio")
        }
    }

    // MARK: Capabilities and AI (AR §6.6)

    /// Is the AI import option of class `kind` (`text`, `urlFallback`, `image`, `file`, `video`) shown?
    func aiAllows(_ kind: String) -> Bool {
        guard isSignedIn, let fetched = capabilitiesFetchedAt,
              Date().timeIntervalSince(fetched) < Self.capabilitiesMaxStale,
              capabilities["ai"]?["enabled"]?.bool == true else { return false }
        return capabilities["ai"]?["kinds"]?[kind]?.bool == true
    }

    var structuredURLImport: Bool { isSignedIn && capabilities["import"]?["structuredUrl"]?.bool != false }

    /// Remaining AI quota (for the quota line when ≤ 5 are left).
    func quotaRemaining(_ kind: String = "ai") -> Int? { capabilities["ai"]?["quota"]?[kind]?["remaining"]?.int }

    func setCapabilities(_ caps: JSONValue) {
        guard caps.object != nil else { return }
        capabilities = caps
        capabilitiesFetchedAt = Date()
        let cache: JSONValue = ["userId": .from(userID), "capabilities": caps,
                                "fetchedAt": .number((Date().timeIntervalSince1970 * 1000).rounded())]
        defaults.set(cache.data, forKey: "account.capabilities")
    }

    /// 403 `ai_not_allowed` mid-flow: hide AI right away and refresh in the background (AR §6.6 point 4).
    func markAINotAllowed() {
        if case .object(var caps) = capabilities, case .object(var ai)? = caps["ai"] {
            ai["enabled"] = false
            caps["ai"] = .object(ai)
            setCapabilities(.object(caps))
        }
        Task { await refreshCapabilities() }
    }

    func refreshCapabilities() async {
        guard isSignedIn, let api else { return }
        if let caps = try? await api.capabilities() { setCapabilities(caps) }
    }

    /// On launch or when returning to the foreground: refreshes if the cache is older than `ttlSec`.
    func refreshCapabilitiesIfStale() async {
        let ttl = capabilities["ttlSec"]?.number ?? 3600
        if capabilitiesFetchedAt.map({ Date().timeIntervalSince($0) > ttl }) ?? true { await refreshCapabilities() }
    }

    // MARK: Session

    func meta() async throws -> JSONValue {
        guard let api else { throw PankoAPIError(status: 0, code: "bad_url", message: String(localized: "La dirección del servidor no es válida.")) }
        return try await api.meta()
    }

    /// `fromInvite`: signing in to accept an invitation; local recipes wait for the user to choose a destination.
    func login(email: String, password: String, fromInvite: Bool = false) async throws {
        guard let api else { throw PankoAPIError(status: 0, code: "bad_url", message: String(localized: "La dirección del servidor no es válida.")) }
        let session = try await api.login(email: email.trimmingCharacters(in: .whitespaces), password: password,
                                          device: PankoAPI.device(name: Self.deviceName, appVersion: Self.appVersion))
        await start(session: session, adoptNow: !(fromInvite && SyncEngine.shared.hasUnassignedLocalRecords()))
    }

    func register(email: String, password: String, name: String, inviteToken: String?) async throws {
        guard let api else { throw PankoAPIError(status: 0, code: "bad_url", message: String(localized: "La dirección del servidor no es válida.")) }
        let session = try await api.register(email: email.trimmingCharacters(in: .whitespaces), password: password,
                                             name: name.trimmingCharacters(in: .whitespaces),
                                             locale: Self.localeTag, inviteToken: inviteToken,
                                             device: PankoAPI.device(name: Self.deviceName, appVersion: Self.appVersion))
        let ask = inviteToken != nil && SyncEngine.shared.hasUnassignedLocalRecords()
        await start(session: session, adoptNow: !ask)
        // Sign-up with an invitation to a space: already a member; ask where local recipes go (AR §5.9).
        if inviteToken != nil, let joined = spaces.first(where: { !$0.isPersonal }) {
            activeSpaceID = joined.id
            if ask { pendingAdoption = joined }
        } else if ask {
            SyncEngine.shared.adoptLocalRecords(into: personalSpaceID)
        }
    }

    /// Answer to "Where do you want to save the recipes on this device?".
    func resolveAdoption(into spaceID: String?) {
        pendingAdoption = nil
        SyncEngine.shared.adoptLocalRecords(into: spaceID ?? personalSpaceID)
    }

    /// UI language as BCP 47 (docs/I18N.md §2): always the system one, there's no in-app picker.
    static var localeTag: String { PankoAPI.languageTag }

    private func start(session: JSONValue, adoptNow: Bool) async {
        guard let token = session["token"]?.string else { return }
        let previousUser = defaults.string(forKey: "account.lastUserId")
        TokenKeychain.write(token)
        self.token = token
        apply(user: session["user"] ?? .null)
        apply(spaces: session["spaces"]?.array ?? [])
        if let caps = session["capabilities"] { setCapabilities(caps) }
        if activeSpace == nil || previousUser != userID { activeSpaceID = personalSpaceID }
        defaults.set(userID, forKey: "account.lastUserId")
        // First sign-in: local recipes (without a space) are uploaded to the personal space (AR §5.9).
        if adoptNow { SyncEngine.shared.adoptLocalRecords(into: personalSpaceID) }
        SyncEngine.shared.accountChanged()
        RemotePush.register()
    }

    private func apply(user: JSONValue) {
        self.user = user
        defaults.set(user.data, forKey: "account.user")
    }

    private func apply(spaces items: [JSONValue]) {
        let new = items.compactMap(SpaceInfo.init)
        let removed = Set(spaces.map(\.id)).subtracting(new.map(\.id))
        let sorted = new.sorted { ($0.isPersonal ? 0 : 1, $0.name) < ($1.isPersonal ? 0 : 1, $1.name) }
        spacesFetchedAt = Date()
        if spaces != sorted {
            spaces = sorted
            defaults.set(try? JSONEncoder().encode(spaces), forKey: "account.spaces")
        }
        // Spaces that disappear: their local data is deleted (AR §5.10).
        for id in removed { SyncEngine.shared.removeLocalData(spaceID: id) }
        if let active = activeSpaceID, !spaces.contains(where: { $0.id == active }) { activeSpaceID = personalSpaceID }
    }

    /// `GET /v1/spaces` (at most every 5 min unless `force`).
    func refreshSpaces(force: Bool = false) async {
        guard isSignedIn, let api else { return }
        if !force, let at = spacesFetchedAt, Date().timeIntervalSince(at) < 300 { return }
        do { apply(spaces: try await api.spaces()) } catch { handle(error) }
    }

    func refreshMe() async {
        guard isSignedIn, let api else { return }
        do {
            let me = try await api.me()
            apply(user: me["user"] ?? user)
            if let caps = me["capabilities"] { setCapabilities(caps) }
        } catch { handle(error) }
    }

    /// Common errors: 401 → session closed on the server (AR §5.10).
    func handle(_ error: Error) {
        guard let e = error as? PankoAPIError else { return }
        if e.status == 401, ["device_revoked", "unauthorized", "account_disabled"].contains(e.code) { handleRevoked(e.code) }
    }

    /// Revoked device: stop sync/SSE, delete the token and notify. Data stays (with its space) in case it comes back.
    func handleRevoked(_ code: String = "device_revoked") {
        guard token != nil else { return }
        TokenKeychain.delete()
        token = nil
        RealtimeClient.shared.stop()
        notice = code == "account_disabled" ? String(localized: "Tu cuenta está desactivada. Tus recetas siguen en este dispositivo.")
            : String(localized: "Se ha cerrado la sesión en este dispositivo. Tus recetas siguen aquí; inicia sesión para volver a sincronizar.")
        SyncEngine.shared.accountChanged()
    }

    /// Sign out (AR §5.10). `keepCopy`: personal-space recipes stay local without an account.
    func logout(keepCopy: Bool) async {
        if let api { try? await api.logout() }
        clearAccount(keepPersonal: keepCopy ? personalSpaceID : nil)
    }

    /// Removes the account from this device. `keepPersonal`: that space's records stay local without an account;
    /// everything else the account brought is removed.
    private func clearAccount(keepPersonal: String?) {
        RealtimeClient.shared.stop()
        SyncEngine.shared.detachAccount(keepPersonal: keepPersonal)
        TokenKeychain.delete()
        token = nil
        user = .null
        spaces = []
        capabilities = .null
        capabilitiesFetchedAt = nil
        for k in ["account.user", "account.spaces", "account.capabilities", "account.activeSpace"] { defaults.removeObject(forKey: k) }
        activeSpaceID = nil
        SyncEngine.shared.accountChanged()
    }

    // MARK: Spaces and invitations

    func createSpace(name: String) async throws -> SpaceInfo? {
        guard let api else { return nil }
        let created = try await api.createSpace(name: name)
        await refreshSpaces(force: true)
        return SpaceInfo(created)
    }

    func acceptInvite(_ token: String) async throws -> SpaceInfo? {
        guard let api else { return nil }
        let space = try await api.acceptInvite(token)
        await refreshSpaces(force: true)
        let joined = SpaceInfo(space)
        if let joined { activeSpaceID = joined.id }
        // Just arrived via invitation with un-uploaded local recipes: ask for the destination.
        if let joined, !SyncEngine.shared.adoptedLocal, SyncEngine.shared.hasUnassignedLocalRecords() { pendingAdoption = joined }
        SyncEngine.shared.scheduleSync(delay: 0)
        return joined
    }

    func leave(_ space: SpaceInfo) async throws {
        guard let api else { return }
        try await api.leaveSpace(space.id)
        await refreshSpaces(force: true)
    }

    func delete(_ space: SpaceInfo) async throws {
        guard let api else { return }
        try await api.deleteSpace(space.id)
        await refreshSpaces(force: true)
    }

    func updateUnits(_ units: String) async {
        guard isSignedIn, let api, let u = try? await api.updateMe(["units": .string(units)]) else { return }
        apply(user: u)
    }

    // MARK: Card photos (docs/ARCHITECTURE.md §4.6): per account when signed in, else this device's

    /// "Use these settings only on this device" (Settings → Recipe cards): Card photos, the cutout method and the card
    /// design stay on this device; the account's are neither read nor written.
    var cardsDeviceOnly: Bool = UserDefaults.standard.string(forKey: CardDesignStore.deviceOnlyKey) == "1" {
        didSet { if cardsDeviceOnly { defaults.set("1", forKey: CardDesignStore.deviceOnlyKey) } else { defaults.removeObject(forKey: CardDesignStore.deviceOnlyKey) } }
    }
    /// Signed in and following the account's card settings.
    var cardsFollowAccount: Bool { isSignedIn && !cardsDeviceOnly }

    var cardPhotos: Cutout.CardPhotos {
        if cardsFollowAccount, let v = user["cardPhotos"]?.string.flatMap(Cutout.CardPhotos.init(rawValue:)) { return v }
        return localCardPhotos
    }
    var cutoutMethod: Cutout.Method {
        if cardsFollowAccount, let v = user["cutoutMethod"]?.string.flatMap(Cutout.Method.init(rawValue:)) { return v }
        return localCutoutMethod
    }
    /// When the account last changed its method (ms; 0 = never): automatic AI requests only cover newer covers.
    /// With "only on this device", this device's own stamp (set when the method changes here, copied from the
    /// account's when the switch is turned on).
    var cutoutMethodAt: Int64? {
        guard isSignedIn else { return nil }
        return cardsDeviceOnly ? localCutoutMethodAt : Int64(user["cutoutMethodAt"]?.number ?? 0)
    }
    var localCutoutMethodAt: Int64 = Int64(UserDefaults.standard.integer(forKey: "cards.cutoutMethodAt")) {
        didSet { defaults.set(Int(localCutoutMethodAt), forKey: "cards.cutoutMethodAt") }
    }
    var localCardPhotos: Cutout.CardPhotos = Cutout.CardPhotos(rawValue: UserDefaults.standard.string(forKey: "cards.photos") ?? "") ?? .full {
        didSet { defaults.set(localCardPhotos.rawValue, forKey: "cards.photos") }
    }
    var localCutoutMethod: Cutout.Method = Cutout.Method(rawValue: UserDefaults.standard.string(forKey: "cards.cutoutMethod") ?? "") ?? .device {
        didSet { defaults.set(localCutoutMethod.rawValue, forKey: "cards.cutoutMethod") }
    }

    /// Saves the setting: this device's copy always, the account's when signed in.
    func setCardPrefs(cardPhotos: Cutout.CardPhotos? = nil, cutoutMethod: Cutout.Method? = nil) async throws {
        if let cardPhotos { localCardPhotos = cardPhotos }
        if let cutoutMethod, cutoutMethod != localCutoutMethod {
            localCutoutMethod = cutoutMethod
            localCutoutMethodAt = Int64(Date().timeIntervalSince1970 * 1000)
        }
        guard cardsFollowAccount, let api else { return }
        var patch: [String: JSONValue] = [:]
        if let cardPhotos { patch["cardPhotos"] = .string(cardPhotos.rawValue) }
        if let cutoutMethod { patch["cutoutMethod"] = .string(cutoutMethod.rawValue) }
        if case .object(var u) = user {
            // Shown at once; the server's answer replaces it.
            for (k, v) in patch { u[k] = v }
            user = .object(u)
        }
        apply(user: try await api.updateMe(.object(patch)))
    }

    /// The device-only switch. On: the values shown now become this device's own copy, so nothing changes on screen.
    /// Off: the account's are adopted (the design is uploaded if the account has none yet).
    func setCardsDeviceOnly(_ on: Bool) {
        guard on != cardsDeviceOnly else { return }
        if on {
            let photos = cardPhotos, method = cutoutMethod, at = cutoutMethodAt ?? 0
            localCardPhotos = photos
            localCutoutMethod = method
            localCutoutMethodAt = at
        }
        cardsDeviceOnly = on
        CardDesignStore.shared.deviceOnlyChanged()
        CutoutService.shared.prefsChanged()
    }

    /// `PATCH /v1/me { cardDesign }` (§4.7); the answer replaces the user.
    func uploadCardDesign(_ value: JSONValue) async throws {
        guard cardsFollowAccount, let api else { throw CancellationError() }
        apply(user: try await api.updateMe(.object(["cardDesign": value])))
    }

    /// AI cutouts: the server's capability (`cutout`), and why not.
    enum CutoutAI: Equatable { case allowed, signedOut, notConfigured, aiDisabled }
    var cutoutAI: CutoutAI {
        guard isSignedIn else { return .signedOut }
        guard let c = capabilities["cutout"], c.object != nil else { return .notConfigured }
        if c["ai"]?.bool == true { return .allowed }
        return c["reason"]?.string == "ai_disabled" ? .aiDisabled : .notConfigured
    }
    var cutoutCaps: JSONValue? { capabilities["cutout"].flatMap { $0.object == nil ? nil : $0 } }

    /// Units recipes are converted to when importing (`metric` or `imperial`).
    var units: String { user["units"]?.string ?? "metric" }

    /// `PATCH /v1/me` (name, units). The personal space's name may change too, so spaces are refreshed.
    func updateProfile(name: String? = nil, units: String? = nil) async throws {
        guard let api else { return }
        var patch: [String: JSONValue] = [:]
        if let name { patch["name"] = .string(name.trimmingCharacters(in: .whitespaces)) }
        if let units { patch["units"] = .string(units) }
        guard !patch.isEmpty else { return }
        apply(user: try await api.updateMe(.object(patch)))
        if name != nil { await refreshSpaces(force: true) }
    }

    /// Changing it signs out the user's other devices (server side).
    func changePassword(current: String, new: String) async throws {
        guard let api else { return }
        try await api.changePassword(current: current, new: new)
    }

    /// Deletes the account on the server. Then, like signing out (AR §5.10), the UI asks whether to keep a copy of the
    /// personal recipes on this device ([pendingDeletionChoice] → [finishAccountDeletion]). Meanwhile the session is
    /// already closed: no sync, and the data stays as it was.
    func deleteAccount(password: String) async throws {
        guard let api else { return }
        try await api.deleteAccount(password: password)
        deletedPersonalSpaceID = personalSpaceID ?? ""
        RealtimeClient.shared.stop()
        TokenKeychain.delete()
        token = nil
        pendingDeletionChoice = true
        SyncEngine.shared.accountChanged()
    }

    /// After deleting the account: `keepCopy` keeps the personal recipes local without an account (as signing out).
    func finishAccountDeletion(keepCopy: Bool) {
        pendingDeletionChoice = false
        clearAccount(keepPersonal: keepCopy ? deletedPersonalSpaceID.flatMap { $0.isEmpty ? nil : $0 } : nil)
        deletedPersonalSpaceID = nil
    }

    /// The active space as a `.panko` archive, written by the server.
    func exportData() async throws -> Data {
        guard let api else { throw PankoAPIError(status: 0, code: "bad_url", message: String(localized: "La dirección del servidor no es válida.")) }
        return try await api.exportData(spaceId: activeSpace?.id)
    }

    func rename(_ space: SpaceInfo, to name: String) async throws {
        guard let api else { return }
        _ = try await api.renameSpace(space.id, name: name.trimmingCharacters(in: .whitespaces))
        await refreshSpaces(force: true)
    }

    /// Server invitation link (`{PUBLIC_URL}/i/{token}`).
    func inviteURL(_ invite: JSONValue) -> String {
        if let url = invite["url"]?.string { return url }
        return "\(serverURL)/i/\(invite["token"]?.string ?? "")"
    }
}
