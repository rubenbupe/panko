package com.panko.ui.cook

import android.content.Context
import android.graphics.Bitmap
import android.graphics.Matrix
import android.os.SystemClock
import android.util.Log
import android.util.Size
import androidx.camera.core.CameraSelector
import androidx.camera.core.ImageAnalysis
import androidx.camera.core.ImageProxy
import androidx.camera.core.resolutionselector.ResolutionSelector
import androidx.camera.core.resolutionselector.ResolutionStrategy
import androidx.camera.lifecycle.ProcessCameraProvider
import androidx.core.content.ContextCompat
import androidx.lifecycle.LifecycleOwner
import com.google.mediapipe.framework.image.BitmapImageBuilder
import com.google.mediapipe.tasks.core.BaseOptions
import com.google.mediapipe.tasks.core.Delegate
import com.google.mediapipe.tasks.vision.core.RunningMode
import com.google.mediapipe.tasks.vision.facelandmarker.FaceLandmarker
import com.google.mediapipe.tasks.vision.handlandmarker.HandLandmarker
import com.panko.core.FaceSignals
import com.panko.core.HandJoints
import com.panko.core.HandPoseClassifier
import com.panko.core.HandPoseGestureDetector
import com.panko.core.HandsFreeCommand
import com.panko.core.MouthOpenDetector
import com.panko.core.WinkGestureDetector
import com.panko.data.HandsFreeMode
import com.panko.data.HandsFreeModels
import java.util.concurrent.ExecutorService
import java.util.concurrent.Executors

/**
 * Full flavor: camera hands-free with CameraX and MediaPipe's hand / face landmarkers, on the device. The front camera
 * at low resolution (~640×480), ~15 analysed frames per second; models from [HandsFreeModels].
 */
object MediaPipeHandsFree : CameraHandsFreeBackend {
    override fun isModelReady(context: Context, mode: HandsFreeMode): Boolean =
        HandsFreeModels.forMode(mode)?.let { HandsFreeModels.isReady(context, it) } ?: true

    override suspend fun ensureModel(context: Context, mode: HandsFreeMode, serverUrl: String?) {
        HandsFreeModels.forMode(mode)?.let { HandsFreeModels.ensure(context, it, serverUrl) }
    }

    override fun start(
        context: Context,
        owner: LifecycleOwner,
        mode: HandsFreeMode,
        sensitivity: Double,
        state: CameraHandsFreeState,
        emit: (HandsFreeCommand) -> Unit,
    ): CameraHandsFreeBackend.Session {
        val engine = HandsFreeCameraEngine(context, mode, sensitivity, state, emit)
        engine.start(owner)
        return CameraHandsFreeBackend.Session(engine::stop)
    }

    override fun setSensitivity(value: Double) {
        HandsFreeCameraEngine.sensitivity = value
    }
}

/** CameraX front camera → MediaPipe on its own thread; every mutable field is touched only from [executor]. */
internal class HandsFreeCameraEngine(
    private val context: Context,
    private val mode: HandsFreeMode,
    initialSensitivity: Double,
    private val state: CameraHandsFreeState,
    private val emit: (HandsFreeCommand) -> Unit,
) {
    private val executor: ExecutorService = Executors.newSingleThreadExecutor()
    private val main = ContextCompat.getMainExecutor(context)
    private var provider: ProcessCameraProvider? = null
    private var analysis: ImageAnalysis? = null
    @Volatile private var stopped = false

    private var hands: HandLandmarker? = null
    private var faces: FaceLandmarker? = null
    private val pose = HandPoseGestureDetector()
    private var appliedSensitivity = initialSensitivity
    private var wink = WinkGestureDetector.withSensitivity(initialSensitivity)
    private val mouth = MouthOpenDetector()
    private var lastFrame = 0L
    private var lastTracking: Boolean? = null

    init {
        sensitivity = initialSensitivity
    }

    fun start(owner: LifecycleOwner) {
        val future = ProcessCameraProvider.getInstance(context)
        future.addListener({
            if (stopped) return@addListener
            val p = runCatching { future.get() }.getOrNull()
            if (p == null || !runCatching { p.hasCamera(CameraSelector.DEFAULT_FRONT_CAMERA) }.getOrDefault(false)) {
                state.status = CameraHandsFreeState.Status.UNAVAILABLE
                return@addListener
            }
            val selector = ResolutionSelector.Builder()
                .setResolutionStrategy(ResolutionStrategy(Size(640, 480), ResolutionStrategy.FALLBACK_RULE_CLOSEST_LOWER_THEN_HIGHER))
                .build()
            val a = ImageAnalysis.Builder()
                .setResolutionSelector(selector)
                .setBackpressureStrategy(ImageAnalysis.STRATEGY_KEEP_ONLY_LATEST)
                .setOutputImageFormat(ImageAnalysis.OUTPUT_IMAGE_FORMAT_RGBA_8888)
                .build()
            a.setAnalyzer(executor, ::analyze)
            try {
                p.bindToLifecycle(owner, CameraSelector.DEFAULT_FRONT_CAMERA, a)
                provider = p
                analysis = a
                state.status = CameraHandsFreeState.Status.RUNNING
            } catch (e: Exception) {
                Log.w(TAG, "bind camera", e)
                state.status = CameraHandsFreeState.Status.UNAVAILABLE
            }
        }, main)
    }

    fun stop() {
        stopped = true
        analysis?.let { a ->
            a.clearAnalyzer()
            provider?.unbind(a)
        }
        analysis = null
        if (state.status == CameraHandsFreeState.Status.RUNNING) state.status = CameraHandsFreeState.Status.IDLE
        state.tracking = false
        executor.execute {
            runCatching { hands?.close() }
            runCatching { faces?.close() }
            hands = null
            faces = null
        }
        executor.shutdown()
    }

    private fun analyze(image: ImageProxy) {
        image.use { frame ->
            if (stopped) return
            val now = SystemClock.elapsedRealtime()
            // ~15 fps is enough for these gestures and spares the battery.
            if (now - lastFrame < FRAME_INTERVAL_MS) return
            lastFrame = now
            val bitmap = runCatching { upright(frame) }.getOrNull() ?: return
            val time = now / 1000.0
            val (seen, command) = try {
                if (mode == HandsFreeMode.HAND) detectHand(bitmap, now, time) else detectFace(bitmap, now, time)
            } catch (e: Exception) {
                Log.w(TAG, "landmarker", e)
                if (hands == null && faces == null) {
                    // The model couldn't load: release the camera too.
                    stopped = true
                    main.execute {
                        analysis?.let { a -> provider?.unbind(a) }
                        state.status = CameraHandsFreeState.Status.UNAVAILABLE
                    }
                }
                return
            }
            if (seen != lastTracking) {
                lastTracking = seen
                main.execute { state.tracking = seen }
            }
            if (command != null) main.execute {
                if (!stopped) {
                    state.pulse++
                    emit(command)
                }
            }
        }
    }

    private fun detectHand(bitmap: Bitmap, ms: Long, time: Double): Pair<Boolean, HandsFreeCommand?> {
        val landmarker = hands ?: HandLandmarker.createFromOptions(
            context,
            HandLandmarker.HandLandmarkerOptions.builder()
                .setBaseOptions(BaseOptions.builder().setModelAssetBuffer(HandsFreeModels.buffer(context, HandsFreeModels.Model.HAND)).setDelegate(Delegate.CPU).build())
                .setRunningMode(RunningMode.VIDEO)
                .setNumHands(1)
                .build(),
        ).also { hands = it }
        val result = landmarker.detectForVideo(BitmapImageBuilder(bitmap).build(), ms)
        val hand = result.landmarks().firstOrNull()
        val joints = hand?.let { l -> HandJoints.fromLandmarks(l.map { it.x() }, l.map { it.y() }, bitmap.width, bitmap.height) }
        return (joints != null) to pose.feed(joints?.let(HandPoseClassifier::classify), time)
    }

    private fun detectFace(bitmap: Bitmap, ms: Long, time: Double): Pair<Boolean, HandsFreeCommand?> {
        val landmarker = faces ?: FaceLandmarker.createFromOptions(
            context,
            FaceLandmarker.FaceLandmarkerOptions.builder()
                .setBaseOptions(BaseOptions.builder().setModelAssetBuffer(HandsFreeModels.buffer(context, HandsFreeModels.Model.FACE)).setDelegate(Delegate.CPU).build())
                .setRunningMode(RunningMode.VIDEO)
                .setNumFaces(1)
                .setOutputFaceBlendshapes(true)
                .build(),
        ).also { faces = it }
        if (sensitivity != appliedSensitivity) {
            appliedSensitivity = sensitivity
            wink = WinkGestureDetector.withSensitivity(sensitivity)
        }
        val result = landmarker.detectForVideo(BitmapImageBuilder(bitmap).build(), ms)
        val shapes = result.faceBlendshapes().orElse(null)?.firstOrNull()
        val signals = shapes?.let { list -> FaceSignals.fromBlendshapes(list.associate { it.categoryName() to it.score() }) }
        val winked = wink.feed(signals?.leftEye, signals?.rightEye, time)
        val jaw = mouth.feed(signals?.mouth, time)
        return (signals != null) to (winked ?: jaw)
    }

    /** The frame upright (as the camera sees it, not mirrored), so landmark x/y match the user's view. */
    private fun upright(frame: ImageProxy): Bitmap {
        val raw = frame.toBitmap()
        val degrees = frame.imageInfo.rotationDegrees
        if (degrees == 0) return raw
        val matrix = Matrix().apply { postRotate(degrees.toFloat()) }
        return Bitmap.createBitmap(raw, 0, 0, raw.width, raw.height, matrix, false)
    }

    companion object {
        private const val TAG = "PankoHandsFree"
        private const val FRAME_INTERVAL_MS = 66L
        /** Face-control sensitivity, read on the analysis thread (changes don't restart the camera). */
        @Volatile var sensitivity: Double = WinkGestureDetector.DEFAULT_SENSITIVITY
    }
}
