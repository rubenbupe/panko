#if DEBUG
import UIKit
import os

/// DEBUG only, with `-hangWatch`: a background thread pings the main thread and logs every stall longer than
/// `threshold` as `[Hang] <ms> ms at <s since launch>`, plus a summary every few seconds. Used to measure launch and
/// scrolling smoothness on the simulator; release builds never include it.
final class HangWatchdog: @unchecked Sendable {
    static let shared = HangWatchdog()
    private let threshold: Double = 0.033
    let launch = Date()
    private let lock = NSLock()
    private var hangs: [(at: Double, ms: Double)] = []
    private let log = OSLog(subsystem: "panko.perf", category: .pointsOfInterest)

    @MainActor static func startIfRequested() {
        guard LaunchArgs.has("-hangWatch") else { return }
        shared.start()
        let probe = FrameProbe()
        CADisplayLink(target: probe, selector: #selector(FrameProbe.tick)).add(to: .main, forMode: .common)
    }

    /// Pinged like input: a run loop source on the main thread (touches arrive the same way), so it measures how long
    /// input would wait, not how long the main queue is.
    private var source: CFRunLoopSource?
    private let pong = DispatchSemaphore(value: 0)

    private var mainThread: thread_act_t = 0

    /// CPU time the main thread has used, in seconds (a stall with little CPU time was the main thread waiting).
    private func mainCPU() -> Double {
        var info = thread_basic_info()
        var count = mach_msg_type_number_t(MemoryLayout<thread_basic_info>.size / MemoryLayout<integer_t>.size)
        let kr = withUnsafeMutablePointer(to: &info) {
            $0.withMemoryRebound(to: integer_t.self, capacity: Int(count)) { thread_info(mainThread, thread_flavor_t(THREAD_BASIC_INFO), $0, &count) }
        }
        guard kr == KERN_SUCCESS else { return -1 }
        return Double(info.user_time.seconds + info.system_time.seconds) + Double(info.user_time.microseconds + info.system_time.microseconds) / 1e6
    }

    private func start() {
        mainThread = mach_thread_self()
        var context = CFRunLoopSourceContext()
        context.info = Unmanaged.passUnretained(self).toOpaque()
        context.perform = { info in
            Unmanaged<HangWatchdog>.fromOpaque(info!).takeUnretainedValue().pong.signal()
        }
        source = CFRunLoopSourceCreate(nil, 0, &context)
        CFRunLoopAddSource(CFRunLoopGetMain(), source, .commonModes)
        let thread = Thread { [self] in loop() }
        thread.name = "HangWatchdog"
        thread.qualityOfService = .userInteractive
        thread.start()
    }

    private func loop() {
        var lastReport = Date()
        while true {
            let sent = Date()
            let cpu0 = mainCPU()
            CFRunLoopSourceSignal(source)
            CFRunLoopWakeUp(CFRunLoopGetMain())
            pong.wait()
            let blocked = Date().timeIntervalSince(sent)
            if blocked >= threshold {
                let at = sent.timeIntervalSince(launch)
                lock.lock(); hangs.append((at, blocked * 1000)); lock.unlock()
                NSLog("[Hang] %.0f ms at %.2f s (main thread on CPU %.0f ms)", blocked * 1000, at, (mainCPU() - cpu0) * 1000)
            }
            if Date().timeIntervalSince(lastReport) > 5 {
                lastReport = Date()
                lock.lock(); let all = hangs; lock.unlock()
                let over50 = all.filter { $0.ms >= 50 }
                NSLog("[Hang] summary: %d stalls ≥33 ms, %d ≥50 ms, max %.0f ms, total %.0f ms", all.count, over50.count,
                      all.map(\.ms).max() ?? 0, all.map(\.ms).reduce(0, +))
            }
            Thread.sleep(forTimeInterval: 0.005)
        }
    }
}
#endif

#if DEBUG
/// Only count display callbacks once input is enabled. Some launches deliver a
/// callback before the first scene has even been constructed.
@MainActor private final class FrameProbe: NSObject {
    private let log = OSLog(subsystem: "panko.perf", category: .pointsOfInterest)
    private var last: CFTimeInterval?
    private var start: CFTimeInterval?
    @objc func tick(_ link: CADisplayLink) {
        guard UIApplication.shared.applicationState == .active else {
            if start != nil { link.invalidate() }
            return
        }
        let now = CACurrentMediaTime()
        if let last, let start {
            if now - last > 0.033 {
                os_signpost(.event, log: log, name: "Late display callback", "gap %.2f ms, callback delay %.2f ms",
                            (now - last) * 1000, (now - link.timestamp) * 1000)
                NSLog("[Frame] %.0f ms at %.2f s", (now - last) * 1000, last - start)
            }
            if now - start > 5 { link.invalidate() }
        } else {
            start = now
            os_signpost(.event, log: log, name: "First active display callback")
            NSLog("[Frame] first active callback")
        }
        last = now
    }
}

/// DEBUG only, with `-hangWatch`: `[Perf] <step> <ms>` for steps of the launch on the main thread.
enum LaunchTrace {
    @discardableResult
    static func measure<T>(_ name: String, _ body: () throws -> T) rethrows -> T {
        guard LaunchArgs.has("-hangWatch") else { return try body() }
        let start = DispatchTime.now().uptimeNanoseconds
        defer { NSLog("[Perf] %@ %.1f ms", name, Double(DispatchTime.now().uptimeNanoseconds - start) / 1_000_000) }
        return try body()
    }
}
#endif

/// Store reads and writes that can hold SwiftData's shared store: with `-hangWatch` (DEBUG), each one of 2 ms or more
/// is logged as `[Store] <name> <ms> ms at <s since launch> (main|bg)`, to line them up with `[Hang]` stalls. A plain
/// call otherwise.
enum StoreTrace {
    #if DEBUG
    private static let enabled = LaunchArgs.has("-hangWatch")
    #endif

    @discardableResult
    static func span<T>(_ name: StaticString, _ body: () throws -> T) rethrows -> T {
        #if DEBUG
        guard enabled else { return try body() }
        let start = Date()
        defer {
            let ms = Date().timeIntervalSince(start) * 1000
            if ms >= 2 {
                NSLog("[Store] %@ %.1f ms at %.3f s (%@)", "\(name)", ms, start.timeIntervalSince(HangWatchdog.shared.launch),
                      Thread.isMainThread ? "main" : "bg")
            }
        }
        #endif
        return try body()
    }
}
