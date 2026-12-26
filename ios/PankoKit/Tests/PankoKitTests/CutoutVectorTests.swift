import XCTest
@testable import PankoKit

/// Cutout card rules against `shared/vectors/cutouts.json` (docs/ARCHITECTURE.md §4.6).
final class CutoutVectorTests: XCTestCase {
    func load() throws -> JSONValue {
        try JSONValue.parse(Data(contentsOf: SharedVectorTests.vectors.appendingPathComponent("cutouts.json")))
    }

    func testConstants() throws {
        let c = try load()["constants"]!
        XCTAssertEqual(c["keepPrevious"]?.int, Cutout.keepPrevious)
        XCTAssertEqual(c["maxEntries"]?.int, Cutout.maxEntries)
        XCTAssertEqual(c["maxSide"]?.int, Cutout.maxSide)
        XCTAssertEqual(c["minCoverage"]?.number, Cutout.minCoverage)
        XCTAssertEqual(c["maxBorderRun"]?.number, Cutout.maxBorderRun)
        XCTAssertEqual(c["floodTolerance"]?.int, Cutout.floodTolerance)
        XCTAssertEqual(c["floodFeather"]?.int, Cutout.floodFeather)
        XCTAssertEqual(c["auraOverscan"]?.number, Cutout.auraOverscan)
        XCTAssertEqual(c["auraBlur"]?.number, Cutout.auraBlur)
        XCTAssertEqual(c["auraSaturation"]?.number, Cutout.auraSaturation)
        XCTAssertEqual(c["auraBrightness"]?.number, Cutout.auraBrightness)
        XCTAssertEqual(c["auraBaseShare"]?.number, Cutout.auraBaseShare)
        XCTAssertEqual(c["edgeSolid"]?.int, Cutout.edgeSolid)
        XCTAssertEqual(c["edgeBleed"]?.int, Cutout.edgeBleed)
    }

    private func cover(_ r: JSONValue) -> String? { r["images"]?.array?.first?["hash"]?.string }

    func testSelection() throws {
        for c in try load()["select"]!.array! {
            let r = c["recipe"]!
            let s = Cutout.state(Cutout.entries(r["cutouts"]), cover: cover(r))
            let expect = c["expect"]!
            switch s {
            case .ready(let e):
                XCTAssertEqual(expect["state"]?.string, "ready", c["name"]!.string!)
                XCTAssertEqual(expect["hash"]?.string, e.hash, c["name"]!.string!)
            case .none: XCTAssertEqual(expect["state"]?.string, "none", c["name"]!.string!)
            case .off: XCTAssertEqual(expect["state"]?.string, "off", c["name"]!.string!)
            case .pending: XCTAssertEqual(expect["state"]?.string, "pending", c["name"]!.string!)
            }
        }
    }

    func testNeeds() throws {
        let v = try load()
        var recipes: [String: JSONValue] = [:]
        for c in v["select"]!.array! { recipes[c["name"]!.string!] = c["recipe"]! }
        for c in v["needs"]!.array! {
            let name = "\(c["name"]!.string!) / \(c["method"]!.string!)"
            let r = recipes[c["name"]!.string!]!
            let list = Cutout.entries(r["cutouts"]), cv = cover(r)
            let m = Cutout.Method(rawValue: c["method"]!.string!)!
            XCTAssertEqual(Cutout.needsDevice(list, cover: cv, method: m), c["device"]!.bool, name)
            XCTAssertEqual(Cutout.needsAI(list, cover: cv, method: m, batch: true), c["aiBatch"]!.bool, name)
            XCTAssertEqual(Cutout.needsAI(list, cover: cv, method: m, batch: true, deviceAvailable: true), c["aiBatchDevice"]!.bool, name)
            XCTAssertEqual(Cutout.needsAI(list, cover: cv, method: m, deviceAvailable: true), c["aiAuto"]!.bool, name)
            XCTAssertEqual(Cutout.needsAI(list, cover: cv, method: m, deviceAvailable: false), c["aiAutoNoDevice"]!.bool, name)
            XCTAssertEqual(Cutout.needsAI(list, cover: cv, method: m, deviceAvailable: false, coverAt: 1000, methodAt: 2000),
                           c["aiAutoOldCover"]!.bool, name)
            XCTAssertEqual(Cutout.needsAI(list, cover: cv, method: m, deviceAvailable: false, coverAt: 3000, methodAt: 2000),
                           c["aiAutoNewCover"]!.bool, name)
        }
    }

    private struct Candidate: CutoutBatchCandidate { let recipeId: String; let viewedAt: Int64; let updatedAt: Int64 }

    func testSplitBatch() throws {
        for c in try load()["batch"]!.array! {
            let name = c["name"]!.string!
            let items = c["items"]!.array!.map {
                Candidate(recipeId: $0["recipeId"]!.string!, viewedAt: Int64($0["viewedAt"]!.number!), updatedAt: Int64($0["updatedAt"]!.number!))
            }
            let split = Cutout.splitBatch(items, remaining: c["remaining"]?.int)
            XCTAssertEqual(split.send.map(\.recipeId), c["send"]!.array!.map { $0.string! }, name)
            XCTAssertEqual(split.later.map(\.recipeId), c["later"]!.array!.map { $0.string! }, name)
        }
    }

    func testPutAndPrune() throws {
        for c in try load()["put"]!.array! {
            let got = Cutout.put(Cutout.entries(c["list"]), Cutout.Entry(c["entry"]!)!, cover: c["cover"]?.string)
            XCTAssertEqual(Cutout.json(got), c["expect"]!, c["name"]!.string!)
        }
    }

    func testBorderRule() throws {
        for c in try load()["judge"]!.array! {
            let rows = c["rows"]!.array!.map { $0.string! }
            let w = rows[0].count
            var a = [UInt8](repeating: 0, count: w * rows.count)
            for (y, r) in rows.enumerated() { for (x, ch) in r.enumerated() where ch == "#" { a[y * w + x] = 255 } }
            XCTAssertEqual(Cutout.judgeMask(a, w: w, h: rows.count)?.rawValue, c["expect"]?.string, c["name"]!.string!)
        }
    }

    func testFloodTintBounds() throws {
        let f = try load()["flood"]!
        let w = f["w"]!.int!, h = f["h"]!.int!
        var img = [UInt8](repeating: 0, count: w * h * 4)
        for y in 0..<h {
            for x in 0..<w {
                let d = hypot(Double(x - 24), Double(y - 20))
                var c: [UInt8] = [230, 230, 230]
                if d < 14 { c = [200, 60, 40] }
                if d < 4 { c = [230, 230, 230] }
                if d >= 13.5 && d < 14.5 { c = [215, 145, 135] }
                let i = (y * w + x) * 4
                img[i] = c[0]; img[i + 1] = c[1]; img[i + 2] = c[2]; img[i + 3] = 255
            }
        }
        let share = Cutout.floodFill(&img, w: w, h: h)
        XCTAssertEqual((share * 1000).rounded() / 1000, f["opaqueShare"]!.number!)
        for p in f["points"]!.array! {
            let x = p["x"]!.int!, y = p["y"]!.int!
            XCTAssertEqual(Int(img[(y * w + x) * 4 + 3]), p["alpha"]!.int!, "(\(x),\(y))")
        }
        XCTAssertEqual(Cutout.tint(img, w: w, h: h), f["tint"]!.string)
        let b = f["bounds"]!
        XCTAssertEqual(Cutout.alphaBounds(img, w: w, h: h), Cutout.Rect(x: b["x"]!.int!, y: b["y"]!.int!, w: b["w"]!.int!, h: b["h"]!.int!))
    }

    func testMix() throws {
        for c in try load()["mix"]!.array! {
            XCTAssertEqual(Cutout.mix(c["tint"]!.string!, c["card"]!.string!, share: c["share"]!.number!), c["expect"]!.string)
        }
    }

    func testAura() throws {
        let v = try load()
        let aura = v["aura"]!
        for c in aura["base"]!.array! { XCTAssertEqual(Cutout.auraBase(c["tint"]!.string!), c["expect"]!.string) }
        let m = Cutout.auraMatrix(), want = aura["matrix"]!.array!.map { $0.number! }
        XCTAssertEqual(m.count, 20)
        for (a, b) in zip(m, want) { XCTAssertEqual(a, b, accuracy: 1e-6) }
    }

    func testCleanEdges() throws {
        let e = try load()["edges"]!
        let w = e["w"]!.int!, h = e["h"]!.int!
        func px(_ rows: JSONValue) -> [UInt8] {
            let hex = Array(rows.array!.compactMap(\.string).joined())
            return stride(from: 0, to: hex.count, by: 2).map { UInt8(String(hex[$0..<($0 + 2)]), radix: 16)! }
        }
        var img = px(e["input"]!)
        XCTAssertEqual(img.count, w * h * 4)
        Cutout.cleanEdges(&img, w: w, h: h)
        XCTAssertEqual(img, px(e["expect"]!))
    }
}
