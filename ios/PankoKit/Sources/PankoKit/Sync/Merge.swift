import Foundation
import CryptoKit

/// A field value with its HLC (AR §5.1).
public struct FieldValue: Hashable, Sendable, Codable {
    public var v: JSONValue
    public var t: String
    public init(v: JSONValue, t: String) { self.v = v; self.t = t }
}

public typealias FieldMap = [String: FieldValue]

/// Per-field merge (AR §5.4; `merge.json` vectors).
public enum RecordMerge {
    /// Does `remote` win over `local`?
    public static func remoteWins(_ local: FieldValue?, _ remote: FieldValue) -> Bool {
        guard let local else { return true }
        let c = Hlc.compare(remote.t, local.t)
        if c != 0 { return c > 0 }
        let a = remote.v.canon, b = local.v.canon
        if a == b { return false }
        return Array(b.utf8).lexicographicallyPrecedes(Array(a.utf8))
    }

    public struct Result: Equatable, Sendable {
        public var fields: FieldMap
        /// Fields still dirty (sorted).
        public var dirty: [String]
        /// Fields that took the remote value (sorted).
        public var changed: [String]
        /// `deleted.v == false`; nil if there's no `deleted` field.
        public var visible: Bool?
    }

    public static func merge(local: FieldMap?, localDirty: [String], remote: FieldMap) -> Result {
        var fields = local ?? [:]
        var dirty = Set(localDirty)
        var changed: [String] = []
        for (name, rv) in remote where remoteWins(fields[name], rv) {
            fields[name] = rv
            changed.append(name)
            dirty.remove(name)
        }
        let visible = fields["deleted"].map { $0.v == .bool(false) }
        return Result(fields: fields, dirty: dirty.sorted(), changed: changed.sorted(), visible: visible)
    }

    /// Highest `wall` (ms) of a record's clocks.
    public static func maxWall(_ fields: FieldMap) -> Int64 {
        fields.values.map { Hlc.wallOf($0.t) }.max() ?? 0
    }
}

/// Deterministic identifiers (AR §4.2; `ids.json` vectors).
public enum PankoIds {
    public static let namespace = "6f0b6c1e-7a52-4c1f-9a0d-3c2b8f1e5a10"

    /// Lowercase UUIDv5 (SHA-1, RFC 9562).
    public static func uuidv5(namespace: String, name: String) -> String {
        let hex = namespace.replacingOccurrences(of: "-", with: "")
        var bytes: [UInt8] = []
        var i = hex.startIndex
        while i < hex.endIndex {
            let j = hex.index(i, offsetBy: 2)
            bytes.append(UInt8(hex[i..<j], radix: 16) ?? 0)
            i = j
        }
        var hash = Array(Insecure.SHA1.hash(data: Data(bytes + Array(name.utf8))))
        hash[6] = (hash[6] & 0x0f) | 0x50
        hash[8] = (hash[8] & 0x3f) | 0x80
        let h = hash[0..<16].map { String(format: "%02x", $0) }.joined()
        let c = Array(h)
        return [String(c[0..<8]), String(c[8..<12]), String(c[12..<16]), String(c[16..<20]), String(c[20..<32])]
            .joined(separator: "-")
    }

    public static func feedItemStateId(_ itemId: String) -> String { uuidv5(namespace: namespace, name: itemId) }
    public static func feedItemId(sourceId: String, guid: String) -> String {
        uuidv5(namespace: namespace, name: "\(sourceId)\n\(guid)")
    }
}
