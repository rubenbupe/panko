import Foundation

/// Feed discovery: accepts a feed URL or a blog URL (looks for
/// `<link rel="alternate" type="application/rss+xml|atom+xml">` in its HTML).
public enum FeedDiscovery {
    /// Feed links declared in a page's `<head>`, resolved against `base`.
    public static func feedLinks(in html: String, base: URL) -> [URL] {
        var result: [URL] = []
        let ns = html as NSString
        guard let linkRegex = try? NSRegularExpression(pattern: "<link\\b[^>]*>", options: [.caseInsensitive]) else { return [] }
        for match in linkRegex.matches(in: html, range: NSRange(location: 0, length: ns.length)) {
            let tag = ns.substring(with: match.range)
            let rel = attribute("rel", in: tag)?.lowercased() ?? ""
            let type = attribute("type", in: tag)?.lowercased() ?? ""
            guard rel.split(separator: " ").contains("alternate"),
                  type.contains("rss+xml") || type.contains("atom+xml"),
                  let href = attribute("href", in: tag).map(HTMLText.decodeEntities),
                  let url = URL(string: href, relativeTo: base)?.absoluteURL else { continue }
            if !result.contains(url) { result.append(url) }
        }
        // Drops comment feeds if there are others.
        let main = result.filter { !$0.absoluteString.lowercased().contains("comments") }
        return main.isEmpty ? result : main
    }

    static func attribute(_ name: String, in tag: String) -> String? {
        let pattern = "\\b\(name)\\s*=\\s*(?:\"([^\"]*)\"|'([^']*)'|([^\\s>]+))"
        guard let regex = try? NSRegularExpression(pattern: pattern, options: [.caseInsensitive]) else { return nil }
        let ns = tag as NSString
        guard let m = regex.firstMatch(in: tag, range: NSRange(location: 0, length: ns.length)) else { return nil }
        for i in 1...3 where m.range(at: i).location != NSNotFound {
            return ns.substring(with: m.range(at: i))
        }
        return nil
    }

    /// Normalizes what the user types ("directoalpaladar.com" → https://directoalpaladar.com).
    public static func normalizedURL(_ text: String) -> URL? {
        let trimmed = text.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty else { return nil }
        let withScheme = trimmed.lowercased().hasPrefix("http") ? trimmed : "https://\(trimmed)"
        guard let url = URL(string: withScheme), url.host != nil else { return nil }
        return url
    }

    /// Tries the URL as a feed; if it isn't one, looks for the feed in the HTML and, as a last resort,
    /// at common paths (`/feed`, `/rss`, `/feed.xml`, `/atom.xml`, `/index.xml`).
    public static func resolve(_ text: String) async throws -> (url: URL, feed: ParsedFeed) {
        guard let url = normalizedURL(text) else { throw RecipeImportError.invalidURL }
        let data = try await download(url)
        if let feed = try? FeedParser.parse(data) { return (url, feed) }

        var candidates: [URL] = []
        if let html = String(data: data, encoding: .utf8) ?? String(data: data, encoding: .isoLatin1) {
            candidates += feedLinks(in: html, base: url)
        }
        if let root = URL(string: "/", relativeTo: url)?.absoluteURL {
            for path in ["feed", "rss", "feed.xml", "rss.xml", "atom.xml", "index.xml", "feeds/posts/default"] {
                if let u = URL(string: path, relativeTo: root)?.absoluteURL, !candidates.contains(u) { candidates.append(u) }
            }
        }
        for candidate in candidates {
            if let d = try? await download(candidate), let feed = try? FeedParser.parse(d) {
                return (candidate, feed)
            }
        }
        throw FeedParseError.invalid
    }

    static func download(_ url: URL) async throws -> Data {
        var request = URLRequest(url: url, timeoutInterval: 20)
        request.setValue(RecipeImporter.userAgent, forHTTPHeaderField: "User-Agent")
        do { return try await PankoHTTP.session.data(for: request).0 } catch { throw RecipeImportError.download }
    }
}

/// Cleanup of OCR-recognized text before handing it to `TextRecipeParser`:
/// joins lines that continue the previous sentence (OCR breaks paragraphs at line wraps).
public enum OCRTextCleaner {
    public static func clean(_ lines: [String]) -> String {
        var out: [String] = []
        for raw in lines {
            let line = raw.trimmingCharacters(in: .whitespaces)
            guard !line.isEmpty else {
                if out.last?.isEmpty == false { out.append("") }
                continue
            }
            if let last = out.last, !last.isEmpty, isContinuation(line, after: last) {
                out[out.count - 1] = last.hasSuffix("-") ? String(last.dropLast()) + line : last + " " + line
            } else {
                out.append(line)
            }
        }
        return out.joined(separator: "\n").trimmingCharacters(in: .whitespacesAndNewlines)
    }

    static func isContinuation(_ line: String, after previous: String) -> Bool {
        guard let first = line.first, first.isLowercase else { return false }
        guard let end = previous.last else { return false }
        if ".:!?".contains(end) { return false }
        // A short ingredient ("sal", "pimienta") on its own line isn't a continuation.
        let prevStartsWithQuantity = previous.first?.isNumber == true || "-•*·".contains(previous.first!)
        let lineIsShort = line.split(separator: " ").count <= 3
        if prevStartsWithQuantity && lineIsShort && previous.split(separator: " ").count <= 6 { return false }
        return previous.split(separator: " ").count >= 4
    }
}
