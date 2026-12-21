@file:OptIn(androidx.compose.material3.ExperimentalMaterial3ExpressiveApi::class)

package com.panko.ui.cook

import android.Manifest
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import android.provider.Settings
import android.util.Log
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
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
import androidx.lifecycle.compose.LocalLifecycleOwner
import com.panko.app.R
import com.panko.core.HandsFreeCommand
import com.panko.data.HandsFreeMode
import com.panko.ui.components.rememberAppContainer
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.launch

/**
 * Camera hands-free (Settings → Cook mode → Hands-free: face or hand), as iOS HandsFree.swift. The camera and the
 * landmark detection are flavor-specific ([CameraHandsFreeBackend]; the full flavor's MediaPipeHandsFree: the front
 * camera at low resolution, ~15 analysed frames per second, MediaPipe on the device; the foss flavor has none, so
 * the option is hidden). Frames never leave the phone and nothing is recorded. The camera only runs while cook mode
 * is on screen and the app is in the foreground and is released when cook mode closes.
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
        val backend = HandsFreeMode.cameraBackend
        if (backend != null) {
            DisposableEffect(mode, lifecycleOwner) {
                val session = backend.start(context, lifecycleOwner, mode, sensitivity.toDouble(), state) { currentOnCommand(it) }
                onDispose { session.stop() }
            }
            // Sensitivity changes don't restart the camera.
            LaunchedEffect(sensitivity) { backend.setSensitivity(sensitivity.toDouble()) }
        }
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
 * Makes sure [mode]'s model is on the device ([CameraHandsFreeBackend.ensureModel]): while it downloads, just a loader;
 * if it fails (offline…), a friendly error with Retry or turning hands-free off. True once the model is there (or
 * [mode] doesn't use the camera, or this build has no camera hands-free). Used where the mode is chosen (Settings) and
 * by cook mode.
 */
@Composable
fun rememberHandsFreeModelReady(mode: HandsFreeMode, onTurnOff: () -> Unit): Boolean {
    val context = LocalContext.current
    val backend = HandsFreeMode.cameraBackend
    val model = mode.takeIf { it.usesCamera && backend != null && HandsFreeMode.cameraSupported }
    val serverUrl = rememberAppContainer().accountStore.serverUrl
    var ready by remember(model) { mutableStateOf(model == null || backend?.isModelReady(context, model) != false) }
    var failed by remember(model) { mutableStateOf(false) }
    if (model != null && backend != null && !ready && !failed) {
        LaunchedEffect(model) {
            val result = runCatching { backend.ensureModel(context.applicationContext, model, serverUrl) }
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
