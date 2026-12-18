package com.panko.core

import kotlin.math.abs
import kotlin.math.hypot
import kotlin.math.max
import kotlin.math.min

/**
 * Camera hands-free gestures for cook mode: a port of iOS PankoKit (HandPoseGestures.swift, HandsFreeGestures.swift)
 * with the same thresholds. Pure state machines: the camera side (ui/cook/HandsFreeCamera.kt) feeds them per frame.
 */
enum class HandsFreeCommand {
    NEXT,
    PREVIOUS,
    /** Pause / resume the nearest timer (still open palm). */
    TOGGLE_TIMER,
    /** Open / collapse the ingredients panel (thumb up, or mouth wide open). */
    TOGGLE_INGREDIENTS,
}

/** Static hand pose of the "hand" mode. */
enum class HandPose(val command: HandsFreeCommand) {
    /** 👉 Index finger or thumb pointing to the user's right (other fingers curled). */
    POINT_RIGHT(HandsFreeCommand.NEXT),
    /** 👈 Index finger or thumb pointing to the user's left. */
    POINT_LEFT(HandsFreeCommand.PREVIOUS),
    /** 👍 Thumb up with a closed fist. */
    THUMB_UP(HandsFreeCommand.TOGGLE_INGREDIENTS),
    /** ✋ Open palm (all four fingers extended). */
    OPEN_PALM(HandsFreeCommand.TOGGLE_TIMER),
}

data class Pt(val x: Double, val y: Double)

/**
 * Hand points in an isotropic space (pixels of the upright image), with y going up and x growing toward the
 * **user's** right (as a selfie). null = joint not seen.
 */
data class HandJoints(
    val wrist: Pt? = null,
    val thumbTip: Pt? = null, val thumbIP: Pt? = null, val thumbMP: Pt? = null,
    val indexTip: Pt? = null, val indexPIP: Pt? = null, val indexMCP: Pt? = null,
    val middleTip: Pt? = null, val middlePIP: Pt? = null, val middleMCP: Pt? = null,
    val ringTip: Pt? = null, val ringPIP: Pt? = null,
    val littleTip: Pt? = null, val littlePIP: Pt? = null,
) {
    companion object {
        /**
         * From the 21 hand landmarks of MediaPipe's hand landmarker (normalized 0…1, y down) on an upright frame
         * [width]×[height] px. [mirrored] = the frame is already mirrored like a selfie; a raw front-camera frame
         * isn't, so its x is flipped to grow toward the user's right.
         */
        fun fromLandmarks(xs: List<Float>, ys: List<Float>, width: Int, height: Int, mirrored: Boolean = false): HandJoints? {
            if (xs.size < 21 || ys.size < 21 || width <= 0 || height <= 0) return null
            fun p(i: Int) = Pt(
                (if (mirrored) xs[i].toDouble() else 1.0 - xs[i]) * width,
                (1.0 - ys[i]) * height,
            )
            return HandJoints(
                wrist = p(0),
                thumbTip = p(4), thumbIP = p(3), thumbMP = p(2),
                indexTip = p(8), indexPIP = p(6), indexMCP = p(5),
                middleTip = p(12), middlePIP = p(10), middleMCP = p(9),
                ringTip = p(16), ringPIP = p(14),
                littleTip = p(20), littlePIP = p(18),
            )
        }
    }
}

/** Classifies a pose from the joints (stateless; see [HandPoseGestureDetector]). */
object HandPoseClassifier {
    /** How much more dominant one axis must be than the other to count as horizontal or vertical. */
    private const val AXIS_DOMINANCE = 1.3

    private fun d(a: Pt, b: Pt) = hypot(a.x - b.x, a.y - b.y)

    fun classify(j: HandJoints): HandPose? {
        val wrist = j.wrist ?: return null
        val palmRef = j.middleMCP ?: j.indexMCP ?: return null
        val size = d(wrist, palmRef)
        if (size <= 0) return null

        /** true extended, false curled, null no data. */
        fun extended(tip: Pt?, pip: Pt?): Boolean? {
            if (tip == null || pip == null) return null
            val ratio = d(tip, wrist) / max(d(pip, wrist), 1e-9)
            return when {
                ratio > 1.15 -> true
                ratio < 1.05 -> false
                else -> null
            }
        }
        val index = extended(j.indexTip, j.indexPIP)
        val others = listOf(extended(j.middleTip, j.middlePIP), extended(j.ringTip, j.ringPIP), extended(j.littleTip, j.littlePIP))
        val othersCurled = others.count { it == false }
        val othersExtended = others.any { it == true }

        // ✋ Open palm: all four fingers extended.
        if (index == true && others.all { it == true }) return HandPose.OPEN_PALM

        fun horizontal(base: Pt, tip: Pt, minLength: Double): HandPose? {
            val dx = tip.x - base.x
            val dy = tip.y - base.y
            if (hypot(dx, dy) < minLength || abs(dx) <= abs(dy) * AXIS_DOMINANCE) return null
            return if (dx > 0) HandPose.POINT_RIGHT else HandPose.POINT_LEFT
        }

        // 👉 Index finger pointing with the rest curled.
        if (index == true && !othersExtended && othersCurled >= 2) {
            val tip = j.indexTip
            val base = j.indexMCP ?: j.indexPIP
            if (tip != null && base != null) horizontal(base, tip, size * 0.45)?.let { return it }
        }

        // Closed fist: the thumb decides (up = 👍, sideways = 👉/👈).
        if (index != false || othersExtended || othersCurled < 2) return null
        val tip = j.thumbTip ?: return null
        val base = j.thumbMP ?: j.thumbIP ?: return null
        // The thumb must stick out of the fist.
        val knuckle = j.indexMCP ?: palmRef
        if (d(tip, knuckle) < size * 0.55) return null
        val dx = tip.x - base.x
        val dy = tip.y - base.y
        if (hypot(dx, dy) < size * 0.25) return null
        if (dy > 0 && dy > abs(dx) * AXIS_DOMINANCE) return HandPose.THUMB_UP
        if (abs(dx) > abs(dy) * AXIS_DOMINANCE) return if (dx > 0) HandPose.POINT_RIGHT else HandPose.POINT_LEFT
        return null
    }
}

/**
 * Turns per-frame poses into commands: the pose must be held for a moment (avoids false positives while moving the
 * hand), fires only once per gesture and re-arms when the pose changes or the hand drops. Times in seconds.
 */
class HandPoseGestureDetector(
    /** How long 👉 👈 👍 must be held. */
    private val holdTime: Double = 0.4,
    /** Time for ✋ (longer: the palm shows up when moving the hand into or out of frame). */
    private val palmHoldTime: Double = 0.8,
    /** Detection gaps tolerated without losing the pose (stray misclassified frames). */
    private val dropoutTolerance: Double = 0.2,
    private val cooldown: Double = 0.8,
) {
    private var current: HandPose? = null
    private var since = 0.0
    private var lastSeen = Double.NEGATIVE_INFINITY
    private var fired = false
    private var lastFire = Double.NEGATIVE_INFINITY

    fun feed(pose: HandPose?, time: Double): HandsFreeCommand? {
        if (pose != null && pose == current) {
            lastSeen = time
        } else if (time - lastSeen > dropoutTolerance || current == null) {
            // Confirmed pose change (or hand gone): re-arm.
            current = pose
            since = time
            lastSeen = if (pose == null) Double.NEGATIVE_INFINITY else time
            fired = false
            return null
        } else {
            return null // Stray different frame: ignored.
        }
        val pose0 = current ?: return null
        if (fired || time - lastFire < cooldown) return null
        val hold = if (pose0 == HandPose.OPEN_PALM) palmHoldTime else holdTime
        if (time - since < hold) return null
        fired = true
        lastFire = time
        return pose0.command
    }

    fun reset() {
        current = null
        since = 0.0
        lastSeen = Double.NEGATIVE_INFINITY
        fired = false
        lastFire = Double.NEGATIVE_INFINITY
    }
}

/**
 * **Mouth wide open** → [HandsFreeCommand.TOGGLE_INGREDIENTS] (face control). Receives how open the mouth is per
 * frame (0 closed … 1 fully open; MediaPipe's `jawOpen` blendshape). Counts when it stays over [openThreshold] for
 * [holdTime] (talking or chewing opens less and for less time); it must close (below [closedThreshold]) to re-arm.
 */
class MouthOpenDetector(
    val openThreshold: Double = DEFAULT_OPEN_THRESHOLD,
    private val closedThreshold: Double = 0.25,
    private val holdTime: Double = 0.3,
    private val cooldown: Double = 1.0,
) {
    private var armed = false
    private var openSince: Double? = null
    private var lastFire = Double.NEGATIVE_INFINITY

    fun feed(open: Double?, time: Double): HandsFreeCommand? {
        if (open == null || !open.isFinite()) {
            armed = false
            openSince = null
            return null
        }
        if (open < closedThreshold) {
            armed = true
            openSince = null
            return null
        }
        if (!armed || open < openThreshold) {
            openSince = null
            return null
        }
        val since = openSince ?: time
        openSince = since
        if (time - since < holdTime || time - lastFire < cooldown) return null
        armed = false
        openSince = null
        lastFire = time
        return HandsFreeCommand.TOGGLE_INGREDIENTS
    }

    companion object {
        const val DEFAULT_OPEN_THRESHOLD = 0.55
    }
}

/**
 * **Wink face control**: right-eye wink → [HandsFreeCommand.NEXT], left-eye wink → [HandsFreeCommand.PREVIOUS].
 *
 * Receives, per frame, the closure of each of the **user's** eyes (0 open … 1 closed; MediaPipe's `eyeBlink*`
 * blendshapes). Designed for subtle winks and for the other eye closing a bit too: values are measured over each
 * eye's rest level (the median of the last calm [REST_WINDOW] seconds: camera rest readings are noisy and often well
 * above 0, so neither the minimum nor 0 works); each eyelid movement is an episode classified at its end by the peaks
 * (dominant eye over [closeDelta], beating the other by [minAsymmetry], the other under [maxOtherRatio] of it). A
 * blink (similar peaks) doesn't count. Duration between [minWinkDuration] and [maxWinkDuration]; [cooldown] between
 * two commands. With no face (null) the episode is discarded.
 */
class WinkGestureDetector(
    val closeDelta: Double = DEFAULT_CLOSE_DELTA,
    private val minAsymmetry: Double = DEFAULT_MIN_ASYMMETRY,
    private val reopenDelta: Double = DEFAULT_REOPEN_DELTA,
    private val maxOtherRatio: Double = DEFAULT_MAX_OTHER_RATIO,
    private val minWinkDuration: Double = 0.08,
    private val maxWinkDuration: Double = 1.3,
    private val cooldown: Double = 0.7,
) {
    private sealed interface State {
        /** Waiting for both eyes to return to rest. */
        data object WaitingForOpenEyes : State
        data object Ready : State
        /** Eyelids moving since [since], with each eye's peak. */
        data class Episode(val since: Double, val peakLeft: Double, val peakRight: Double) : State
    }

    private var state: State = State.WaitingForOpenEyes
    private var lastFire = Double.NEGATIVE_INFINITY
    var baselineLeft: Double? = null
        private set
    var baselineRight: Double? = null
        private set
    private val rest = ArrayDeque<Triple<Double, Double, Double>>()

    /** Closure of each eye over its rest level (0 = as at rest), for a meter. */
    fun relative(left: Double, right: Double): Pair<Double, Double> =
        max(0.0, left - (baselineLeft ?: 0.0)) to max(0.0, right - (baselineRight ?: 0.0))

    /** [left] / [right]: closure (0…1) of the user's left / right eye, or null with no face. */
    fun feed(left: Double?, right: Double?, time: Double): HandsFreeCommand? {
        if (left == null || right == null || !left.isFinite() || !right.isFinite()) {
            state = State.WaitingForOpenEyes
            return null
        }
        val bl = min(baselineLeft ?: left, MAX_BASELINE)
        val br = min(baselineRight ?: right, MAX_BASELINE)
        baselineLeft = bl
        baselineRight = br
        val l = left - bl
        val r = right - br
        val atRest = l < reopenDelta && r < reopenDelta

        when (val s = state) {
            State.WaitingForOpenEyes -> {
                if (atRest) state = State.Ready
                learn(left, right, time)
                return null
            }
            State.Ready -> {
                if (atRest) learn(left, right, time) else state = State.Episode(time, l, r)
                return null
            }
            is State.Episode -> {
                val pl = max(s.peakLeft, l)
                val pr = max(s.peakRight, r)
                if (time - s.since > maxWinkDuration) {
                    state = State.WaitingForOpenEyes // Eye closed for too long.
                    return null
                }
                // Ends when the dominant eye returns to rest (the other may lag a bit).
                val dominantRight = pr >= pl
                val dominantNow = if (dominantRight) r else l
                if (dominantNow >= reopenDelta) {
                    state = State.Episode(s.since, pl, pr)
                    return null
                }
                state = if (atRest) State.Ready else State.WaitingForOpenEyes
                val peak = if (dominantRight) pr else pl
                val other = if (dominantRight) pl else pr
                if (peak < closeDelta || peak - other < minAsymmetry || other > peak * maxOtherRatio ||
                    time - s.since < minWinkDuration || time - lastFire < cooldown
                ) return null
                lastFire = time
                return if (dominantRight) HandsFreeCommand.NEXT else HandsFreeCommand.PREVIOUS
            }
        }
    }

    /** Rest level = median of the calm frames of the last [REST_WINDOW] seconds (not during an eyelid episode). */
    private fun learn(left: Double, right: Double, time: Double) {
        rest.addLast(Triple(time, left, right))
        while (rest.isNotEmpty() && rest.first().first < time - REST_WINDOW) rest.removeFirst()
        baselineLeft = min(MAX_BASELINE, median(rest.map { it.second }))
        baselineRight = min(MAX_BASELINE, median(rest.map { it.third }))
    }

    private fun median(xs: List<Double>): Double {
        val a = xs.sorted()
        val m = a.size / 2
        return if (a.size % 2 == 1) a[m] else (a[m - 1] + a[m]) / 2
    }

    companion object {
        const val DEFAULT_CLOSE_DELTA = 0.2
        const val DEFAULT_MIN_ASYMMETRY = 0.12
        const val DEFAULT_REOPEN_DELTA = 0.1
        const val DEFAULT_MAX_OTHER_RATIO = 0.65
        const val MAX_BASELINE = 0.45
        /** Seconds of calm frames whose median is each eye's rest level. */
        const val REST_WINDOW = 2.5
        /** Default face-control sensitivity (as on iOS). */
        const val DEFAULT_SENSITIVITY = 1.2
        const val MIN_SENSITIVITY = 0.6
        const val MAX_SENSITIVITY = 2.2

        /** Scales sensitivity: 1 = default, >1 = subtler gestures, <1 = more pronounced ones needed. */
        fun withSensitivity(sensitivity: Double): WinkGestureDetector {
            val s = sensitivity.coerceIn(0.4, 2.5)
            val k = 1 / s
            return WinkGestureDetector(
                closeDelta = DEFAULT_CLOSE_DELTA * k,
                minAsymmetry = DEFAULT_MIN_ASYMMETRY * k,
                reopenDelta = DEFAULT_REOPEN_DELTA * max(k, 0.7),
                maxOtherRatio = min(0.8, DEFAULT_MAX_OTHER_RATIO + (s - 1) * 0.12),
            )
        }
    }
}

/** Face-control signals for one frame: closure of the user's eyes and how open the mouth is (0…1 each). */
data class FaceSignals(val leftEye: Double, val rightEye: Double, val mouth: Double) {
    companion object {
        /**
         * MediaPipe's blendshape eye sides follow the face, not the image (checked on a Pixel 8 and on a webcam,
         * unlike ARKit on iOS): on a raw front-camera frame `eyeBlinkLeft` is the **user's left** eye.
         */
        const val BLENDSHAPES_ARE_IMAGE_SIDED = false

        /** From MediaPipe face landmarker blendshapes (`eyeBlinkLeft`, `eyeBlinkRight`, `jawOpen`). */
        fun fromBlendshapes(scores: Map<String, Float>, mirrored: Boolean = false): FaceSignals? {
            val blinkLeft = scores["eyeBlinkLeft"]?.toDouble() ?: return null
            val blinkRight = scores["eyeBlinkRight"]?.toDouble() ?: return null
            val jaw = scores["jawOpen"]?.toDouble() ?: 0.0
            // Face-sided names on a raw frame; mirroring the frame swaps them.
            val swap = BLENDSHAPES_ARE_IMAGE_SIDED != mirrored
            return if (swap) FaceSignals(blinkRight, blinkLeft, jaw) else FaceSignals(blinkLeft, blinkRight, jaw)
        }
    }
}
