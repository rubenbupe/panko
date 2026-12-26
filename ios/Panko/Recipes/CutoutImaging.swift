import Foundation
import UIKit
import Vision
import CoreImage
import ImageIO
import UniformTypeIdentifiers
import PankoKit

/// Pixels of cutout cards (docs/ARCHITECTURE.md §4.6): Vision's subject mask for device cutouts and for AI images
/// (dish on flat light grey; the shared flood fill when Vision has no answer), the shared border rule on both, and the
/// shared edge cleanup.
/// Everything here runs off the main thread.
enum CutoutImaging {
    enum DeviceResult { case ready(png: Data, tint: String), rejected(Cutout.Verdict), unavailable, failed }

    /// RGBA8 straight pixels of an image (opaque source: premultiplied == straight), longest side ≤ `maxSide`.
    struct Pixels {
        var rgba: [UInt8]
        let w: Int, h: Int
    }

    static func pixels(_ data: Data, maxSide: Int) -> Pixels? {
        let opts = [kCGImageSourceShouldCache: false] as CFDictionary
        guard let src = CGImageSourceCreateWithData(data as CFData, opts) else { return nil }
        let thumb = [kCGImageSourceCreateThumbnailFromImageAlways: true, kCGImageSourceCreateThumbnailWithTransform: true,
                     kCGImageSourceThumbnailMaxPixelSize: maxSide] as CFDictionary
        guard let cg = CGImageSourceCreateThumbnailAtIndex(src, 0, thumb) else { return nil }
        return pixels(cg)
    }

    static func pixels(_ cg: CGImage) -> Pixels? {
        let w = cg.width, h = cg.height
        var buf = [UInt8](repeating: 0, count: w * h * 4)
        let ok = buf.withUnsafeMutableBytes { raw -> Bool in
            guard let ctx = CGContext(data: raw.baseAddress, width: w, height: h, bitsPerComponent: 8, bytesPerRow: w * 4,
                                      space: CGColorSpace(name: CGColorSpace.sRGB)!,
                                      bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue) else { return false }
            ctx.setFillColor(UIColor.white.cgColor)
            ctx.fill(CGRect(x: 0, y: 0, width: w, height: h))
            ctx.draw(cg, in: CGRect(x: 0, y: 0, width: w, height: h))
            return true
        }
        return ok ? Pixels(rgba: buf, w: w, h: h) : nil
    }

    /// Vision's foreground mask of `cg` at its size (one byte per pixel); nil = no subject; throws when Vision can't
    /// run here (older devices, some simulators).
    static func subjectMask(_ cg: CGImage) throws -> [UInt8]? {
        let request = VNGenerateForegroundInstanceMaskRequest()
        let handler = VNImageRequestHandler(cgImage: cg, options: [:])
        try handler.perform([request])
        guard let obs = request.results?.first, !obs.allInstances.isEmpty else { return nil }
        let buffer = try obs.generateScaledMaskForImage(forInstances: obs.allInstances, from: handler)
        CVPixelBufferLockBaseAddress(buffer, .readOnly)
        defer { CVPixelBufferUnlockBaseAddress(buffer, .readOnly) }
        let w = CVPixelBufferGetWidth(buffer), h = CVPixelBufferGetHeight(buffer)
        guard w == cg.width, h == cg.height, let base = CVPixelBufferGetBaseAddress(buffer) else { return nil }
        let row = CVPixelBufferGetBytesPerRow(buffer)
        var out = [UInt8](repeating: 0, count: w * h)
        for y in 0..<h {
            let p = base.advanced(by: y * row).assumingMemoryBound(to: Float32.self)
            for x in 0..<w { out[y * w + x] = UInt8(max(0, min(255, (p[x] * 255).rounded()))) }
        }
        return out
    }

    /// On-device cutout of a cover photo: Vision's mask, then the shared border rule.
    static func deviceCutout(_ data: Data) -> DeviceResult {
        guard let px = pixels(data, maxSide: 1024), let cg = image(px, premultiply: false) else { return .failed }
        let mask: [UInt8]?
        do { mask = try subjectMask(cg) } catch { return .unavailable }
        guard let mask else { return .rejected(.noSubject) }
        if let verdict = Cutout.judgeMask(mask, w: px.w, h: px.h) { return .rejected(verdict) }
        var rgba = px.rgba
        for i in 0..<(px.w * px.h) { rgba[i * 4 + 3] = mask[i] }
        Cutout.cleanEdges(&rgba, w: px.w, h: px.h)
        guard let out = finish(Pixels(rgba: rgba, w: px.w, h: px.h)) else { return .rejected(.noSubject) }
        return .ready(png: out.png, tint: out.tint)
    }

    /// AI image (dish on flat light grey) → transparent PNG and tint. Vision first; the flood fill when it can't run.
    /// nil (a failed cutout: the card keeps the photo) only when no dish is left: an AI image is kept even when the
    /// dish touches the frame (it was paid for).
    static func finishAI(_ data: Data) -> (png: Data, tint: String)? {
        guard let px = pixels(data, maxSide: 1024) else { return nil }
        var rgba = px.rgba
        if let cg = image(px, premultiply: false), let mask = try? subjectMask(cg) {
            for i in 0..<(px.w * px.h) { rgba[i * 4 + 3] = mask[i] }
        } else if Cutout.floodFill(&rgba, w: px.w, h: px.h) < Cutout.minCoverage {
            return nil
        }
        if Cutout.judgeMask(Cutout.alpha(rgba, w: px.w, h: px.h), w: px.w, h: px.h) == .noSubject { return nil }
        Cutout.cleanEdges(&rgba, w: px.w, h: px.h)
        return finish(Pixels(rgba: rgba, w: px.w, h: px.h))
    }

    /// Crops straight RGBA to the dish (≤ `Cutout.maxSide`), returns its PNG and tint.
    static func finish(_ px: Pixels) -> (png: Data, tint: String)? {
        guard let b = Cutout.alphaBounds(px.rgba, w: px.w, h: px.h) else { return nil }
        var crop = [UInt8](repeating: 0, count: b.w * b.h * 4)
        for y in 0..<b.h {
            let from = ((b.y + y) * px.w + b.x) * 4
            crop.replaceSubrange((y * b.w * 4)..<((y + 1) * b.w * 4), with: px.rgba[from..<(from + b.w * 4)])
        }
        guard let tint = Cutout.tint(crop, w: b.w, h: b.h),
              let cg = image(Pixels(rgba: crop, w: b.w, h: b.h), premultiply: true) else { return nil }
        let k = min(1, Double(Cutout.maxSide) / Double(max(b.w, b.h)))
        let ow = max(1, Int((Double(b.w) * k).rounded())), oh = max(1, Int((Double(b.h) * k).rounded()))
        let scaled: CGImage
        if k < 1 {
            guard let ctx = CGContext(data: nil, width: ow, height: oh, bitsPerComponent: 8, bytesPerRow: 0,
                                      space: CGColorSpace(name: CGColorSpace.sRGB)!,
                                      bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue) else { return nil }
            ctx.interpolationQuality = .high
            ctx.draw(cg, in: CGRect(x: 0, y: 0, width: ow, height: oh))
            guard let s = ctx.makeImage() else { return nil }
            scaled = s
        } else {
            scaled = cg
        }
        let out = NSMutableData()
        guard let dest = CGImageDestinationCreateWithData(out, UTType.png.identifier as CFString, 1, nil) else { return nil }
        CGImageDestinationAddImage(dest, scaled, nil)
        guard CGImageDestinationFinalize(dest) else { return nil }
        return (out as Data, tint)
    }

    /// CGImage of straight RGBA (premultiplied on the way when it has transparency).
    static func image(_ px: Pixels, premultiply: Bool) -> CGImage? {
        var buf = px.rgba
        if premultiply {
            for i in 0..<(px.w * px.h) {
                let a = Int(buf[i * 4 + 3])
                if a == 255 { continue }
                for c in 0..<3 { buf[i * 4 + c] = UInt8((Int(buf[i * 4 + c]) * a + 127) / 255) }
            }
        }
        guard let provider = CGDataProvider(data: Data(buf) as CFData) else { return nil }
        return CGImage(width: px.w, height: px.h, bitsPerComponent: 8, bitsPerPixel: 32, bytesPerRow: px.w * 4,
                       space: CGColorSpace(name: CGColorSpace.sRGB)!,
                       bitmapInfo: CGBitmapInfo(rawValue: (premultiply ? CGImageAlphaInfo.premultipliedLast : .noneSkipLast).rawValue),
                       provider: provider, decode: nil, shouldInterpolate: true, intent: .defaultIntent)
    }
}
