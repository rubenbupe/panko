import Foundation

/// Hybrid Logical Clock (AR §5.2; `hlc.json` vectors). Format `<wall 13 digits>-<counter 4 hex>-<node 16 hex>`;
/// the total order is the string's lexicographic order.
public struct Hlc: Codable, Equatable, Sendable {
    public static let zero = "0000000000000-0000-0000000000000000"
    static let maxCounter = 0xffff

    public var node: String
    public var wall: Int64
    public var counter: Int
    /// Highest remote HLC observed (to reset the clock after `clock_skew`).
    public var maxRemote: String

    public init(node: String, initial: String? = nil, maxRemote: String = Hlc.zero) {
        self.node = node
        self.maxRemote = maxRemote
        if let initial, let p = Hlc.parse(initial) {
            wall = p.wall
            counter = p.counter
        } else {
            wall = 0
            counter = 0
        }
    }

    public struct Parts: Equatable, Sendable {
        public var wall: Int64
        public var counter: Int
        public var node: String
    }

    public static func isValid(_ s: String) -> Bool { parse(s) != nil }

    public static func parse(_ s: String) -> Parts? {
        let b = Array(s.utf8)
        guard b.count == 35, b[13] == UInt8(ascii: "-"), b[18] == UInt8(ascii: "-") else { return nil }
        let digits = b[0..<13], counter = b[14..<18], node = b[19..<35]
        func isDigit(_ c: UInt8) -> Bool { c >= 48 && c <= 57 }
        func isHex(_ c: UInt8) -> Bool { isDigit(c) || (c >= 97 && c <= 102) }
        guard digits.allSatisfy(isDigit), counter.allSatisfy(isHex), node.allSatisfy(isHex) else { return nil }
        return Parts(wall: Int64(String(decoding: digits, as: UTF8.self))!,
                     counter: Int(String(decoding: counter, as: UTF8.self), radix: 16)!,
                     node: String(decoding: node, as: UTF8.self))
    }

    public static func format(wall: Int64, counter: Int, node: String) -> String {
        let w = String(wall)
        let c = String(counter, radix: 16)
        return String(repeating: "0", count: max(0, 13 - w.count)) + w + "-"
            + String(repeating: "0", count: max(0, 4 - c.count)) + c + "-" + node
    }

    public static func fromMs(_ ms: Int64, node: String) -> String { format(wall: ms, counter: 0, node: node) }

    /// -1, 0 or 1 (lexicographic byte order).
    public static func compare(_ a: String, _ b: String) -> Int {
        let x = Array(a.utf8), y = Array(b.utf8)
        if x.lexicographicallyPrecedes(y) { return -1 }
        if y.lexicographicallyPrecedes(x) { return 1 }
        return 0
    }

    public static func wallOf(_ hlc: String) -> Int64 { parse(hlc)?.wall ?? 0 }

    public static func randomNode() -> String {
        (0..<8).map { _ in String(format: "%02x", UInt8.random(in: 0...255)) }.joined()
    }

    /// Current state with the local node.
    public var current: String { Hlc.format(wall: wall, counter: counter, node: node) }

    /// HLC for a local write with physical time `pt` (ms).
    public mutating func now(_ pt: Int64) -> String {
        var w = max(wall, pt)
        let c: Int
        if w == wall {
            var next = counter + 1
            if next > Hlc.maxCounter { w += 1; next = 0 }
            c = next
        } else {
            c = 0
        }
        wall = w
        counter = c
        return Hlc.format(wall: w, counter: c, node: node)
    }

    /// Observes a remote HLC (doesn't increment).
    public mutating func observe(_ remote: String) {
        guard let r = Hlc.parse(remote) else { return }
        if r.wall > wall || (r.wall == wall && r.counter > counter) {
            wall = r.wall
            counter = r.counter
        }
        if Hlc.compare(remote, maxRemote) > 0 { maxRemote = remote }
    }

    /// After `clock_skew`: state = max((pt, 0), maxRemote) (AR §5.8).
    public mutating func reset(_ pt: Int64) {
        let mr = Hlc.parse(maxRemote) ?? Parts(wall: 0, counter: 0, node: "")
        if pt > mr.wall || (pt == mr.wall && mr.counter <= 0) {
            wall = pt
            counter = 0
        } else {
            wall = mr.wall
            counter = mr.counter
        }
    }
}
