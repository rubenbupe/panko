import XCTest
@testable import PankoKit

/// Hands-free mode state machines (no camera: fed with synthetic samples at 15 fps).
final class HandsFreeGestureTests: XCTestCase {
    private let dt = 1.0 / 15

    // MARK: - Face (winks)

    /// Samples at 30 fps (left eye, right eye closure) from the user.
    private let ft = 1.0 / 30
    private typealias Eyes = (left: Double, right: Double)?

    private func frames(_ eyes: Eyes, _ count: Int) -> [Eyes] { Array(repeating: eyes, count: count) }
    private var open: Eyes { (0.05, 0.05) }
    /// Wink of `count` frames (at 30 fps) with the other eye slightly squinted, as happens in reality.
    private func wink(_ eye: Eye, frames count: Int = 9) -> [Eyes] {
        frames(eye == .right ? (0.2, 0.9) : (0.9, 0.2), count)
    }

    private func run(_ detector: inout WinkGestureDetector, _ samples: [Eyes], start: TimeInterval = 0) -> [HandsFreeCommand] {
        var out: [HandsFreeCommand] = []
        for (i, e) in samples.enumerated() {
            if let c = detector.feed(left: e?.left, right: e?.right, at: start + Double(i) * ft) { out.append(c) }
        }
        return out
    }

    func testRightWinkIsNext() {
        var d = WinkGestureDetector()
        XCTAssertEqual(run(&d, frames(open, 5) + wink(.right) + frames(open, 5)), [.next])
    }

    func testSoftWinkWithSquintingOtherEyeCounts() {
        var d = WinkGestureDetector()
        // Soft wink (0.55) with the other eye squinted (0.28) and a relaxed face (0.2).
        let relaxed = frames((0.2, 0.2), 5)
        XCTAssertEqual(run(&d, relaxed + frames((0.28, 0.55), 8) + relaxed), [.next])
    }

    func testSubtleWinkCounts() {
        var d = WinkGestureDetector()
        // Rest 0.1; subtle wink: one eye at 0.32 and the other rises by drag to 0.15.
        let rest = frames((0.1, 0.1), 10)
        XCTAssertEqual(run(&d, rest + frames((0.15, 0.32), 6) + rest), [.next])
    }

    func testOtherEyeClosingAlongIsStillAWink() {
        var d = WinkGestureDetector()
        // As on the iPhone: when winking, both eyes start closing at once and the other reaches ~0.4.
        let rest = frames((0.05, 0.05), 10)
        let wink: [Eyes] = [(0.15, 0.15), (0.25, 0.3), (0.35, 0.6), (0.4, 0.85), (0.4, 0.9), (0.35, 0.8),
                            (0.25, 0.4), (0.12, 0.1)]
        XCTAssertEqual(run(&d, rest + wink + rest), [.next])
    }

    func testAdaptsToSquintingBaseline() {
        var d = WinkGestureDetector()
        // Eyes slightly squinted at rest (0.3): the wink is measured from there.
        let rest = frames((0.3, 0.3), 10)
        XCTAssertEqual(run(&d, rest + frames((0.62, 0.35), 6) + rest), [.previous])
    }

    func testLeftWinkIsPrevious() {
        var d = WinkGestureDetector()
        XCTAssertEqual(run(&d, frames(open, 5) + wink(.left) + frames(open, 5)), [.previous])
    }

    func testWinkFiresOnlyAfterReopening() {
        var d = WinkGestureDetector()
        XCTAssertEqual(run(&d, frames(open, 5) + wink(.right)), [])
    }

    func testNaturalBlinkIsIgnored() {
        var d = WinkGestureDetector()
        // Both eyes at once, and also with one eye a frame ahead.
        let together = frames(open, 5) + frames((0.9, 0.9), 6) + frames(open, 5)
        let staggered = frames((0.1, 0.7), 1) + frames((0.9, 0.9), 6) + frames(open, 5)
        XCTAssertEqual(run(&d, together + staggered), [])
    }

    func testLongClosureIsIgnored() {
        var d = WinkGestureDetector()
        // 1.5 s with the right eye closed: more than the maximum (1.2 s).
        XCTAssertEqual(run(&d, frames(open, 5) + wink(.right, frames: 45) + frames(open, 5)), [])
    }

    func testTooShortWinkIsIgnored() {
        var d = WinkGestureDetector()
        // ~66 ms: a one-eye blink or noise.
        XCTAssertEqual(run(&d, frames(open, 5) + wink(.right, frames: 2) + frames(open, 5)), [])
    }

    func testOtherEyeClosingCancelsWink() {
        var d = WinkGestureDetector()
        let samples = frames(open, 5) + wink(.right, frames: 4) + frames((0.8, 0.9), 4) + frames(open, 5)
        XCTAssertEqual(run(&d, samples), [])
    }

    func testCooldownBetweenWinks() {
        var d = WinkGestureDetector()
        // Two winks in a row in under 1 s: only the first.
        let quick = frames(open, 3) + wink(.right) + frames(open, 3) + wink(.left) + frames(open, 3)
        XCTAssertEqual(run(&d, quick), [.next])
        // After the cooldown, yes.
        XCTAssertEqual(run(&d, frames(open, 3) + wink(.left) + frames(open, 3), start: 3), [.previous])
    }

    func testNeedsBothEyesOpenBeforeNextGesture() {
        var d = WinkGestureDetector()
        // Starts with the right eye already closed: doesn't count until both open.
        XCTAssertEqual(run(&d, wink(.right, frames: 6) + frames(open, 3)), [])
        // After a blink, if one eye reopens before the other it isn't mistaken for a wink.
        var e = WinkGestureDetector()
        let blink = frames(open, 3) + frames((0.9, 0.9), 4) + frames((0.9, 0.1), 6) + frames(open, 3)
        XCTAssertEqual(run(&e, blink), [])
    }

    func testLostFaceCancelsWink() {
        var d = WinkGestureDetector()
        XCTAssertEqual(run(&d, frames(open, 3) + wink(.right, frames: 4) + [nil] + frames(open, 3)), [])
    }

    func testEyeOpennessEstimator() {
        // Open eye: 30×10 px rhombus → mean height 5 / width 30.
        let openEye: [(x: Double, y: Double)] = [(0, 5), (15, 10), (30, 5), (15, 0)]
        let closedEye: [(x: Double, y: Double)] = [(0, 5), (15, 6), (30, 5), (15, 4)]
        let openEAR = EyeOpennessEstimator.aspectRatio(of: openEye)!
        let closedEAR = EyeOpennessEstimator.aspectRatio(of: closedEye)!
        XCTAssertEqual(openEAR, 150.0 / 900, accuracy: 1e-9)
        XCTAssertNil(EyeOpennessEstimator.aspectRatio(of: [(0, 0), (1, 1)]))
        var e = EyeOpennessEstimator()
        for _ in 0..<10 { XCTAssertEqual(e.closure(aspectRatio: openEAR), 0, accuracy: 1e-9) }
        XCTAssertEqual(e.closure(aspectRatio: closedEAR), 1, accuracy: 1e-9)
        // Closing doesn't break the usual opening.
        XCTAssertEqual(e.baseline!, openEAR, accuracy: 1e-9)
    }

    // MARK: - Hand

    private func swipe(from x0: Double, to x1: Double, frames: Int = 6) -> [(Double, Double)?] {
        (0..<frames).map { i in (x0 + (x1 - x0) * Double(i) / Double(frames - 1), 0.5) }
    }

    private func run(_ detector: inout HandSwipeDetector, points: [(Double, Double)?], palm: Bool = false,
                     start: TimeInterval = 0) -> [HandsFreeCommand] {
        var out: [HandsFreeCommand] = []
        for (i, p) in points.enumerated() {
            if let c = detector.feed(x: p?.0, y: p?.1, openPalm: palm, at: start + Double(i) * dt) { out.append(c) }
        }
        return out
    }

    func testSwipeRightToLeftIsNext() {
        var d = HandSwipeDetector()
        XCTAssertEqual(run(&d, points: swipe(from: 0.8, to: 0.2)), [.next])
    }

    func testSwipeLeftToRightIsPrevious() {
        var d = HandSwipeDetector()
        XCTAssertEqual(run(&d, points: swipe(from: 0.2, to: 0.8)), [.previous])
    }

    func testReturnSwingDoesNotFireOpposite() {
        var d = HandSwipeDetector()
        // Swipe and immediate return: only the first command.
        let points = swipe(from: 0.8, to: 0.2) + swipe(from: 0.2, to: 0.8)
        XCTAssertEqual(run(&d, points: points), [.next])
    }

    func testRearmsAfterHandLeaves() {
        var d = HandSwipeDetector()
        let points = swipe(from: 0.8, to: 0.2) + Array(repeating: nil, count: 20) + swipe(from: 0.8, to: 0.2)
        XCTAssertEqual(run(&d, points: points), [.next, .next])
    }

    func testSlowDriftAndVerticalMotionAreIgnored() {
        var d = HandSwipeDetector()
        // 0.3 of travel in 3 s: too slow.
        let slow: [(Double, Double)?] = (0..<45).map { (i: Int) -> (Double, Double)? in (0.5 + 0.3 * Double(i) / 44, 0.5) }
        XCTAssertEqual(run(&d, points: slow), [])
        var e = HandSwipeDetector()
        // Diagonal with a lot of vertical drift.
        let diagonal: [(Double, Double)?] = (0..<6).map { (i: Int) -> (Double, Double)? in
            let k = Double(i)
            return (0.2 + 0.12 * k, 0.1 + 0.15 * k)
        }
        XCTAssertEqual(run(&e, points: diagonal), [])
    }

    func testVerticalSwipeTogglesIngredientsOnce() {
        var d = HandSwipeDetector()
        let up: [(Double, Double)?] = (0..<6).map { (i: Int) -> (Double, Double)? in (0.5, 0.2 + 0.12 * Double(i)) }
        let down: [(Double, Double)?] = (0..<6).map { (i: Int) -> (Double, Double)? in (0.5, 0.8 - 0.12 * Double(i)) }
        // Up and right back down: only the first counts (the return doesn't close it).
        XCTAssertEqual(run(&d, points: up + down), [.toggleIngredients])
    }

    func testOpenPalmHeldTogglesTimerOnce() {
        var d = HandSwipeDetector()
        let still: [(Double, Double)?] = Array(repeating: (0.5, 0.5), count: 45)
        XCTAssertEqual(run(&d, points: still, palm: true), [.toggleTimer])
        var e = HandSwipeDetector()
        XCTAssertEqual(run(&e, points: still, palm: false), [])
    }
}
