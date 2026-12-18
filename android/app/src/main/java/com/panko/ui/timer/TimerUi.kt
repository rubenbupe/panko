package com.panko.ui.timer

import android.Manifest
import android.content.pm.PackageManager
import android.os.Build
import androidx.activity.compose.BackHandler
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.animateColorAsState
import androidx.compose.animation.animateContentSize
import androidx.compose.animation.expandVertically
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.animation.scaleIn
import androidx.compose.animation.scaleOut
import androidx.compose.animation.shrinkVertically
import androidx.compose.animation.slideInVertically
import androidx.compose.animation.slideOutVertically
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.WindowInsetsSides
import androidx.compose.foundation.layout.displayCutout
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.navigationBars
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.only
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBars
import androidx.compose.foundation.layout.union
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.layout.windowInsetsPadding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.CornerSize
import androidx.compose.material3.Badge
import androidx.compose.material3.IconButtonDefaults
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Check
import androidx.compose.material.icons.filled.Close
import androidx.compose.material.icons.filled.Pause
import androidx.compose.material.icons.filled.PlayArrow
import androidx.compose.material.icons.outlined.Edit
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableLongStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.shadow
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.core.content.ContextCompat
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import com.panko.timer.RunningTimer
import com.panko.ui.components.rememberAppContainer
import com.panko.ui.theme.Tint
import kotlinx.coroutines.delay
import androidx.compose.animation.core.VectorConverter
import androidx.compose.ui.geometry.Offset
import kotlin.math.roundToInt
import kotlinx.coroutines.launch
import androidx.compose.foundation.gestures.detectDragGestures
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.layout.onSizeChanged
import androidx.compose.ui.layout.positionInParent
import androidx.compose.ui.layout.onGloballyPositioned
import androidx.compose.ui.res.pluralStringResource
import androidx.compose.ui.res.stringResource
import com.panko.app.R
import com.panko.i18n.AppLocale
import androidx.compose.animation.AnimatedContent
import androidx.compose.animation.SizeTransform
import androidx.compose.animation.togetherWith
import androidx.compose.animation.core.Animatable
import androidx.compose.animation.core.spring
import androidx.compose.animation.core.tween
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.filled.Notifications
import androidx.compose.material.icons.outlined.Delete
import androidx.compose.material.icons.outlined.Timer
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.ui.geometry.Rect
import androidx.compose.ui.graphics.TransformOrigin
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.input.pointer.util.VelocityTracker
import androidx.compose.ui.layout.onPlaced
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.IntOffset
import androidx.compose.ui.unit.IntSize
import androidx.compose.ui.unit.min
import androidx.compose.ui.zIndex
import com.panko.core.DeepLink
import com.panko.ui.components.RecipeImage
import kotlinx.coroutines.Job

/**
 * Returns a function that starts a timer (asking for the notification permission first if needed).
 * [link] (`panko://recipe/…` or `panko://cook/…`) is what the notification opens when tapped.
 */
@Composable
fun rememberTimerStarter(link: String? = null): (label: String, seconds: Int) -> Unit {
    val container = rememberAppContainer()
    val context = LocalContext.current
    var pending by remember { mutableStateOf<Triple<String, Int, String?>?>(null) }
    val launcher = rememberLauncherForActivityResult(ActivityResultContracts.RequestPermission()) {
        pending?.let { (label, s, l) -> container.timers.start(label, s, l) }
        pending = null
    }
    return remember(container, context, link) {
        { label, seconds ->
            if (needsNotificationPermission(context)) {
                pending = Triple(label, seconds, link)
                launcher.launch(Manifest.permission.POST_NOTIFICATIONS)
            } else {
                container.timers.start(label, seconds, link)
            }
        }
    }
}

private fun needsNotificationPermission(context: android.content.Context) = Build.VERSION.SDK_INT >= 33 &&
    ContextCompat.checkSelfPermission(context, Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED

/** Asks for the notification permission once on entry (e.g. cook mode, for the "recipe in progress" notification). */
@Composable
fun RequestNotificationsOnce(enabled: Boolean) {
    val context = LocalContext.current
    var asked by rememberSaveable { mutableStateOf(false) }
    val launcher = rememberLauncherForActivityResult(ActivityResultContracts.RequestPermission()) {}
    LaunchedEffect(enabled) {
        if (enabled && !asked && needsNotificationPermission(context)) {
            asked = true
            launcher.launch(Manifest.permission.POST_NOTIFICATIONS)
        }
    }
}

/** Clock to refresh countdowns while there are timers. */
@Composable
fun rememberNow(active: Boolean, phaseMs: Long = 0L): Long {
    var now by remember { mutableLongStateOf(System.currentTimeMillis()) }
    LaunchedEffect(active, phaseMs) {
        // One tick per second, aligned to the timer's second boundary ([phaseMs] = its endsAt), instead of
        // 4 ticks per second recomposing the whole stack.
        while (active) {
            val t = System.currentTimeMillis()
            now = t
            delay((phaseMs - t).mod(1000L) + 5)
        }
    }
    return now
}

// ---------- Global duration picker ("Create timer" / "Edit timer") ----------

/**
 * Timer duration picker drawn at the app root ([TimerOverlayHost]), inside the window:
 * that way it sits above the timer stack and doesn't bring back the bars in immersive cook mode.
 */
object TimerKeypad {
    class Request(
        val title: String,
        val confirmLabel: String,
        /** Recipe / timer label; not shown in the picker (kept so callers don't change). */
        val caption: String?,
        val initialSeconds: Int,
        val onConfirm: (seconds: Int) -> Unit,
        /** Icon of the confirm button: play to start, check to update. */
        val confirmIcon: androidx.compose.ui.graphics.vector.ImageVector = Icons.Filled.PlayArrow,
    )

    var request by mutableStateOf<Request?>(null)
        private set

    /** "Create timer": [onStart] receives the seconds (usually the starter from [rememberTimerStarter]). */
    fun create(caption: String, onStart: (seconds: Int) -> Unit) {
        request = Request(AppLocale.str(R.string.timer_create_title), AppLocale.str(R.string.timer_start), caption, 0, onStart)
    }

    fun edit(timer: RunningTimer, remainingSeconds: Int, onUpdate: (seconds: Int) -> Unit) {
        request = Request(AppLocale.str(R.string.timer_edit_title), AppLocale.str(R.string.timer_update), timer.label, remainingSeconds, onUpdate, Icons.Filled.Check)
    }

    fun dismiss() {
        request = null
    }
}

/**
 * Global timers layer: floating timers in a screen corner (visible on every tab and in cook mode) and the
 * [TimerKeypad] duration picker. Lives at the navigation root, above the content.
 *
 * Collapsed, the timers are a compact pill (recipe photo, title, countdown and progress) with the edges of up to two
 * more pills peeking out behind; it can be dragged to any corner and keeps the finger's inertia on release. Tapping it
 * grows the pill into a column of cards: the first card morphs out of the pill and the rest slide out from under it,
 * staggered. Tapping the scrim (or Back) folds them back in reverse.
 */
@Composable
fun TimerOverlayHost(modifier: Modifier = Modifier) {
    DisposableEffect(Unit) { onDispose { TimerKeypad.dismiss() } }
    val context = LocalContext.current
    val prefs = remember { context.getSharedPreferences("panko_ui", android.content.Context.MODE_PRIVATE) }
    val manager = rememberAppContainer().timers
    val running by manager.timers.collectAsStateWithLifecycle()
    val done by manager.done.collectAsStateWithLifecycle()
    val items = orderedTimers(running, done)
    val reduceMotion = rememberReduceMotion()

    // Corner of the stack (it can be dragged to any).
    var corner by remember { mutableStateOf(TimerCorner.from(prefs.getString("timers.corner", null))) }
    val scope = rememberCoroutineScope()

    // Expanded list + "fanned" (cards slid out from under the first one). Collapsing first tucks the cards back
    // (fanned = false) and only then folds the list (expanded = false); [collapseJob] is cancelled by any new
    // request, so rapid taps never leave the cards stuck tucked.
    var expanded by rememberSaveable { mutableStateOf(false) }
    var fanned by remember { mutableStateOf(expanded) }
    var collapseJob by remember { mutableStateOf<Job?>(null) }
    fun setExpanded(value: Boolean) {
        collapseJob?.cancel()
        collapseJob = null
        if (value) {
            expanded = true
            fanned = true
        } else if (expanded) {
            fanned = false
            if (reduceMotion) {
                expanded = false
            } else {
                collapseJob = scope.launch {
                    delay(170)
                    expanded = false
                }
            }
        }
    }
    LaunchedEffect(items.isEmpty()) {
        if (items.isEmpty()) {
            collapseJob?.cancel()
            expanded = false
            fanned = false
        }
    }

    val drag = remember { Animatable(Offset.Zero, Offset.VectorConverter) }
    var hostSize by remember { mutableStateOf(IntSize.Zero) }
    var layoutPos by remember { mutableStateOf(Offset.Zero) }
    var stackSize by remember { mutableStateOf(IntSize.Zero) }
    var pendingVisual by remember { mutableStateOf<Offset?>(null) }
    // Release velocity: the stack continues with that inertia toward the corner (doesn't start from rest).
    var releaseVelocity by remember { mutableStateOf(Offset.Zero) }
    val settle = if (reduceMotion) tween<Offset>(0) else spring(dampingRatio = 0.8f, stiffness = 300f, visibilityThreshold = Offset(0.5f, 0.5f))
    val insets = WindowInsets.statusBars.union(WindowInsets.displayCutout).union(WindowInsets.navigationBars)
    Box(modifier.fillMaxSize().onSizeChanged { hostSize = it }) {
        // Dims what's behind the expanded list; tapping it folds the list.
        val showScrim = expanded && fanned && items.isNotEmpty()
        val collapseLabel = stringResource(R.string.timer_collapse)
        AnimatedVisibility(
            showScrim,
            enter = fadeIn(MaterialTheme.motionScheme.defaultEffectsSpec()),
            exit = fadeOut(MaterialTheme.motionScheme.fastEffectsSpec()),
        ) {
            Box(
                Modifier.fillMaxSize().background(MaterialTheme.colorScheme.scrim.copy(alpha = 0.28f))
                    .clickable(interactionSource = remember { MutableInteractionSource() }, indication = null) { setExpanded(false) }
                    .semantics { contentDescription = collapseLabel },
            )
        }
        if (expanded && TimerKeypad.request == null) BackHandler { setExpanded(false) }

        FloatingTimerStack(
            items = items,
            expanded = expanded,
            fanned = fanned,
            corner = corner,
            reduceMotion = reduceMotion,
            onExpand = { setExpanded(true) },
            modifier = Modifier
                .align(corner.alignment)
                .windowInsetsPadding(insets.only(corner.sides))
                // Top: right below the top bar; bottom: above the tab bar.
                // (The stack adds its own [StackMargin] all around, for shadows and peeking pills.)
                .padding(top = if (corner.top) 60.dp - StackMargin else 0.dp, bottom = if (corner.top) 0.dp else 96.dp - StackMargin)
                .onGloballyPositioned { c ->
                    val p = c.positionInParent()
                    stackSize = c.size
                    pendingVisual?.let { visual ->
                        pendingVisual = null
                        scope.launch {
                            drag.snapTo(visual - p)
                            drag.animateTo(Offset.Zero, settle, releaseVelocity)
                        }
                    }
                    layoutPos = p
                }
                .offset { IntOffset(drag.value.x.roundToInt(), drag.value.y.roundToInt()) }
                // Only the collapsed pill moves; the expanded list stays put (its cards scroll).
                .pointerInput(expanded) {
                    if (expanded) return@pointerInput
                    val tracker = VelocityTracker()
                    var travelled = Offset.Zero
                    detectDragGestures(
                        onDragStart = {
                            scope.launch { drag.stop() }
                            tracker.resetTracking()
                            travelled = Offset.Zero
                        },
                        onDragEnd = {
                            val v = tracker.calculateVelocity()
                            releaseVelocity = Offset(v.x, v.y)
                            val visual = layoutPos + drag.value
                            // The corner is chosen from the position predicted by inertia (a fling counts).
                            val cx = visual.x + stackSize.width / 2f + v.x * 0.18f
                            val cy = visual.y + stackSize.height / 2f + v.y * 0.18f
                            val target = TimerCorner.of(top = cy < hostSize.height / 2f, leading = cx < hostSize.width / 2f)
                            if (target == corner) {
                                scope.launch { drag.animateTo(Offset.Zero, settle, releaseVelocity) }
                            } else {
                                // Switches corner without moving on screen (compensated on the next layout), then
                                // springs into place starting with the finger's velocity.
                                pendingVisual = visual
                                corner = target
                                prefs.edit().putString("timers.corner", target.name).apply()
                            }
                        },
                        onDragCancel = { scope.launch { drag.animateTo(Offset.Zero, settle) } },
                    ) { change, amount ->
                        change.consume()
                        travelled += amount
                        tracker.addPosition(change.uptimeMillis, travelled)
                        scope.launch { drag.snapTo(drag.value + amount) }
                    }
                },
        )
        val req = TimerKeypad.request
        AnimatedVisibility(req != null, enter = fadeIn(), exit = fadeOut()) {
            Box(
                Modifier.fillMaxSize().background(Color.Black.copy(alpha = 0.55f))
                    .clickable(interactionSource = remember { MutableInteractionSource() }, indication = null) { TimerKeypad.dismiss() },
            )
        }
        AnimatedVisibility(
            req != null,
            modifier = Modifier.align(Alignment.BottomCenter),
            enter = slideInVertically { it } + fadeIn(),
            exit = slideOutVertically { it } + fadeOut(),
        ) {
            // Keeps the last request during the exit animation.
            val shown = remember { mutableStateOf(req) }
            if (req != null) shown.value = req
            val r = shown.value ?: return@AnimatedVisibility
            Surface(
                // M3 bottom sheet: extraLarge top corners, surfaceContainerLow.
                shape = MaterialTheme.shapes.extraLarge.copy(bottomStart = CornerSize(0.dp), bottomEnd = CornerSize(0.dp)),
                color = MaterialTheme.colorScheme.surfaceContainerLow,
                shadowElevation = 6.dp,
                modifier = Modifier.widthIn(max = 520.dp).fillMaxWidth()
                    .clickable(interactionSource = remember { MutableInteractionSource() }, indication = null) {},
            ) {
                androidx.compose.runtime.key(r) {
                    DurationPickerPanel(
                        title = r.title,
                        confirmLabel = r.confirmLabel,
                        confirmIcon = r.confirmIcon,
                        initialSeconds = r.initialSeconds,
                        onCancel = TimerKeypad::dismiss,
                        onConfirm = { s ->
                            TimerKeypad.dismiss()
                            r.onConfirm(s)
                        },
                        modifier = Modifier.navigationBarsPadding().padding(top = 14.dp, bottom = 20.dp),
                    )
                }
            }
        }
        if (req != null) BackHandler { TimerKeypad.dismiss() }
    }
}

/** System "Remove animations" (animator duration scale 0): skip choreography and travel, keep fades. */
@Composable
private fun rememberReduceMotion(): Boolean {
    val context = LocalContext.current
    return remember(context) {
        android.provider.Settings.Global.getFloat(context.contentResolver, android.provider.Settings.Global.ANIMATOR_DURATION_SCALE, 1f) == 0f
    }
}

// ---------- Floating stack ----------

private data class TimerItem(val timer: RunningTimer, val finished: Boolean)

/** Finished first (latest first); then running ones by end time (soonest first); paused ones last. */
private fun orderedTimers(running: List<RunningTimer>, done: List<RunningTimer>): List<TimerItem> =
    done.reversed().map { TimerItem(it, true) } +
        running.filter { !it.isPaused }.sortedBy { it.endsAt }.map { TimerItem(it, false) } +
        running.filter { it.isPaused }.sortedBy { it.pausedRemainingMs ?: 0L }.map { TimerItem(it, false) }

/** Recipe and step a timer belongs to, recovered from its deep link and its "Recipe · Step N" label. */
private data class TimerOrigin(val recipeId: String?, val title: String, val step: Int?)

@Composable
private fun rememberTimerOrigin(timer: RunningTimer): TimerOrigin {
    // Both step labels share the "%1$s · Step %2$d" shape; the pattern is built from the localized string.
    val pattern = stringResource(R.string.cook_timer_label)
    return remember(timer.label, timer.link, pattern) {
        val recipeId = when (val link = DeepLink.parse(timer.link)) {
            is DeepLink.Recipe -> link.id
            is DeepLink.Cook -> link.id
            else -> null
        }
        val parts = pattern.split("%1\$s", "%2\$d")
        val match = if (parts.size == 3) {
            Regex("^" + Regex.escape(parts[0]) + "(.+)" + Regex.escape(parts[1]) + "(\\d+)" + Regex.escape(parts[2]) + "$")
                .find(timer.label)
        } else null
        if (match != null) TimerOrigin(recipeId, match.groupValues[1], match.groupValues[2].toIntOrNull())
        else TimerOrigin(recipeId, timer.label, null)
    }
}

private val CardShape = RoundedCornerShape(28.dp)
private val PillHeight = 56.dp
private val CardWidth = 264.dp
private val RowSpacing = 10.dp
/** Inner margin of the stack (its edge distance to the screen, and room for shadows when it scrolls). */
private val StackMargin = 16.dp

/**
 * The timers: collapsed, the first one as a pill; expanded, a column of cards with the first one at the anchor corner.
 * The first card morphs out of the pill (same surface, animated size); the others start tucked under it (centred on it
 * and shrunk to its size, content hidden) and slide out to their places once [fanned], each ~35 ms after the previous.
 */
@Composable
private fun FloatingTimerStack(
    items: List<TimerItem>,
    expanded: Boolean,
    fanned: Boolean,
    corner: TimerCorner,
    reduceMotion: Boolean,
    onExpand: () -> Unit,
    modifier: Modifier = Modifier,
) {
    val now = rememberNow(
        items.any { !it.finished && !it.timer.isPaused },
        items.firstOrNull { !it.finished && !it.timer.isPaused }?.timer?.endsAt ?: 0L,
    )
    val origin = TransformOrigin(if (corner.leading) 0f else 1f, if (corner.top) 0f else 1f)
    AnimatedVisibility(
        items.isNotEmpty(),
        modifier = modifier,
        enter = fadeIn() + scaleIn(MaterialTheme.motionScheme.defaultSpatialSpec(), initialScale = 0.6f, transformOrigin = origin),
        exit = fadeOut() + scaleOut(targetScale = 0.9f, transformOrigin = origin),
    ) {
        // Keeps the last list during the exit animation.
        val shown = remember { mutableStateOf(items) }
        if (items.isNotEmpty()) shown.value = items
        val list = shown.value
        BoxWithConstraints {
            val width = min(CardWidth, maxWidth - StackMargin * 2)
            // Bottom corners: the first card sits at the bottom (closest to the corner) and the list scrolls from there.
            val rows = if (corner.top) list else list.reversed()
            val firstIndex = if (corner.top) 0 else rows.lastIndex
            var firstBounds by remember { mutableStateOf(Rect.Zero) }
            Column(
                Modifier.heightIn(max = maxHeight)
                    // Scrolling clips to bounds: only while expanded, and with an inner margin so shadows and the
                    // peeking pills are never cut.
                    .then(if (expanded) Modifier.verticalScroll(rememberScrollState(), reverseScrolling = !corner.top) else Modifier)
                    .padding(StackMargin),
                verticalArrangement = Arrangement.spacedBy(RowSpacing),
                horizontalAlignment = if (corner.leading) Alignment.Start else Alignment.End,
            ) {
                rows.forEachIndexed { index, item ->
                    val distance = kotlin.math.abs(index - firstIndex)
                    if (distance == 0) {
                        androidx.compose.runtime.key(item.timer.id) {
                            MorphingTimer(
                                item, now, expanded, fanned, corner, width, more = list.size - 1, onExpand = onExpand,
                                modifier = Modifier.zIndex(1f).onPlaced { firstBounds = it.boundsInParentRect() },
                            )
                        }
                    } else if (expanded) {
                        androidx.compose.runtime.key(item.timer.id) {
                            TuckedTimerCard(item, now, distance, fanned, reduceMotion, width, { firstBounds })
                        }
                    }
                }
            }
        }
    }
}

private fun androidx.compose.ui.layout.LayoutCoordinates.boundsInParentRect(): Rect =
    Rect(positionInParent(), androidx.compose.ui.geometry.Size(size.width.toFloat(), size.height.toFloat()))

/**
 * The first timer: one surface that is the pill when collapsed and grows into the full card when expanded (the content
 * cross-fades while the size springs, anchored to the corner). Finished timers turn the pill tertiary.
 */
@Composable
private fun MorphingTimer(
    item: TimerItem,
    now: Long,
    expanded: Boolean,
    fanned: Boolean,
    corner: TimerCorner,
    width: Dp,
    more: Int,
    onExpand: () -> Unit,
    modifier: Modifier = Modifier,
) {
    val cs = MaterialTheme.colorScheme
    val motion = MaterialTheme.motionScheme
    val container by animateColorAsState(
        if (item.finished && !expanded) cs.tertiary else cs.surfaceContainerHigh,
        motion.defaultEffectsSpec(),
        label = "pillColor",
    )
    val description = timerDescription(item, now, more)
    Box(modifier) {
        // Up to two more pills peek out behind (below for top corners, above for bottom ones).
        AnimatedVisibility(
            !expanded && more > 0,
            modifier = Modifier.matchParentSize(),
            enter = fadeIn(motion.defaultEffectsSpec()),
            exit = fadeOut(motion.fastEffectsSpec()),
        ) {
            Box(Modifier.fillMaxSize()) {
                for (depth in minOf(more, 2) downTo 1) {
                    Surface(
                        shape = CardShape,
                        color = cs.surfaceContainer,
                        shadowElevation = 2.dp,
                        modifier = Modifier.fillMaxSize().graphicsLayer {
                            scaleX = 1f - depth * 0.08f
                            translationY = depth * 6.dp.toPx() * (if (corner.top) 1f else -1f)
                            alpha = 1f - depth * 0.15f
                        },
                    ) {}
                }
            }
        }
        Surface(shape = CardShape, color = container, shadowElevation = 6.dp) {
            AnimatedContent(
                targetState = expanded,
                contentAlignment = corner.alignment,
                transitionSpec = {
                    (fadeIn(tween(160, delayMillis = 40)) togetherWith fadeOut(tween(90)))
                        .using(SizeTransform(clip = true) { _, _ -> motion.defaultSpatialSpec() })
                },
                modifier = Modifier.then(
                    when {
                        !expanded -> Modifier.clickable(onClickLabel = stringResource(R.string.timer_expand), onClick = onExpand)
                            .semantics { contentDescription = description }
                        // Folding (cards tucking back): a tap brings the list back instead of being lost.
                        !fanned -> Modifier.clickable(interactionSource = null, indication = null, onClick = onExpand)
                        else -> Modifier
                    },
                ),
                label = "timerMorph",
            ) { open ->
                if (open) TimerCardContent(item, now, Modifier.width(width))
                else TimerPillContent(item, now)
            }
        }
    }
}

/** Accessibility summary: "Timer X, 04:12 left" (+ how many more when collapsed). */
@Composable
private fun timerDescription(item: TimerItem, now: Long, more: Int): String {
    val t = item.timer
    val remaining = if (item.finished) 0 else t.remainingSeconds(now)
    val status = when {
        item.finished -> stringResource(R.string.timer_status_finished)
        t.isPaused -> stringResource(R.string.timer_status_paused, cardTime(remaining))
        else -> stringResource(R.string.timer_status_remaining, cardTime(remaining))
    }
    return if (more > 0) pluralStringResource(R.plurals.timer_card_description_stack, more + 1, t.label, status, more + 1)
    else stringResource(R.string.timer_card_description, t.label, status)
}

/** Collapsed pill: round recipe photo, then title (with step badge), countdown and a thin wavy progress line. */
@Composable
private fun TimerPillContent(item: TimerItem, now: Long) {
    val t = item.timer
    val o = rememberTimerOrigin(t)
    val cs = MaterialTheme.colorScheme
    val finished = item.finished
    val onColor = if (finished) cs.onTertiary else cs.onSurface
    Row(
        Modifier.height(PillHeight).padding(start = 8.dp, end = 18.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Box(contentAlignment = Alignment.Center) {
            TimerThumb(o.recipeId, 40.dp, paused = t.isPaused, shape = CircleShape)
            if (finished) {
                Box(
                    Modifier.size(40.dp).clip(CircleShape).background(cs.tertiary.copy(alpha = 0.55f)),
                    contentAlignment = Alignment.Center,
                ) { Icon(Icons.Filled.Notifications, null, tint = cs.onTertiary, modifier = Modifier.size(20.dp)) }
            }
        }
        Spacer(Modifier.width(10.dp))
        Column(Modifier.width(112.dp)) {
            Row(verticalAlignment = Alignment.CenterVertically) {
                if (o.step != null && o.recipeId != null) {
                    StepBadge(o.step, 14.dp, finished)
                    Spacer(Modifier.width(4.dp))
                }
                Text(
                    o.title,
                    style = MaterialTheme.typography.labelSmall.copy(fontWeight = FontWeight.SemiBold),
                    color = if (finished) onColor.copy(alpha = 0.85f) else cs.onSurfaceVariant,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis,
                )
            }
            Text(
                cardTime(if (finished) 0 else t.remainingSeconds(now)),
                style = MaterialTheme.typography.titleMedium.copy(fontWeight = FontWeight.Bold, fontFeatureSettings = "tnum", lineHeight = 20.sp),
                color = if (t.isPaused) cs.onSurfaceVariant else onColor,
                maxLines = 1,
            )
            if (!finished) {
                TimerProgress(1f - t.progress(now), t.isPaused, Modifier.fillMaxWidth().height(6.dp), thin = true)
            }
        }
    }
}

/**
 * Expanded card body: photo, step badge and title; big countdown (bell when finished, pause glyph when paused);
 * wavy progress; and a connected button group (pause/resume · +1 · edit · remove).
 */
@Composable
private fun TimerCardContent(item: TimerItem, now: Long, modifier: Modifier = Modifier) {
    val manager = rememberAppContainer().timers
    val t = item.timer
    val o = rememberTimerOrigin(t)
    val cs = MaterialTheme.colorScheme
    val remaining = if (item.finished) 0 else t.remainingSeconds(now)
    Column(modifier.padding(12.dp)) {
        Column(
            Modifier.padding(horizontal = 4.dp).semantics(mergeDescendants = true) {},
        ) {
            Row(verticalAlignment = Alignment.CenterVertically) {
                if (o.recipeId != null) {
                    TimerThumb(o.recipeId, 24.dp, paused = t.isPaused, shape = RoundedCornerShape(8.dp))
                    Spacer(Modifier.width(6.dp))
                }
                if (o.step != null) {
                    StepBadge(o.step, 18.dp, item.finished)
                    Spacer(Modifier.width(6.dp))
                }
                Text(
                    o.title,
                    style = MaterialTheme.typography.labelLarge,
                    color = cs.onSurfaceVariant,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis,
                )
            }
            Row(verticalAlignment = Alignment.CenterVertically, modifier = Modifier.padding(top = 2.dp)) {
                Text(
                    cardTime(remaining),
                    style = MaterialTheme.typography.displaySmall.copy(fontWeight = FontWeight.Bold, fontFeatureSettings = "tnum"),
                    color = if (t.isPaused) cs.onSurfaceVariant else cs.onSurface,
                    maxLines = 1,
                    modifier = Modifier.weight(1f),
                )
                when {
                    item.finished -> Box(
                        Modifier.size(36.dp).clip(CircleShape).background(cs.tertiary),
                        contentAlignment = Alignment.Center,
                    ) { Icon(Icons.Filled.Notifications, null, tint = cs.onTertiary, modifier = Modifier.size(20.dp)) }
                    t.isPaused -> Icon(Icons.Filled.Pause, null, tint = cs.onSurfaceVariant, modifier = Modifier.size(20.dp))
                }
            }
            TimerProgress(
                if (item.finished) 1f else 1f - t.progress(now),
                paused = t.isPaused || item.finished,
                modifier = Modifier.fillMaxWidth().padding(top = 6.dp).height(10.dp),
                color = if (item.finished) cs.tertiary else null,
            )
        }
        Spacer(Modifier.height(10.dp))
        TimerControls(item, remaining, manager)
    }
}

/** M3 Expressive connected button group: neutral segments, solid primary pause/resume, error-coloured remove. */
@Composable
private fun TimerControls(item: TimerItem, remaining: Int, manager: com.panko.timer.TimerManager) {
    val t = item.timer
    val cs = MaterialTheme.colorScheme
    val neutral = Tint(cs.surfaceContainerHighest, cs.onSurface)
    data class Segment(val key: String, val tint: Tint, val label: String, val icon: ImageVector?, val text: String?, val action: () -> Unit)
    val segments = buildList {
        if (!item.finished) {
            add(
                Segment(
                    "pause", Tint(cs.primaryContainer, cs.onPrimaryContainer),
                    stringResource(if (t.isPaused) R.string.timer_resume else R.string.timer_pause),
                    if (t.isPaused) Icons.Filled.PlayArrow else Icons.Filled.Pause, null,
                ) { manager.togglePause(t.id) },
            )
        }
        add(Segment("plus", neutral, pluralStringResource(R.plurals.timer_add_minutes, 1, 1), null, "+1") { manager.addMinutes(t.id, 1) })
        add(
            Segment("edit", neutral, stringResource(R.string.common_edit), Icons.Outlined.Edit, null) {
                TimerKeypad.edit(t, remaining) { s -> manager.setRemaining(t.id, s) }
            },
        )
        add(
            Segment(
                "remove", Tint(cs.surfaceContainerHighest, cs.error),
                stringResource(if (item.finished) R.string.timer_dismiss else R.string.timer_cancel),
                Icons.Outlined.Delete, null,
            ) { if (item.finished) manager.dismissFinished(t.id) else manager.cancel(t.id) },
        )
    }
    Row(Modifier.fillMaxWidth().height(40.dp), horizontalArrangement = Arrangement.spacedBy(2.dp)) {
        segments.forEachIndexed { i, s ->
            val outer = CornerSize(50)
            val inner = CornerSize(6.dp)
            val shape = RoundedCornerShape(
                topStart = if (i == 0) outer else inner, bottomStart = if (i == 0) outer else inner,
                topEnd = if (i == segments.lastIndex) outer else inner, bottomEnd = if (i == segments.lastIndex) outer else inner,
            )
            Box(
                Modifier.weight(1f).fillMaxHeight().clip(shape).background(s.tint.container)
                    .clickable(onClickLabel = s.label, onClick = s.action)
                    .semantics { contentDescription = s.label },
                contentAlignment = Alignment.Center,
            ) {
                if (s.icon != null) Icon(s.icon, null, tint = s.tint.content, modifier = Modifier.size(20.dp))
                else Text(s.text.orEmpty(), color = s.tint.content, style = MaterialTheme.typography.labelLarge.copy(fontWeight = FontWeight.SemiBold))
            }
        }
    }
}

/**
 * Another expanded card. Tucked (fan = 0) it sits centred behind the first card, shrunk to its size, with its content
 * hidden; fanning out it slides to its own place. Fans out with a delay of ~35 ms per card; tucks back all at once.
 */
@Composable
private fun TuckedTimerCard(
    item: TimerItem,
    now: Long,
    distance: Int,
    fanned: Boolean,
    reduceMotion: Boolean,
    width: Dp,
    firstBounds: () -> Rect,
) {
    val motion = MaterialTheme.motionScheme
    val fan = remember { Animatable(if (fanned && reduceMotion) 1f else 0f) }
    val outSpec = motion.defaultSpatialSpec<Float>()
    val inSpec = motion.fastSpatialSpec<Float>()
    LaunchedEffect(fanned, reduceMotion) {
        val target = if (fanned) 1f else 0f
        if (reduceMotion) {
            fan.snapTo(target)
        } else {
            if (fanned) delay(50L + 35L * (distance - 1))
            fan.animateTo(target, if (fanned) outSpec else inSpec)
        }
    }
    var self by remember { mutableStateOf(Rect.Zero) }
    Surface(
        shape = CardShape,
        color = MaterialTheme.colorScheme.surfaceContainerHigh,
        shadowElevation = 6.dp,
        modifier = Modifier
            .zIndex(-distance.toFloat())
            .onPlaced { self = it.boundsInParentRect() }
            .graphicsLayer {
                val p = fan.value
                val first = firstBounds()
                if (self.width > 0f && first.width > 0f) {
                    val tuck = 1f - p
                    val sx = minOf(1f, first.width / self.width) * 0.92f
                    val sy = minOf(1f, first.height / self.height) * 0.92f
                    scaleX = sx + (1f - sx) * p
                    scaleY = sy + (1f - sy) * p
                    translationX = (first.center.x - self.center.x) * tuck
                    translationY = (first.center.y - self.center.y) * tuck
                }
                // Fully hidden until it starts to leave the first card, so nothing shows around the pill.
                alpha = (p * 4f).coerceIn(0f, 1f)
            },
    ) {
        TimerCardContent(
            item, now,
            Modifier.width(width).graphicsLayer { alpha = ((fan.value - 0.35f) / 0.65f).coerceIn(0f, 1f) },
        )
    }
}

/** Step number as a small rounded badge (takes less room than "Step 3 ·"). */
@Composable
private fun StepBadge(step: Int, side: Dp, finished: Boolean) {
    val cs = MaterialTheme.colorScheme
    Box(
        Modifier.heightIn(min = side).widthIn(min = side).clip(RoundedCornerShape(side * 0.32f))
            .background(if (finished) cs.tertiary else cs.primaryContainer)
            .padding(horizontal = if (step > 9) side * 0.18f else 0.dp),
        contentAlignment = Alignment.Center,
    ) {
        Text(
            "$step",
            color = if (finished) cs.onTertiary else cs.onPrimaryContainer,
            style = TextStyle(fontSize = (side.value * 0.62f).sp, fontWeight = FontWeight.Black, fontFeatureSettings = "tnum", lineHeight = (side.value * 0.62f).sp),
        )
    }
}

/** The recipe's photo (looked up by id), or a neutral timer glyph for timers without a recipe. Greyed when paused. */
@Composable
private fun TimerThumb(recipeId: String?, side: Dp, paused: Boolean, shape: androidx.compose.ui.graphics.Shape) {
    val container = rememberAppContainer()
    val recipe by remember(recipeId) {
        if (recipeId == null) kotlinx.coroutines.flow.flowOf(null) else container.recipes.observeRecipe(recipeId)
    }.collectAsStateWithLifecycle(null)
    val r = recipe
    val m = Modifier.size(side).clip(shape)
    if (r != null) {
        Box(m.graphicsLayer { alpha = if (paused) 0.55f else 1f }) {
            RecipeImage(r, Modifier.fillMaxSize())
        }
    } else {
        Box(m.background(MaterialTheme.colorScheme.surfaceContainerHighest), contentAlignment = Alignment.Center) {
            Icon(Icons.Outlined.Timer, null, tint = MaterialTheme.colorScheme.onSurface, modifier = Modifier.size(side * 0.5f))
        }
    }
}

/**
 * Remaining-time line: the M3 Expressive wavy indicator (the same language as the cook mode step bar). It waves while
 * running and goes flat when paused or finished.
 */
@OptIn(androidx.compose.material3.ExperimentalMaterial3ExpressiveApi::class)
@Composable
private fun TimerProgress(fraction: Float, paused: Boolean, modifier: Modifier, thin: Boolean = false, color: Color? = null) {
    val cs = MaterialTheme.colorScheme
    val c = color ?: if (paused) cs.outline else cs.primary
    val density = androidx.compose.ui.platform.LocalDensity.current
    val stroke = with(density) { Stroke(width = (if (thin) 3.dp else 4.dp).toPx(), cap = StrokeCap.Round) }
    androidx.compose.material3.LinearWavyProgressIndicator(
        progress = { fraction.coerceIn(0f, 1f) },
        modifier = modifier,
        color = c,
        trackColor = cs.onSurface.copy(alpha = 0.1f),
        stroke = stroke,
        trackStroke = stroke,
        stopSize = 0.dp,
        amplitude = { if (paused) 0f else 1f },
        wavelength = if (thin) 14.dp else 24.dp,
    )
}

/** "04:45" (or "1:02:03" with hours), as on the card. */
private fun cardTime(seconds: Int): String {
    val s = seconds.coerceAtLeast(0)
    val h = s / 3600
    return if (h > 0) "%d:%02d:%02d".format(h, (s % 3600) / 60, s % 60) else "%02d:%02d".format(s / 60, s % 60)
}

// ---------- Duration picker dialog ----------

/** Duration picker (prep / cook) without seconds, in a dialog. */
@Composable
fun DurationPickerDialog(title: String, initialMinutes: Int, onDismiss: () -> Unit, onConfirm: (minutes: Int) -> Unit) {
    androidx.compose.ui.window.Dialog(onDismissRequest = onDismiss) {
        Surface(shape = MaterialTheme.shapes.extraLarge, color = MaterialTheme.colorScheme.surfaceContainerLow) {
            DurationPickerPanel(
                title = title,
                confirmLabel = stringResource(R.string.common_done),
                includeSeconds = false,
                confirmIcon = Icons.Filled.Check,
                initialSeconds = initialMinutes * 60,
                allowZero = true,
                onCancel = onDismiss,
                onConfirm = { onConfirm(it / 60) },
                modifier = Modifier.padding(top = 14.dp, bottom = 20.dp),
            )
        }
    }
}

/** Screen corner where the timers float. */
private enum class TimerCorner(val top: Boolean, val leading: Boolean) {
    TopStart(true, true), TopEnd(true, false), BottomStart(false, true), BottomEnd(false, false);

    val alignment: Alignment
        get() = when (this) {
            TopStart -> Alignment.TopStart
            TopEnd -> Alignment.TopEnd
            BottomStart -> Alignment.BottomStart
            BottomEnd -> Alignment.BottomEnd
        }

    val sides: WindowInsetsSides
        get() = (if (top) WindowInsetsSides.Top else WindowInsetsSides.Bottom) +
            (if (leading) WindowInsetsSides.Start else WindowInsetsSides.End)

    companion object {
        fun from(name: String?) = entries.firstOrNull { it.name == name } ?: TopEnd
        fun of(top: Boolean, leading: Boolean) = entries.first { it.top == top && it.leading == leading }
    }
}
