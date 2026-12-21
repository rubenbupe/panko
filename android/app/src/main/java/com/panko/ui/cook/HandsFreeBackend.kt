package com.panko.ui.cook

import android.content.Context
import androidx.lifecycle.LifecycleOwner
import com.panko.core.HandsFreeCommand
import com.panko.data.HandsFreeMode

/**
 * The camera side of hands-free, provided by the build flavor ([com.panko.flavor.Flavor.cameraHandsFree]): the full
 * flavor's MediaPipeHandsFree (src/full), none in the foss flavor. Gesture logic (com.panko.core.HandsFreeGestures)
 * and the UI stay in src/main.
 */
interface CameraHandsFreeBackend {
    /** [mode]'s model is already on the device. */
    fun isModelReady(context: Context, mode: HandsFreeMode): Boolean

    /** Downloads [mode]'s model if needed (from the user's server first); throws if it can't. */
    suspend fun ensureModel(context: Context, mode: HandsFreeMode, serverUrl: String?)

    /**
     * Opens the front camera bound to [owner]'s lifecycle and analyses frames for [mode], updating [state] and calling
     * [emit] on the main thread for each recognised gesture.
     */
    fun start(
        context: Context,
        owner: LifecycleOwner,
        mode: HandsFreeMode,
        sensitivity: Double,
        state: CameraHandsFreeState,
        emit: (HandsFreeCommand) -> Unit,
    ): Session

    /** Face-control sensitivity for the running session (doesn't restart the camera). */
    fun setSensitivity(value: Double)

    fun interface Session {
        fun stop()
    }
}
