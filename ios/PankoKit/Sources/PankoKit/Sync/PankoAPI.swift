import Foundation

/// API error (AR §6.2): `{ error: { code, message, details } }`.
public struct PankoAPIError: LocalizedError, Sendable, Equatable {
    public var status: Int
    public var code: String
    public var message: String
    public var details: JSONValue
    public var retryAfter: Int?

    public init(status: Int, code: String, message: String, details: JSONValue = .null, retryAfter: Int? = nil) {
        self.status = status
        self.code = code
        self.message = message
        self.details = details
        self.retryAfter = retryAfter
    }

    public var errorDescription: String? { message }

    /// Network error (no response from the server).
    public static func network(_ error: Error) -> PankoAPIError {
        PankoAPIError(status: 0, code: "network", message: String(localized: "No se ha podido conectar con el servidor. \(error.localizedDescription)"))
    }

    public var isNetwork: Bool { status == 0 }
}

/// Panko REST API client (AR §6). Stateless: each call receives URL and token.
public struct PankoAPI: Sendable {
    public var baseURL: URL
    public var token: String?
    public var client: String
    public var version: String

    public init(baseURL: URL, token: String?, client: String = "ios", version: String = "1.0.0") {
        self.baseURL = baseURL
        self.token = token
        self.client = client
        self.version = version
    }

    /// UI language (docs/I18N.md §2): the app's per the system (including the per-app language in Settings), one of
    /// shared/data/languages.json. BCP 47 tag: the system's preferred locale if it's of that language (`es-MX`,
    /// `en-GB`…); otherwise, the language's default region (`es-ES` / `en-US`). Sent in `Accept-Language` and as the
    /// `locale` of sign-up and imports.
    public static var languageTag: String { PankoLanguage.uiLocale }

    /// `https://` if missing; no trailing slash. nil if it doesn't look like a URL.
    public static func normalizeServer(_ text: String) -> URL? {
        var s = text.trimmingCharacters(in: .whitespacesAndNewlines)
        while s.hasSuffix("/") { s.removeLast() }
        if s.isEmpty { return nil }
        if !s.contains("://") { s = "https://" + s }
        guard let url = URL(string: s), url.host != nil, ["http", "https"].contains(url.scheme?.lowercased() ?? "") else { return nil }
        return url
    }

    static let session: URLSession = {
        let c = URLSessionConfiguration.default
        c.timeoutIntervalForRequest = 30
        c.waitsForConnectivity = false
        c.requestCachePolicy = .reloadIgnoringLocalCacheData
        return URLSession(configuration: c)
    }()

    public func url(_ path: String) -> URL {
        if path.hasPrefix("http://") || path.hasPrefix("https://") { return URL(string: path)! }
        return URL(string: baseURL.absoluteString + path)!
    }

    public func makeRequest(_ method: String, _ path: String, body: Data? = nil, contentType: String? = "application/json",
                            headers: [String: String] = [:]) -> URLRequest {
        var r = URLRequest(url: url(path))
        r.httpMethod = method
        r.setValue(client, forHTTPHeaderField: "X-Panko-Client")
        r.setValue(version, forHTTPHeaderField: "X-Panko-Version")
        r.setValue("application/json", forHTTPHeaderField: "Accept")
        r.setValue(Self.languageTag, forHTTPHeaderField: "Accept-Language")
        if let token { r.setValue("Bearer \(token)", forHTTPHeaderField: "Authorization") }
        if let body {
            r.httpBody = body
            if let contentType { r.setValue(contentType, forHTTPHeaderField: "Content-Type") }
        }
        for (k, v) in headers { r.setValue(v, forHTTPHeaderField: k) }
        return r
    }

    static func error(from data: Data, response: HTTPURLResponse) -> PankoAPIError {
        let json = try? JSONValue.parse(data)
        let e = json?["error"]
        let retry = (response.value(forHTTPHeaderField: "Retry-After")).flatMap(Int.init)
        return PankoAPIError(status: response.statusCode,
                             code: e?["code"]?.string ?? "http_\(response.statusCode)",
                             message: e?["message"]?.string ?? String(localized: "Error del servidor (\(response.statusCode)).", comment: "código de estado HTTP"),
                             details: e?["details"] ?? .null,
                             retryAfter: retry)
    }

    /// JSON request. Returns the body (`.null` if 204).
    @discardableResult
    public func send(_ method: String, _ path: String, json: JSONValue? = nil, headers: [String: String] = [:]) async throws -> JSONValue {
        let r = makeRequest(method, path, body: json.map { Data($0.canon.utf8) }, headers: headers)
        let (data, response) = try await perform(r)
        if response.statusCode == 204 || data.isEmpty { return .null }
        return (try? JSONValue.parse(data)) ?? .null
    }

    public func perform(_ request: URLRequest) async throws -> (Data, HTTPURLResponse) {
        let data: Data, response: URLResponse
        do { (data, response) = try await Self.session.data(for: request) } catch { throw PankoAPIError.network(error) }
        guard let http = response as? HTTPURLResponse else {
            throw PankoAPIError(status: 0, code: "bad_response", message: String(localized: "Respuesta inesperada del servidor."))
        }
        guard (200..<300).contains(http.statusCode) else { throw Self.error(from: data, response: http) }
        return (data, http)
    }

    // MARK: Meta and authentication (§6.3, §6.12)

    public func meta() async throws -> JSONValue { try await send("GET", "/v1/meta") }

    public static func device(name: String, appVersion: String) -> JSONValue {
        ["name": .string(name), "platform": "ios", "appVersion": .string(appVersion)]
    }

    public func login(email: String, password: String, device: JSONValue) async throws -> JSONValue {
        try await send("POST", "/v1/auth/login", json: ["email": .string(email), "password": .string(password), "device": device, "session": "token"])
    }

    public func register(email: String, password: String, name: String, locale: String, inviteToken: String?, device: JSONValue) async throws -> JSONValue {
        var body: [String: JSONValue] = ["email": .string(email), "password": .string(password), "name": .string(name),
                                         "locale": .string(locale), "device": device, "session": "token"]
        if let inviteToken { body["inviteToken"] = .string(inviteToken) }
        return try await send("POST", "/v1/auth/register", json: .object(body))
    }

    public func logout() async throws { try await send("POST", "/v1/auth/logout") }
    public func verifyEmail(token: String) async throws { try await send("POST", "/v1/auth/verify-email", json: ["token": .string(token)]) }
    public func resendVerification() async throws { try await send("POST", "/v1/auth/verify-email/resend") }
    public func forgotPassword(email: String) async throws { try await send("POST", "/v1/auth/password/forgot", json: ["email": .string(email)]) }
    public func resetPassword(token: String, password: String) async throws {
        try await send("POST", "/v1/auth/password/reset", json: ["token": .string(token), "password": .string(password)])
    }
    public func changePassword(current: String, new: String) async throws {
        try await send("POST", "/v1/auth/password/change", json: ["currentPassword": .string(current), "newPassword": .string(new)])
    }

    // MARK: Account (§6.4)

    public func me() async throws -> JSONValue { try await send("GET", "/v1/me") }
    public func capabilities() async throws -> JSONValue { try await send("GET", "/v1/me/capabilities") }
    public func updateMe(_ patch: JSONValue) async throws -> JSONValue { try await send("PATCH", "/v1/me", json: patch) }
    /// One AI cutout of a recipe's cover (docs/ARCHITECTURE.md §4.6): `{status: raw|pending|failed, raw}`.
    public func requestCutout(spaceId: String, recipeId: String, source: String) async throws -> JSONValue {
        try await send("POST", "/v1/cutouts", json: ["spaceId": .string(spaceId), "recipeId": .string(recipeId), "source": .string(source)])
    }
    /// Many covers as one batch job: `{accepted, skipped}`.
    public func requestCutoutBatch(_ items: [JSONValue]) async throws -> JSONValue {
        try await send("POST", "/v1/cutouts/batch", json: ["items": .array(items)])
    }
    public func connections() async throws -> [JSONValue] { try await send("GET", "/v1/me/connections")["items"]?.array ?? [] }
    public func revokeConnection(_ id: String) async throws { try await send("DELETE", "/v1/me/connections/\(id)") }
    public func devices() async throws -> [JSONValue] { try await send("GET", "/v1/me/devices")["items"]?.array ?? [] }
    public func revokeDevice(_ id: String) async throws { try await send("DELETE", "/v1/me/devices/\(id)") }
    /// Deletes the account and its data on the server (`DELETE /v1/me`, confirmed with the password).
    public func deleteAccount(password: String) async throws { try await send("DELETE", "/v1/me", json: ["password": .string(password)]) }
    /// The space's data as a `.panko` archive (`GET /v1/me/export`; the personal space without `spaceId`).
    public func exportData(spaceId: String? = nil) async throws -> Data {
        var path = "/v1/me/export"
        if let spaceId, let q = spaceId.addingPercentEncoding(withAllowedCharacters: .urlQueryAllowed) { path += "?spaceId=\(q)" }
        return try await perform(makeRequest("GET", path)).0
    }

    // MARK: Spaces (§6.5)

    public func spaces() async throws -> [JSONValue] { try await send("GET", "/v1/spaces")["items"]?.array ?? [] }
    public func createSpace(name: String) async throws -> JSONValue { try await send("POST", "/v1/spaces", json: ["name": .string(name)]) }
    public func space(_ id: String) async throws -> JSONValue { try await send("GET", "/v1/spaces/\(id)") }
    public func renameSpace(_ id: String, name: String) async throws -> JSONValue {
        try await send("PATCH", "/v1/spaces/\(id)", json: ["name": .string(name)])
    }
    public func deleteSpace(_ id: String) async throws { try await send("DELETE", "/v1/spaces/\(id)") }
    public func leaveSpace(_ id: String) async throws { try await send("DELETE", "/v1/spaces/\(id)/members/me") }
    public func removeMember(_ spaceId: String, userId: String) async throws { try await send("DELETE", "/v1/spaces/\(spaceId)/members/\(userId)") }
    public func setRole(_ spaceId: String, userId: String, role: String) async throws {
        try await send("PATCH", "/v1/spaces/\(spaceId)/members/\(userId)", json: ["role": .string(role)])
    }
    public func invites(_ spaceId: String) async throws -> [JSONValue] { try await send("GET", "/v1/spaces/\(spaceId)/invites")["items"]?.array ?? [] }
    public func createInvite(_ spaceId: String, role: String, expiresInHours: Int = 168, maxUses: Int = 1) async throws -> JSONValue {
        try await send("POST", "/v1/spaces/\(spaceId)/invites",
                       json: ["role": .string(role), "expiresInHours": .from(expiresInHours), "maxUses": .from(maxUses)])
    }
    public func revokeInvite(_ spaceId: String, inviteId: String) async throws { try await send("DELETE", "/v1/spaces/\(spaceId)/invites/\(inviteId)") }
    public func invitePreview(_ token: String) async throws -> JSONValue { try await send("GET", "/v1/invites/\(token)") }
    public func acceptInvite(_ token: String) async throws -> JSONValue { try await send("POST", "/v1/invites/\(token)/accept") }

    // MARK: Sync and blobs (§5.5, §5.6)

    public func sync(spaceId: String, body: JSONValue) async throws -> JSONValue {
        try await send("POST", "/v1/spaces/\(spaceId)/sync", json: body)
    }

    public func hasBlob(spaceId: String, hash: String) async throws -> Bool {
        do {
            _ = try await perform(makeRequest("HEAD", "/v1/spaces/\(spaceId)/blobs/\(hash)"))
            return true
        } catch let e as PankoAPIError where e.status == 404 {
            return false
        }
    }

    public func putBlob(spaceId: String, hash: String, data: Data, contentType: String) async throws {
        _ = try await perform(makeRequest("PUT", "/v1/spaces/\(spaceId)/blobs/\(hash)", body: data, contentType: contentType))
    }

    public func getBlob(spaceId: String, hash: String) async throws -> Data {
        try await perform(makeRequest("GET", "/v1/spaces/\(spaceId)/blobs/\(hash)")).0
    }

    public func linkBlob(spaceId: String, hash: String, fromSpaceId: String) async throws {
        try await send("POST", "/v1/spaces/\(spaceId)/blobs/\(hash)/link", json: ["fromSpaceId": .string(fromSpaceId)])
    }

    // MARK: Record history

    /// `GET /v1/spaces/{id}/records/{type}/{recordId}/revisions`: `{ revisions: [Revision], nextCursor }`, newest first.
    public func revisions(spaceId: String, type: String, recordId: String, cursor: String? = nil, limit: Int = 30) async throws -> JSONValue {
        var c = URLComponents()
        var q = [URLQueryItem(name: "limit", value: String(limit))]
        if let cursor { q.append(URLQueryItem(name: "cursor", value: cursor)) }
        c.queryItems = q
        let query = (c.percentEncodedQuery ?? "").replacingOccurrences(of: "+", with: "%2B")
        return try await send("GET", "/v1/spaces/\(spaceId)/records/\(type)/\(recordId.lowercased())/revisions?\(query)")
    }

    /// `GET …/revisions/{revisionId}`: `{ revision, before, after, fields }`.
    public func revision(spaceId: String, type: String, recordId: String, revisionId: String) async throws -> JSONValue {
        try await send("GET", "/v1/spaces/\(spaceId)/records/\(type)/\(recordId.lowercased())/revisions/\(revisionId.lowercased())")
    }

    // MARK: Uploads and import (§6.8)

    /// `POST /v1/uploads` + `PUT putUrl` + `complete`. Returns the `uploadId` ready to use.
    public func upload(kind: String, contentType: String, data: Data, filename: String? = nil) async throws -> String {
        var body: [String: JSONValue] = ["kind": .string(kind), "contentType": .string(contentType), "size": .from(data.count)]
        if let filename { body["filename"] = .string(filename) }
        let created = try await send("POST", "/v1/uploads", json: .object(body))
        guard let id = created["uploadId"]?.string, let put = created["putUrl"]?.string else {
            throw PankoAPIError(status: 0, code: "bad_response", message: String(localized: "Respuesta inesperada al crear la subida."))
        }
        // Absolute URL (S3) or the server's own (local mode). If the server doesn't know its public URL, the base is used.
        var putURL = url(put)
        if put.hasPrefix("http"), let u = URL(string: put), let path = u.path.nilIfEmpty, u.path.hasPrefix("/v1/uploads/") {
            var c = URLComponents(url: baseURL, resolvingAgainstBaseURL: false)!
            c.path = path
            c.percentEncodedQuery = URLComponents(url: u, resolvingAgainstBaseURL: false)?.percentEncodedQuery
            putURL = c.url!
        }
        var r = URLRequest(url: putURL)
        r.httpMethod = created["method"]?.string ?? "PUT"
        for (k, v) in created["headers"]?.object ?? [:] { if let s = v.string { r.setValue(s, forHTTPHeaderField: k) } }
        if r.value(forHTTPHeaderField: "Content-Type") == nil { r.setValue(contentType, forHTTPHeaderField: "Content-Type") }
        if putURL.host == baseURL.host {
            r.setValue(Self.languageTag, forHTTPHeaderField: "Accept-Language")
            if let token { r.setValue("Bearer \(token)", forHTTPHeaderField: "Authorization") }
        }
        r.timeoutInterval = 120
        do {
            let (d, resp) = try await Self.session.upload(for: r, from: data)
            if let http = resp as? HTTPURLResponse, !(200..<300).contains(http.statusCode) { throw Self.error(from: d, response: http) }
        } catch let e as PankoAPIError { throw e } catch { throw PankoAPIError.network(error) }
        try await send("POST", "/v1/uploads/\(id)/complete")
        return id
    }

    public func createImport(_ request: JSONValue, idempotencyKey: String? = nil) async throws -> JSONValue {
        try await send("POST", "/v1/imports", json: request, headers: idempotencyKey.map { ["Idempotency-Key": $0] } ?? [:])
    }
    public func importJob(_ id: String) async throws -> JSONValue { try await send("GET", "/v1/imports/\(id)") }
    public func cancelImport(_ id: String) async throws { try await send("DELETE", "/v1/imports/\(id)") }

    // MARK: Discover (§6.9)

    /// `POST /v1/feeds/resolve`: `{ feedUrl, title, siteUrl, iconUrl, preview }`; 422 `not_a_feed`.
    public func resolveFeed(url: String) async throws -> JSONValue {
        try await send("POST", "/v1/feeds/resolve", json: ["url": .string(url)])
    }

    /// `GET /v1/spaces/{id}/feed-items`: `{ items: [FeedItem], nextCursor }`.
    public func feedItems(spaceId: String, feedId: String? = nil, state: String? = nil, cursor: String? = nil,
                          limit: Int = 100) async throws -> JSONValue {
        var c = URLComponents()
        var q = [URLQueryItem(name: "limit", value: String(limit))]
        if let feedId { q.append(URLQueryItem(name: "feedId", value: feedId)) }
        if let state { q.append(URLQueryItem(name: "state", value: state)) }
        if let cursor { q.append(URLQueryItem(name: "cursor", value: cursor)) }
        c.queryItems = q
        // `+` and `/` in the cursor (base64) must be encoded.
        let query = (c.percentEncodedQuery ?? "").replacingOccurrences(of: "+", with: "%2B")
        return try await send("GET", "/v1/spaces/\(spaceId)/feed-items?\(query)")
    }

    /// `GET /v1/feed-items/{id}/preview`: `{ isRecipe, title, imageUrl, totalTime, siteName }`.
    public func feedItemPreview(_ itemId: String) async throws -> JSONValue {
        try await send("GET", "/v1/feed-items/\(itemId)/preview")
    }

    /// `POST /v1/feed-items/{id}/import` ("Save to recipes"): 202 with the import `Job`.
    public func importFeedItem(_ itemId: String, body: JSONValue, idempotencyKey: String? = nil) async throws -> JSONValue {
        try await send("POST", "/v1/feed-items/\(itemId)/import", json: body,
                       headers: idempotencyKey.map { ["Idempotency-Key": $0] } ?? [:])
    }

    // MARK: Realtime (§7.1)

    /// SSE stream `GET /v1/events`. Ends when the server closes the connection.
    public func events() -> AsyncThrowingStream<ServerEvent, Error> {
        var r = makeRequest("GET", "/v1/events")
        r.setValue("text/event-stream", forHTTPHeaderField: "Accept")
        r.timeoutInterval = 3600
        let request = r
        return AsyncThrowingStream { continuation in
            let task = Task {
                do {
                    let config = URLSessionConfiguration.default
                    config.timeoutIntervalForRequest = 90 // the server sends `: ping` every 25 s
                    config.timeoutIntervalForResource = 3700
                    let session = URLSession(configuration: config)
                    defer { session.finishTasksAndInvalidate() }
                    let (bytes, response) = try await session.bytes(for: request)
                    guard let http = response as? HTTPURLResponse else { throw PankoAPIError(status: 0, code: "bad_response", message: "") }
                    guard http.statusCode == 200 else {
                        var data = Data()
                        for try await b in bytes { data.append(b); if data.count > 10_000 { break } }
                        throw Self.error(from: data, response: http)
                    }
                    var parser = SSEParser()
                    for try await line in bytes.lines {
                        if let event = parser.feed(line) { continuation.yield(event) }
                    }
                    // `lines` omits empty lines: the last event stays in the parser.
                    if let event = parser.flush() { continuation.yield(event) }
                    continuation.finish()
                } catch {
                    continuation.finish(throwing: error)
                }
            }
            continuation.onTermination = { _ in task.cancel() }
        }
    }
}

/// `GET /v1/events` event.
public struct ServerEvent: Equatable, Sendable {
    public var event: String
    public var data: JSONValue
}

/// `text/event-stream` parser. `URLSession.AsyncBytes.lines` doesn't deliver the empty lines separating events, so
/// an event is emitted when the next one starts (`event:`) or on flush; it also works with empty lines.
public struct SSEParser: Sendable {
    var event: String?
    var data: [String] = []

    public init() {}

    public mutating func feed(_ line: String) -> ServerEvent? {
        if line.isEmpty { return flush() }
        if line.hasPrefix(":") { return nil }
        let (field, value): (String, String) = {
            guard let colon = line.firstIndex(of: ":") else { return (line, "") }
            var v = String(line[line.index(after: colon)...])
            if v.hasPrefix(" ") { v.removeFirst() }
            return (String(line[..<colon]), v)
        }()
        switch field {
        case "event":
            let pending = data.isEmpty ? nil : flush()
            event = value
            return pending
        case "data":
            data.append(value)
            // With `lines` the empty line doesn't arrive: Panko events have a single data line.
            if event != nil { return flush() }
            return nil
        default:
            return nil
        }
    }

    public mutating func flush() -> ServerEvent? {
        defer { event = nil; data = [] }
        guard !data.isEmpty else { return nil }
        let text = data.joined(separator: "\n")
        return ServerEvent(event: event ?? "message", data: JSONValue.parse(text) ?? .string(text))
    }
}
