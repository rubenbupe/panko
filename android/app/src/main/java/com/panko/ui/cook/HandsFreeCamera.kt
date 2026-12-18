@file:OptIn(androidx.compose.material3.ExperimentalMaterial3ExpressiveApi::class)

package com.panko.ui.cook

import android.Manifest
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.graphics.Bitmap
import android.graphics.Matrix
import android.net.Uri
import android.os.SystemClock
import android.provider.Settings
import android.util.Log
import android.util.Size
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.camera.core.CameraSelector
import androidx.camera.core.ImageAnalysis
import androidx.camera.core.ImageProxy
import androidx.camera.core.resolutionselector.ResolutionSelector
import androidx.camera.core.resolutionselector.ResolutionStrategy
import androidx.camera.lifecycle.ProcessCameraProvider
import androidx.compose.animation.core.Animatable
import androidx.compose.animation.core.Spring
import androidx.compose.animation.core.spring
import androidx.compose.animation.core.tween
import androidx.compose.foundation.border
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.Face
import androidx.compose.material.icons.outlined.PanTool
import androidx.compose.material.icons.outlined.WavingHand
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Icon
import androidx.compose.material3.LoadingIndicator
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.Stable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.scale
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.hapticfeedback.HapticFeedbackType
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalHapticFeedback
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.window.Dialog
import androidx.core.content.ContextCompat
import androidx.lifecycle.LifecycleOwner
import androidx.lifecycle.compose.LocalLifecycleOwner
import com.google.mediapipe.framework.image.BitmapImageBuilder
import com.google.mediapipe.tasks.core.BaseOptions
import com.google.mediapipe.tasks.core.Delegate
import com.google.mediapipe.tasks.vision.core.RunningMode
import com.google.mediapipe.tasks.vision.facelandmarker.FaceLandmarker
import com.google.mediapipe.tasks.vision.handlandmarker.HandLandmarker
import com.panko.app.R
import com.panko.core.FaceSignals
import com.panko.core.HandJoints
import com.panko.core.HandPoseClassifier
import com.panko.core.HandPoseGestureDetector
import com.panko.core.HandsFreeCommand
import com.panko.core.MouthOpenDetector
import com.panko.core.WinkGestureDetector
import com.panko.data.HandsFreeMode
import com.panko.data.HandsFreeModels
import com.panko.ui.components.rememberAppContainer
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.launch
import java.util.concurrent.ExecutorService
import java.util.concurrent.Executors

/**
 * Camera hands-free (Settings → Cook mode → Hands-free: face or hand), as iOS HandsFree.swift: the front camera at
 * low resolution (~640×480), ~15 analysed frames per second, MediaPipe's hand or face landmarker on the device. Frames
 * never leave the phone and nothing is recorded. The camera only runs while cook mode is on screen and the app is in
 * the foreground (CameraX bound to the screen's lifecycle) and is released when cook mode closes.
 */
@Stable
class CameraHandsFreeState {
    enum class Status { IDLE, RUNNING, DENIED, UNAVAILABLE }

    var status by mutableStateOf(Status.IDLE)
        internal set
    /** The face / hand is visible right now. */
    var tracking by mutableStateOf(false)
        internal set
    /** Increases with each recognised gesture (indicator pulse and haptics). */
    var pulse by mutableIntStateOf(0)
        internal set
}

/**
 * Runs camera hands-free for [mode] (FACE or HAND; anything else stops it) and calls [onCommand] on the main thread.
 * Asks for the camera permission with an explanation first; if it's refused, [onTurnOff] lets the user switch it off.
 */
@Composable
fun rememberCameraHandsFree(
    mode: HandsFreeMode,
    sensitivity: Float,
    onCommand: (HandsFreeCommand) -> Unit,
    onTurnOff: () -> Unit,
): CameraHandsFreeState {
    val state = remember { CameraHandsFreeState() }
    val context = LocalContext.current
    val lifecycleOwner = LocalLifecycleOwner.current
    val currentOnCommand by rememberUpdatedState(onCommand)
    val camera = mode.usesCamera && HandsFreeMode.cameraSupported
    var granted by remember { mutableStateOf(hasCameraPermission(context)) }
    var explain by remember { mutableStateOf(false) }
    val launcher = rememberLauncherForActivityResult(ActivityResultContracts.RequestPermission()) { ok ->
        granted = ok
        if (!ok) state.status = CameraHandsFreeState.Status.DENIED
    }
    LaunchedEffect(camera) {
        granted = hasCameraPermission(context)
        if (camera && !granted) explain = true
        if (!camera) state.status = CameraHandsFreeState.Status.IDLE
    }

    // The model is downloaded the first time (normally already when the mode was chosen in Settings).
    val modelReady = rememberHandsFreeModelReady(if (camera && granted) mode else HandsFreeMode.OFF, onTurnOff)
    if (camera && granted && modelReady) {
        DisposableEffect(mode, lifecycleOwner) {
            val engine = HandsFreeCameraEngine(context, mode, sensitivity.toDouble(), state) { currentOnCommand(it) }
            engine.start(lifecycleOwner)
            onDispose { engine.stop() }
        }
        // Sensitivity changes don't restart the camera.
        LaunchedEffect(sensitivity) { HandsFreeCameraEngine.sensitivity = sensitivity.toDouble() }
    }

    if (camera && explain) {
        AlertDialog(
            onDismissRequest = { explain = false; onTurnOff() },
            title = { Text(stringResource(R.string.hands_free_camera_title)) },
            text = { Text(stringResource(R.string.hands_free_camera_explain)) },
            confirmButton = {
                TextButton(onClick = { explain = false; launcher.launch(Manifest.permission.CAMERA) }) {
                    Text(stringResource(R.string.common_continue))
                }
            },
            dismissButton = { TextButton(onClick = { explain = false; onTurnOff() }) { Text(stringResource(R.string.hands_free_turn_off)) } },
        )
    }
    if (camera && state.status == CameraHandsFreeState.Status.DENIED) {
        AlertDialog(
            onDismissRequest = { state.status = CameraHandsFreeState.Status.IDLE; onTurnOff() },
            title = { Text(stringResource(R.string.hands_free_denied_title)) },
            text = { Text(stringResource(R.string.hands_free_denied)) },
            confirmButton = {
                TextButton(onClick = {
                    state.status = CameraHandsFreeState.Status.IDLE
                    context.startActivity(
                        Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.fromParts("package", context.packageName, null))
                            .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK),
                    )
                }) { Text(stringResource(R.string.hands_free_open_settings)) }
            },
            dismissButton = {
                TextButton(onClick = { state.status = CameraHandsFreeState.Status.IDLE; onTurnOff() }) {
                    Text(stringResource(R.string.hands_free_turn_off))
                }
            },
        )
    }
    // Permission granted from system settings while cook mode was open.
    DisposableEffect(lifecycleOwner, camera) {
        val observer = androidx.lifecycle.LifecycleEventObserver { _, event ->
            if (event == androidx.lifecycle.Lifecycle.Event.ON_RESUME && camera) granted = hasCameraPermission(context)
        }
        lifecycleOwner.lifecycle.addObserver(observer)
        onDispose { lifecycleOwner.lifecycle.removeObserver(observer) }
    }
    return state
}

/**
 * Makes sure [mode]'s MediaPipe model is on the device ([HandsFreeModels]): while it downloads, just a loader; if it
 * fails (offline…), a friendly error with Retry or turning hands-free off. True once the model is there (or [mode]
 * doesn't use the camera). Used where the mode is chosen (Settings) and by cook mode.
 */
@Composable
fun rememberHandsFreeModelReady(mode: HandsFreeMode, onTurnOff: () -> Unit): Boolean {
    val context = LocalContext.current
    val model = HandsFreeModels.forMode(mode)?.takeIf { HandsFreeMode.cameraSupported }
    val serverUrl = rememberAppContainer().accountStore.serverUrl
    var ready by remember(model) { mutableStateOf(model == null || HandsFreeModels.isReady(context, model)) }
    var failed by remember(model) { mutableStateOf(false) }
    if (model != null && !ready && !failed) {
        LaunchedEffect(model) {
            val result = runCatching { HandsFreeModels.ensure(context.applicationContext, model, serverUrl) }
            result.exceptionOrNull()?.let { Log.w("PankoHandsFree", "model download", it) }
            ready = result.isSuccess
            failed = result.isFailure
        }
        val label = stringResource(R.string.hands_free_model_loading)
        Dialog(onDismissRequest = onTurnOff) {
            Surface(shape = MaterialTheme.shapes.extraLarge, color = MaterialTheme.colorScheme.surfaceContainerHigh) {
                LoadingIndicator(Modifier.padding(24.dp).size(48.dp).semantics { contentDescription = label })
            }
        }
    }
    if (failed) {
        AlertDialog(
            onDismissRequest = { failed = false; onTurnOff() },
            title = { Text(stringResource(R.string.hands_free_model_failed_title)) },
            text = { Text(stringResource(R.string.hands_free_model_failed)) },
            confirmButton = { TextButton(onClick = { failed = false }) { Text(stringResource(R.string.common_retry)) } },
            dismissButton = { TextButton(onClick = { failed = false; onTurnOff() }) { Text(stringResource(R.string.hands_free_turn_off)) } },
        )
    }
    return model == null || ready
}

private fun hasCameraPermission(context: Context) =
    ContextCompat.checkSelfPermission(context, Manifest.permission.CAMERA) == PackageManager.PERMISSION_GRANTED

/** CameraX front camera → MediaPipe on its own thread; every mutable field is touched only from [executor]. */
private class HandsFreeCameraEngine(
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

// ---------- UI ----------

/**
 * Small indicator in cook mode's top bar while camera hands-free runs: a dot (green = it sees you, amber = it can't
 * find you) and the mode's icon. It bounces with a ring each time a gesture fires; tapping it opens the help.
 */
@Composable
fun HandsFreeIndicator(mode: HandsFreeMode, state: CameraHandsFreeState, onClick: () -> Unit) {
    val haptics = LocalHapticFeedback.current
    val scale = remember { Animatable(1f) }
    val ring = remember { Animatable(0f) }
    // Only gestures recognised while it's shown (not an earlier one when it reappears).
    val shownAt = remember { state.pulse }
    LaunchedEffect(state.pulse) {
        if (state.pulse == shownAt) return@LaunchedEffect
        haptics.performHapticFeedback(HapticFeedbackType.Confirm)
        ring.snapTo(1f)
        coroutineScope {
            launch { scale.animateTo(1.25f, tween(110)); scale.animateTo(1f, spring(Spring.DampingRatioMediumBouncy)) }
            launch { ring.animateTo(0f, tween(550)) }
        }
    }
    val label = stringResource(if (state.tracking) R.string.hands_free_tracking else R.string.hands_free_searching)
    Box(contentAlignment = Alignment.Center) {
        Box(
            Modifier.size(40.dp).scale(1f + 0.4f * (1f - ring.value)).alpha(ring.value)
                .border(3.dp, MaterialTheme.colorScheme.primary, CircleShape),
        )
        Surface(
            onClick = onClick,
            shape = CircleShape,
            color = MaterialTheme.colorScheme.surfaceContainerHighest,
            modifier = Modifier.scale(scale.value).semantics { contentDescription = label },
        ) {
            Row(
                Modifier.padding(horizontal = 10.dp, vertical = 6.dp),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(6.dp),
            ) {
                Box(
                    Modifier.size(8.dp).background(
                        if (state.tracking) Color(0xFF34A853) else Color(0xFFF29900),
                        CircleShape,
                    ),
                )
                Icon(handsFreeIcon(mode), null, Modifier.size(18.dp))
            }
        }
    }
}

fun handsFreeIcon(mode: HandsFreeMode) = when (mode) {
    HandsFreeMode.FACE -> Icons.Outlined.Face
    HandsFreeMode.HAND -> Icons.Outlined.PanTool
    HandsFreeMode.OFF -> Icons.Outlined.WavingHand
}

/** Label of each hands-free mode (Settings and the cook mode menu). */
fun handsFreeModeLabelRes(mode: HandsFreeMode) = when (mode) {
    HandsFreeMode.OFF -> R.string.hands_free_off
    HandsFreeMode.FACE -> R.string.hands_free_face
    HandsFreeMode.HAND -> R.string.hands_free_hand
}

/** How each mode is used (one line, as iOS's menu subtitles). */
@Composable
fun handsFreeModeHint(mode: HandsFreeMode): String? = when (mode) {
    HandsFreeMode.OFF -> null
    HandsFreeMode.FACE -> stringResource(R.string.hands_free_face_hint)
    HandsFreeMode.HAND -> stringResource(R.string.hands_free_hand_hint)
}

/** Hands-free help: what each gesture does, plus the privacy note. */
@Composable
fun HandsFreeHelpDialog(onDismiss: () -> Unit) {
    val rows = listOf(
        R.string.hands_free_face to listOf(
            R.string.hands_free_help_wink_right, R.string.hands_free_help_wink_left,
            R.string.hands_free_help_mouth, R.string.hands_free_help_blink,
        ),
        R.string.hands_free_hand to listOf(
            R.string.hands_free_help_point_right, R.string.hands_free_help_point_left,
            R.string.hands_free_help_thumb_up, R.string.hands_free_help_palm,
        ),
        R.string.hands_free_help_tips to listOf(R.string.hands_free_help_stand, R.string.hands_free_help_light, R.string.hands_free_help_dot),
    )
    AlertDialog(
        onDismissRequest = onDismiss,
        title = { Text(stringResource(R.string.settings_hands_free)) },
        text = {
            Column(Modifier.verticalScroll(rememberScrollState()), verticalArrangement = Arrangement.spacedBy(12.dp)) {
                Text(stringResource(R.string.hands_free_privacy), style = MaterialTheme.typography.bodyMedium)
                rows.forEach { (title, lines) ->
                    Column(verticalArrangement = Arrangement.spacedBy(4.dp)) {
                        Text(stringResource(title), style = MaterialTheme.typography.titleSmall, fontWeight = FontWeight.SemiBold)
                        lines.forEach { Text("• " + stringResource(it), style = MaterialTheme.typography.bodyMedium) }
                    }
                }
            }
        },
        confirmButton = { TextButton(onClick = onDismiss) { Text(stringResource(R.string.common_ok)) } },
    )
}
