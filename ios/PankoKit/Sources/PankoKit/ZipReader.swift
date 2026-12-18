import Foundation
import Compression

/// Minimal .zip file reader (no dependencies): reads the central directory and extracts entries one at a time
/// (stored or DEFLATE, with Zip64). Meant for large exports: opens the file memory-mapped.
public struct ZipReader: Sendable {
    public struct Entry: Sendable {
        public let name: String
        let method: UInt16
        let compressedSize: Int
        let uncompressedSize: Int
        let localHeaderOffset: Int
        public var isDirectory: Bool { name.hasSuffix("/") }
    }

    public enum Failure: Error, LocalizedError {
        case notAZip, unsupported(String), corrupt
        public var errorDescription: String? {
            switch self {
            case .notAZip: String(localized: "El fichero no es un .zip válido.")
            case .unsupported(let what): String(localized: "El .zip usa algo no soportado: \(what).")
            case .corrupt: String(localized: "El .zip está dañado.")
            }
        }
    }

    let data: Data
    public let entries: [Entry]

    public init(url: URL) throws {
        try self.init(data: Data(contentsOf: url, options: .alwaysMapped))
    }

    public init(data: Data) throws {
        self.data = data
        self.entries = try Self.readDirectory(data)
    }

    public static func isZip(_ data: Data) -> Bool { data.count >= 4 && data.prefix(4).elementsEqual([0x50, 0x4B, 0x03, 0x04]) }

    public func extract(_ entry: Entry) throws -> Data {
        let base = data.startIndex
        let h = entry.localHeaderOffset
        guard h + 30 <= data.count, u32(data, h) == 0x0403_4B50 else { throw Failure.corrupt }
        let start = h + 30 + Int(u16(data, h + 26)) + Int(u16(data, h + 28))
        guard start + entry.compressedSize <= data.count else { throw Failure.corrupt }
        let raw = data[(base + start)..<(base + start + entry.compressedSize)]
        switch entry.method {
        case 0: return Data(raw)
        case 8: return try inflate(raw, size: entry.uncompressedSize)
        default: throw Failure.unsupported(String(localized: "compresión \(Int(entry.method))", comment: "método de compresión del .zip no soportado"))
        }
    }

    private func inflate(_ raw: Data, size: Int) throws -> Data {
        if size == 0 { return Data() }
        var out = Data(count: size)
        let written = out.withUnsafeMutableBytes { dst in
            raw.withUnsafeBytes { src in
                compression_decode_buffer(dst.bindMemory(to: UInt8.self).baseAddress!, size,
                                          src.bindMemory(to: UInt8.self).baseAddress!, raw.count, nil, COMPRESSION_ZLIB)
            }
        }
        guard written == size else { throw Failure.corrupt }
        return out
    }

    // MARK: - Central directory

    private static func readDirectory(_ data: Data) throws -> [Entry] {
        guard data.count >= 22 else { throw Failure.notAZip }
        // End of central directory: signature 0x06054b50 in the last 64 KB + 22 bytes.
        var eocd = -1
        var i = data.count - 22
        let lowest = max(0, data.count - 22 - 65_535)
        while i >= lowest {
            if u32(data, i) == 0x0605_4B50 { eocd = i; break }
            i -= 1
        }
        guard eocd >= 0 else { throw Failure.notAZip }
        var count = Int(u16(data, eocd + 10))
        var offset = Int(u32(data, eocd + 16))
        // Zip64: locator right before the EOCD.
        if eocd >= 20, u32(data, eocd - 20) == 0x0706_4B50 {
            let e64 = Int(u64(data, eocd - 20 + 8))
            guard e64 + 56 <= data.count, u32(data, e64) == 0x0606_4B50 else { throw Failure.corrupt }
            count = Int(u64(data, e64 + 32))
            offset = Int(u64(data, e64 + 48))
        }
        var entries: [Entry] = []
        entries.reserveCapacity(count)
        var p = offset
        for _ in 0..<count {
            guard p + 46 <= data.count, u32(data, p) == 0x0201_4B50 else { throw Failure.corrupt }
            let flags = u16(data, p + 8)
            if flags & 0x1 != 0 { throw Failure.unsupported("cifrado") }
            let method = u16(data, p + 10)
            var compressed = Int(u32(data, p + 20))
            var uncompressed = Int(u32(data, p + 24))
            let nameLength = Int(u16(data, p + 28)), extraLength = Int(u16(data, p + 30)), commentLength = Int(u16(data, p + 32))
            var local = Int(u32(data, p + 42))
            let nameStart = p + 46
            guard nameStart + nameLength + extraLength <= data.count else { throw Failure.corrupt }
            let base = data.startIndex
            let nameBytes = data[(base + nameStart)..<(base + nameStart + nameLength)]
            let name = String(decoding: nameBytes, as: UTF8.self)
            // Zip64 extra field (id 0x0001): only carries the values that are 0xFFFFFFFF in the header, in this order.
            var e = nameStart + nameLength
            let extraEnd = e + extraLength
            while e + 4 <= extraEnd {
                let id = u16(data, e), size = Int(u16(data, e + 2))
                if id == 0x0001 {
                    var q = e + 4
                    if uncompressed == 0xFFFF_FFFF { uncompressed = Int(u64(data, q)); q += 8 }
                    if compressed == 0xFFFF_FFFF { compressed = Int(u64(data, q)); q += 8 }
                    if local == 0xFFFF_FFFF { local = Int(u64(data, q)) }
                }
                e += 4 + size
            }
            entries.append(Entry(name: name, method: method, compressedSize: compressed, uncompressedSize: uncompressed,
                                 localHeaderOffset: local))
            p = extraEnd + commentLength
        }
        return entries
    }
}

private func byte(_ d: Data, _ i: Int) -> UInt64 { UInt64(d[d.startIndex + i]) }
private func u16(_ d: Data, _ i: Int) -> UInt16 { UInt16(byte(d, i) | byte(d, i + 1) << 8) }
private func u32(_ d: Data, _ i: Int) -> UInt32 { UInt32(byte(d, i) | byte(d, i + 1) << 8 | byte(d, i + 2) << 16 | byte(d, i + 3) << 24) }
private func u64(_ d: Data, _ i: Int) -> UInt64 { UInt64(u32(d, i)) | UInt64(u32(d, i + 4)) << 32 }

extension ZipReader.Entry {
    /// Uncompressed size declared in the central directory.
    public var size: Int { uncompressedSize }
}

/// gzip decompression (RFC 1952) using the system's DEFLATE (`Compression`), no dependencies.
public enum Gzip {
    public enum Failure: Error { case notGzip, corrupt, tooLarge }

    public static func isGzip(_ data: Data) -> Bool {
        data.count >= 2 && data[data.startIndex] == 0x1F && data[data.startIndex + 1] == 0x8B
    }

    /// Decompressed bytes of the first member; `limit` caps the output.
    public static func decompress(_ input: Data, limit: Int = ImportCommon.maxEntryBytes) throws -> Data {
        let data = Data(input)
        guard data.count >= 18, isGzip(data), data[2] == 8 else { throw Failure.notGzip }
        let flags = data[3]
        var p = 10
        if flags & 0x04 != 0 {
            guard p + 2 <= data.count else { throw Failure.corrupt }
            p += 2 + (Int(data[p]) | (Int(data[p + 1]) << 8))
        }
        for bit in [UInt8(0x08), 0x10] where flags & bit != 0 {
            while p < data.count && data[p] != 0 { p += 1 }
            p += 1
        }
        if flags & 0x02 != 0 { p += 2 }
        guard p < data.count else { throw Failure.corrupt }
        return try inflateRaw(data[p...], limit: limit)
    }

    /// Headerless DEFLATE (what `COMPRESSION_ZLIB` expects), streaming.
    static func inflateRaw(_ raw: Data, limit: Int) throws -> Data {
        let src = Data(raw)
        let stream = UnsafeMutablePointer<compression_stream>.allocate(capacity: 1)
        defer { stream.deallocate() }
        guard compression_stream_init(stream, COMPRESSION_STREAM_DECODE, COMPRESSION_ZLIB) == COMPRESSION_STATUS_OK else {
            throw Failure.corrupt
        }
        defer { compression_stream_destroy(stream) }
        let chunk = 64 * 1024
        let buffer = UnsafeMutablePointer<UInt8>.allocate(capacity: chunk)
        defer { buffer.deallocate() }
        var out = Data()
        return try src.withUnsafeBytes { (srcBuf: UnsafeRawBufferPointer) -> Data in
            stream.pointee.src_ptr = srcBuf.bindMemory(to: UInt8.self).baseAddress!
            stream.pointee.src_size = src.count
            while true {
                stream.pointee.dst_ptr = buffer
                stream.pointee.dst_size = chunk
                let status = compression_stream_process(stream, Int32(COMPRESSION_STREAM_FINALIZE.rawValue))
                out.append(buffer, count: chunk - stream.pointee.dst_size)
                if out.count > limit { throw Failure.tooLarge }
                switch status {
                case COMPRESSION_STATUS_OK:
                    if stream.pointee.src_size == 0 && stream.pointee.dst_size == chunk { throw Failure.corrupt }
                case COMPRESSION_STATUS_END: return out
                default: throw Failure.corrupt
                }
            }
        }
    }
}
