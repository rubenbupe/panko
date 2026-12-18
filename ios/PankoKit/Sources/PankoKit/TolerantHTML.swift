import Foundation

/// Minimal, tolerant HTML reader (no dependencies) for exports such as Recipe Keeper's: unquoted
/// attributes, unclosed `<meta>`, `itemprop=photo0/>`, unclosed `<p>`… Builds an approximate tree.
final class HTMLNode {
    let name: String
    let attributes: [String: String]
    /// Only on text nodes (`name == "#text"`), with entities already decoded.
    let text: String
    var children: [HTMLNode] = []

    init(name: String, attributes: [String: String] = [:], text: String = "") {
        self.name = name
        self.attributes = attributes
        self.text = text
    }

    var isText: Bool { name == "#text" }

    func attribute(_ key: String) -> String? { attributes[key] }

    /// Text of all descendants, concatenated.
    var textContent: String {
        if isText { return text }
        return children.map(\.textContent).joined()
    }

    /// Text that isn't inside `<b>`/`<strong>`.
    var textOutsideBold: String {
        if isText { return text }
        if name == "b" || name == "strong" { return "" }
        return children.map(\.textOutsideBold).joined()
    }

    /// Descendant elements in document order.
    func descendants(where predicate: (HTMLNode) -> Bool) -> [HTMLNode] {
        var out: [HTMLNode] = []
        func walk(_ n: HTMLNode) {
            for c in n.children where !c.isText {
                if predicate(c) { out.append(c) }
                walk(c)
            }
        }
        walk(self)
        return out
    }

    func hasClass(_ token: String) -> Bool {
        (attributes["class"] ?? "").split(whereSeparator: { $0.isWhitespace }).contains { $0 == token }
    }
}

enum TolerantHTML {
    static let voidElements: Set<String> = ["area", "base", "br", "col", "embed", "hr", "img", "input", "link", "meta",
                                            "param", "source", "track", "wbr"]
    static let rawText: Set<String> = ["script", "style"]
    /// Block elements that close an open `<p>`.
    static let closesP: Set<String> = ["p", "div", "table", "ul", "ol", "h1", "h2", "h3", "h4", "h5", "h6", "hr", "pre",
                                       "blockquote", "section", "article", "header", "footer"]

    static func parse(_ html: String) -> HTMLNode {
        let s = Array(html.unicodeScalars)
        let n = s.count
        let root = HTMLNode(name: "#root")
        var stack: [HTMLNode] = [root]
        var i = 0
        var textStart = 0

        func flushText(_ end: Int) {
            guard end > textStart else { return }
            var raw = String.UnicodeScalarView()
            raw.append(contentsOf: s[textStart..<end])
            stack.last!.children.append(HTMLNode(name: "#text", text: HTMLText.decodeEntities(String(raw))))
        }
        func isNameChar(_ c: Unicode.Scalar) -> Bool {
            !(c.properties.isWhitespace || c == ">" || c == "/" || c == "=" || c == "<")
        }
        func lower(_ a: Int, _ b: Int) -> String {
            var v = String.UnicodeScalarView()
            v.append(contentsOf: s[a..<b])
            return String(v).lowercased()
        }
        func string(_ a: Int, _ b: Int) -> String {
            var v = String.UnicodeScalarView()
            v.append(contentsOf: s[a..<b])
            return String(v)
        }
        func starts(_ prefix: String, at p: Int) -> Bool {
            let u = Array(prefix.unicodeScalars)
            guard p + u.count <= n else { return false }
            for k in 0..<u.count where s[p + k].properties.lowercaseMapping != String(u[k]).lowercased() { return false }
            return true
        }

        while i < n {
            guard s[i] == "<", i + 1 < n else { i += 1; continue }
            let next = s[i + 1]
            if starts("<!--", at: i) {
                flushText(i)
                var j = i + 4
                while j < n && !starts("-->", at: j) { j += 1 }
                i = min(n, j + 3)
                textStart = i
                continue
            }
            if next == "!" || next == "?" {
                flushText(i)
                var j = i + 2
                while j < n && s[j] != ">" { j += 1 }
                i = min(n, j + 1)
                textStart = i
                continue
            }
            if next == "/" {
                var j = i + 2
                let nameStart = j
                while j < n && isNameChar(s[j]) { j += 1 }
                guard j > nameStart else { i += 1; continue }
                flushText(i)
                let name = lower(nameStart, j)
                while j < n && s[j] != ">" { j += 1 }
                i = min(n, j + 1)
                textStart = i
                if let idx = stack.lastIndex(where: { $0.name == name }), idx > 0 { stack.removeSubrange(idx...) }
                continue
            }
            guard next.properties.isAlphabetic else { i += 1; continue }
            flushText(i)
            var j = i + 1
            let nameStart = j
            while j < n && isNameChar(s[j]) { j += 1 }
            let name = lower(nameStart, j)
            var attributes: [String: String] = [:]
            var selfClosing = false
            while j < n {
                while j < n && s[j].properties.isWhitespace { j += 1 }
                guard j < n else { break }
                if s[j] == ">" { j += 1; break }
                if s[j] == "/" {
                    if j + 1 < n && s[j + 1] == ">" { selfClosing = true; j += 2; break }
                    j += 1
                    continue
                }
                let aStart = j
                while j < n && isNameChar(s[j]) { j += 1 }
                if j == aStart { j += 1; continue }
                let key = lower(aStart, j)
                while j < n && s[j].properties.isWhitespace { j += 1 }
                var value = ""
                if j < n && s[j] == "=" {
                    j += 1
                    while j < n && s[j].properties.isWhitespace { j += 1 }
                    if j < n && (s[j] == "\"" || s[j] == "'") {
                        let quote = s[j]
                        let vStart = j + 1
                        j = vStart
                        while j < n && s[j] != quote { j += 1 }
                        value = string(vStart, j)
                        j = min(n, j + 1)
                    } else {
                        let vStart = j
                        while j < n && !s[j].properties.isWhitespace && s[j] != ">" { j += 1 }
                        var vEnd = j
                        // `itemprop=photo0/>`: the slash belongs to the closing, not the value.
                        if vEnd > vStart && s[vEnd - 1] == "/" && j < n && s[j] == ">" { vEnd -= 1; selfClosing = true }
                        value = string(vStart, vEnd)
                    }
                }
                if attributes[key] == nil { attributes[key] = HTMLText.decodeEntities(value) }
            }
            i = j
            textStart = i
            if closesP.contains(name), let idx = stack.lastIndex(where: { $0.name == "p" }), idx > 0,
               !stack[idx...].contains(where: { ["div", "td", "th", "li", "table"].contains($0.name) }) {
                stack.removeSubrange(idx...)
            }
            let node = HTMLNode(name: name, attributes: attributes)
            stack.last!.children.append(node)
            if rawText.contains(name) {
                var k = i
                while k < n && !starts("</\(name)", at: k) { k += 1 }
                node.children.append(HTMLNode(name: "#text", text: string(i, k)))
                while k < n && s[k] != ">" { k += 1 }
                i = min(n, k + 1)
                textStart = i
                continue
            }
            if !selfClosing && !voidElements.contains(name) { stack.append(node) }
        }
        flushText(n)
        return root
    }
}
