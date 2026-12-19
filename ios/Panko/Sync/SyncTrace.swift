import Foundation
import os

/// Sync phase timings (main-thread work only): an os_signpost interval per phase (visible in Instruments →
/// Points of Interest) and, in DEBUG builds, per-phase totals logged at the end of each space sync and readable by
/// the performance tests.
@MainActor
enum SyncTrace {
    struct Phase { var total: Double = 0; var max: Double = 0; var count = 0 }

    private static let log = OSLog(subsystem: "panko.sync", category: .pointsOfInterest)
    private(set) static var phases: [String: Phase] = [:]

    static func reset() { phases = [:] }

    @discardableResult
    static func measure<T>(_ name: StaticString, _ body: () throws -> T) rethrows -> T {
        let id = OSSignpostID(log: log)
        os_signpost(.begin, log: log, name: name, signpostID: id)
        let start = DispatchTime.now().uptimeNanoseconds
        defer {
            os_signpost(.end, log: log, name: name, signpostID: id)
            #if DEBUG
            let ms = Double(DispatchTime.now().uptimeNanoseconds - start) / 1_000_000
            let key = "\(name)"
            var p = phases[key] ?? Phase()
            p.total += ms
            p.max = Swift.max(p.max, ms)
            p.count += 1
            phases[key] = p
            if ms >= 2, LaunchArgs.has("-hangWatch") {
                NSLog("[Store] %@ %.1f ms at %.3f s (main)", key, ms, Date().timeIntervalSince(HangWatchdog.shared.launch) - ms / 1000)
            }
            #endif
        }
        return try body()
    }

    /// One line per phase: `name total ms (n× max ms)`, slowest first.
    static var summary: String {
        phases.sorted { $0.value.total > $1.value.total }
            .map { String(format: "%@ %.0f ms (%d× max %.0f)", $0.key, $0.value.total, $0.value.count, $0.value.max) }
            .joined(separator: ", ")
    }
}
