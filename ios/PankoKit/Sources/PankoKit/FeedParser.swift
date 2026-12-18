import Foundation
#if canImport(FoundationXML)
import FoundationXML
#endif

public struct ParsedFeed: Equatable, Sendable {
    public var title: String
    public var siteUrl: String?
    public var items: [FeedItem]
}

public struct FeedItem: Equatable, Sendable, Identifiable {
    public var id: String
    public var title: String
    public var link: String?
    public var imageUrl: String?
    /// Milliseconds since 1970 or `nil`.
    public var publishedAt: Int64?
}

public enum FeedParseError: LocalizedError, Equatable {
    case invalid
    public var errorDescription: String? { String(localized: "No parece un feed RSS o Atom válido.") }
}

/// RSS 2.0 and Atom feed parser (see SPEC → RSS/Atom feeds).
public enum FeedParser {
    public static func parse(_ data: Data) throws -> ParsedFeed {
        let (ok, feed) = parseOnce(data)
        // XMLParser stops at the first error. Some WordPress sites emit attributes with doubled quotes
        // (`width=""1200"`) and the feed ended up with no posts: it's repaired and retried once.
        if !ok, let xml = String(data: data, encoding: .utf8) {
            var repaired = xml.replacingOccurrences(of: #"=""([^"\s<>]*)""#, with: "=\"$1\"", options: .regularExpression)
            // …and they use `media:` without declaring the namespace.
            if repaired.contains("<media:"), !repaired.contains("xmlns:media"), let root = repaired.range(of: "<rss") {
                repaired.replaceSubrange(root, with: "<rss xmlns:media=\"\(FeedXMLDelegate.mediaNS)\"")
            }
            if repaired != xml, case (_, let retry?) = parseOnce(Data(repaired.utf8)),
               retry.items.count >= (feed?.items.count ?? 0) {
                return retry
            }
        }
        guard let feed else { throw FeedParseError.invalid }
        return feed
    }

    private static func parseOnce(_ data: Data) -> (Bool, ParsedFeed?) {
        let delegate = FeedXMLDelegate()
        let parser = XMLParser(data: data)
        parser.shouldProcessNamespaces = true
        parser.delegate = delegate
        let ok = parser.parse()
        return (ok, delegate.result())
    }

    public static func parse(_ xml: String) throws -> ParsedFeed {
        try parse(Data(xml.utf8))
    }

    /// Downloads and parses a feed.
    public static func fetch(_ urlString: String) async throws -> ParsedFeed {
        let trimmed = urlString.trimmingCharacters(in: .whitespacesAndNewlines)
        guard let url = URL(string: trimmed.hasPrefix("http") ? trimmed : "https://\(trimmed)"), url.host != nil else {
            throw RecipeImportError.invalidURL
        }
        var request = URLRequest(url: url)
        request.setValue(RecipeImporter.userAgent, forHTTPHeaderField: "User-Agent")
        let data: Data
        do { (data, _) = try await PankoHTTP.session.data(for: request) } catch { throw RecipeImportError.download }
        return try parse(data)
    }

    // MARK: - Dates

    static func rfc822(_ s: String) -> Int64? {
        let text = s.trimmingCharacters(in: .whitespacesAndNewlines)
        let formatter = DateFormatter()
        formatter.locale = Locale(identifier: "en_US_POSIX")
        formatter.timeZone = TimeZone(secondsFromGMT: 0)
        for format in ["EEE, dd MMM yyyy HH:mm:ss Z", "EEE, dd MMM yyyy HH:mm:ss zzz", "EEE, d MMM yyyy HH:mm:ss Z",
                       "EEE, d MMM yyyy HH:mm:ss zzz", "dd MMM yyyy HH:mm:ss Z", "dd MMM yyyy HH:mm:ss zzz",
                       "EEE, dd MMM yyyy HH:mm Z", "EEE, dd MMM yyyy HH:mm zzz"] {
            formatter.dateFormat = format
            if let date = formatter.date(from: text) { return ms(date) }
        }
        return iso8601(text)
    }

    static func iso8601(_ s: String) -> Int64? {
        let text = s.trimmingCharacters(in: .whitespacesAndNewlines)
        let plain = ISO8601DateFormatter()
        if let date = plain.date(from: text) { return ms(date) }
        let fractional = ISO8601DateFormatter()
        fractional.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
        if let date = fractional.date(from: text) { return ms(date) }
        return nil
    }

    static func ms(_ date: Date) -> Int64 { Int64((date.timeIntervalSince1970 * 1000).rounded()) }

    static let imgRegex = try! NSRegularExpression(
        pattern: #"<img\b[^>]*?\bsrc\s*=\s*["']([^"']+)["']"#, options: [.caseInsensitive])

    static func firstImage(inHTML html: String) -> String? {
        let ns = html as NSString
        guard let m = imgRegex.firstMatch(in: html, range: NSRange(location: 0, length: ns.length)) else { return nil }
        return HTMLText.decodeEntities(ns.substring(with: m.range(at: 1)))
    }
}

private final class FeedXMLDelegate: NSObject, XMLParserDelegate {
    static let mediaNS = "http://search.yahoo.com/mrss/"
    static let atomNS = "http://www.w3.org/2005/Atom"
    static let contentNS = "http://purl.org/rss/1.0/modules/content/"

    enum Kind { case unknown, rss, atom }

    struct Entry {
        var id: String?
        var title = ""
        var link: String?
        var pubDate: String?
        var published: String?
        var updated: String?
        var mediaContent: String?
        var mediaThumbnail: String?
        var enclosureImage: String?
        var html: [String] = []
        var inlineImage: String?
    }

    var kind = Kind.unknown
    var feedTitle: String?
    var siteURL: String?
    var items: [FeedItem] = []

    private var stack: [String] = []
    private var text = ""
    private var entry: Entry?

    func result() -> ParsedFeed? {
        guard kind != .unknown else { return nil }
        return ParsedFeed(title: clean(feedTitle ?? ""), siteUrl: siteURL, items: items)
    }

    private func clean(_ s: String) -> String { HTMLText.clean(s) }

    func parser(_ parser: XMLParser, didStartElement elementName: String, namespaceURI: String?,
                qualifiedName qName: String?, attributes: [String: String] = [:]) {
        let ns = namespaceURI ?? ""
        if stack.isEmpty {
            if elementName == "rss" || elementName == "RDF" { kind = .rss }
            else if elementName == "feed" { kind = .atom }
        }
        stack.append(elementName)
        text = ""

        switch kind {
        case .rss:
            if elementName == "item" && (ns.isEmpty || ns.contains("rss")) { entry = Entry() }
        case .atom:
            if elementName == "entry" { entry = Entry() }
            if elementName == "link" && ns == Self.atomNS {
                let rel = attributes["rel"] ?? "alternate"
                if rel == "alternate", let href = attributes["href"] {
                    if entry != nil {
                        if entry?.link == nil { entry?.link = href }
                    } else if siteURL == nil {
                        siteURL = href
                    }
                }
            }
        case .unknown: break
        }

        guard entry != nil else { return }
        if ns == Self.mediaNS {
            if elementName == "content", let url = attributes["url"], entry?.mediaContent == nil {
                let medium = attributes["medium"]
                let type = attributes["type"] ?? ""
                if medium?.hasPrefix("image") == true || (medium == nil && (type.isEmpty || type.hasPrefix("image/"))) {
                    entry?.mediaContent = url
                }
            } else if elementName == "thumbnail", let url = attributes["url"], entry?.mediaThumbnail == nil {
                entry?.mediaThumbnail = url
            }
        } else if elementName == "enclosure", let url = attributes["url"],
                  (attributes["type"] ?? "").hasPrefix("image/"), entry?.enclosureImage == nil {
            entry?.enclosureImage = url
        } else if elementName == "img", let src = attributes["src"], entry?.inlineImage == nil {
            // XHTML content in Atom: tags arrive as elements.
            entry?.inlineImage = src
        }
    }

    func parser(_ parser: XMLParser, foundCharacters string: String) { text += string }

    func parser(_ parser: XMLParser, foundCDATA CDATABlock: Data) {
        text += String(decoding: CDATABlock, as: UTF8.self)
    }

    func parser(_ parser: XMLParser, didEndElement elementName: String, namespaceURI: String?, qualifiedName qName: String?) {
        let ns = namespaceURI ?? ""
        let value = text.trimmingCharacters(in: .whitespacesAndNewlines)
        stack.removeLast()
        let parent = stack.last

        switch kind {
        case .rss:
            if entry != nil {
                if elementName == "item" { finishRSS() }
                else if ns.isEmpty || ns.contains("rss") {
                    switch elementName {
                    case "title" where parent == "item": entry?.title = value
                    case "link" where parent == "item": entry?.link = value
                    case "guid" where parent == "item": if !value.isEmpty { entry?.id = value }
                    case "pubDate" where parent == "item": entry?.pubDate = value
                    case "description" where parent == "item": entry?.html.append(value)
                    default: break
                    }
                } else if ns == FeedXMLDelegate.contentNS && elementName == "encoded" {
                    entry?.html.insert(value, at: 0)
                } else if elementName == "date" && entry?.pubDate == nil {
                    entry?.pubDate = value // dc:date
                }
            } else if parent == "channel" && ns.isEmpty {
                if elementName == "title" && feedTitle == nil { feedTitle = value }
                if elementName == "link" && siteURL == nil && !value.isEmpty { siteURL = value }
            }
        case .atom:
            guard ns == Self.atomNS else { break }
            if entry != nil {
                switch elementName {
                case "entry": finishAtom()
                case "id" where parent == "entry": entry?.id = value
                case "title" where parent == "entry": entry?.title = value
                case "published" where parent == "entry": entry?.published = value
                case "updated" where parent == "entry": entry?.updated = value
                case "content" where parent == "entry", "summary" where parent == "entry": entry?.html.append(value)
                default: break
                }
            } else if parent == "feed" && elementName == "title" && feedTitle == nil {
                feedTitle = value
            }
        case .unknown: break
        }
        text = ""
    }

    private func finishRSS() {
        guard let e = entry else { return }
        entry = nil
        let link = e.link.flatMap { $0.isEmpty ? nil : $0 }
        guard let id = e.id ?? link else { return }
        let image = e.mediaContent ?? e.mediaThumbnail ?? e.enclosureImage
            ?? e.html.lazy.compactMap(FeedParser.firstImage(inHTML:)).first
        items.append(FeedItem(id: id, title: clean(e.title), link: link, imageUrl: image,
                              publishedAt: e.pubDate.flatMap(FeedParser.rfc822)))
    }

    private func finishAtom() {
        guard let e = entry else { return }
        entry = nil
        guard let id = e.id ?? e.link else { return }
        let image = e.mediaThumbnail ?? e.mediaContent ?? e.inlineImage
            ?? e.html.lazy.compactMap(FeedParser.firstImage(inHTML:)).first
        items.append(FeedItem(id: id, title: clean(e.title), link: e.link, imageUrl: image,
                              publishedAt: (e.published ?? e.updated).flatMap(FeedParser.iso8601)))
    }
}
