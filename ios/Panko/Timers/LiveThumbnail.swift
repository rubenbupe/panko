import Foundation
import UIKit
import ImageIO

/// Tiny thumbnails (48 px square JPEG, ≈1 KB) for Live Activities and AlarmKit metadata,
/// which have a 4 KB limit. Without an App Group, the image has to travel inside the payload itself.
@MainActor
enum LiveThumbnail {
    private static var cache: [String: Data] = [:]

    static func make(_ data: Data?, key: String?, maxBytes: Int = 1100) -> Data? {
        guard let data else { return nil }
        let cacheKey = key ?? String(data.count)
        if let cached = cache[cacheKey] { return cached }
        guard let source = CGImageSourceCreateWithData(data as CFData, nil) else { return nil }
        let options = [
            kCGImageSourceCreateThumbnailFromImageAlways: true,
            kCGImageSourceThumbnailMaxPixelSize: 160,
            kCGImageSourceCreateThumbnailWithTransform: true,
        ] as CFDictionary
        guard let cg = CGImageSourceCreateThumbnailAtIndex(source, 0, options) else { return nil }
        let image = UIImage(cgImage: cg)
        let side: CGFloat = 48
        let format = UIGraphicsImageRendererFormat()
        format.scale = 1
        format.opaque = true
        let square = UIGraphicsImageRenderer(size: CGSize(width: side, height: side), format: format).image { _ in
            let scale = max(side / image.size.width, side / image.size.height)
            let size = CGSize(width: image.size.width * scale, height: image.size.height * scale)
            image.draw(in: CGRect(x: (side - size.width) / 2, y: (side - size.height) / 2, width: size.width, height: size.height))
        }
        for quality in [0.6, 0.45, 0.3, 0.2] {
            if let jpeg = square.jpegData(compressionQuality: quality), jpeg.count <= maxBytes {
                cache[cacheKey] = jpeg
                return jpeg
            }
        }
        return nil
    }
}
