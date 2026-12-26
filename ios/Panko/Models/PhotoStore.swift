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

extension Notification.Name {
    /// Posted on the main thread when sync stores photos that were missing (covers or extra photos), so views that
    /// found no bytes try again.
    static let pankoPhotosChanged = Notification.Name("PankoPhotosChanged")
}

/// Decoded, downscaled thumbnails (so 1600 px JPEGs aren't decoded on every render).
final class ImageCache: @unchecked Sendable {
    static let shared = ImageCache()
    private let cache = NSCache<NSString, UIImage>()

    init() { cache.countLimit = 300 }

    private static func cacheKey(_ key: String, _ maxPixel: CGFloat) -> NSString { "\(key)@\(Int(maxPixel))" as NSString }

    /// Synchronous: decodes on the calling thread on a miss. Views use `cached` + `load` instead.
    func image(key: String, maxPixel: CGFloat, data: () -> Data?) -> UIImage? {
        if let cached = cached(key: key, maxPixel: maxPixel) { return cached }
        guard let bytes = data(), let image = Self.downsample(bytes, maxPixel: maxPixel) else { return nil }
        cache.setObject(image, forKey: Self.cacheKey(key, maxPixel))
        return image
    }

    func cached(key: String, maxPixel: CGFloat) -> UIImage? { cache.object(forKey: Self.cacheKey(key, maxPixel)) }

    /// Caches an image made elsewhere (e.g. a cutout card's blurred aura).
    func put(_ image: UIImage, key: String, maxPixel: CGFloat) { cache.setObject(image, forKey: Self.cacheKey(key, maxPixel)) }

    /// Decodes and downsamples off the main thread (opening the app with a screen full of photos used to decode
    /// them all on the main thread at once), then caches.
    func load(key: String, maxPixel: CGFloat, data: Data) async -> UIImage? {
        if let cached = cached(key: key, maxPixel: maxPixel) { return cached }
        let image = await Task.detached(priority: .userInitiated) { Self.downsample(data, maxPixel: maxPixel) }.value
        if let image { cache.setObject(image, forKey: Self.cacheKey(key, maxPixel)) }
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
        // In the display's native format here, off the main thread: otherwise drawing it the first time converts it
        // on the main thread.
        let image = UIImage(cgImage: cg)
        return image.preparingForDisplay() ?? image
    }
}
