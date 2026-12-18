import XCTest
@testable import PankoKit

/// `sync-server.json` against a real server through `PankoAPI` (optional: only with `PANKO_TEST_SERVER`).
///
///     docker compose up -d server && docker compose run --rm cli seed-dev
///     PANKO_TEST_SERVER=http://localhost:8080 swift test --filter SyncServerVectorTests
///
/// Each scenario uses a new shared space of the test user (luis@panko.test by default), deleted when
/// done. Scenarios that depend on a fixed `serverNow` are skipped (the real server's clock is the current one).
final class SyncServerVectorTests: XCTestCase {
    func testSyncServerVectors() async throws {
        let env = ProcessInfo.processInfo.environment
        guard let server = env["PANKO_TEST_SERVER"], let base = PankoAPI.normalizeServer(server) else {
            throw XCTSkip("Sin PANKO_TEST_SERVER")
        }
        let email = env["PANKO_TEST_EMAIL"] ?? "luis@panko.test"
        let password = env["PANKO_TEST_PASSWORD"] ?? "panko-dev-123"
        let session = try await PankoAPI(baseURL: base, token: nil)
            .login(email: email, password: password, device: PankoAPI.device(name: "PankoKit tests", appVersion: "test"))
        let api = PankoAPI(baseURL: base, token: session["token"]!.string!)
        defer { Task { try? await api.logout() } }

        let vectors = try JSONValue.parse(Data(contentsOf: SharedVectorTests.vectors.appendingPathComponent("sync-server.json")))
        var ran = 0
        for scenario in vectors["scenarios"]!.array! {
            let name = scenario["name"]!.string!
            if name.contains("clock-skew") { continue }
            let space = try await api.createSpace(name: "test \(name)")
            let spaceId = space["id"]!.string!
            var epoch: JSONValue = .null
            for (i, step) in scenario["steps"]!.array!.enumerated() {
                var request = step["request"]!.object!
                if request["epoch"]?.string == "$epoch" { request["epoch"] = epoch }
                let label = "\(name)#\(i)"
                if let expectError = step["expectError"] {
                    do {
                        _ = try await api.sync(spaceId: spaceId, body: .object(request))
                        XCTFail("\(label): expected error \(expectError.canon)")
                    } catch let e as PankoAPIError {
                        XCTAssertEqual(e.status, expectError["status"]?.int, label)
                        XCTAssertEqual(e.code, expectError["code"]?.string, label)
                    }
                    continue
                }
                let resp = try await api.sync(spaceId: spaceId, body: .object(request))
                epoch = resp["epoch"] ?? .null
                check(resp, step["expect"]!, label)
            }
            try? await api.deleteSpace(spaceId)
            ran += 1
        }
        XCTAssertGreaterThan(ran, 5)
    }

    func check(_ resp: JSONValue, _ expect: JSONValue, _ label: String) {
        for (k, ev) in expect.object ?? [:] {
            switch k {
            case "changeIds":
                XCTAssertEqual(resp["changes"]?.array?.map { $0["id"]?.string ?? "" }, ev.array?.map { $0.string ?? "" }, label)
            case "changes":
                let got = resp["changes"]?.array ?? []
                let want = ev.array ?? []
                XCTAssertEqual(got.count, want.count, "\(label): changes")
                for (g, w) in zip(got, want) {
                    for (wk, wv) in w.object ?? [:] {
                        if wk == "fieldsInclude" {
                            for (f, fv) in wv.object ?? [:] { XCTAssertEqual(g["fields"]?[f]?.canon, fv.canon, "\(label): \(f)") }
                        } else {
                            XCTAssertEqual(g[wk]?.canon, wv.canon, "\(label): \(wk)")
                        }
                    }
                }
            case "rejected":
                let got = resp["rejected"]?.array ?? []
                let want = ev.array ?? []
                XCTAssertEqual(got.count, want.count, "\(label): rejected \(resp["rejected"]?.canon ?? "")")
                for (g, w) in zip(got, want) {
                    for (wk, wv) in w.object ?? [:] where wk != "detail" {
                        XCTAssertEqual(g[wk]?.canon, wv.canon, "\(label): rejected.\(wk)")
                    }
                }
            default:
                XCTAssertEqual(resp[k]?.canon, ev.canon, "\(label): \(k)")
            }
        }
    }

    func testSSEParser() {
        var p = SSEParser()
        var out: [ServerEvent] = []
        for line in ["event: hello", #"data: {"userId":"u","spaces":[]}"#, "", ": ping", "event: space",
                     #"data: {"spaceId":"s","seq":3}"#] {
            if let e = p.feed(line) { out.append(e) }
        }
        if let e = p.flush() { out.append(e) }
        XCTAssertEqual(out.map(\.event), ["hello", "space"])
        XCTAssertEqual(out[1].data["seq"], 3)
        // No empty lines (as `AsyncBytes.lines` delivers).
        var q = SSEParser()
        out = []
        for line in ["event: spaces", "data: {}", "event: capabilities", "data: {}"] {
            if let e = q.feed(line) { out.append(e) }
        }
        XCTAssertEqual(out.map(\.event), ["spaces", "capabilities"])
    }
}
