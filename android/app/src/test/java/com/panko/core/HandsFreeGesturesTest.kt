package com.panko.core

import com.panko.core.HandsFreeCommand.NEXT
import com.panko.core.HandsFreeCommand.PREVIOUS
import com.panko.core.HandsFreeCommand.TOGGLE_INGREDIENTS
import com.panko.core.HandsFreeCommand.TOGGLE_TIMER
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

/** Same cases as iOS PankoKit (HandPoseGestureTests, HandsFreeGestureTests, MouthOpenDetectorTests). */
class HandsFreeGesturesTest {
    // ---------- Hand poses: wrist at (0, 0), y up, x to the user's right, hand "size" 100 ----------

    private fun fist() = HandJoints(
        wrist = Pt(0.0, 0.0),
        indexTip = Pt(-15.0, 70.0), indexPIP = Pt(-20.0, 115.0), indexMCP = Pt(-20.0, 95.0),
        middleTip = Pt(0.0, 70.0), middlePIP = Pt(0.0, 118.0), middleMCP = Pt(0.0, 100.0),
        ringTip = Pt(15.0, 68.0), ringPIP = Pt(18.0, 112.0),
        littleTip = Pt(28.0, 62.0), littlePIP = Pt(32.0, 100.0),
    )

    @Test fun thumbUp() {
        val j = fist().copy(thumbMP = Pt(-40.0, 70.0), thumbIP = Pt(-45.0, 110.0), thumbTip = Pt(-48.0, 150.0))
        assertEquals(HandPose.THUMB_UP, HandPoseClassifier.classify(j))
    }

    @Test fun thumbSidewaysPoints() {
        val right = fist().copy(thumbMP = Pt(-30.0, 70.0), thumbIP = Pt(10.0, 75.0), thumbTip = Pt(60.0, 78.0))
        assertEquals(HandPose.POINT_RIGHT, HandPoseClassifier.classify(right))
        val left = fist().copy(thumbMP = Pt(-30.0, 70.0), thumbIP = Pt(-70.0, 72.0), thumbTip = Pt(-115.0, 74.0))
        assertEquals(HandPose.POINT_LEFT, HandPoseClassifier.classify(left))
    }

    @Test fun indexPointing() {
        val j = HandJoints(
            wrist = Pt(0.0, 0.0),
            thumbTip = Pt(40.0, 40.0), thumbIP = Pt(30.0, 35.0), thumbMP = Pt(20.0, 25.0),
            indexTip = Pt(170.0, 60.0), indexPIP = Pt(110.0, 58.0), indexMCP = Pt(80.0, 55.0),
            middleTip = Pt(70.0, 30.0), middlePIP = Pt(110.0, 35.0), middleMCP = Pt(100.0, 0.0),
            ringTip = Pt(65.0, 10.0), ringPIP = Pt(105.0, 10.0),
            littleTip = Pt(60.0, -10.0), littlePIP = Pt(95.0, -15.0),
        )
        assertEquals(HandPose.POINT_RIGHT, HandPoseClassifier.classify(j))
    }

    @Test fun openPalm() {
        val j = HandJoints(
            wrist = Pt(0.0, 0.0),
            thumbTip = Pt(-80.0, 90.0), thumbIP = Pt(-60.0, 70.0), thumbMP = Pt(-40.0, 50.0),
            indexTip = Pt(-30.0, 190.0), indexPIP = Pt(-25.0, 140.0), indexMCP = Pt(-20.0, 95.0),
            middleTip = Pt(0.0, 200.0), middlePIP = Pt(0.0, 145.0), middleMCP = Pt(0.0, 100.0),
            ringTip = Pt(25.0, 190.0), ringPIP = Pt(20.0, 140.0),
            littleTip = Pt(50.0, 165.0), littlePIP = Pt(40.0, 125.0),
        )
        assertEquals(HandPose.OPEN_PALM, HandPoseClassifier.classify(j))
    }

    @Test fun relaxedHandIsNothing() {
        assertNull(HandPoseClassifier.classify(fist()))
        assertNull(HandPoseClassifier.classify(HandJoints()))
    }

    @Test fun landmarksAreFlippedToTheUsersSide() {
        // A raw front-camera frame: a point on the image's left is on the user's right.
        val xs = List(21) { 0.5f }.toMutableList().also { it[8] = 0.1f }
        val ys = List(21) { 0.5f }.toMutableList().also { it[8] = 0.2f }
        val tip = HandJoints.fromLandmarks(xs, ys, 200, 100)!!.indexTip!!
        assertEquals(180.0, tip.x, 1e-3)
        assertEquals(80.0, tip.y, 1e-3)
        assertEquals(20.0, HandJoints.fromLandmarks(xs, ys, 200, 100, mirrored = true)!!.indexTip!!.x, 1e-3)
        assertNull(HandJoints.fromLandmarks(xs.take(5), ys, 200, 100))
    }

    private fun runPoses(d: HandPoseGestureDetector, poses: List<HandPose?>, start: Double = 0.0) =
        poses.mapIndexedNotNull { i, p -> d.feed(p, start + i / 15.0) }

    @Test fun heldPoseFiresOnce() {
        assertEquals(listOf(NEXT), runPoses(HandPoseGestureDetector(), List(15) { HandPose.POINT_RIGHT }))
    }

    @Test fun briefPoseIsIgnored() {
        assertEquals(emptyList<HandsFreeCommand>(), runPoses(HandPoseGestureDetector(), List(3) { HandPose.THUMB_UP } + List(10) { null }))
    }

    @Test fun singleFrameDropoutKeepsPose() {
        val l = HandPose.POINT_LEFT
        assertEquals(listOf(PREVIOUS), runPoses(HandPoseGestureDetector(), listOf(l, l, l, null, l, l, l, l)))
    }

    @Test fun palmNeedsLongerHold() {
        assertEquals(emptyList<HandsFreeCommand>(), runPoses(HandPoseGestureDetector(), List(9) { HandPose.OPEN_PALM } + List(6) { null }))
        assertEquals(listOf(TOGGLE_TIMER), runPoses(HandPoseGestureDetector(), List(16) { HandPose.OPEN_PALM }))
    }

    @Test fun thumbUpTogglesIngredients() {
        assertEquals(listOf(TOGGLE_INGREDIENTS), runPoses(HandPoseGestureDetector(), List(10) { HandPose.THUMB_UP }))
    }

    @Test fun repeatAfterLoweringHand() {
        val one = List(9) { HandPose.POINT_RIGHT } + List(8) { null }
        assertEquals(listOf(NEXT, NEXT), runPoses(HandPoseGestureDetector(), one + one))
    }

    // ---------- Winks (samples at 30 fps: user's left eye, right eye closure) ----------

    private val ft = 1.0 / 30
    private val open = 0.05 to 0.05
    private fun frames(eyes: Pair<Double, Double>?, n: Int) = List(n) { eyes }
    private fun wink(right: Boolean, n: Int = 9) = frames(if (right) 0.2 to 0.9 else 0.9 to 0.2, n)
    private fun runEyes(d: WinkGestureDetector, s: List<Pair<Double, Double>?>, start: Double = 0.0) =
        s.mapIndexedNotNull { i, e -> d.feed(e?.first, e?.second, start + i * ft) }

    @Test fun rightWinkIsNextLeftIsPrevious() {
        assertEquals(listOf(NEXT), runEyes(WinkGestureDetector(), frames(open, 5) + wink(true) + frames(open, 5)))
        assertEquals(listOf(PREVIOUS), runEyes(WinkGestureDetector(), frames(open, 5) + wink(false) + frames(open, 5)))
    }

    @Test fun subtleAndSquintingWinksCount() {
        val relaxed = frames(0.2 to 0.2, 5)
        assertEquals(listOf(NEXT), runEyes(WinkGestureDetector(), relaxed + frames(0.28 to 0.55, 8) + relaxed))
        val rest = frames(0.1 to 0.1, 10)
        assertEquals(listOf(NEXT), runEyes(WinkGestureDetector(), rest + frames(0.15 to 0.32, 6) + rest))
        val squint = frames(0.3 to 0.3, 10)
        assertEquals(listOf(PREVIOUS), runEyes(WinkGestureDetector(), squint + frames(0.62 to 0.35, 6) + squint))
    }

    @Test fun otherEyeClosingAlongIsStillAWink() {
        val rest = frames(0.05 to 0.05, 10)
        val w = listOf(0.15 to 0.15, 0.25 to 0.3, 0.35 to 0.6, 0.4 to 0.85, 0.4 to 0.9, 0.35 to 0.8, 0.25 to 0.4, 0.12 to 0.1)
        assertEquals(listOf(NEXT), runEyes(WinkGestureDetector(), rest + w + rest))
    }

    @Test fun blinksLongAndShortClosuresAreIgnored() {
        val together = frames(open, 5) + frames(0.9 to 0.9, 6) + frames(open, 5)
        val staggered = frames(0.1 to 0.7, 1) + frames(0.9 to 0.9, 6) + frames(open, 5)
        assertEquals(emptyList<HandsFreeCommand>(), runEyes(WinkGestureDetector(), together + staggered))
        assertEquals(emptyList<HandsFreeCommand>(), runEyes(WinkGestureDetector(), frames(open, 5) + wink(true, 45) + frames(open, 5)))
        assertEquals(emptyList<HandsFreeCommand>(), runEyes(WinkGestureDetector(), frames(open, 5) + wink(true, 2) + frames(open, 5)))
        assertEquals(emptyList<HandsFreeCommand>(), runEyes(WinkGestureDetector(), frames(open, 5) + wink(true)))
    }

    @Test fun cooldownBetweenWinks() {
        val d = WinkGestureDetector()
        val quick = frames(open, 3) + wink(true) + frames(open, 3) + wink(false) + frames(open, 3)
        assertEquals(listOf(NEXT), runEyes(d, quick))
        assertEquals(listOf(PREVIOUS), runEyes(d, frames(open, 3) + wink(false) + frames(open, 3), start = 3.0))
    }

    @Test fun lostFaceCancelsWink() {
        assertEquals(emptyList<HandsFreeCommand>(), runEyes(WinkGestureDetector(), frames(open, 3) + wink(true, 4) + listOf(null) + frames(open, 3)))
    }

    @Test fun sensitivityScalesThreshold() {
        assertEquals(WinkGestureDetector.DEFAULT_CLOSE_DELTA / 2, WinkGestureDetector.withSensitivity(2.0).closeDelta, 1e-9)
        assertEquals(WinkGestureDetector.DEFAULT_CLOSE_DELTA / 0.4, WinkGestureDetector.withSensitivity(0.1).closeDelta, 1e-9)
    }

    // ---------- Mouth ----------

    private fun runMouth(d: MouthOpenDetector, s: List<Pair<Double?, Double>>) = s.mapNotNull { d.feed(it.first, it.second) }

    @Test fun mouthHeldWideOpenToggles() {
        assertEquals(listOf(TOGGLE_INGREDIENTS), runMouth(MouthOpenDetector(), listOf(0.0 to 0.0, 0.8 to 0.1, 0.8 to 0.3, 0.8 to 0.45)))
    }

    @Test fun mouthTalkingModerateAndLostFaceAreIgnored() {
        assertEquals(emptyList<HandsFreeCommand>(), runMouth(MouthOpenDetector(), listOf(0.0 to 0.0, 0.7 to 0.1, 0.1 to 0.2, 0.7 to 0.3, 0.1 to 0.4)))
        assertEquals(emptyList<HandsFreeCommand>(), runMouth(MouthOpenDetector(), listOf(0.0 to 0.0, 0.4 to 0.1, 0.4 to 1.0)))
        assertEquals(emptyList<HandsFreeCommand>(), runMouth(MouthOpenDetector(), listOf(0.0 to 0.0, 0.8 to 0.1, null to 0.2, 0.8 to 0.5)))
    }

    @Test fun mouthMustCloseAndCooldownApplies() {
        val d = MouthOpenDetector()
        assertEquals(emptyList<HandsFreeCommand>(), runMouth(d, listOf(0.8 to 0.0, 0.8 to 0.5)))
        assertEquals(listOf(TOGGLE_INGREDIENTS), runMouth(d, listOf(0.0 to 0.6, 0.8 to 0.7, 0.8 to 1.0)))
        assertEquals(emptyList<HandsFreeCommand>(), runMouth(d, listOf(0.0 to 1.1, 0.8 to 1.2, 0.8 to 1.6)))
    }

    // ---------- Blendshapes ----------

    @Test fun blendshapeSidesFollowTheFace() {
        val raw = FaceSignals.fromBlendshapes(mapOf("eyeBlinkLeft" to 0.9f, "eyeBlinkRight" to 0.1f, "jawOpen" to 0.3f))!!
        // On a raw front-camera frame "left" is the user's left eye.
        assertEquals(0.9, raw.leftEye, 1e-6)
        assertEquals(0.1, raw.rightEye, 1e-6)
        assertEquals(0.3, raw.mouth, 1e-6)
        val mirrored = FaceSignals.fromBlendshapes(mapOf("eyeBlinkLeft" to 0.9f, "eyeBlinkRight" to 0.1f), mirrored = true)!!
        assertEquals(0.9, mirrored.rightEye, 1e-6)
        assertNull(FaceSignals.fromBlendshapes(mapOf("jawOpen" to 0.3f)))
    }
}
