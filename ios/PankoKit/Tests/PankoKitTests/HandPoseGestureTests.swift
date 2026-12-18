import XCTest
@testable import PankoKit

/// Hand poses (👉 👈 👍 ✋) with synthetic joints: wrist at (0, 0), y up, x to the user's
/// right. Hand "size" 100 (wrist → middle finger knuckle).
final class HandPoseGestureTests: XCTestCase {
    /// Closed fist held vertically (knuckles up), fingers curled toward the palm.
    private func fist() -> HandJoints {
        HandJoints(wrist: (0, 0),
                   indexTip: (-15, 70), indexPIP: (-20, 115), indexMCP: (-20, 95),
                   middleTip: (0, 70), middlePIP: (0, 118), middleMCP: (0, 100),
                   ringTip: (15, 68), ringPIP: (18, 112),
                   littleTip: (28, 62), littlePIP: (32, 100))
    }

    func testThumbUp() {
        var j = fist()
        j.thumbMP = (-40, 70); j.thumbIP = (-45, 110); j.thumbTip = (-48, 150)
        XCTAssertEqual(HandPoseClassifier.classify(j), .thumbUp)
    }

    func testThumbSidewaysPoints() {
        var right = fist()
        right.thumbMP = (-30, 70); right.thumbIP = (10, 75); right.thumbTip = (60, 78)
        XCTAssertEqual(HandPoseClassifier.classify(right), .pointRight)
        var left = fist()
        left.thumbMP = (-30, 70); left.thumbIP = (-70, 72); left.thumbTip = (-115, 74)
        XCTAssertEqual(HandPoseClassifier.classify(left), .pointLeft)
    }

    func testIndexPointing() {
        // Hand sideways, index finger extended to the right and the rest curled.
        let j = HandJoints(wrist: (0, 0),
                           thumbTip: (40, 40), thumbIP: (30, 35), thumbMP: (20, 25),
                           indexTip: (170, 60), indexPIP: (110, 58), indexMCP: (80, 55),
                           middleTip: (70, 30), middlePIP: (110, 35), middleMCP: (100, 0),
                           ringTip: (65, 10), ringPIP: (105, 10),
                           littleTip: (60, -10), littlePIP: (95, -15))
        XCTAssertEqual(HandPoseClassifier.classify(j), .pointRight)
    }

    func testOpenPalm() {
        let j = HandJoints(wrist: (0, 0),
                           thumbTip: (-80, 90), thumbIP: (-60, 70), thumbMP: (-40, 50),
                           indexTip: (-30, 190), indexPIP: (-25, 140), indexMCP: (-20, 95),
                           middleTip: (0, 200), middlePIP: (0, 145), middleMCP: (0, 100),
                           ringTip: (25, 190), ringPIP: (20, 140),
                           littleTip: (50, 165), littlePIP: (40, 125))
        XCTAssertEqual(HandPoseClassifier.classify(j), .openPalm)
    }

    func testRelaxedHandIsNothing() {
        // Fist with no visible thumb or extended fingers.
        XCTAssertNil(HandPoseClassifier.classify(fist()))
        XCTAssertNil(HandPoseClassifier.classify(HandJoints()))
    }

    // MARK: - Temporal detector

    private func run(_ d: inout HandPoseGestureDetector, _ poses: [HandPose?], start: TimeInterval = 0) -> [HandsFreeCommand] {
        var out: [HandsFreeCommand] = []
        for (i, p) in poses.enumerated() {
            if let c = d.feed(p, at: start + Double(i) / 15) { out.append(c) }
        }
        return out
    }

    func testHeldPoseFiresOnce() {
        var d = HandPoseGestureDetector()
        // 1 s pointing right: a single command.
        XCTAssertEqual(run(&d, Array(repeating: .pointRight, count: 15)), [.next])
    }

    func testBriefPoseIsIgnored() {
        var d = HandPoseGestureDetector()
        XCTAssertEqual(run(&d, Array(repeating: .thumbUp, count: 3) + Array(repeating: nil, count: 10)), [])
    }

    func testSingleFrameDropoutKeepsPose() {
        var d = HandPoseGestureDetector()
        let poses: [HandPose?] = [.pointLeft, .pointLeft, .pointLeft, nil, .pointLeft, .pointLeft, .pointLeft, .pointLeft]
        XCTAssertEqual(run(&d, poses), [.previous])
    }

    func testPalmNeedsLongerHold() {
        var d = HandPoseGestureDetector()
        XCTAssertEqual(run(&d, Array(repeating: .openPalm, count: 9) + Array(repeating: nil, count: 6)), [])
        var e = HandPoseGestureDetector()
        XCTAssertEqual(run(&e, Array(repeating: .openPalm, count: 16)), [.toggleTimer])
    }

    func testRepeatAfterLoweringHand() {
        var d = HandPoseGestureDetector()
        let one: [HandPose?] = Array(repeating: .pointRight, count: 9) + Array(repeating: nil, count: 8)
        XCTAssertEqual(run(&d, one + one), [.next, .next])
    }
}
