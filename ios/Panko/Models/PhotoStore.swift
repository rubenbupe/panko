import Foundation
import UIKit
import ImageIO

/// Additional recipe photos: JPEG files in Application Support/Photos/<sha256>.jpg.
/// They're content addressed by hash, so they're shared between recipes and never modified.
enum PhotoStore {
    static let directory: URL = {
        let base = FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask)[0]
        let dir = base.appendingPathComponent("Photos", isDirectory: true)
        try? FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
        return dir
    }()

    static func url(_ hash: String) -> URL { directory.appendingPathComponent("\(hash).jpg") }

    static func has(_ hash: String) -> Bool { FileManager.default.fileExists(atPath: url(hash).path) }

    static func data(_ hash: String) -> Data? { try? Data(contentsOf: url(hash)) }

    /// Stores the bytes and returns their hash.
    @discardableResult
    static func save(_ data: Data) -> String {
        let hash = Hashing.sha256(data)
        save(data, hash: hash)
        return hash
    }

    static func save(_ data: Data, hash: String) {
        let target = url(hash)
        guard !FileManager.default.fileExists(atPath: target.path) else { return }
        try? data.write(to: target, options: .atomic)
    }
}

/// Decoded, downscaled thumbnails (so 1600 px JPEGs aren't decoded on every render).
final class ImageCache: @unchecked Sendable {
    static let shared = ImageCache()
    private let cache = NSCache<NSString, UIImage>()

    init() { cache.countLimit = 300 }

    func image(key: String, maxPixel: CGFloat, data: () -> Data?) -> UIImage? {
        let cacheKey = "\(key)@\(Int(maxPixel))" as NSString
        if let cached = cache.object(forKey: cacheKey) { return cached }
        guard let bytes = data(), let image = Self.downsample(bytes, maxPixel: maxPixel) else { return nil }
        cache.setObject(image, forKey: cacheKey)
        return image
    }

    static func downsample(_ data: Data, maxPixel: CGFloat) -> UIImage? {
        let options = [kCGImageSourceShouldCache: false] as CFDictionary
        guard let source = CGImageSourceCreateWithData(data as CFData, options) else { return nil }
        let thumbOptions = [
            kCGImageSourceCreateThumbnailFromImageAlways: true,
            kCGImageSourceShouldCacheImmediately: true,
            kCGImageSourceCreateThumbnailWithTransform: true,
            kCGImageSourceThumbnailMaxPixelSize: maxPixel,
        ] as CFDictionary
        guard let cg = CGImageSourceCreateThumbnailAtIndex(source, 0, thumbOptions) else { return nil }
        return UIImage(cgImage: cg)
    }
}
