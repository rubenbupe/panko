import Foundation

/// Cutout cards (docs/ARCHITECTURE.md §4.6): which cutout a recipe card shows, how the `cutouts` list of a recipe is
/// updated and pruned, the border rule that rejects device cutouts of dishes cut off by the frame, the tint of a
/// cutout, and the flood fill that makes an AI image (dish on flat light grey) transparent.
///
/// Same rules as `core/src/domain/cutout.ts` and Kotlin `com.panko.core.Cutout`; vectors in `shared/vectors/cutouts.json`.
public enum Cutout {
    public static let keepPrevious = 2
    public static let maxEntries = 12
    /// Longest side of a stored cutout PNG.
    public static let maxSide = 768
    /// A device cutout is rejected below this share of opaque pixels (no subject).
    public static let minCoverage = 0.02
    /// …or when the mask runs along one image side for at least this share of it (the dish is cut off by the frame).
    public static let maxBorderRun = 0.15
    public static let floodTolerance = 18
    public static let floodFeather = 24
    /// Card background ("aura", see `auraMatrix` and the TS `AURA_*` constants): overscan on each side, blur
    /// (standard deviation as a share of the aura's side), saturation and brightness; share of the tint in the base.
    public static let auraOverscan = 0.3
    public static let auraBlur = 0.08
    public static let auraSaturation = 1.5
    public static let auraBrightness = 0.85
    public static let auraBaseShare = 0.6
    /// `cleanEdges`: alpha below which a pixel is edge, and how many pixels deep the dish colour is pulled in.
    public static let edgeSolid = 250
    public static let edgeBleed = 3

    public enum Method: String, CaseIterable, Sendable { case device, deviceAI = "device+ai", ai }
    public enum CardPhotos: String, CaseIterable, Sendable { case full, cutout }

    public struct Entry: Equatable, Sendable {
        public var source: String
        public var method: String // "device" | "ai"
        public var status: String // ready, rejected, pending, raw, failed, discarded
        public var hash: String?
        public var raw: String?
        public var tint: String?
        public var at: Int64

        public init(source: String, method: String, status: String, hash: String? = nil, raw: String? = nil, tint: String? = nil, at: Int64) {
            self.source = source; self.method = method; self.status = status
            self.hash = hash; self.raw = raw; self.tint = tint; self.at = at
        }

        public init?(_ v: JSONValue) {
            guard let source = v["source"]?.string, let method = v["method"]?.string, let status = v["status"]?.string else { return nil }
            self.init(source: source, method: method, status: status, hash: v["hash"]?.string, raw: v["raw"]?.string,
                      tint: v["tint"]?.string, at: Int64(v["at"]?.number ?? 0))
        }

        public var json: JSONValue {
            ["source": .string(source), "method": .string(method), "status": .string(status), "hash": .from(hash),
             "raw": .from(raw), "tint": .from(tint), "at": .number(Double(at))]
        }
    }

    /// What a card shows for the recipe's cover.
    public enum State: Equatable, Sendable {
        /// No cover, or no usable cutout: the normal photo card.
        case none
        /// The user discarded the cutout of this cover: photo card, never regenerated automatically.
        case off
        /// AI requested or waiting to be finished: photo card with a sparkle badge.
        case pending
        case ready(Entry)
    }

    public static func entries(_ v: JSONValue?) -> [Entry] { (v?.array ?? []).compactMap(Entry.init) }
    public static func json(_ list: [Entry]) -> JSONValue { .array(list.map(\.json)) }

    public static func cutouts(_ list: [Entry], source: String?) -> [Entry] {
        guard let source else { return [] }
        return list.filter { $0.source == source }
    }

    /// The newest ready entry for the cover wins, whatever its method.
    public static func state(_ list: [Entry], cover: String?) -> State {
        let mine = cutouts(list, source: cover)
        if mine.isEmpty { return .none }
        if mine.contains(where: { $0.status == "discarded" }) { return .off }
        if let ready = mine.filter({ $0.status == "ready" && $0.hash != nil }).max(by: { $0.at < $1.at }) { return .ready(ready) }
        if mine.contains(where: { $0.status == "pending" || $0.status == "raw" }) { return .pending }
        return .none
    }

    /// The cover still needs an on-device cutout (device and device+ai modes).
    public static func needsDevice(_ list: [Entry], cover: String?, method: Method) -> Bool {
        if method == .ai || cover == nil { return false }
        return !cutouts(list, source: cover).contains { $0.method == "device" || $0.status == "discarded" || $0.status == "ready" }
    }

    /// The cover should go to the AI. `batch` = counting covers for a batch: the one offered when switching to an AI
    /// method, or (device+ai on a client that can cut out, `deviceAvailable: true`) the one offered once the on-device
    /// pass is done, which holds only the covers the device rejected or failed (never one it hasn't tried). Otherwise the automatic one-by-one request, which in device+ai waits for the device verdict unless this client
    /// has no on-device segmentation. With `methodAt` (when the account chose its method) the automatic request only
    /// covers a cover set after it (`coverAt`, the wall time of the `images` field's clock).
    public static func needsAI(_ list: [Entry], cover: String?, method: Method, batch: Bool = false,
                               deviceAvailable: Bool? = nil, coverAt: Int64? = nil, methodAt: Int64? = nil) -> Bool {
        if method == .device || cover == nil { return false }
        if !batch, let methodAt, (coverAt ?? 0) <= methodAt { return false }
        let mine = cutouts(list, source: cover)
        // a cover that already has a cutout (device or AI) is never sent again, nor one turned off
        if mine.contains(where: { $0.status == "ready" || $0.status == "discarded" }) { return false }
        // one AI attempt per cover, except a failed one, which a batch (confirmed by the user) tries again
        if let ai = mine.first(where: { $0.method == "ai" }) { return batch && ai.status == "failed" }
        if method == .ai { return true }
        let device = mine.first(where: { $0.method == "device" })
        if batch {
            guard deviceAvailable == true else { return true }
            return device.map { $0.status == "rejected" || $0.status == "failed" } ?? false
        }
        if let device { return device.status == "rejected" || device.status == "failed" }
        return deviceAvailable == false
    }

    /// Splits a batch by the month's AI images left (`remaining`, nil = no limit): the ones that go now, the rest keep
    /// their photo and can be sent later. Order: most recently viewed on this device first, then most recently changed,
    /// then by recipe id, so the recipes the user looks at get their cutout first and every client picks the same ones.
    public static func splitBatch<T: CutoutBatchCandidate>(_ items: [T], remaining: Int?) -> (send: [T], later: [T]) {
        let sorted = items.sorted { a, b in
            if a.viewedAt != b.viewedAt { return a.viewedAt > b.viewedAt }
            if a.updatedAt != b.updatedAt { return a.updatedAt > b.updatedAt }
            return a.recipeId < b.recipeId
        }
        let n = remaining.map { max(0, min($0, sorted.count)) } ?? sorted.count
        return (Array(sorted.prefix(n)), Array(sorted.dropFirst(n)))
    }

    /// Entries waiting for a client to make the AI image transparent.
    public static func rawEntries(_ list: [Entry]) -> [Entry] { list.filter { $0.status == "raw" && $0.raw != nil } }

    /// Writes `entry` (replacing the entry with the same source and method; a non-discarded entry also clears a
    /// `discarded` mark of its source) and prunes.
    public static func put(_ list: [Entry], _ entry: Entry, cover: String?) -> [Entry] {
        var out = list.filter { !($0.source == entry.source && ($0.method == entry.method || $0.status == "discarded" || entry.status == "discarded")) }
        out.append(entry)
        return prune(out, cover: cover)
    }

    /// Turns the cutout of `source` off: its entries are replaced by one `discarded` mark.
    public static func discard(_ list: [Entry], source: String, cover: String?, now: Int64) -> [Entry] {
        put(list, Entry(source: source, method: "device", status: "discarded", at: now), cover: cover)
    }

    /// Entries of the cover plus those of the `keepPrevious` most recently written other sources, at most `maxEntries`.
    public static func prune(_ list: [Entry], cover: String?) -> [Entry] {
        var latest: [String: Int64] = [:]
        for c in list where c.source != cover { latest[c.source] = max(latest[c.source] ?? 0, c.at) }
        // Stable order for ties: first seen first (as the TS sort, which is stable over insertion order).
        var order: [String] = []
        for c in list where c.source != cover && !order.contains(c.source) { order.append(c.source) }
        let ranked = order.enumerated().sorted { a, b in
            let ta = latest[a.element]!, tb = latest[b.element]!
            return ta != tb ? ta > tb : a.offset < b.offset
        }.map(\.element)
        var keep = Set(ranked.prefix(keepPrevious))
        if let cover { keep.insert(cover) }
        let kept = list.enumerated().filter { keep.contains($0.element.source) }
        let sorted = kept.sorted { a, b in
            let ca = a.element.source == cover ? 0 : 1, cb = b.element.source == cover ? 0 : 1
            if ca != cb { return ca < cb }
            if a.element.at != b.element.at { return a.element.at > b.element.at }
            return a.offset < b.offset
        }.map(\.element)
        return Array(sorted.prefix(maxEntries))
    }

    /// Blob hashes a `cutouts` value references (cutout PNGs and unfinished AI images).
    public static func blobs(_ v: JSONValue?) -> [String] {
        var out: [String] = []
        for c in v?.array ?? [] {
            if let h = c["hash"]?.string { out.append(h) }
            if let r = c["raw"]?.string { out.append(r) }
        }
        return out
    }

    // MARK: Pixels

    public enum Verdict: String, Sendable { case noSubject = "no_subject", cutOff = "cut_off" }

    /// Border rule for device cutouts. `alpha` is the full-frame mask (one byte per pixel, row major, ≥ 128 = subject).
    /// Returns nil when accepted. A side pixel counts when any pixel within `band` (1 % of the short side, at least 1)
    /// of that side is subject.
    public static func judgeMask(_ alpha: [UInt8], w: Int, h: Int) -> Verdict? {
        var opaque = 0
        for a in alpha.prefix(w * h) where a >= 128 { opaque += 1 }
        if Double(opaque) / Double(w * h) < minCoverage { return .noSubject }
        let band = max(1, Int((Double(min(w, h)) * 0.01).rounded()))
        func run(_ n: Int, _ hit: (Int) -> Bool) -> Double {
            var best = 0, cur = 0
            for i in 0..<n {
                cur = hit(i) ? cur + 1 : 0
                best = max(best, cur)
            }
            return Double(best) / Double(n)
        }
        func col(_ x: Int, _ y0: Int, _ dir: Int) -> Bool {
            for d in 0..<band where alpha[(y0 + d * dir) * w + x] >= 128 { return true }
            return false
        }
        func row(_ y: Int, _ x0: Int, _ dir: Int) -> Bool {
            for d in 0..<band where alpha[y * w + x0 + d * dir] >= 128 { return true }
            return false
        }
        let worst = max(run(w) { col($0, 0, 1) }, run(w) { col($0, h - 1, -1) },
                        run(h) { row($0, 0, 1) }, run(h) { row($0, w - 1, -1) })
        return worst >= maxBorderRun ? .cutOff : nil
    }

    /// Average colour of the pixels with alpha ≥ 200 of an RGBA buffer (not premultiplied), `#rrggbb`.
    public static func tint(_ rgba: [UInt8], w: Int, h: Int) -> String? {
        var r = 0, g = 0, b = 0, n = 0
        for i in 0..<(w * h) where rgba[i * 4 + 3] >= 200 {
            r += Int(rgba[i * 4]); g += Int(rgba[i * 4 + 1]); b += Int(rgba[i * 4 + 2]); n += 1
        }
        guard n > 0 else { return nil }
        func hex(_ v: Int) -> String { String(format: "%02x", Int((Double(v) / Double(n)).rounded())) }
        return "#\(hex(r))\(hex(g))\(hex(b))"
    }

    /// Mixes `share` of colour `a` into `b` (both `#rrggbb`), in sRGB.
    public static func mix(_ a: String, _ b: String, share: Double) -> String {
        func p(_ s: String, _ i: Int) -> Double {
            let start = s.index(s.startIndex, offsetBy: 1 + i * 2)
            return Double(Int(s[start..<s.index(start, offsetBy: 2)], radix: 16) ?? 0)
        }
        return "#" + (0..<3).map { String(format: "%02x", Int((p(a, $0) * share + p(b, $0) * (1 - share)).rounded())) }.joined()
    }

    /// The aura's base colour (`#rrggbb`): the cutout's tint, darkened.
    public static func auraBase(_ tint: String) -> String { mix(tint, "#000000", share: auraBaseShare) }

    /// Colour matrix of the aura, 4 × 5 row-major (rows R, G, B, A; columns r, g, b, a, offset on a 0–1 scale): CSS
    /// `saturate(auraSaturation) brightness(auraBrightness)`.
    public static func auraMatrix() -> [Double] {
        let s = auraSaturation, k = auraBrightness
        let rows: [[Double]] = [
            [0.213 + 0.787 * s, 0.715 - 0.715 * s, 0.072 - 0.072 * s],
            [0.213 - 0.213 * s, 0.715 + 0.285 * s, 0.072 - 0.072 * s],
            [0.213 - 0.213 * s, 0.715 - 0.715 * s, 0.072 + 0.928 * s],
        ]
        return rows.flatMap { $0.map { $0 * k } + [0, 0] } + [0, 0, 0, 1, 0]
    }

    /// Cleans the edge of a cutout in place (straight RGBA): thins the outer ring, then replaces the colour of the
    /// semi-transparent pixels by the dish's. See the TS version (`cleanEdges`).
    public static func cleanEdges(_ rgba: inout [UInt8], w: Int, h: Int) {
        let n = w * h
        var a0 = [Int](repeating: 0, count: n)
        for i in 0..<n { a0[i] = Int(rgba[i * 4 + 3]) }
        func at(_ x: Int, _ y: Int) -> Int { x < 0 || y < 0 || x >= w || y >= h ? 0 : a0[y * w + x] }
        for y in 0..<h {
            for x in 0..<w {
                let lo = min(at(x - 1, y), at(x + 1, y), at(x, y - 1), at(x, y + 1))
                rgba[(y * w + x) * 4 + 3] = UInt8(min(a0[y * w + x], lo + 96))
            }
        }
        var solid = [Bool](repeating: false, count: n)
        for i in 0..<n { solid[i] = Int(rgba[i * 4 + 3]) >= edgeSolid }
        for _ in 0..<edgeBleed {
            var filled: [(Int, UInt8, UInt8, UInt8)] = []
            for y in 0..<h {
                for x in 0..<w {
                    let i = y * w + x
                    if solid[i] || rgba[i * 4 + 3] == 0 { continue }
                    var r = 0, g = 0, b = 0, k = 0
                    for dy in -1...1 {
                        for dx in -1...1 {
                            let nx = x + dx, ny = y + dy
                            if (dx != 0 || dy != 0), nx >= 0, ny >= 0, nx < w, ny < h, solid[ny * w + nx] {
                                let j = (ny * w + nx) * 4
                                r += Int(rgba[j]); g += Int(rgba[j + 1]); b += Int(rgba[j + 2]); k += 1
                            }
                        }
                    }
                    if k > 0 {
                        func avg(_ v: Int) -> UInt8 { UInt8((Double(v) / Double(k)).rounded()) }
                        filled.append((i, avg(r), avg(g), avg(b)))
                    }
                }
            }
            for (i, r, g, b) in filled {
                rgba[i * 4] = r; rgba[i * 4 + 1] = g; rgba[i * 4 + 2] = b
                solid[i] = true
            }
        }
    }

    /// The alpha channel of straight RGBA (for `judgeMask` on a finished AI image).
    public static func alpha(_ rgba: [UInt8], w: Int, h: Int) -> [UInt8] {
        (0..<(w * h)).map { rgba[$0 * 4 + 3] }
    }

    /// Makes the flat background of an AI image transparent, in place (RGBA, not premultiplied): see the TS version.
    /// Returns the share of opaque pixels.
    @discardableResult
    public static func floodFill(_ rgba: inout [UInt8], w: Int, h: Int) -> Double {
        let n = w * h
        var border: [Int] = []
        for x in 0..<w { border.append(x); border.append((h - 1) * w + x) }
        if h > 2 { for y in 1..<(h - 1) { border.append(y * w); border.append(y * w + w - 1) } }
        func median(_ c: Int) -> Int {
            let v = border.map { Int(rgba[$0 * 4 + c]) }.sorted()
            return v[v.count >> 1]
        }
        let bg = [median(0), median(1), median(2)]
        func diff(_ i: Int) -> Int {
            max(abs(Int(rgba[i * 4]) - bg[0]), abs(Int(rgba[i * 4 + 1]) - bg[1]), abs(Int(rgba[i * 4 + 2]) - bg[2]))
        }
        var isBg = [Bool](repeating: false, count: n)
        var stack: [Int] = []
        for i in border where !isBg[i] && diff(i) <= floodTolerance { isBg[i] = true; stack.append(i) }
        while let i = stack.popLast() {
            let x = i % w, y = i / w
            for j in [x > 0 ? i - 1 : -1, x < w - 1 ? i + 1 : -1, y > 0 ? i - w : -1, y < h - 1 ? i + w : -1]
            where j >= 0 && !isBg[j] && diff(j) <= floodTolerance {
                isBg[j] = true
                stack.append(j)
            }
        }
        var alpha = [UInt8](repeating: 0, count: n)
        for i in 0..<n where !isBg[i] {
            let x = i % w, y = i / w
            let edge = (x > 0 && isBg[i - 1]) || (x < w - 1 && isBg[i + 1]) || (y > 0 && isBg[i - w]) || (y < h - 1 && isBg[i + w])
            if edge {
                let v = (Double(diff(i) - floodTolerance) / Double(floodFeather) * 255).rounded()
                alpha[i] = UInt8(max(0, min(255, v)))
            } else {
                alpha[i] = 255
            }
        }
        var opaque = 0
        for i in 0..<n {
            let x = i % w, y = i / w
            var a = alpha[i]
            if x > 0, y > 0, x < w - 1, y < h - 1 {
                var s = 0
                var mixed = false
                for dy in -1...1 {
                    for dx in -1...1 {
                        let v = alpha[i + dy * w + dx]
                        s += Int(v)
                        if v != a { mixed = true }
                    }
                }
                if mixed { a = UInt8((Double(s) / 9).rounded()) }
            }
            rgba[i * 4 + 3] = a
            if a >= 128 { opaque += 1 }
        }
        return Double(opaque) / Double(n)
    }

    public struct Rect: Equatable, Sendable { public var x, y, w, h: Int }

    /// Bounding box of the pixels with alpha ≥ 16, plus `margin` (share of the box's longest side), clamped.
    public static func alphaBounds(_ rgba: [UInt8], w: Int, h: Int, margin: Double = 0.04) -> Rect? {
        var x0 = w, y0 = h, x1 = -1, y1 = -1
        for y in 0..<h {
            for x in 0..<w where rgba[(y * w + x) * 4 + 3] >= 16 {
                x0 = min(x0, x); x1 = max(x1, x); y0 = min(y0, y); y1 = max(y1, y)
            }
        }
        guard x1 >= 0 else { return nil }
        let m = Int((Double(max(x1 - x0 + 1, y1 - y0 + 1)) * margin).rounded())
        let x = max(0, x0 - m), y = max(0, y0 - m)
        return Rect(x: x, y: y, w: min(w, x1 + 1 + m) - x, h: min(h, y1 + 1 + m) - y)
    }
}

/// A cover a cutout batch could send: its recipe's id, when this device last opened it (ms, 0 = never) and when the
/// record last changed (ms).
public protocol CutoutBatchCandidate {
    var recipeId: String { get }
    var viewedAt: Int64 { get }
    var updatedAt: Int64 { get }
}
