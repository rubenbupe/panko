package com.panko.ui.cook

import android.app.Activity
import androidx.compose.material.icons.automirrored.outlined.HelpOutline
import com.panko.core.HandsFreeCommand
import com.panko.data.HandsFreeMode
import android.content.Context
import android.content.ContextWrapper
import androidx.activity.compose.BackHandler
import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.animation.slideInVertically
import androidx.compose.animation.slideOutVertically
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.material.icons.filled.Check
import androidx.compose.material.icons.filled.PlayArrow
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.safeDrawing
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.layout.only
import androidx.compose.foundation.layout.windowInsetsPadding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyRow
import androidx.compose.foundation.lazy.itemsIndexed
import androidx.compose.foundation.pager.HorizontalPager
import androidx.compose.foundation.pager.PagerState
import androidx.compose.foundation.pager.rememberPagerState
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.ArrowDropDown
import androidx.compose.material.icons.automirrored.filled.ArrowBack
import androidx.compose.material.icons.automirrored.filled.ArrowForward
import androidx.compose.material.icons.automirrored.filled.FormatListBulleted
import androidx.compose.material.icons.filled.Add
import androidx.compose.material.icons.filled.Close
import androidx.compose.material.icons.filled.Remove
import androidx.compose.material.icons.outlined.Close
import androidx.compose.material.icons.outlined.FormatSize
import androidx.compose.material.icons.filled.MoreHoriz
import androidx.compose.material.icons.outlined.TableChart
import androidx.compose.material.icons.outlined.RestartAlt
import androidx.compose.material.icons.outlined.PlayArrow
import androidx.compose.material.icons.outlined.Timer
import androidx.compose.material.icons.outlined.Tune
import androidx.compose.material.icons.outlined.AddShoppingCart
import androidx.compose.material.icons.outlined.CheckCircle
import androidx.compose.material.icons.outlined.DarkMode
import androidx.compose.material.icons.outlined.LightMode
import androidx.compose.material.icons.outlined.PanTool
import androidx.compose.material.icons.outlined.RemoveCircleOutline
import androidx.compose.material.icons.outlined.Smartphone
import androidx.compose.material.icons.outlined.Straighten
import com.panko.ui.shopping.addPicked
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.CornerSize
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.Checkbox
import androidx.compose.material3.ExperimentalMaterial3ExpressiveApi
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.material3.LinearWavyProgressIndicator
import androidx.compose.material3.FilledIconButton
import androidx.compose.material3.FilledIconToggleButton
import androidx.compose.material3.IconButtonDefaults
import androidx.compose.material3.InputChip
import androidx.compose.material3.InputChipDefaults
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.Stable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableDoubleStateOf
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateListOf
import androidx.compose.runtime.mutableStateMapOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.runtime.snapshotFlow
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.compositeOver
import androidx.compose.ui.platform.LocalView
import androidx.compose.ui.platform.LocalWindowInfo
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextDecoration
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.core.view.WindowCompat
import androidx.core.view.WindowInsetsCompat
import androidx.core.view.WindowInsetsControllerCompat
import androidx.lifecycle.ViewModel
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.lifecycle.viewmodel.compose.viewModel
import androidx.lifecycle.viewmodel.initializer
import androidx.lifecycle.SavedStateHandle
import androidx.lifecycle.createSavedStateHandle
import androidx.lifecycle.viewmodel.viewModelFactory
import com.panko.core.CookSession
import com.panko.ui.components.PankoMenu
import com.panko.ui.components.IngredientAdjustDialog
import com.panko.ui.components.ScaleControls
import com.panko.ui.components.canAdjustTo
import com.panko.ui.components.neutralButtonColors
import com.panko.ui.components.neutralIconButtonColors
import com.panko.ui.components.neutralIconToggleButtonColors
import androidx.compose.foundation.combinedClickable
import androidx.compose.material.icons.outlined.CheckBoxOutlineBlank
import androidx.compose.ui.semantics.selected
import com.panko.core.DeepLink
import com.panko.core.RecipeText
import com.panko.data.CookSessionStore
import kotlinx.coroutines.flow.StateFlow
import com.panko.core.Scaling
import com.panko.core.StepHighlighter
import com.panko.core.UnitSystem
import com.panko.data.db.RecipeEntity
import com.panko.ui.components.FullScreenMessage
import com.panko.ui.components.RecipePickerContent
import com.panko.ui.components.rememberAppContainer
import com.panko.ui.detail.HighlightedStepText
import com.panko.ui.detail.IngredientText
import com.panko.ui.theme.PankoTheme
import com.panko.ui.timer.RequestNotificationsOnce
import com.panko.ui.timer.TimerKeypad
import com.panko.ui.timer.rememberTimerStarter
import kotlinx.coroutines.launch
import kotlin.math.roundToInt
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalResources
import androidx.compose.ui.res.stringResource
import com.panko.app.R
import com.panko.i18n.AppLocale

/** Cook state of a recipe during the session (scale and checked boxes; the step lives in the session). */
@Stable
class CookRecipeState(initialFactor: Double) {
    var factor by mutableDoubleStateOf(initialFactor)
    val checked = mutableStateListOf<Int>()
}

/**
 * Cook session: one or several recipes at once. Recipes, active recipe and each one's step live in
 * [CookSessionStore] (persisted and shared with the "recipe in progress" notification and its buttons).
 */
class CookViewModel(
    ids: List<String>,
    factor: Double,
    private val store: CookSessionStore,
    private val saved: SavedStateHandle = SavedStateHandle(),
) : ViewModel() {
    val session: StateFlow<CookSession?> = store.session
    private val states = mutableStateMapOf<String, CookRecipeState>()
    var panelOpen by mutableStateOf<Boolean?>(null)
    var panelCurrentStep by mutableStateOf(true)
    var scaleOpen by mutableStateOf(false)
    var pickerOpen by mutableStateOf(false)

    init {
        // After process death the route is restored: the session is already in the store (or was finished from the notification).
        if (saved.get<Boolean>(K_STARTED) != true) {
            store.begin(ids)
            saved[K_STARTED] = true
        }
        ids.firstOrNull()?.let { states[it] = CookRecipeState(factor) }
    }

    fun state(id: String): CookRecipeState = states.getOrPut(id) { CookRecipeState(1.0) }

    fun add(id: String) = store.update { it.add(id) }

    fun remove(id: String) {
        store.update { it.remove(id) }
        if (store.session.value?.recipeIds?.contains(id) == false) states.remove(id)
    }

    fun prune(existing: Set<String>) = store.update { it.prune(existing) }

    fun select(i: Int) = store.update { it.select(i) }

    fun setPage(id: String, page: Int) = store.update { it.withPage(id, page) }

    fun end() = store.end()

    private companion object {
        const val K_STARTED = "cook.started"
    }
}

/**
 * Cook mode: app theme (or forced dark), "Step N of M", large text with highlights,
 * bottom step picker with progress, swipe to change step, ingredients panel with checkboxes (Current step /
 * All), timers, text size and several recipes at once. Screen kept on and immersive.
 */
@Composable
fun CookModeScreen(recipeIds: List<String>, factor: Double, onClose: () -> Unit) {
    val container = rememberAppContainer()
    val keepOn by container.preferences.keepScreenOn.flow.collectAsStateWithLifecycle()
    val forceDark by container.preferences.cookDarkBackground.flow.collectAsStateWithLifecycle()
    val vm: CookViewModel = viewModel(
        factory = viewModelFactory { initializer { CookViewModel(recipeIds, factor, container.cookSession, createSavedStateHandle()) } },
    )
    // Closing (✕, back, "Finish" in the notification) ends the session and removes the notification. Only once.
    var closed by remember { mutableStateOf(false) }
    val close = {
        if (!closed) {
            closed = true
            vm.end()
            onClose()
        }
    }
    RequestNotificationsOnce(enabled = container.preferences.cookNotification.value)

    ImmersiveMode(keepScreenOn = keepOn)

    // Follows the app theme (Settings → Appearance); "Dark background" forces it to dark.
    val dark = forceDark || com.panko.ui.theme.isAppInDarkTheme()
    PankoTheme(forceDark = forceDark) {
        ImmersiveBarsAppearance(dark)
        Surface(
            color = MaterialTheme.colorScheme.surface,
            contentColor = MaterialTheme.colorScheme.onSurface,
            modifier = Modifier.fillMaxSize(),
        ) {
            CookContent(vm, close)
        }
    }
}

@Composable
private fun CookContent(vm: CookViewModel, onClose: () -> Unit) {
    val container = rememberAppContainer()
    val all by remember { container.recipes.observeRecipes() }.collectAsStateWithLifecycle(initialValue = null)
    val textScale by container.preferences.cookTextScale.flow.collectAsStateWithLifecycle()
    val handsFree by container.preferences.cookHandsFreeMode.flow.collectAsStateWithLifecycle()
    val handsFreeSensitivity by container.preferences.cookHandsFreeSensitivity.flow.collectAsStateWithLifecycle()
    val handsFreeScope = rememberCoroutineScope()
    // What a camera gesture does on the visible recipe (set inside its page, below).
    var handsFreeAction by remember { mutableStateOf<((HandsFreeCommand) -> Unit)?>(null) }
    var handsFreeHelp by remember { mutableStateOf(false) }
    val defaultUnits by container.preferences.defaultUnits.flow.collectAsStateWithLifecycle()
    // "Units" in the ⋮ menu: only for this cook session (the default lives in Settings).
    var unitsOverride by androidx.compose.runtime.saveable.rememberSaveable { mutableStateOf<UnitSystem?>(null) }
    val units = unitsOverride ?: defaultUnits
    val keepOn by container.preferences.keepScreenOn.flow.collectAsStateWithLifecycle()
    val forceDark by container.preferences.cookDarkBackground.flow.collectAsStateWithLifecycle()
    val session by vm.session.collectAsStateWithLifecycle()
    val byId = all.orEmpty().associateBy { it.id }
    val ids = session?.recipeIds.orEmpty()
    val recipes = ids.mapNotNull { byId[it] }
    LaunchedEffect(all) { all?.let { list -> vm.prune(list.mapTo(HashSet()) { it.id }) } }
    // Tabular view (overlay in the window itself; its BackHandler closes it).
    var showTabular by remember { mutableStateOf(false) }
    var shoppingPick by remember { mutableStateOf<com.panko.ui.shopping.ShoppingPick?>(null) }
    // "How did it go?" sheet: opened by the explicit Finish actions (not by ✕ / back, which leave without logging).
    var finishOpen by androidx.compose.runtime.saveable.rememberSaveable { mutableStateOf(false) }
    var logged by remember { mutableStateOf(false) }
    val snackbar = remember { androidx.compose.material3.SnackbarHostState() }
    val scope = rememberCoroutineScope()
    /**
     * Registers one cookLog per recipe of the session (the note and the chosen servings go to [noteRecipeId] only;
     * the others get their own scaled servings) and leaves cook mode. In the app scope: the screen closes right away.
     */
    val finishCooking: (noteRecipeId: String?, note: String, servings: Int?) -> Unit = { noteRecipeId, note, chosen ->
        if (!logged) {
            logged = true
            val cookedAt = System.currentTimeMillis()
            val entries = recipes.map { r ->
                val isNoteRecipe = r.id == noteRecipeId
                Triple(
                    r,
                    if (isNoteRecipe && r.servings > 0) chosen else com.panko.sync.CookLogCodec.servingsCooked(r.servings, vm.state(r.id).factor),
                    if (isNoteRecipe) note else "",
                )
            }
            container.appScope.launch {
                for ((r, servings, n) in entries) {
                    runCatching { container.syncEngine.addCookLog(r.id, cookedAt, servings, n, r.spaceId) }
                        .onFailure { android.util.Log.w("PankoCook", "cook log", it) }
                }
            }
            finishOpen = false
            onClose()
        }
    }

    BackHandler {
        when {
            // Dismissing the sheet = Skip: the cook is still registered (empty note).
            finishOpen -> finishCooking(null, "", null)
            vm.pickerOpen -> vm.pickerOpen = false
            shoppingPick != null -> shoppingPick = null
            else -> onClose()
        }
    }

    if (all == null) {
        FullScreenMessage(stringResource(R.string.common_loading))
        return
    }
    if (session == null || recipes.isEmpty()) {
        // Session finished from the notification or recipes deleted.
        LaunchedEffect(Unit) { onClose() }
        return
    }
    val index = recipes.indexOfFirst { it.id == session?.currentId }.coerceAtLeast(0)
    val recipe = recipes[index]
    val state = vm.state(recipe.id)
    val startTimer = rememberTimerStarter(DeepLink.Cook(recipe.id).toUri())
    // "Step N · recipe" (the step visible when it's created).
    val openTimer = {
        val label = AppLocale.str(R.string.cook_timer_label, recipe.title, (session?.page(recipe.id) ?: 0) + 1)
        TimerKeypad.create(label) { s -> startTimer(label, s) }
    }

    // Camera hands-free (face winks or hand poses): outside the recipe's page so switching recipes keeps the camera.
    val cameraHandsFree = rememberCameraHandsFree(
        mode = handsFree,
        sensitivity = handsFreeSensitivity,
        onCommand = { command -> handsFreeAction?.invoke(command) },
        onTurnOff = { container.preferences.cookHandsFreeMode.set(HandsFreeMode.OFF) },
    )
    LaunchedEffect(cameraHandsFree.status) {
        if (cameraHandsFree.status == CameraHandsFreeState.Status.UNAVAILABLE) snackbar.showSnackbar(AppLocale.str(R.string.hands_free_unavailable))
    }
    if (handsFreeHelp) HandsFreeHelpDialog { handsFreeHelp = false }

    Box(Modifier.fillMaxSize()) {
        Column(Modifier.fillMaxSize().windowInsetsPadding(WindowInsets.safeDrawing)) {
            BoxWithConstraints(Modifier.fillMaxSize()) {
                val wide = maxWidth >= 600.dp && maxWidth > maxHeight
                val panelOpen = vm.panelOpen ?: (maxWidth >= 600.dp)
                Column(Modifier.fillMaxSize()) {
                    TopBar(
                        vm = vm,
                        recipe = recipe,
                        showTitle = recipes.size == 1,
                        textScale = textScale,
                        onTextScale = { container.preferences.cookTextScale.set(it) },
                        onTimer = openTimer,
                        onClose = onClose,
                        showIngredientsToggle = !wide,
                        panelOpen = panelOpen,
                        onPanelChange = { vm.panelOpen = it },
                        onTabular = { showTabular = true },
                        onFinish = { finishOpen = true },
                        handsFreeIndicator = if (cameraHandsFree.status == CameraHandsFreeState.Status.RUNNING) ({
                            HandsFreeIndicator(handsFree, cameraHandsFree) { handsFreeHelp = true }
                        }) else null,
                        menu = CookMenuState(
                            units = units,
                            onUnits = { unitsOverride = it },
                            keepScreenOn = keepOn,
                            onKeepScreenOn = { container.preferences.keepScreenOn.set(it) },
                            darkBackground = forceDark,
                            onDarkBackground = { container.preferences.cookDarkBackground.set(it) },
                            handsFree = handsFree,
                            onHandsFree = { container.preferences.cookHandsFreeMode.set(it) },
                            onHandsFreeHelp = { handsFreeHelp = true },
                            onShopping = if (recipe.ingredientsText.isNotBlank()) ({ shoppingPick = com.panko.ui.shopping.ShoppingPick(recipe, state.factor) }) else null,
                            onRemoveRecipe = if (recipes.size > 1) ({ vm.remove(recipe.id) }) else null,
                            onUncheckAll = if (state.checked.isNotEmpty()) ({ state.checked.clear() }) else null,
                        ),
                    )
                    if (recipes.size > 1) {
                        RecipeSwitcher(recipes, index, onSelect = { vm.select(ids.indexOf(recipes[it].id)) }, onRemove = { vm.remove(it.id) })
                    }
                    // One page per recipe: each keeps its step when switching recipes.
                    androidx.compose.runtime.key(recipe.id) {
                        val steps = remember(recipe.stepsText) { RecipeText.steps(recipe.stepsText) }
                        val ingredientLines = remember(recipe.ingredientsText) { RecipeText.lines(recipe.ingredientsText) }
                        val storedPage = session?.page(recipe.id) ?: 0
                        val pager = rememberPagerState(initialPage = storedPage.coerceIn(0, (steps.size - 1).coerceAtLeast(0))) { steps.size.coerceAtLeast(1) }
                        // Screen → session (swipe / arrows) …
                        LaunchedEffect(pager) { snapshotFlow { pager.settledPage }.collect { vm.setPage(recipe.id, it) } }
                        // … and session → screen (Previous / Next buttons in the notification).
                        LaunchedEffect(storedPage) {
                            val target = storedPage.coerceIn(0, (steps.size - 1).coerceAtLeast(0))
                            if (target != pager.settledPage && !pager.isScrollInProgress) pager.animateScrollToPage(target)
                        }
                        val nextRecipe = recipes.getOrNull(index + 1)
                        val goNextRecipe = { vm.select(ids.indexOf(recipes[index + 1].id)) }
                        val goPrevRecipe = { vm.select(ids.indexOf(recipes[index - 1].id)) }
                        // Camera hands-free gestures (as iOS CookModeView.handleHandsFree).
                        val currentPanelOpen = vm.panelOpen
                        androidx.compose.runtime.SideEffect {
                            handsFreeAction = { command ->
                                when (command) {
                                    HandsFreeCommand.NEXT -> when {
                                        pager.currentPage + 1 < steps.size -> handsFreeScope.launch { pager.animateScrollToPage(pager.currentPage + 1) }
                                        nextRecipe != null -> goNextRecipe()
                                        else -> scope.launch { snackbar.showSnackbar(AppLocale.str(R.string.hands_free_last_step)) }
                                    }
                                    HandsFreeCommand.PREVIOUS -> when {
                                        pager.currentPage > 0 -> handsFreeScope.launch { pager.animateScrollToPage(pager.currentPage - 1) }
                                        index > 0 -> goPrevRecipe()
                                    }
                                    HandsFreeCommand.TOGGLE_INGREDIENTS -> vm.panelOpen = !(currentPanelOpen ?: true)
                                    HandsFreeCommand.TOGGLE_TIMER -> {
                                        val timer = container.timers.timers.value.filter { !it.isDone() }.minByOrNull { it.remainingMs() }
                                        val message = if (timer == null) {
                                            R.string.hands_free_no_timers
                                        } else {
                                            container.timers.togglePause(timer.id)
                                            if (timer.isPaused) R.string.hands_free_timer_resumed else R.string.hands_free_timer_paused
                                        }
                                        scope.launch { snackbar.showSnackbar(AppLocale.str(message)) }
                                    }
                                }
                            }
                        }
                        val stepPane: @Composable (Modifier) -> Unit = { m ->
                            StepPane(
                                recipe = recipe,
                                steps = steps,
                                ingredientLines = ingredientLines,
                                pager = pager,
                                factor = state.factor,
                                units = units,
                                textScale = textScale,
                                onStartTimer = { seconds, label -> startTimer(label, seconds) },
                                modifier = m,
                            )
                        }
                        val currentStepText = steps.getOrNull(pager.currentPage)?.text.orEmpty()
                        val panel: @Composable (Modifier) -> Unit = { m ->
                            IngredientsPanel(
                                vm = vm,
                                recipe = recipe,
                                state = state,
                                lines = ingredientLines,
                                currentStepText = currentStepText,
                                units = units,
                                textScale = textScale,
                                onClose = if (!wide) ({ vm.panelOpen = false }) else null,
                                modifier = m,
                            )
                        }
                        val bottomBar: @Composable (Modifier) -> Unit = { m ->
                            StepNavBar(
                                pager = pager,
                                count = steps.size,
                                hasNextRecipe = nextRecipe != null,
                                hasPrevRecipe = index > 0,
                                onNextRecipe = goNextRecipe,
                                onPrevRecipe = goPrevRecipe,
                                onFinish = { finishOpen = true },
                                modifier = m,
                            )
                        }
                        StepProgress(pager, steps.size)
                        if (wide) {
                            Row(Modifier.fillMaxSize().padding(start = 16.dp, end = 8.dp, bottom = 12.dp)) {
                                Column(Modifier.fillMaxHeight().weight(0.42f)) {
                                    panel(Modifier.weight(1f).fillMaxWidth())
                                    Spacer(Modifier.height(12.dp))
                                    SetTimerCard(onClick = openTimer)
                                }
                                Column(Modifier.weight(0.58f).fillMaxHeight()) {
                                    stepPane(Modifier.weight(1f).fillMaxWidth())
                                    bottomBar(Modifier.fillMaxWidth())
                                }
                            }
                        } else {
                            Column(Modifier.fillMaxSize()) {
                                stepPane(Modifier.weight(1f).fillMaxWidth())
                                bottomBar(Modifier.fillMaxWidth())
                                // Collapsible ingredients panel under the controls.
                                AnimatedVisibility(
                                    visible = panelOpen,
                                    enter = slideInVertically { it } + fadeIn(),
                                    exit = slideOutVertically { it } + fadeOut(),
                                ) {
                                    panel(
                                        Modifier.fillMaxWidth()
                                            .height(this@BoxWithConstraints.maxHeight * 0.44f)
                                            .padding(start = 12.dp, end = 12.dp, bottom = 12.dp),
                                    )
                                }
                            }
                        }
                    }
                }
            }
        }

        // Overlays inside the window itself (a dialog or a modal sheet would bring back
        // the system bars in immersive mode).
        Overlay(visible = vm.pickerOpen, onDismiss = { vm.pickerOpen = false }) {
            Surface(
                shape = MaterialTheme.shapes.extraLarge.copy(bottomStart = CornerSize(0.dp), bottomEnd = CornerSize(0.dp)),
                color = MaterialTheme.colorScheme.surfaceContainerLow,
                modifier = Modifier.widthIn(max = 640.dp).fillMaxWidth().fillMaxHeight(0.9f),
            ) {
                RecipePickerContent(
                    title = stringResource(R.string.cook_also_cook),
                    onCancel = { vm.pickerOpen = false },
                    onPick = { r ->
                        vm.pickerOpen = false
                        vm.add(r.id)
                    },
                    excludeIds = ids.toSet(),
                    modifier = Modifier.padding(top = 8.dp),
                )
            }
        }
        Overlay(visible = shoppingPick != null, onDismiss = { shoppingPick = null }) {
            Surface(
                shape = MaterialTheme.shapes.extraLarge.copy(bottomStart = CornerSize(0.dp), bottomEnd = CornerSize(0.dp)),
                color = MaterialTheme.colorScheme.surfaceContainerLow,
                modifier = Modifier.widthIn(max = 640.dp).fillMaxWidth().fillMaxHeight(0.9f),
            ) {
                shoppingPick?.let { pick ->
                    com.panko.ui.shopping.AddToShoppingContent(
                        picks = listOf(pick),
                        units = units,
                        onCancel = { shoppingPick = null },
                        onAdd = { chosen ->
                            shoppingPick = null
                            scope.launch {
                                val n = container.shopping.addPicked(chosen)
                                snackbar.showSnackbar(AppLocale.plural(R.plurals.actions_ingredients_added, n, n))
                            }
                        },
                        modifier = Modifier.padding(top = 8.dp).windowInsetsPadding(WindowInsets.safeDrawing.only(androidx.compose.foundation.layout.WindowInsetsSides.Bottom)),
                    )
                }
            }
        }
        Overlay(visible = finishOpen, onDismiss = { finishCooking(null, "", null) }) {
            Surface(
                shape = MaterialTheme.shapes.extraLarge.copy(bottomStart = CornerSize(0.dp), bottomEnd = CornerSize(0.dp)),
                color = MaterialTheme.colorScheme.surfaceContainerLow,
                modifier = Modifier.widthIn(max = 640.dp).fillMaxWidth().imePadding(),
            ) {
                FinishCookingContent(
                    noteRecipeTitle = recipe.title.takeIf { recipes.size > 1 },
                    initialServings = com.panko.sync.CookLogCodec.servingsCooked(recipe.servings, state.factor),
                    onSave = { note, servings -> finishCooking(recipe.id, note, servings) },
                    onSkip = { servings -> finishCooking(recipe.id, "", servings) },
                    modifier = Modifier.windowInsetsPadding(WindowInsets.safeDrawing.only(androidx.compose.foundation.layout.WindowInsetsSides.Bottom)),
                )
            }
        }
        androidx.compose.material3.SnackbarHost(
            snackbar,
            Modifier.align(Alignment.BottomCenter).windowInsetsPadding(WindowInsets.safeDrawing).padding(bottom = 72.dp),
        )
        com.panko.ui.tabular.TabularRecipeOverlay(
            visible = showTabular,
            title = recipe.title,
            ingredientLines = remember(recipe.ingredientsText) { RecipeText.lines(recipe.ingredientsText) },
            stepLines = remember(recipe.stepsText) { RecipeText.lines(recipe.stepsText) },
            factor = state.factor,
            units = units,
            onClose = { showTabular = false },
        )
    }
}

// ---------- Barra superior ----------

@Composable
private fun TopBar(
    vm: CookViewModel,
    recipe: RecipeEntity,
    showTitle: Boolean,
    textScale: Float,
    onTextScale: (Float) -> Unit,
    onTimer: () -> Unit,
    onClose: () -> Unit,
    showIngredientsToggle: Boolean,
    panelOpen: Boolean,
    onPanelChange: (Boolean) -> Unit,
    onTabular: () -> Unit,
    onFinish: () -> Unit,
    handsFreeIndicator: (@Composable () -> Unit)?,
    menu: CookMenuState,
) {
    val context = LocalContext.current
    val contextRes = LocalResources.current
    Row(
        Modifier.fillMaxWidth().padding(horizontal = 8.dp, vertical = 4.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        IconButton(onClick = onClose) { Icon(Icons.Filled.Close, stringResource(R.string.cook_close)) }
        Spacer(Modifier.width(4.dp))
        Box(Modifier.weight(1f)) {
            if (showTitle) {
                Text(
                    recipe.title,
                    style = MaterialTheme.typography.titleLarge,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis,
                )
            }
        }
        handsFreeIndicator?.invoke()
        IconButton(onClick = onTimer) { Icon(Icons.Outlined.Timer, stringResource(R.string.timer_create_title)) }
        IconButton(onClick = { vm.pickerOpen = true }) { Icon(Icons.Filled.Add, stringResource(R.string.cook_add_recipe)) }
        if (showIngredientsToggle) {
            // Never has a container: the state is shown only by the icon color (primary with the panel visible).
            FilledIconToggleButton(
                checked = panelOpen,
                onCheckedChange = onPanelChange,
                colors = IconButtonDefaults.filledIconToggleButtonColors(
                    containerColor = Color.Transparent,
                    contentColor = MaterialTheme.colorScheme.onSurfaceVariant,
                    checkedContainerColor = Color.Transparent,
                    checkedContentColor = MaterialTheme.colorScheme.primary,
                ),
            ) {
                Icon(
                    Icons.AutoMirrored.Filled.FormatListBulleted,
                    stringResource(if (panelOpen) R.string.cook_hide_ingredients else R.string.cook_show_ingredients),
                )
            }
        }
        Box {
            var moreMenu by remember { mutableStateOf(false) }
            IconButton(onClick = { moreMenu = true }) { Icon(Icons.Filled.MoreHoriz, stringResource(R.string.common_more)) }
            val unitLabels = listOf(
                UnitSystem.ORIGINAL to stringResource(R.string.detail_units_original),
                UnitSystem.METRIC to stringResource(R.string.detail_units_metric),
                UnitSystem.IMPERIAL to stringResource(R.string.detail_units_imperial),
            )
            PankoMenu(moreMenu, { moreMenu = false }) {
                group {
                    item(com.panko.ui.tabular.TABULAR_VIEW_TITLE, Icons.Outlined.TableChart) { moreMenu = false; onTabular() }
                }
                group {
                    submenu(contextRes.getString(R.string.cook_screen), Icons.Outlined.Smartphone) {
                        group(label = contextRes.getString(R.string.cook_text_size)) {
                            custom { com.panko.ui.components.TextScaleStepper(textScale, onTextScale) }
                            item(contextRes.getString(R.string.cook_reset_size), Icons.Outlined.RestartAlt, enabled = textScale != 1f) { onTextScale(1f) }
                        }
                        group {
                            selectableItem(contextRes.getString(R.string.settings_keep_screen_on), selected = menu.keepScreenOn, icon = Icons.Outlined.LightMode) {
                                menu.onKeepScreenOn(!menu.keepScreenOn)
                            }
                            selectableItem(contextRes.getString(R.string.settings_cook_dark), selected = menu.darkBackground, icon = Icons.Outlined.DarkMode) {
                                menu.onDarkBackground(!menu.darkBackground)
                            }
                        }
                    }
                    if (HandsFreeMode.cameraSupported) submenu(contextRes.getString(R.string.settings_hands_free), Icons.Outlined.PanTool) {
                        group {
                            HandsFreeMode.available.forEach { m ->
                                selectableItem(contextRes.getString(handsFreeModeLabelRes(m)), selected = menu.handsFree == m, icon = if (m == HandsFreeMode.OFF) null else handsFreeIcon(m)) {
                                    moreMenu = false
                                    menu.onHandsFree(m)
                                }
                            }
                        }
                        group {
                            item(contextRes.getString(R.string.hands_free_help), Icons.AutoMirrored.Outlined.HelpOutline) { moreMenu = false; menu.onHandsFreeHelp() }
                        }
                    }
                    submenu(contextRes.getString(R.string.detail_units), Icons.Outlined.Straighten) {
                        group {
                            unitLabels.forEach { (u, label) -> selectableItem(label, selected = menu.units == u) { moreMenu = false; menu.onUnits(u) } }
                        }
                    }
                    menu.onUncheckAll?.let { f ->
                        item(contextRes.getString(R.string.cook_uncheck_all), Icons.Outlined.CheckBoxOutlineBlank) { moreMenu = false; f() }
                    }
                }
                group {
                    menu.onShopping?.let { f ->
                        item(contextRes.getString(R.string.detail_add_to_shopping_ellipsis), Icons.Outlined.AddShoppingCart) { moreMenu = false; f() }
                    }
                    menu.onRemoveRecipe?.let { f ->
                        destructiveItem(contextRes.getString(R.string.cook_remove_recipe, recipe.title), Icons.Outlined.RemoveCircleOutline) { moreMenu = false; f() }
                    }
                    item(contextRes.getString(R.string.cook_notif_finish), Icons.Outlined.CheckCircle) { moreMenu = false; onFinish() }
                }
            }
        }
    }
}

/** Options of the cook mode ⋮ menu that live outside the top bar. */
private class CookMenuState(
    val units: UnitSystem,
    val onUnits: (UnitSystem) -> Unit,
    val keepScreenOn: Boolean,
    val onKeepScreenOn: (Boolean) -> Unit,
    val darkBackground: Boolean,
    val onDarkBackground: (Boolean) -> Unit,
    val handsFree: HandsFreeMode,
    val onHandsFree: (HandsFreeMode) -> Unit,
    val onHandsFreeHelp: () -> Unit,
    /** null = the recipe has no ingredients. */
    val onShopping: (() -> Unit)?,
    /** null = only one recipe in the session. */
    val onRemoveRecipe: (() -> Unit)?,
    /** null = no ingredient checked. */
    val onUncheckAll: (() -> Unit)?,
)


@Composable
private fun RecipeSwitcher(recipes: List<RecipeEntity>, current: Int, onSelect: (Int) -> Unit, onRemove: (RecipeEntity) -> Unit) {
    LazyRow(
        contentPadding = PaddingValues(horizontal = 16.dp),
        horizontalArrangement = Arrangement.spacedBy(8.dp),
        modifier = Modifier.fillMaxWidth().padding(bottom = 4.dp),
    ) {
        itemsIndexed(recipes, key = { _, r -> r.id }) { i, r ->
            val selected = i == current
            InputChip(
                selected = selected,
                onClick = { onSelect(i) },
                label = { Text(r.title, maxLines = 1, overflow = TextOverflow.Ellipsis, modifier = Modifier.widthIn(max = 220.dp)) },
                trailingIcon = if (selected) {
                    {
                        Icon(
                            Icons.Outlined.Close,
                            stringResource(R.string.cook_stop_cooking, r.title),
                            Modifier.size(InputChipDefaults.IconSize).clip(CircleShape).clickable { onRemove(r) },
                        )
                    }
                } else null,
            )
        }
    }
}

// ---------- Step ----------

/**
 * Steps in horizontal pages (one per step): big step number, large text with ingredients, times and
 * temperatures highlighted, and the step's timers (its ingredients live in the panel's "This step" view).
 */
@Composable
private fun StepPane(
    recipe: RecipeEntity,
    steps: List<RecipeText.Step>,
    ingredientLines: List<String>,
    pager: PagerState,
    factor: Double,
    units: UnitSystem,
    textScale: Float,
    onStartTimer: (seconds: Int, label: String) -> Unit,
    modifier: Modifier,
) {
    val timerManager = rememberAppContainer().timers
    val running by timerManager.timers.collectAsStateWithLifecycle()
    val done by timerManager.done.collectAsStateWithLifecycle()
    // Space under the floating timer stack (top right) so it doesn't cover the step.
    val timerGap by androidx.compose.animation.core.animateDpAsState(
        if (running.isNotEmpty() || done.isNotEmpty()) 96.dp else 0.dp, label = "timerGap",
    )
    Column(modifier) {
        if (steps.isEmpty()) {
            Box(Modifier.weight(1f).fillMaxWidth(), contentAlignment = Alignment.Center) {
                Text(stringResource(R.string.cook_no_steps), color = MaterialTheme.colorScheme.onSurfaceVariant)
            }
            return@Column
        }
        Spacer(Modifier.height(timerGap))
        val tablet = androidx.compose.ui.platform.LocalConfiguration.current.smallestScreenWidthDp >= 600
        HorizontalPager(state = pager, modifier = Modifier.weight(1f).fillMaxWidth(), verticalAlignment = Alignment.Top) { page ->
            StepPage(
                recipe = recipe,
                step = steps[page],
                count = steps.size,
                ingredientLines = ingredientLines,
                factor = factor,
                units = units,
                textScale = textScale,
                tablet = tablet,
                onStartTimer = onStartTimer,
            )
        }
    }
}

/** A step's page: clean, on the surface, with large text. */
@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun StepPage(
    recipe: RecipeEntity,
    step: RecipeText.Step,
    count: Int,
    ingredientLines: List<String>,
    factor: Double,
    units: UnitSystem,
    textScale: Float,
    tablet: Boolean,
    onStartTimer: (seconds: Int, label: String) -> Unit,
) {
    val timerLabel = stringResource(R.string.cook_timer_label, recipe.title, step.number)
    Column(
        Modifier.fillMaxSize().verticalScroll(rememberScrollState())
            .padding(horizontal = if (tablet) 32.dp else 24.dp, vertical = 12.dp),
    ) {
        // Big step number in the primary color, "of N" small next to it and the section below.
        val stepDescription = stringResource(R.string.cook_step_n_of_m, step.number, count)
        Row(
            verticalAlignment = Alignment.Bottom,
            modifier = Modifier.clearAndSetSemantics { contentDescription = stepDescription },
        ) {
            Text(
                "${step.number}",
                fontSize = 56.sp,
                lineHeight = 56.sp,
                fontWeight = FontWeight.Black,
                color = MaterialTheme.colorScheme.primary,
                modifier = Modifier.alignByBaseline(),
            )
            Spacer(Modifier.width(8.dp))
            Text(
                stringResource(R.string.cook_step_of, count),
                style = MaterialTheme.typography.titleMedium,
                fontWeight = FontWeight.SemiBold,
                color = MaterialTheme.colorScheme.onSurfaceVariant,
                modifier = Modifier.alignByBaseline(),
            )
        }
        step.section?.let {
            Text(
                it.uppercase(AppLocale.locale()),
                style = MaterialTheme.typography.labelLarge,
                fontWeight = FontWeight.SemiBold,
                color = MaterialTheme.colorScheme.onSurfaceVariant,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis,
            )
        }
        Spacer(Modifier.height(16.dp))
        HighlightedStepText(
            text = step.text,
            ingredientLines = ingredientLines,
            factor = factor,
            unitSystem = units,
            onStartTimer = { s -> onStartTimer(s, timerLabel) },
            style = (if (tablet) MaterialTheme.typography.headlineMedium else MaterialTheme.typography.headlineSmall).copy(
                fontSize = (if (tablet) 30.sp else 26.sp) * textScale,
                lineHeight = (if (tablet) 42.sp else 36.sp) * textScale,
                color = MaterialTheme.colorScheme.onSurface,
            ),
        )
        Spacer(Modifier.height(24.dp))
    }
}

/**
 * Step progress right under the top bar. The user explicitly asked to keep the M3 Expressive wavy bar in cook
 * mode, so it stays here instead of the segmented bar of iOS.
 */
@OptIn(ExperimentalMaterial3ExpressiveApi::class)
@Composable
private fun StepProgress(pager: PagerState, count: Int) {
    if (count <= 1) return
    val progress by androidx.compose.animation.core.animateFloatAsState(
        (pager.currentPage + 1).toFloat() / count,
        animationSpec = MaterialTheme.motionScheme.slowSpatialSpec(),
        label = "step-progress",
    )
    LinearWavyProgressIndicator(
        progress = { progress },
        modifier = Modifier.fillMaxWidth().padding(start = 24.dp, end = 24.dp, top = 2.dp, bottom = 6.dp).clearAndSetSemantics { },
    )
}

/**
 * Bottom controls: a small round "previous" and a wide primary "Next" (to the next recipe on the last step of a
 * recipe), or "Finish" on the last step of the session.
 */
@Composable
private fun StepNavBar(
    pager: PagerState,
    count: Int,
    hasNextRecipe: Boolean,
    hasPrevRecipe: Boolean,
    onNextRecipe: () -> Unit,
    onPrevRecipe: () -> Unit,
    onFinish: () -> Unit,
    modifier: Modifier = Modifier,
) {
    if (count <= 0) return
    val scope = rememberCoroutineScope()
    val page = pager.currentPage
    val last = page >= count - 1
    val finish = last && !hasNextRecipe
    Row(
        modifier.padding(horizontal = 20.dp, vertical = 8.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(10.dp),
    ) {
        FilledIconButton(
            onClick = { if (page > 0) scope.launch { pager.animateScrollToPage(page - 1) } else onPrevRecipe() },
            enabled = page > 0 || hasPrevRecipe,
            colors = neutralIconButtonColors(),
            modifier = Modifier.size(50.dp),
        ) { Icon(Icons.AutoMirrored.Filled.ArrowBack, stringResource(R.string.cook_prev_step)) }
        Button(
            colors = com.panko.ui.components.accentButtonColors(),
            onClick = {
                when {
                    finish -> onFinish()
                    last -> onNextRecipe()
                    else -> scope.launch { pager.animateScrollToPage(page + 1) }
                }
            },
            modifier = Modifier.weight(1f).height(50.dp),
        ) {
            Text(
                stringResource(if (finish) R.string.cook_notif_finish else R.string.cook_next),
                style = MaterialTheme.typography.titleMedium,
                maxLines = 1,
            )
            Spacer(Modifier.width(8.dp))
            Icon(if (finish) Icons.Filled.Check else Icons.AutoMirrored.Filled.ArrowForward, null, Modifier.size(20.dp))
        }
    }
}

// ---------- Ingredients ----------

@Composable
private fun IngredientsPanel(
    vm: CookViewModel,
    recipe: RecipeEntity,
    state: CookRecipeState,
    lines: List<String>,
    currentStepText: String,
    units: UnitSystem,
    textScale: Float,
    onClose: (() -> Unit)?,
    modifier: Modifier,
) {
    var adjusting by remember(recipe.id) { mutableIntStateOf(-1) }
    val mentioned = remember(currentStepText, lines) { StepHighlighter.mentionedIngredients(currentStepText, lines).toSet() }
    val shown: List<IndexedValue<String>> = lines.withIndex().filter { (i, l) ->
        if (vm.panelCurrentStep) i in mentioned else true
    }.let { list -> if (vm.panelCurrentStep) list.filterNot { RecipeText.isSection(it.value) } else list }

    Surface(color = MaterialTheme.colorScheme.surfaceContainer, shape = MaterialTheme.shapes.extraLarge, modifier = modifier) {
        Column {
            Row(Modifier.fillMaxWidth().padding(start = 14.dp, end = 10.dp, top = 10.dp, bottom = 4.dp), verticalAlignment = Alignment.CenterVertically) {
                ScopeToggle(currentStep = vm.panelCurrentStep, onChange = { vm.panelCurrentStep = it })
                Spacer(Modifier.weight(1f))
                FilledIconToggleButton(
                    checked = vm.scaleOpen,
                    onCheckedChange = { vm.scaleOpen = it },
                    colors = neutralIconToggleButtonColors(),
                    enabled = lines.isNotEmpty(),
                ) {
                    Icon(Icons.Outlined.Tune, stringResource(R.string.cook_scale_recipe))
                }
                if (onClose != null) {
                    IconButton(onClick = onClose) { Icon(Icons.Filled.Close, stringResource(R.string.cook_hide_ingredients)) }
                }
            }
            AnimatedVisibility(vm.scaleOpen) {
                Surface(
                    color = MaterialTheme.colorScheme.surface,
                    shape = MaterialTheme.shapes.extraLarge,
                    modifier = Modifier.fillMaxWidth().padding(horizontal = 12.dp, vertical = 6.dp),
                ) {
                    ScaleControls(recipe.servings, state.factor, { if (it.isFinite() && it > 0) state.factor = it }, Modifier.padding(14.dp))
                }
            }
            if (shown.isEmpty()) {
                Box(Modifier.fillMaxWidth().padding(24.dp), contentAlignment = Alignment.Center) {
                    Text(
                        stringResource(if (vm.panelCurrentStep) R.string.cook_step_no_ingredients else R.string.cook_recipe_no_ingredients),
                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                    )
                }
            }
            // Segmented tonal list: rows in surfaceContainerLowest with 2 dp gaps; ends of each run rounder.
            val large = MaterialTheme.shapes.large
            val small = MaterialTheme.shapes.extraSmall
            LazyColumn(
                contentPadding = PaddingValues(start = 12.dp, end = 12.dp, top = 4.dp, bottom = 12.dp),
                verticalArrangement = Arrangement.spacedBy(2.dp),
            ) {
                shown.forEachIndexed { pos, (i, line) ->
                    item(key = i) {
                        if (RecipeText.isSection(line)) {
                            Text(
                                RecipeText.sectionName(line),
                                style = MaterialTheme.typography.titleSmall,
                                color = MaterialTheme.colorScheme.primary,
                                modifier = Modifier.padding(start = 8.dp, top = 12.dp, bottom = 6.dp),
                            )
                        } else {
                            val checked = i in state.checked
                            val first = shown.getOrNull(pos - 1)?.let { RecipeText.isSection(it.value) } ?: true
                            val last = shown.getOrNull(pos + 1)?.let { RecipeText.isSection(it.value) } ?: true
                            val toggle = { if (checked) state.checked.remove(i) else state.checked.add(i); Unit }
                            val adjustable = remember(line) { canAdjustTo(line) }
                            var menu by remember { mutableStateOf(false) }
                            val adjustLabel = stringResource(R.string.ingredient_adjust)
                            Surface(
                                color = if (checked) MaterialTheme.colorScheme.surfaceContainerHigh else MaterialTheme.colorScheme.surfaceContainerLowest,
                                shape = RoundedCornerShape(
                                    topStart = if (first) large.topStart else small.topStart,
                                    topEnd = if (first) large.topEnd else small.topEnd,
                                    bottomStart = if (last) large.bottomStart else small.bottomStart,
                                    bottomEnd = if (last) large.bottomEnd else small.bottomEnd,
                                ),
                                modifier = Modifier.fillMaxWidth(),
                            ) {
                                PankoMenu(menu, { menu = false }) {
                                    item(adjustLabel, Icons.Outlined.Tune) { menu = false; adjusting = i }
                                }
                                Row(
                                    Modifier
                                        .combinedClickable(
                                            onClick = toggle,
                                            onLongClick = if (adjustable) ({ menu = true }) else null,
                                            onLongClickLabel = if (adjustable) adjustLabel else null,
                                        )
                                        .padding(start = 4.dp, end = 16.dp, top = 4.dp, bottom = 4.dp),
                                    verticalAlignment = Alignment.CenterVertically,
                                ) {
                                    Checkbox(checked = checked, onCheckedChange = { toggle() })
                                    Spacer(Modifier.width(4.dp))
                                    Box(Modifier.weight(1f).alpha(if (checked) 0.6f else 1f)) {
                                        IngredientText(
                                            line, state.factor, units,
                                            style = MaterialTheme.typography.bodyLarge.copy(
                                                fontSize = 18.sp * textScale.coerceAtMost(1.4f),
                                                lineHeight = 25.sp * textScale.coerceAtMost(1.4f),
                                                textDecoration = if (checked) TextDecoration.LineThrough else null,
                                            ),
                                        )
                                    }
                                }
                            }
                        }
                    }
                }
            }
        }
    }
    lines.getOrNull(adjusting)?.let { line ->
        IngredientAdjustDialog(line, state.factor, onDismiss = { adjusting = -1 }, onFactor = { state.factor = it })
    }
}

/** "This step | All" switch for the ingredients panel: the selected option on a raised chip. */
@Composable
private fun ScopeToggle(currentStep: Boolean, onChange: (Boolean) -> Unit) {
    val track = MaterialTheme.colorScheme.surfaceContainerHighest
    // Raised chip: lighter than the track in both themes (surfaceContainerLowest would sink in dark mode).
    val raised = if (com.panko.ui.theme.PankoTints.isDark()) {
        MaterialTheme.colorScheme.onSurface.copy(alpha = 0.16f).compositeOver(track)
    } else MaterialTheme.colorScheme.surfaceContainerLowest
    Surface(shape = CircleShape, color = track) {
        Row(Modifier.padding(3.dp), horizontalArrangement = Arrangement.spacedBy(2.dp)) {
            listOf(
                true to (R.string.cook_this_step to R.string.cook_current_step),
                false to (R.string.cook_all_short to R.string.cook_all_ingredients),
            ).forEach { (value, labels) ->
                val selected = currentStep == value
                val description = stringResource(labels.second)
                Surface(
                    onClick = { onChange(value) },
                    shape = CircleShape,
                    color = if (selected) raised else Color.Transparent,
                    contentColor = if (selected) MaterialTheme.colorScheme.onSurface else MaterialTheme.colorScheme.onSurfaceVariant,
                    shadowElevation = if (selected) 1.dp else 0.dp,
                    modifier = Modifier.height(36.dp).semantics {
                        contentDescription = description
                        this.selected = selected
                    },
                ) {
                    Box(Modifier.padding(horizontal = 14.dp), contentAlignment = Alignment.Center) {
                        Text(stringResource(labels.first), style = MaterialTheme.typography.titleSmall, maxLines = 1)
                    }
                }
            }
        }
    }
}

@Composable
private fun SetTimerCard(onClick: () -> Unit) {
    Button(onClick = onClick, colors = neutralButtonColors(), shape = MaterialTheme.shapes.extraLarge, modifier = Modifier.fillMaxWidth().height(64.dp)) {
        Icon(Icons.Outlined.Timer, null)
        Spacer(Modifier.width(ButtonDefaults.IconSpacing))
        Text(stringResource(R.string.cook_timer), style = MaterialTheme.typography.titleMedium)
    }
}

// ---------- Overlay ----------

@Composable
private fun Overlay(visible: Boolean, onDismiss: () -> Unit, content: @Composable () -> Unit) {
    AnimatedVisibility(visible, enter = fadeIn(), exit = fadeOut()) {
        Box(
            Modifier.fillMaxSize().background(MaterialTheme.colorScheme.scrim.copy(alpha = 0.32f))
                .clickable(interactionSource = remember { MutableInteractionSource() }, indication = null, onClick = onDismiss),
            contentAlignment = Alignment.BottomCenter,
        ) {
            Box(Modifier.clickable(interactionSource = remember { MutableInteractionSource() }, indication = null) {}) { content() }
        }
    }
}

// ---------- Pantalla encendida + inmersivo ----------

/**
 * Hides the system bars while cooking and hides them again every time the window regains
 * focus (e.g. after a timer alert), so they never stay visible.
 */
/** System bar icons (if the user reveals them by swiping) matching the background. */
@Composable
private fun ImmersiveBarsAppearance(dark: Boolean) {
    val view = LocalView.current
    DisposableEffect(view, dark) {
        val window = view.context.findActivity()?.window
        val controller = window?.let { WindowCompat.getInsetsController(it, view) }
        val before = controller?.isAppearanceLightStatusBars
        controller?.isAppearanceLightStatusBars = !dark
        controller?.isAppearanceLightNavigationBars = !dark
        onDispose {
            if (before != null) {
                controller.isAppearanceLightStatusBars = before
                controller.isAppearanceLightNavigationBars = before
            }
        }
    }
}

@Composable
private fun ImmersiveMode(keepScreenOn: Boolean) {
    val view = LocalView.current
    val focused = LocalWindowInfo.current.isWindowFocused
    com.panko.ui.components.KeepScreenOn(keepScreenOn)
    DisposableEffect(view) {
        val window = view.context.findActivity()?.window
        val controller = window?.let { WindowCompat.getInsetsController(it, view) }
        controller?.systemBarsBehavior = WindowInsetsControllerCompat.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE
        controller?.hide(WindowInsetsCompat.Type.systemBars())
        onDispose { controller?.show(WindowInsetsCompat.Type.systemBars()) }
    }
    LaunchedEffect(focused) {
        if (focused) {
            val window = view.context.findActivity()?.window ?: return@LaunchedEffect
            WindowCompat.getInsetsController(window, view).hide(WindowInsetsCompat.Type.systemBars())
        }
    }
}

private fun Context.findActivity(): Activity? {
    var ctx: Context? = this
    while (ctx is ContextWrapper) {
        if (ctx is Activity) return ctx
        ctx = ctx.baseContext
    }
    return null
}
