import Foundation

/// Hand-off of shared files from the share extension to the app through the App Group container.
///
/// The extension copies what was shared (photos, a PDF, a `.panko` file, plain text) into
/// `<App Group>/ShareInbox/<token>/` and opens `panko://import?file=<token>`; the app moves the files out with
/// `take(_:from:to:)` and runs its usual file import. Tokens are lowercase UUIDs, so a crafted link can never
/// point outside the inbox. Without an App Group (free Apple team) there is no inbox and the extension only
/// passes links (`panko://import?url=`).
public enum ShareInbox {
    public static let folderName = "ShareInbox"
    /// Leftovers (the app never opened, the user cancelled) are deleted after this long.
    public static let maxAge: TimeInterval = 24 * 60 * 60

    public enum Source: Sendable {
        case data(Data)
        case file(URL)
    }

    public struct Item: Sendable {
        public var name: String
        public var source: Source
        public init(name: String, source: Source) {
            self.name = name
            self.source = source
        }
    }

    public enum InboxError: Error {
        case empty
    }

    /// `<App Group container>/ShareInbox`, or nil when the group is empty or not entitled.
    public static func root(appGroup: String?) -> URL? {
        guard let appGroup, !appGroup.isEmpty, !appGroup.hasPrefix("$("),
              let container = FileManager.default.containerURL(forSecurityApplicationGroupIdentifier: appGroup) else { return nil }
        return container.appendingPathComponent(folderName, isDirectory: true)
    }

    public static func newToken() -> String { UUID().uuidString.lowercased() }

    public static func isValidToken(_ token: String) -> Bool {
        token.count == 36 && token == token.lowercased() && UUID(uuidString: token) != nil
    }

    /// `panko://import?file=<token>`.
    public static func importURL(token: String) -> URL {
        var components = URLComponents()
        components.scheme = "panko"
        components.host = "import"
        components.queryItems = [URLQueryItem(name: "file", value: token)]
        return components.url!
    }

    /// A plain file name: no folders, no leading dots, no control or path characters, at most 120 characters
    /// (keeping the extension). Falls back to `shared` (+ `fallbackExtension`) when nothing usable is left.
    public static func safeFileName(_ name: String, fallbackExtension: String? = nil) -> String {
        let last = name.split(whereSeparator: { $0 == "/" || $0 == "\\" }).last.map(String.init) ?? ""
        let forbidden = CharacterSet(charactersIn: ":/\\\0").union(.controlCharacters).union(.newlines)
        var cleaned = String(String.UnicodeScalarView(last.unicodeScalars.filter { !forbidden.contains($0) }))
            .trimmingCharacters(in: .whitespaces)
        while cleaned.hasPrefix(".") { cleaned.removeFirst() }
        var base = (cleaned as NSString).deletingPathExtension
        var ext = (cleaned as NSString).pathExtension
        if base.isEmpty { base = "shared" }
        if ext.isEmpty, let fallbackExtension, !fallbackExtension.isEmpty { ext = fallbackExtension }
        if base.count > 100 { base = String(base.prefix(100)) }
        if ext.count > 16 { ext = String(ext.prefix(16)) }
        return ext.isEmpty ? base : "\(base).\(ext)"
    }

    /// Writes the items into a new `<root>/<token>/` folder and returns the token. Duplicate names get a suffix.
    public static func deposit(_ items: [Item], in root: URL) throws -> String {
        guard !items.isEmpty else { throw InboxError.empty }
        let fm = FileManager.default
        let token = newToken()
        let folder = root.appendingPathComponent(token, isDirectory: true)
        try fm.createDirectory(at: folder, withIntermediateDirectories: true)
        do {
            var used = Set<String>()
            for item in items {
                let name = uniqueName(safeFileName(item.name), used: &used)
                let target = folder.appendingPathComponent(name)
                switch item.source {
                case .data(let data): try data.write(to: target, options: .atomic)
                case .file(let url): try fm.copyItem(at: url, to: target)
                }
            }
        } catch {
            try? fm.removeItem(at: folder)
            throw error
        }
        return token
    }

    /// Moves the token's files to `<destination>/<token>/` (sorted by name) and removes them from the inbox.
    /// Empty when the token is invalid, unknown or already taken.
    public static func take(_ token: String, from root: URL, to destination: URL) -> [URL] {
        guard isValidToken(token) else { return [] }
        let fm = FileManager.default
        let folder = root.appendingPathComponent(token, isDirectory: true)
        guard let names = try? fm.contentsOfDirectory(atPath: folder.path), !names.isEmpty else {
            try? fm.removeItem(at: folder)
            return []
        }
        let target = destination.appendingPathComponent(token, isDirectory: true)
        try? fm.removeItem(at: target)
        guard (try? fm.createDirectory(at: target, withIntermediateDirectories: true)) != nil else { return [] }
        var moved: [URL] = []
        for name in names.sorted() where !name.hasPrefix(".") {
            let to = target.appendingPathComponent(name)
            if (try? fm.moveItem(at: folder.appendingPathComponent(name), to: to)) != nil { moved.append(to) }
        }
        try? fm.removeItem(at: folder)
        return moved
    }

    /// Deletes inbox folders older than `maxAge`.
    public static func purge(in root: URL, olderThan maxAge: TimeInterval = maxAge, now: Date = Date()) {
        let fm = FileManager.default
        guard let entries = try? fm.contentsOfDirectory(at: root, includingPropertiesForKeys: [.creationDateKey]) else { return }
        for entry in entries {
            let created = (try? entry.resourceValues(forKeys: [.creationDateKey]))?.creationDate ?? .distantPast
            if now.timeIntervalSince(created) > maxAge { try? fm.removeItem(at: entry) }
        }
    }

    private static func uniqueName(_ name: String, used: inout Set<String>) -> String {
        var candidate = name
        var n = 2
        let base = (name as NSString).deletingPathExtension
        let ext = (name as NSString).pathExtension
        while used.contains(candidate.lowercased()) {
            candidate = ext.isEmpty ? "\(base)-\(n)" : "\(base)-\(n).\(ext)"
            n += 1
        }
        used.insert(candidate.lowercased())
        return candidate
    }
}
