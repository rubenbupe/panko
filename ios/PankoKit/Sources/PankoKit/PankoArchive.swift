import Foundation
import Compression

/// `.panko` files (docs/PANKO-FORMAT.md), told apart by content, not by extension:
/// - library backup: ZIP with `manifest.json`, `panko.json` (the `panko.export` document) and `photos/<sha256>.<ext>`;
/// - single recipe export: the same archive with one recipe;
/// - single recipe document: a plain `panko.recipe` document (import only, no photos).
public enum PankoArchive {
    public static let fileExtension = "panko"
    public static let documentName = "panko.json"
    public static let manifestName = "manifest.json"
    public static let photosPrefix = "photos/"

    public struct Contents: Sendable {
        /// The JSON document (`panko.json` of an archive, or the whole file).
        public let document: Data
        /// Photos of the archive by lowercase SHA-256 hash (empty for plain documents).
        public let photos: [String: Data]
        public let isArchive: Bool
    }

    public enum Failure: Error, LocalizedError {
        /// Not a ZIP with `manifest.json` + `panko.json`, or a document of another format/version.
        case notPankoFile
        public var errorDescription: String? { String(localized: "No es un fichero de Panko.") }
    }

    /// Default file name: `panko-YYYY-MM-DD` (the extension comes from the content type).
    public static func defaultName(_ date: Date = Date()) -> String {
        let f = DateFormatter()
        f.locale = Locale(identifier: "en_US_POSIX")
        f.dateFormat = "yyyy-MM-dd"
        return "panko-\(f.string(from: date))"
    }

    /// Builds a library archive. `photos`: hash → bytes.
    public static func pack(document: Data, photos: [(hash: String, data: Data)], platform: String = "ios", date: Date = Date()) -> Data {
        let manifest: [String: Any] = [
            "format": "panko-archive", "version": 1, "app": "panko", "platform": platform,
            "createdAt": Int64((date.timeIntervalSince1970 * 1000).rounded()),
        ]
        var zip = ZipWriter(date: date)
        zip.add(manifestName, (try? JSONSerialization.data(withJSONObject: manifest, options: [.sortedKeys])) ?? Data(), compress: true)
        zip.add(documentName, document, compress: true)
        var seen = Set<String>()
        for photo in photos where seen.insert(photo.hash).inserted {
            zip.add("\(photosPrefix)\(photo.hash).\(photoExtension(photo.data))", photo.data, compress: false)
        }
        return zip.finish()
    }

    /// Reads a `.panko` file (archive or plain document). An archive needs a `panko-archive` manifest and the document.
    public static func unpack(_ data: Data) throws -> Contents {
        guard ZipReader.isZip(data) else { return Contents(document: data, photos: [:], isArchive: false) }
        let zip = try ZipReader(data: data)
        guard let manifestEntry = zip.entries.first(where: { $0.name == manifestName }),
              let manifest = (try? zip.extract(manifestEntry)).flatMap({ try? JSONSerialization.jsonObject(with: $0) as? [String: Any] }),
              manifest["format"] as? String == "panko-archive",
              let doc = zip.entries.first(where: { $0.name == documentName }) else { throw Failure.notPankoFile }
        var photos: [String: Data] = [:]
        for entry in zip.entries {
            guard let hash = photoHash(entry.name) else { continue }
            photos[hash] = try zip.extract(entry)
        }
        return Contents(document: try zip.extract(doc), photos: photos, isArchive: true)
    }

    /// Hash of a `photos/<hash>.<ext>` entry.
    public static func photoHash(_ name: String) -> String? {
        guard name.hasPrefix(photosPrefix) else { return nil }
        let base = name.dropFirst(photosPrefix.count).split(separator: ".").first.map { $0.lowercased() } ?? ""
        return base.range(of: "^[0-9a-f]{64}$", options: .regularExpression) != nil ? base : nil
    }

    public static func photoExtension(_ d: Data) -> String {
        let b = [UInt8](d.prefix(12))
        if b.count >= 3, b[0] == 0xFF, b[1] == 0xD8, b[2] == 0xFF { return "jpg" }
        if b.count >= 4, b[0] == 0x89, b[1] == 0x50, b[2] == 0x4E, b[3] == 0x47 { return "png" }
        if b.count >= 12, b[0...3] == [0x52, 0x49, 0x46, 0x46], b[8...11] == [0x57, 0x45, 0x42, 0x50] { return "webp" }
        if b.count >= 12, b[4...7] == [0x66, 0x74, 0x79, 0x70] { return "heic" }
        if b.count >= 3, b[0...2] == [0x47, 0x49, 0x46] { return "gif" }
        return "bin"
    }
}

/// Minimal ZIP writer (stored or raw DEFLATE, no Zip64, UTF-8 names). Everything is kept in memory.
public struct ZipWriter {
    private var body = Data()
    private var central = Data()
    private var count = 0
    private let dosTime: UInt16
    private let dosDate: UInt16

    public init(date: Date = Date()) {
        let c = Calendar(identifier: .gregorian).dateComponents([.year, .month, .day, .hour, .minute, .second], from: date)
        let hour: Int = c.hour ?? 0, minute: Int = c.minute ?? 0, second: Int = c.second ?? 0
        let year: Int = max(0, (c.year ?? 1980) - 1980), month: Int = c.month ?? 1, day: Int = c.day ?? 1
        let time: Int = (hour << 11) | (minute << 5) | (second / 2)
        let date: Int = (year << 9) | (month << 5) | day
        dosTime = UInt16(time)
        dosDate = UInt16(date)
    }

    public mutating func add(_ name: String, _ data: Data, compress: Bool) {
        let nameBytes = Data(name.utf8)
        let crc = ZipWriter.crc32(data)
        var stored = data
        var method: UInt16 = 0
        if compress, let deflated = ZipWriter.deflate(data), deflated.count < data.count {
            stored = deflated
            method = 8
        }
        let offset = UInt32(body.count)
        var local = Data()
        local.le32(0x0403_4B50); local.le16(20); local.le16(0x0800); local.le16(method)
        local.le16(dosTime); local.le16(dosDate); local.le32(crc)
        local.le32(UInt32(stored.count)); local.le32(UInt32(data.count))
        local.le16(UInt16(nameBytes.count)); local.le16(0)
        body.append(local); body.append(nameBytes); body.append(stored)

        central.le32(0x0201_4B50); central.le16(20); central.le16(20); central.le16(0x0800); central.le16(method)
        central.le16(dosTime); central.le16(dosDate); central.le32(crc)
        central.le32(UInt32(stored.count)); central.le32(UInt32(data.count))
        central.le16(UInt16(nameBytes.count)); central.le16(0); central.le16(0); central.le16(0); central.le16(0)
        central.le32(0); central.le32(offset)
        central.append(nameBytes)
        count += 1
    }

    public func finish() -> Data {
        var out = body
        out.append(central)
        out.le32(0x0605_4B50); out.le16(0); out.le16(0)
        out.le16(UInt16(count)); out.le16(UInt16(count))
        out.le32(UInt32(central.count)); out.le32(UInt32(body.count)); out.le16(0)
        return out
    }

    /// Raw DEFLATE (`COMPRESSION_ZLIB` writes RFC 1951 without a zlib header). nil if it doesn't fit/shrink.
    static func deflate(_ data: Data) -> Data? {
        guard !data.isEmpty else { return nil }
        let capacity = data.count + 1024
        var out = Data(count: capacity)
        let written = out.withUnsafeMutableBytes { dst in
            data.withUnsafeBytes { src in
                compression_encode_buffer(dst.bindMemory(to: UInt8.self).baseAddress!, capacity,
                                          src.bindMemory(to: UInt8.self).baseAddress!, data.count, nil, COMPRESSION_ZLIB)
            }
        }
        guard written > 0 else { return nil }
        out.count = written
        return out
    }

    private static let table: [UInt32] = (0..<256).map { n -> UInt32 in
        var c = UInt32(n)
        for _ in 0..<8 { c = c & 1 != 0 ? 0xEDB8_8320 ^ (c >> 1) : c >> 1 }
        return c
    }

    public static func crc32(_ data: Data) -> UInt32 {
        var c: UInt32 = 0xFFFF_FFFF
        data.withUnsafeBytes { buf in
            for b in buf { c = table[Int((c ^ UInt32(b)) & 0xFF)] ^ (c >> 8) }
        }
        return c ^ 0xFFFF_FFFF
    }
}

private extension Data {
    mutating func le16(_ v: UInt16) { append(UInt8(v & 0xFF)); append(UInt8(v >> 8)) }
    mutating func le32(_ v: UInt32) { le16(UInt16(v & 0xFFFF)); le16(UInt16(v >> 16)) }
}
