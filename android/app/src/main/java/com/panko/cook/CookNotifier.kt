package com.panko.cook

import android.content.Context
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.os.Build
import androidx.core.app.NotificationCompat
import androidx.core.app.NotificationManagerCompat
import com.panko.app.R
import com.panko.core.CookSession
import com.panko.core.DeepLink
import com.panko.core.RecipeText
import com.panko.data.AppPreferences
import com.panko.data.CookSessionStore
import com.panko.data.RecipeRepository
import com.panko.data.db.RecipeEntity
import com.panko.i18n.AppLocale
import com.panko.timer.PankoNotify
import com.panko.timer.RunningTimer
import com.panko.timer.TimerManager
import com.panko.timer.promoted
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.flow.combine
import kotlinx.coroutines.flow.distinctUntilChanged
import kotlinx.coroutines.flow.flatMapLatest
import kotlinx.coroutines.flow.flowOf
import kotlinx.coroutines.flow.map
import kotlinx.coroutines.launch
import java.io.File

/**
 * "Recipe in progress" notification (equivalent to the iOS Live Activity): recipe, "Step N of M", step text,
 * step progress, the next timer and Previous / Next / Finish buttons. No foreground service:
 * it's a regular ongoing notification (promoted to Live Update on Android 16+) rebuilt from the
 * persisted session when the process starts.
 */
class CookNotifier(
    private val context: Context,
    private val store: CookSessionStore,
    private val recipes: RecipeRepository,
    private val timers: TimerManager,
    private val prefs: AppPreferences,
    private val scope: CoroutineScope,
    /** "Finish" from the notification: registers the cook of each recipe (no note, default servings). */
    private val onFinished: suspend (List<RecipeEntity>) -> Unit = {},
) {
    private val manager = NotificationManagerCompat.from(context)
    private var imageCache: Pair<String, Bitmap?>? = null

    private data class Snapshot(val session: CookSession, val recipes: List<RecipeEntity>, val timer: RunningTimer?)

    @OptIn(ExperimentalCoroutinesApi::class)
    fun start() {
        scope.launch {
            combine(store.session, prefs.cookNotification.flow) { s, enabled -> s.takeIf { enabled } }
                .flatMapLatest { session ->
                    if (session == null) {
                        flowOf(null)
                    } else {
                        combine(
                            recipes.observeRecipes().map { all -> all.associateBy { it.id } },
                            // Only the next running timer matters (not every tick).
                            timers.timers.map { list -> list.filter { !it.isPaused }.minByOrNull { it.endsAt } }.distinctUntilChanged(),
                        ) { byId, timer -> Snapshot(session, session.recipeIds.mapNotNull { byId[it] }, timer) }
                    }
                }
                .collect { snap -> if (snap == null) cancel() else render(snap) }
        }
    }

    fun cancel() = manager.cancel(NOTIFICATION_ID)

    /** Notification buttons (they also work with a freshly started process). */
    suspend fun handle(action: String) {
        when (action) {
            ACTION_FINISH -> {
                val session = store.session.value
                store.end()
                if (session != null) {
                    val cooked = session.recipeIds.mapNotNull { recipes.getRecipe(it)?.takeIf { r -> !r.deleted } }
                    runCatching { onFinished(cooked) }
                }
            }
            ACTION_NEXT, ACTION_PREVIOUS -> {
                val session = store.session.value ?: return
                val counts = session.recipeIds.associateWith { id ->
                    recipes.getRecipe(id)?.let { RecipeText.steps(it.stepsText).size } ?: 0
                }
                store.update { s -> if (action == ACTION_NEXT) s.next { counts[it] ?: 0 } else s.previous() }
            }
        }
    }

    @Suppress("MissingPermission")
    private fun render(snap: Snapshot) {
        if (!PankoNotify.canNotify(context)) return
        val session = snap.session
        val recipe = snap.recipes.firstOrNull { it.id == session.currentId } ?: snap.recipes.firstOrNull() ?: run {
            cancel()
            return
        }
        PankoNotify.ensureChannels(context)
        val steps = RecipeText.steps(recipe.stepsText)
        val page = session.page(recipe.id).coerceIn(0, (steps.size - 1).coerceAtLeast(0))
        val step = steps.getOrNull(page)
        val counts = snap.recipes.associate { it.id to RecipeText.steps(it.stepsText).size }
        val stepCount = { id: String -> counts[id] ?: 0 }
        val position = if (steps.isEmpty()) AppLocale.str(R.string.cook_notif_no_steps) else AppLocale.str(R.string.cook_notif_step_of, page + 1, steps.size)
        val stepText = step?.text?.let { if (it.length > MAX_STEP_CHARS) it.take(MAX_STEP_CHARS).trimEnd() + "…" else it }.orEmpty()
        val others = snap.recipes.size - 1

        val b = NotificationCompat.Builder(context, PankoNotify.CHANNEL_COOK)
            .setSmallIcon(R.drawable.ic_stat_cook)
            .setContentTitle(recipe.title.ifBlank { AppLocale.str(R.string.cook_notif_recipe_fallback) })
            .setContentText(if (stepText.isEmpty()) position else "$position · $stepText")
            .setCategory(NotificationCompat.CATEGORY_PROGRESS)
            .setOngoing(true)
            .setOnlyAlertOnce(true)
            .setSilent(true)
            .setVisibility(NotificationCompat.VISIBILITY_PUBLIC)
            .setContentIntent(PankoNotify.openIntent(context, DeepLink.Cook(recipe.id).toUri()))
        // Header (also visible when collapsed): "Step 3 of 8 · +1 recipe".
        val more = when {
            others <= 0 -> null
            else -> AppLocale.plural(R.plurals.cook_notif_more_recipes, others, others)
        }
        b.setSubText(listOfNotNull(position, more).joinToString(" · "))
        loadImage(recipe)?.let(b::setLargeIcon)

        // Next timer: system countdown in the header.
        val timer = snap.timer
        if (timer != null) {
            b.setWhen(timer.endsAt).setShowWhen(true).setUsesChronometer(true).setChronometerCountDown(true)
        } else {
            b.setShowWhen(false)
        }
        val timerLine = timer?.let { "⏱ ${it.label}" }

        val total = steps.size.coerceAtLeast(1)
        val done = if (steps.isEmpty()) 0 else page + 1
        if (Build.VERSION.SDK_INT >= 36) {
            // Live Update: segmented bar (one segment per step) and short text "3/8" in the chip.
            val style = NotificationCompat.ProgressStyle().setProgress(done)
            if (total <= MAX_SEGMENTS) {
                repeat(total) { style.addProgressSegment(NotificationCompat.ProgressStyle.Segment(1)) }
            } else {
                style.addProgressSegment(NotificationCompat.ProgressStyle.Segment(total))
            }
            b.setStyle(style)
            if (timerLine != null) b.setContentText(listOfNotNull(position, timerLine).joinToString(" · "))
            b.promoted(if (steps.isEmpty()) null else "$done/$total")
        } else {
            b.setProgress(total, done, false)
            b.setStyle(
                NotificationCompat.BigTextStyle().bigText(
                    listOfNotNull(position, stepText.takeIf { it.isNotEmpty() }, timerLine).joinToString("\n"),
                ),
            )
            b.promoted(null)
        }

        if (!session.isAtStart()) b.addAction(action(ACTION_PREVIOUS, AppLocale.str(R.string.cook_notif_previous)))
        if (!session.isAtEnd(stepCount)) {
            val crossesRecipe = step != null && page >= steps.lastIndex
            b.addAction(action(ACTION_NEXT, if (crossesRecipe) AppLocale.str(R.string.cook_notif_next_recipe) else AppLocale.str(R.string.cook_notif_next)))
        }
        b.addAction(action(ACTION_FINISH, AppLocale.str(R.string.cook_notif_finish)))
        runCatching { manager.notify(NOTIFICATION_ID, b.build()) }
    }

    private fun action(action: String, title: String) =
        NotificationCompat.Action.Builder(null, title, CookActionReceiver.pendingIntent(context, action)).build()

    private fun loadImage(recipe: RecipeEntity): Bitmap? {
        val key = recipe.id + ":" + recipe.imageHash
        imageCache?.takeIf { it.first == key }?.let { return it.second }
        val bmp = recipes.imageFile(recipe)?.let { decodeSampled(it, 256) }
        imageCache = key to bmp
        return bmp
    }

    companion object {
        const val NOTIFICATION_ID = 0x0C00C
        const val ACTION_NEXT = "com.panko.cook.NEXT"
        const val ACTION_PREVIOUS = "com.panko.cook.PREVIOUS"
        const val ACTION_FINISH = "com.panko.cook.FINISH"
        private const val MAX_STEP_CHARS = 280
        private const val MAX_SEGMENTS = 20

        /** Decodes a downscaled image (for notification and shortcut icons). */
        fun decodeSampled(file: File, target: Int): Bitmap? = runCatching {
            val bounds = BitmapFactory.Options().apply { inJustDecodeBounds = true }
            BitmapFactory.decodeFile(file.path, bounds)
            var sample = 1
            while (bounds.outWidth / (sample * 2) >= target && bounds.outHeight / (sample * 2) >= target) sample *= 2
            BitmapFactory.decodeFile(file.path, BitmapFactory.Options().apply { inSampleSize = sample })
        }.getOrNull()
    }
}
