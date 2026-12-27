package com.panko.ui.plan

import androidx.compose.foundation.ExperimentalFoundationApi
import androidx.compose.animation.core.Animatable
import androidx.compose.animation.core.Spring
import androidx.compose.animation.core.spring
import androidx.compose.foundation.clickable
import androidx.compose.foundation.border
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.onClick
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.sp
import androidx.compose.material3.TopAppBarDefaults
import androidx.compose.ui.graphics.Color
import androidx.compose.foundation.MutatePriority
import androidx.compose.foundation.gestures.stopScroll
import androidx.compose.foundation.background
import androidx.compose.foundation.combinedClickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.pager.HorizontalPager
import androidx.compose.foundation.pager.rememberPagerState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.KeyboardArrowLeft
import androidx.compose.material.icons.automirrored.filled.KeyboardArrowRight
import androidx.compose.material.icons.automirrored.outlined.OpenInNew
import androidx.compose.material.icons.automirrored.outlined.StickyNote2
import androidx.compose.material.icons.filled.Add
import androidx.compose.material.icons.filled.Check
import androidx.compose.material.icons.filled.MoreVert
import androidx.compose.material.icons.outlined.ArrowDownward
import androidx.compose.material.icons.outlined.ArrowUpward
import androidx.compose.material.icons.outlined.AutoAwesome
import androidx.compose.material.icons.outlined.CalendarMonth
import androidx.compose.material.icons.outlined.Casino
import androidx.compose.material.icons.outlined.DeleteSweep
import androidx.compose.material.icons.outlined.Edit
import androidx.compose.material.icons.outlined.EditNote
import androidx.compose.material.icons.outlined.MenuBook
import androidx.compose.material.icons.outlined.PlayArrow
import androidx.compose.material.icons.outlined.RemoveCircleOutline
import androidx.compose.material.icons.outlined.Restaurant
import androidx.compose.material.icons.outlined.ShoppingCart
import androidx.compose.material.icons.outlined.AddShoppingCart
import com.panko.ui.shopping.addPicked
import androidx.compose.material.icons.automirrored.outlined.ArrowForward
import androidx.compose.material.icons.outlined.SwapHoriz
import androidx.compose.material.icons.outlined.Today
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.DatePicker
import androidx.compose.material3.DatePickerDialog
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.ExperimentalMaterial3ExpressiveApi
import androidx.compose.material3.FilterChip
import androidx.compose.material3.FilterChipDefaults
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.IconButtonDefaults
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Scaffold
import androidx.compose.material3.SnackbarDuration
import androidx.compose.material3.SnackbarHost
import androidx.compose.material3.SnackbarResult
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.TopAppBar
import androidx.compose.material3.rememberDatePickerState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.runtime.snapshotFlow
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.graphics.Shape
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import com.panko.core.TextUtils
import com.panko.data.PlanRepository
import com.panko.data.db.CollectionEntity
import com.panko.data.db.MealKinds
import com.panko.data.db.MealPlanEntryEntity
import com.panko.data.db.Meals
import com.panko.data.db.RecipeEntity
import com.panko.data.db.TagEntity
import com.panko.data.db.totalMinutes
import com.panko.ui.components.MealChips
import com.panko.ui.components.PankoMenu
import com.panko.ui.components.RecipeImage
import com.panko.ui.components.RecipePickerSheet
import com.panko.ui.components.rememberAppContainer
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.flow.distinctUntilChanged
import kotlinx.coroutines.flow.drop
import kotlinx.coroutines.flow.flatMapLatest
import kotlinx.coroutines.launch
import java.time.Instant
import java.time.LocalDate
import java.time.YearMonth
import java.time.ZoneOffset
import java.time.format.DateTimeFormatter
import java.time.temporal.ChronoUnit
import java.time.temporal.TemporalAdjusters
import androidx.annotation.PluralsRes
import androidx.annotation.StringRes
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalResources
import androidx.compose.ui.res.pluralStringResource
import androidx.compose.ui.res.stringResource
import com.panko.app.R
import com.panko.i18n.AppLocale

// Formatters in the app language (created on use: the language can change without restarting the process).
private val dayNameFormatter get() = DateTimeFormatter.ofPattern("EEEE", AppLocale.locale())
private val dayMonthFormatter get() = DateTimeFormatter.ofPattern(AppLocale.str(R.string.plan_pattern_day_month), AppLocale.locale())
private val shortFormatter get() = DateTimeFormatter.ofPattern(AppLocale.str(R.string.plan_pattern_short_date), AppLocale.locale())
private val monthYearFormatter get() = DateTimeFormatter.ofPattern(AppLocale.str(R.string.plan_pattern_month_year), AppLocale.locale())

private fun String.cap() = replaceFirstChar { it.titlecase(AppLocale.locale()) }

/** What the plan's recipe picker opens for. */
private sealed interface PickerTarget {
    data class Add(val day: LocalDate, val meal: String?) : PickerTarget
    data class Change(val entry: MealPlanEntryEntity) : PickerTarget
}

/** Options of the add menu (Recipe / Random recipe / Note). */
private enum class AddKind(@StringRes val label: Int) { NOTE(R.string.plan_note), RANDOM(R.string.plan_add_random), RECIPE(R.string.plan_add_recipe) }

/**
 * Meal plan: calendar on top (week, expandable to month; per-day indicator, today marked, selected
 * filled) and below a week pager, each page with the vertical list of its 7 days. List and calendar
 * move together: the active week ([week]) is the single source of truth and each pager not on it
 * animates to it. Each day groups its entries by section in a segmented list; each day's "+" adds
 * Recipe / Random recipe / Note after choosing the section.
 */
@OptIn(ExperimentalMaterial3Api::class, ExperimentalCoroutinesApi::class)
@Composable
fun PlanScreen(onOpenRecipe: (String) -> Unit, onCook: (List<String>) -> Unit) {
    val container = rememberAppContainer()
    val scope = rememberCoroutineScope()
    val snackbar = com.panko.ui.components.LocalAppSnackbar.current
    val ctx = LocalContext.current
    val ctxRes = LocalResources.current
    val today = remember { LocalDate.now() }
    val baseMonth = remember(today) { YearMonth.from(today) }
    val weekStartDay by container.preferences.weekStart.flow.collectAsStateWithLifecycle()

    val baseWeek = today.with(TemporalAdjusters.previousOrSame(weekStartDay))

    val monthPager = rememberPagerState(initialPage = MONTH_BASE_PAGE) { MONTH_BASE_PAGE * 2 }
    val weekPager = rememberPagerState(initialPage = WEEK_BASE_PAGE) { WEEK_BASE_PAGE * 2 }
    val listPager = rememberPagerState(initialPage = WEEK_BASE_PAGE) { WEEK_BASE_PAGE * 2 }
    // Calendar expansion: 0 = week, 1 = month; follows the finger and settles at one of the two ends.
    var savedExpanded by rememberSaveable { mutableStateOf(false) }
    val progress = remember { Animatable(if (savedExpanded) 1f else 0f) }
    val expanded = progress.value == 1f
    val weekVisible = progress.value == 0f
    // Month drawn while the calendar is half expanded.
    var transitionMonth by remember { mutableStateOf(YearMonth.from(today)) }
    var monthPicker by remember { mutableStateOf(false) }
    val calPager = if (expanded) monthPager else weekPager
    var selected by rememberSaveable { mutableStateOf(today) }
    // Active week (week page): single source of truth for the list and the weekly calendar.
    var week by rememberSaveable { mutableIntStateOf(WEEK_BASE_PAGE) }
    // Pagers being moved programmatically: meanwhile their settled page doesn't change [week]
    // (avoids the list ↔ calendar loop).
    var drivingList by remember { mutableStateOf(false) }
    var drivingCal by remember { mutableStateOf(false) }
    // Day the week's vertical list must scroll to (tap on the calendar or "Today"). [seq] makes
    // tapping the same day twice trigger the scroll again.
    var scrollTarget by remember { mutableStateOf<ScrollRequest?>(null) }
    var scrollSeq by remember { mutableIntStateOf(0) }
    // Incremented on every explicit jump (tap / "Today") to reposition the pagers even if the week doesn't change.
    var weekRequest by remember { mutableIntStateOf(0) }
    // Month shown in the bar: the expanded month's or, in week view, the one of the visible week's Thursday.
    val calendarMonth = when (progress.value) {
        1f -> monthForPage(monthPager.currentPage, baseMonth)
        0f -> YearMonth.from(weekForPage(weekPager.currentPage, baseWeek).plusDays(3))
        else -> transitionMonth
    }
    val todayWeek = pageForWeek(today, baseWeek, weekStartDay)

    // Entries of the active week and its neighbors, plus what the calendar shows (month or week).
    val loadedEntries by remember(baseWeek, baseMonth) {
        snapshotFlow {
            val ws = weekForPage(week, baseWeek)
            val p = progress.value
            val (calFrom, calTo) = if (p > 0f) {
                val m = if (p == 1f) monthForPage(monthPager.currentPage, baseMonth) else transitionMonth
                m.atDay(1).minusDays(7) to m.atEndOfMonth().plusDays(14)
            } else {
                val w = weekForPage(weekPager.currentPage, baseWeek)
                w to w.plusDays(6)
            }
            minOf(ws.minusWeeks(1), calFrom) to maxOf(ws.plusWeeks(2).minusDays(1), calTo)
        }.distinctUntilChanged().flatMapLatest { (from, to) -> container.plan.observeRange(from.toString(), to.toString()) }
    }.collectAsStateWithLifecycle<List<MealPlanEntryEntity>?>(initialValue = null)
    val entries = loadedEntries.orEmpty()
    // Until the data arrives the list is short and can't be positioned on the initial day; repositioned on load.
    val loaded = loadedEntries != null
    val recipes by remember { container.recipes.observeRecipes() }.collectAsStateWithLifecycle(initialValue = emptyList())
    val recipesById = remember(recipes) { recipes.associateBy { it.id } }
    val mealSections = com.panko.ui.components.rememberMealSections()
    val byDay = remember(entries, mealSections) { entries.groupBy { it.day }.mapValues { PlanRepository.sortForDay(it.value, mealSections) } }
    val counts = remember(byDay) { byDay.mapValues { it.value.size } }

    var picker by remember { mutableStateOf<PickerTarget?>(null) }
    var pickerMeal by remember { mutableStateOf<String?>(null) }
    var pickerServings by remember { mutableStateOf<Int?>(null) }
    var noteFor by remember { mutableStateOf<NoteRequest?>(null) }
    var moving by remember { mutableStateOf<MealPlanEntryEntity?>(null) }
    var generating by remember { mutableStateOf<LocalDate?>(null) }
    var clearing by remember { mutableStateOf<LocalDate?>(null) }
    var topMenu by remember { mutableStateOf(false) }
    var shoppingPicks by remember { mutableStateOf<List<com.panko.ui.shopping.ShoppingPick>?>(null) }

    val targetWeek = weekForPage(week, baseWeek)

    /** Week change by swiping: the selection moves to today if it falls in it, otherwise to the same weekday. */
    fun setWeek(page: Int) {
        if (page == week) return
        val offset = Math.floorMod(selected.dayOfWeek.value - weekStartDay.value, 7).toLong()
        week = page
        val start = weekForPage(page, baseWeek)
        selected = if (page == todayWeek) today else start.plusDays(offset)
    }

    /** Tap on a calendar day or "Today": its week becomes the active one and the list scrolls to that day. */
    fun goTo(day: LocalDate) {
        selected = day
        week = pageForWeek(day, baseWeek, weekStartDay)
        weekRequest++
        scrollTarget = ScrollRequest(day, ++scrollSeq)
        if (expanded) scope.launch {
            val page = pageForMonth(YearMonth.from(day), baseMonth)
            monthPager.stopScroll(MutatePriority.UserInput)
            if (monthPager.currentPage != page) monthPager.animateScrollToPage(page)
        }
    }

    /** Before starting to expand / collapse: fixes the transition month and positions the pager that will appear. */
    fun beginTransition() {
        when (progress.value) {
            0f -> {
                transitionMonth = YearMonth.from(selected)
                monthPager.requestScrollToPage(pageForMonth(transitionMonth, baseMonth))
            }
            1f -> {
                transitionMonth = monthForPage(monthPager.currentPage, baseMonth)
                weekPager.requestScrollToPage(week)
            }
        }
    }

    fun settleCalendar(target: Float) {
        scope.launch {
            progress.animateTo(target, spring(dampingRatio = 0.85f, stiffness = Spring.StiffnessMediumLow))
            savedExpanded = target == 1f
            // When collapsing onto a month that doesn't contain the selected day, it jumps to that month.
            if (target == 0f && rowInMonthGrid(selected, transitionMonth, weekStartDay) == null) {
                goTo(if (transitionMonth == YearMonth.from(today)) today else transitionMonth.atDay(1))
            }
        }
    }

    fun toggleExpanded() {
        beginTransition()
        settleCalendar(if (progress.value > 0.5f) 0f else 1f)
    }

    // List / weekly calendar → active week, when the user leaves them settled on another page.
    LaunchedEffect(listPager) {
        snapshotFlow { listPager.settledPage }.collect { if (!drivingList) setWeek(it) }
    }
    LaunchedEffect(weekPager, weekVisible) {
        if (weekVisible) snapshotFlow { weekPager.settledPage }.collect { if (!drivingCal) setWeek(it) }
    }
    // Active week → pagers: any ongoing swipe is cut (user priority; otherwise the
    // animation would be cancelled against it) and it animates to the week. The hidden calendar is positioned without animation.
    LaunchedEffect(week, weekRequest) {
        launch {
            if (listPager.currentPage == week && !listPager.isScrollInProgress) return@launch
            drivingList = true
            try {
                listPager.stopScroll(MutatePriority.UserInput)
                listPager.animateScrollToPage(week)
            } finally { drivingList = false }
        }
        if (!weekVisible) weekPager.requestScrollToPage(week)
        else launch {
            if (weekPager.currentPage == week && !weekPager.isScrollInProgress) return@launch
            drivingCal = true
            try {
                weekPager.stopScroll(MutatePriority.UserInput)
                weekPager.animateScrollToPage(week)
            } finally { drivingCal = false }
        }
    }
    // Month view: shows the selected day's month (except while the user is swiping it).
    LaunchedEffect(selected, expanded) {
        if (!expanded) return@LaunchedEffect
        val page = pageForMonth(YearMonth.from(selected), baseMonth)
        if (page != monthPager.currentPage && !monthPager.isScrollInProgress) monthPager.animateScrollToPage(page)
    }

    fun showUndo(message: String, removed: List<MealPlanEntryEntity>) {
        scope.launch {
            val r = snackbar.showSnackbar(message, actionLabel = ctxRes.getString(R.string.common_undo), duration = SnackbarDuration.Short)
            if (r == SnackbarResult.ActionPerformed) removed.forEach { container.plan.update(it.copy(deleted = false)) }
        }
    }

    /** Opens the ingredient picker with the planned recipes (each scaled to its entry's servings). */
    fun addToShopping(list: List<MealPlanEntryEntity>) {
        val picks = list.mapNotNull { e ->
            e.recipeId?.let { recipesById[it] }?.let { com.panko.ui.shopping.ShoppingPick.forServings(it, e.servings) }
        }
        if (picks.isEmpty()) {
            scope.launch { snackbar.showSnackbar(ctxRes.getString(R.string.plan_no_recipes_to_add)) }
            return
        }
        shoppingPicks = picks
    }

    fun cookEntries(list: List<MealPlanEntryEntity>, @androidx.annotation.StringRes empty: Int) {
        val ids = list.mapNotNull { it.recipeId }.filter { it in recipesById }.distinct()
        if (ids.isEmpty()) scope.launch { snackbar.showSnackbar(ctxRes.getString(empty)) } else onCook(ids)
    }

    fun weekEntries(start: LocalDate): List<MealPlanEntryEntity> {
        val days = (0L..6L).map { start.plusDays(it).toString() }.toSet()
        return entries.filter { it.day in days }
    }

    fun add(day: LocalDate, kind: AddKind, meal: String?) {
        when (kind) {
            AddKind.NOTE -> noteFor = NoteRequest(day, null, meal)
            AddKind.RECIPE -> { pickerMeal = meal; pickerServings = null; picker = PickerTarget.Add(day, meal) }
            AddKind.RANDOM -> {
                val planned = weekEntries(day.with(TemporalAdjusters.previousOrSame(weekStartDay))).mapNotNull { it.recipeId }.toSet()
                val pool = recipes.filter { it.id !in planned }.ifEmpty { recipes }
                val r = pool.randomOrNull()
                if (r == null) {
                    scope.launch { snackbar.showSnackbar(ctxRes.getString(R.string.plan_no_recipes_yet)) }
                } else {
                    scope.launch {
                        container.plan.add(day.toString(), meal, r.id, r.title, r.servings)
                        snackbar.showSnackbar(ctxRes.getString(R.string.plan_random_added, r.title, dayNameFormatter.format(day)))
                    }
                }
            }
        }
    }

    // An entry's actions, shared by the agenda and the week calendar.
    fun openEntry(day: LocalDate, e: MealPlanEntryEntity) {
        if (e.kind == MealKinds.NOTE || e.recipeId == null) noteFor = NoteRequest(day, e, e.meal)
        else if (e.recipeId !in recipesById) scope.launch { snackbar.showSnackbar(ctxRes.getString(R.string.plan_recipe_missing)) }
        else onOpenRecipe(e.recipeId)
    }

    fun cookEntry(e: MealPlanEntryEntity) {
        val id = e.recipeId
        if (id == null || id !in recipesById) scope.launch { snackbar.showSnackbar(ctxRes.getString(R.string.plan_recipe_missing)) } else onCook(listOf(id))
    }

    fun changeEntry(e: MealPlanEntryEntity) {
        pickerMeal = e.meal; pickerServings = e.servings; picker = PickerTarget.Change(e)
    }

    fun moveEntryTo(e: MealPlanEntryEntity, target: LocalDate) {
        scope.launch {
            container.plan.moveToDay(e, target.toString())
            snackbar.showSnackbar(ctxRes.getString(R.string.plan_moved_to, dayNameFormatter.format(target), shortFormatter.format(target)))
        }
    }

    fun setEntryMeal(e: MealPlanEntryEntity, meal: String?) {
        if (Meals.effective(e.meal) != meal) scope.launch {
            // At the end of its new section.
            val next = (entries.filter { it.day == e.day }.maxOfOrNull { it.sortIndex } ?: -1) + 1
            container.plan.update(e.copy(meal = meal, sortIndex = next))
        }
    }

    fun removeEntry(e: MealPlanEntryEntity) {
        scope.launch { container.plan.delete(e) }
        showUndo(ctxRes.getString(R.string.plan_removed), listOf(e))
    }

    fun clearDay(list: List<MealPlanEntryEntity>) {
        val removed = list.toList()
        scope.launch { container.plan.deleteAll(removed) }
        showUndo(ctxRes.getString(R.string.plan_day_cleared), removed)
    }

    Scaffold(
        contentWindowInsets = WindowInsets(0, 0, 0, 0),
        snackbarHost = { SnackbarHost(snackbar, Modifier.padding(bottom = com.panko.ui.navigation.LocalBottomBarInset.current)) },
        topBar = {
          // Single header (bar + calendar) on a light background, with a soft shadow; the list passes underneath.
          Surface(color = MaterialTheme.colorScheme.surfaceContainerLowest, shadowElevation = 6.dp) {
           Column(horizontalAlignment = Alignment.CenterHorizontally) {
            TopAppBar(
                colors = TopAppBarDefaults.topAppBarColors(containerColor = Color.Transparent, scrolledContainerColor = Color.Transparent),
                title = {
                    // Title = visible month; tapping it opens the month and year picker.
                    TextButton(
                        onClick = { monthPicker = true },
                        colors = ButtonDefaults.textButtonColors(contentColor = MaterialTheme.colorScheme.onSurface),
                        modifier = Modifier.semantics { onClick(label = ctxRes.getString(R.string.plan_pick_month_year)) { monthPicker = true; true } },
                    ) {
                        Text(monthYearFormatter.format(calendarMonth).cap(), style = MaterialTheme.typography.titleLarge, maxLines = 1)
                    }
                },
                actions = {
                    IconButton(onClick = { scope.launch { runCatching { calPager.animateScrollToPage(calPager.currentPage - 1) } } }) {
                        Icon(Icons.AutoMirrored.Filled.KeyboardArrowLeft, stringResource(if (expanded) R.string.plan_prev_month else R.string.plan_prev_week))
                    }
                    IconButton(onClick = { scope.launch { runCatching { calPager.animateScrollToPage(calPager.currentPage + 1) } } }) {
                        Icon(Icons.AutoMirrored.Filled.KeyboardArrowRight, stringResource(if (expanded) R.string.plan_next_month else R.string.plan_next_week))
                    }
                    IconButton(
                        // Always enabled: also used to stop a fling and go back to the start of today.
                        onClick = { goTo(today) },
                        modifier = Modifier.semantics { contentDescription = ctxRes.getString(R.string.common_today) },
                    ) { TodayIcon(today.dayOfMonth) }
                    Box {
                        IconButton(onClick = { topMenu = true }) { Icon(Icons.Filled.MoreVert, stringResource(R.string.plan_week_options)) }
                        PankoMenu(topMenu, { topMenu = false }) {
                            group(label = ctxRes.getString(R.string.plan_week_of, shortFormatter.format(targetWeek))) {
                                item(ctxRes.getString(R.string.plan_cook), Icons.Outlined.PlayArrow) {
                                    topMenu = false
                                    cookEntries(weekEntries(targetWeek).sortedWith(compareBy({ it.day }, { Meals.order(it.meal) }, { it.sortIndex })), R.string.plan_week_no_recipes)
                                }
                                item(ctxRes.getString(R.string.plan_week_add_to_shopping), Icons.Outlined.AddShoppingCart) {
                                    topMenu = false
                                    addToShopping(weekEntries(targetWeek).sortedWith(compareBy({ it.day }, { Meals.order(it.meal) }, { it.sortIndex })))
                                }
                                item(ctxRes.getString(R.string.plan_week_generate_menu), Icons.Outlined.AutoAwesome) { topMenu = false; generating = targetWeek }
                            }
                            group { destructiveItem(ctxRes.getString(R.string.plan_week_clear), Icons.Outlined.DeleteSweep) { topMenu = false; clearing = targetWeek } }
                        }
                    }
                },
            )
            PlanCalendar(
                progress = progress.value,
                transitionMonth = transitionMonth,
                onDrag = { delta, range ->
                    beginTransition()
                    scope.launch { progress.snapTo((progress.value + delta / range).coerceIn(0f, 1f)) }
                },
                onDragStopped = { v ->
                    settleCalendar(
                        when {
                            v > 600f -> 1f
                            v < -600f -> 0f
                            else -> if (progress.value > 0.5f) 1f else 0f
                        },
                    )
                },
                onToggle = { toggleExpanded() },
                monthPager = monthPager,
                weekPager = weekPager,
                baseMonth = baseMonth,
                baseWeek = baseWeek,
                weekStart = weekStartDay,
                today = today,
                selected = selected,
                counts = counts,
                onSelect = { goTo(it) },
                modifier = Modifier.widthIn(max = 560.dp).padding(horizontal = 4.dp),
            )
           }
          }
        },
    ) { padding ->
        Column(
            Modifier.fillMaxSize().padding(padding),
            horizontalAlignment = Alignment.CenterHorizontally,
        ) {
          // The week calendar (§4.8) on windows at least 1000 dp wide whose day columns keep 130 dp, unless the font
          // scale is an accessibility one; otherwise the agenda. Follows rotation, multi-window and resizing.
          BoxWithConstraints(Modifier.fillMaxWidth().weight(1f)) {
            val fontScale = androidx.compose.ui.platform.LocalDensity.current.fontScale
            val grid = showsWeekGrid(maxWidth, fontScale)
            HorizontalPager(
                state = listPager,
                key = { it },
                beyondViewportPageCount = 1,
                verticalAlignment = Alignment.Top,
                modifier = Modifier.fillMaxSize(),
            ) { page ->
                val start = weekForPage(page, baseWeek)
                val days = remember(start) { (0L..6L).map { start.plusDays(it) } }
                // Each week opens on today if it contains it; otherwise on the same weekday as the selected one.
                // The page isn't drawn until it has the data: that way the list is born already positioned on the initial day
                // (no visible jump or animation).
                if (!loaded) return@HorizontalPager
                if (grid) {
                    // the whole week is in view: a tap on the calendar or "Today" has nothing to scroll to
                    val request = scrollTarget
                    LaunchedEffect(request) { if (request != null && request.day in days) scrollTarget = null }
                    WeekGrid(
                        days = days,
                        byDay = byDay,
                        today = today,
                        recipesById = recipesById,
                        onAdd = { day, kind, meal -> add(day, kind, meal) },
                        onCookDay = { list -> cookEntries(list, R.string.plan_day_no_recipes) },
                        onShopping = { list -> addToShopping(list) },
                        onClearDay = { list -> clearDay(list) },
                        onOpen = { day, e -> openEntry(day, e) },
                        onCookEntry = { cookEntry(it) },
                        onChange = { changeEntry(it) },
                        onMove = { moving = it },
                        onMoveTo = { e, target -> moveEntryTo(e, target) },
                        onSetMeal = { e, meal -> setEntryMeal(e, meal) },
                        onEntryShopping = { addToShopping(listOf(it)) },
                        onRemove = { removeEntry(it) },
                        onReorder = { ordered -> scope.launch { container.plan.reorder(ordered) } },
                    )
                    return@HorizontalPager
                }
                val initialIndex = remember(start) {
                    if (today in days) days.indexOf(today) else Math.floorMod(selected.dayOfWeek.value - weekStartDay.value, 7)
                }
                val listState = rememberLazyListState(initialFirstVisibleItemIndex = initialIndex)
                // Tap on the calendar / "Today" → animated scroll to the day, cutting any fling first.
                val request = scrollTarget
                LaunchedEffect(request, start) {
                    if (request == null || request.day !in days) return@LaunchedEffect
                    try {
                        listState.stopScroll(MutatePriority.UserInput)
                        listState.animateScrollToItem(days.indexOf(request.day))
                    } catch (e: CancellationException) {
                        if (scrollTarget != request) throw e
                    }
                    if (scrollTarget == request) scrollTarget = null
                }
                // When scrolling the week by hand, the first visible day becomes the selected one.
                LaunchedEffect(listState, page) {
                    snapshotFlow { listState.firstVisibleItemIndex }.drop(1).collect { i ->
                        if (scrollTarget == null && listState.isScrollInProgress && listPager.settledPage == page && week == page) {
                            selected = days[i]
                        }
                    }
                }
                BoxWithConstraints(Modifier.fillMaxSize(), contentAlignment = Alignment.TopCenter) {
                    // Trailing space so any day (Sunday too) can end up at the very top.
                    // The list passes behind the bottom bar: the trailing space includes its height.
                    val tail = (maxHeight - 140.dp).coerceAtLeast(24.dp + com.panko.ui.navigation.LocalBottomBarInset.current)
                    LazyColumn(
                        state = listState,
                        modifier = Modifier.widthIn(max = 760.dp).fillMaxSize(),
                        contentPadding = PaddingValues(start = 12.dp, end = 12.dp, top = 4.dp, bottom = tail),
                    ) {
                        items(days, key = { it.toString() }, contentType = { "day" }) { day ->
                            val list = byDay[day.toString()].orEmpty()
                            DaySection(
                                wide = maxWidth >= 600.dp,
                                day = day,
                                isToday = day == today,
                                isPast = day < today,
                                isSelected = day == selected,
                                entries = list,
                                recipesById = recipesById,
                                onAdd = { kind, meal -> add(day, kind, meal) },
                                onCookDay = { cookEntries(list, R.string.plan_day_no_recipes) },
                                onShopping = { addToShopping(list) },
                                onClearDay = { clearDay(list) },
                                onOpen = { e -> openEntry(day, e) },
                                onCookEntry = { e -> cookEntry(e) },
                                onChange = { e -> changeEntry(e) },
                                onMove = { e -> moving = e },
                                onMoveTo = { e, target -> moveEntryTo(e, target) },
                                onSetMeal = { e, meal -> setEntryMeal(e, meal) },
                                onEntryShopping = { e -> addToShopping(listOf(e)) },
                                onRemove = { e -> removeEntry(e) },
                                onReorder = { ordered -> scope.launch { container.plan.reorder(ordered) } },
                            )
                        }
                    }
                }
            }
          }
        }
    }

    if (monthPicker) {
        MonthYearPickerDialog(
            initial = calendarMonth,
            current = YearMonth.from(today),
            onDismiss = { monthPicker = false },
            onPick = { m ->
                monthPicker = false
                goTo(if (m == YearMonth.from(today)) today else m.atDay(1))
            },
        )
    }

    picker?.let { target ->
        RecipePickerSheet(
            title = stringResource(if (target is PickerTarget.Change) R.string.plan_change_recipe else R.string.plan_add_recipe_title),
            onDismiss = { picker = null },
            onPick = { r ->
                picker = null
                scope.launch {
                    when (target) {
                        is PickerTarget.Add -> container.plan.add(target.day.toString(), pickerMeal, r.id, r.title, pickerServings ?: r.servings)
                        is PickerTarget.Change -> container.plan.update(
                            target.entry.copy(
                                kind = MealKinds.RECIPE, recipeId = r.id, title = r.title, meal = pickerMeal,
                                servings = pickerServings ?: r.servings,
                            ),
                        )
                    }
                }
            },
            header = {
                Column(Modifier.padding(horizontal = 16.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
                    val day = when (target) {
                        is PickerTarget.Add -> target.day
                        is PickerTarget.Change -> parseDayOrToday(target.entry.day)
                    }
                    Text(
                        stringResource(R.string.plan_day_with_date, dayNameFormatter.format(day).cap(), dayMonthFormatter.format(day)),
                        style = MaterialTheme.typography.labelLarge,
                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                    )
                    MealChips(pickerMeal) { pickerMeal = it }
                }
            },
        )
    }

    noteFor?.let { req ->
        NoteDialog(
            day = req.day,
            existing = req.existing,
            initialMeal = req.meal,
            onDismiss = { noteFor = null },
            onSave = { text, meal ->
                noteFor = null
                scope.launch {
                    if (req.existing == null) container.plan.add(req.day.toString(), meal, null, text, 0, MealKinds.NOTE)
                    else container.plan.update(req.existing.copy(title = text, meal = meal))
                }
            },
            onDelete = req.existing?.let { e ->
                {
                    noteFor = null
                    scope.launch { container.plan.delete(e) }
                    showUndo(ctxRes.getString(R.string.plan_note_deleted), listOf(e))
                }
            },
        )
    }

    shoppingPicks?.let { picks ->
        com.panko.ui.shopping.AddToShoppingSheet(
            picks = picks,
            units = container.preferences.defaultUnits.value,
            onDismiss = { shoppingPicks = null },
            onAdd = { chosen ->
                shoppingPicks = null
                scope.launch {
                    val n = container.shopping.addPicked(chosen)
                    snackbar.showSnackbar(ctxRes.getQuantityString(R.plurals.actions_ingredients_added, n, n))
                }
            },
        )
    }

    moving?.let { entry ->
        MoveDayDialog(
            initial = parseDayOrToday(entry.day),
            onDismiss = { moving = null },
            onConfirm = { day ->
                moving = null
                scope.launch {
                    container.plan.moveToDay(entry, day.toString())
                    snackbar.showSnackbar(ctxRes.getString(R.string.plan_moved_to, dayNameFormatter.format(day), shortFormatter.format(day)))
                }
            },
        )
    }

    generating?.let { start ->
        val collections by remember { container.recipes.observeCollections() }.collectAsStateWithLifecycle(initialValue = emptyList())
        val tags by remember { container.recipes.observeTags() }.collectAsStateWithLifecycle(initialValue = emptyList())
        GenerateWeekDialog(
            weekStart = start,
            collections = collections,
            tags = tags,
            recipes = recipes,
            onDismiss = { generating = null },
            onGenerate = { pool ->
                generating = null
                scope.launch {
                    val existing = weekEntries(start)
                    // Past days aren't filled (generating mid-week must not fill last Monday).
                    val firstDay = LocalDate.now()
                    val emptyDays = (0L..6L).map { start.plusDays(it) }
                        .filter { d -> !d.isBefore(firstDay) && existing.none { it.day == d.toString() } }
                    if (emptyDays.isEmpty()) {
                        snackbar.showSnackbar(ctxRes.getString(R.string.plan_week_full))
                        return@launch
                    }
                    val used = existing.mapNotNull { it.recipeId }.toMutableSet()
                    var bag = pool.filter { it.id !in used }.shuffled().toMutableList()
                    var added = 0
                    for (d in emptyDays) {
                        if (bag.isEmpty()) bag = pool.shuffled().toMutableList()
                        val r = bag.removeFirstOrNull() ?: break
                        container.plan.add(d.toString(), "dinner", r.id, r.title, r.servings)
                        added++
                    }
                    snackbar.showSnackbar(ctxRes.getQuantityString(R.plurals.plan_dinners_added, added, added))
                }
            },
        )
    }

    clearing?.let { start ->
        val list = weekEntries(start)
        AlertDialog(
            onDismissRequest = { clearing = null },
            title = { Text(stringResource(R.string.plan_clear_week_title)) },
            text = {
                Text(
                    if (list.isEmpty()) stringResource(R.string.plan_clear_week_empty, shortFormatter.format(start))
                    else pluralStringResource(R.plurals.plan_clear_week_message, list.size, list.size, shortFormatter.format(start)),
                )
            },
            confirmButton = {
                TextButton(enabled = list.isNotEmpty(), onClick = {
                    clearing = null
                    scope.launch { container.plan.deleteAll(list) }
                    showUndo(ctxRes.getString(R.string.plan_week_cleared), list)
                }) { Text(stringResource(R.string.plan_clear), color = MaterialTheme.colorScheme.error) }
            },
            dismissButton = { TextButton(onClick = { clearing = null }) { Text(stringResource(R.string.common_cancel)) } },
        )
    }
}

/** Request to scroll the list to [day]; [seq] tells apart repeated requests for the same day. */
private data class ScrollRequest(val day: LocalDate, val seq: Int)

/** Note being created ([existing] = null) or edited, with its day and section. */
private data class NoteRequest(val day: LocalDate, val existing: MealPlanEntryEntity?, val meal: String?)

/**
 * Two-step add menu: first Recipe / Random recipe / Note, then the day's section.
 */
@Composable
private fun AddMenu(expanded: Boolean, onDismiss: () -> Unit, onPick: (AddKind, String?) -> Unit) {
    var kind by remember { mutableStateOf<AddKind?>(null) }
    val ctx = LocalContext.current
    val ctxRes = LocalResources.current
    PankoMenu(expanded && kind == null, onDismiss) {
        item(ctxRes.getString(AddKind.RECIPE.label), Icons.Outlined.MenuBook) { kind = AddKind.RECIPE }
        item(ctxRes.getString(AddKind.RANDOM.label), Icons.Outlined.Casino) { kind = AddKind.RANDOM }
        item(ctxRes.getString(AddKind.NOTE.label), Icons.AutoMirrored.Outlined.StickyNote2) { kind = AddKind.NOTE }
    }
    val chosen = kind
    val sections = com.panko.ui.components.rememberMealSections()
    PankoMenu(expanded && chosen != null, { kind = null; onDismiss() }) {
        group(label = ctxRes.getString(R.string.plan_which_meal)) {
            // The space's sections (Settings → Plan → Sections), in order.
            sections.forEach { m ->
                item(Meals.name(m), Icons.Outlined.Restaurant) {
                    kind = null
                    onDismiss()
                    if (chosen != null) onPick(chosen, m.ref)
                }
            }
        }
        group {
            item(ctxRes.getString(R.string.meal_none), null) {
                kind = null
                onDismiss()
                if (chosen != null) onPick(chosen, null)
            }
        }
    }
}

@Composable
private fun DaySection(
    /** Tablets and wide windows: a section's cards side by side (as many as fit). */
    wide: Boolean,
    day: LocalDate,
    isToday: Boolean,
    isPast: Boolean,
    isSelected: Boolean,
    entries: List<MealPlanEntryEntity>,
    recipesById: Map<String, RecipeEntity>,
    onAdd: (AddKind, String?) -> Unit,
    onCookDay: () -> Unit,
    onShopping: () -> Unit,
    onClearDay: () -> Unit,
    onOpen: (MealPlanEntryEntity) -> Unit,
    onCookEntry: (MealPlanEntryEntity) -> Unit,
    onChange: (MealPlanEntryEntity) -> Unit,
    onMove: (MealPlanEntryEntity) -> Unit,
    onMoveTo: (MealPlanEntryEntity, LocalDate) -> Unit,
    onSetMeal: (MealPlanEntryEntity, String?) -> Unit,
    onEntryShopping: (MealPlanEntryEntity) -> Unit,
    onRemove: (MealPlanEntryEntity) -> Unit,
    onReorder: (List<MealPlanEntryEntity>) -> Unit,
) {
    val cs = MaterialTheme.colorScheme
    var addMenu by remember { mutableStateOf(false) }
    var dayMenu by remember { mutableStateOf(false) }
    val container = rememberAppContainer()
    val dayTapNote = container.preferences.planDayTap.value == com.panko.data.PlanDayTap.NOTE
    val ctx = LocalContext.current
    val ctxRes = LocalResources.current
    Column(Modifier.fillMaxWidth().padding(bottom = 8.dp)) {
        Row(
            Modifier.fillMaxWidth().padding(start = 12.dp, end = 4.dp, top = 12.dp, bottom = 8.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Text(
                "${dayNameFormatter.format(day).cap()} ${day.dayOfMonth}",
                style = MaterialTheme.typography.titleLarge,
                color = when {
                    isToday || isSelected -> cs.primary
                    isPast -> cs.onSurfaceVariant
                    else -> cs.onSurface
                },
                modifier = Modifier
                    .clip(MaterialTheme.shapes.small)
                    // Settings → Plan → On day tap: recipe picker or new note.
                    .clickable(onClickLabel = ctxRes.getString(if (dayTapNote) R.string.plan_add_note else R.string.plan_add_recipe_title)) {
                        onAdd(if (dayTapNote) AddKind.NOTE else AddKind.RECIPE, null)
                    }
                    .semantics { heading() },
            )
            if (isToday) {
                Spacer(Modifier.width(8.dp))
                Surface(color = cs.primaryContainer, contentColor = cs.onPrimaryContainer, shape = CircleShape) {
                    Text(stringResource(R.string.common_today), style = MaterialTheme.typography.labelMedium, modifier = Modifier.padding(horizontal = 8.dp, vertical = 2.dp))
                }
            }
            Spacer(Modifier.weight(1f))
            // Neutral buttons (no color of their own): tonal surface container and onSurface icon.
            val neutral = com.panko.ui.components.neutralIconButtonColors()
            val dayLabel = "${dayNameFormatter.format(day)} ${day.dayOfMonth}"
            Box {
                androidx.compose.material3.FilledIconButton(onClick = { addMenu = true }, colors = neutral) { Icon(Icons.Filled.Add, stringResource(R.string.plan_add_to_day, dayLabel)) }
                AddMenu(addMenu, onDismiss = { addMenu = false }, onPick = onAdd)
            }
            Box {
                androidx.compose.material3.FilledIconButton(onClick = { dayMenu = true }, colors = neutral) { Icon(Icons.Filled.MoreVert, stringResource(R.string.plan_day_options, dayLabel)) }
                DayMenu(dayMenu, { dayMenu = false }, onCookDay, onShopping, onClearDay)
            }
        }
        // Entries grouped by section (PlanRepository.sortForDay order), each group as a segmented list.
        val sections = com.panko.ui.components.rememberMealSections()
        val groups = remember(entries, sections) {
            val out = mutableListOf<Pair<String?, MutableList<MealPlanEntryEntity>>>()
            entries.forEach { e ->
                // A missing or deleted section shows as "No section" (AR §4.5).
                val meal = Meals.effective(e.meal, sections)
                if (out.lastOrNull()?.first == meal && out.isNotEmpty()) out.last().second.add(e) else out.add(meal to mutableListOf(e))
            }
            out
        }
        // Empty day: a dashed slot with its "+".
        if (entries.isEmpty()) {
            val label = stringResource(R.string.plan_add_to_day, "${dayNameFormatter.format(day)} ${day.dayOfMonth}")
            Box(
                Modifier.fillMaxWidth().heightIn(min = 48.dp).clip(RoundedCornerShape(15.dp))
                    .clickable(onClickLabel = label) { addMenu = true }
                    .drawBehind {
                        drawRoundRect(
                            color = if (isToday) cs.primary.copy(alpha = 0.55f) else cs.outlineVariant,
                            cornerRadius = androidx.compose.ui.geometry.CornerRadius(15.dp.toPx()),
                            style = androidx.compose.ui.graphics.drawscope.Stroke(
                                width = 1.5.dp.toPx(),
                                pathEffect = androidx.compose.ui.graphics.PathEffect.dashPathEffect(floatArrayOf(5.dp.toPx(), 4.dp.toPx())),
                            ),
                        )
                    },
                contentAlignment = Alignment.Center,
            ) {
                Icon(Icons.Filled.Add, label, tint = cs.onSurfaceVariant)
            }
        }
        val style = com.panko.ui.components.libraryCardStyle()
        Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
            groups.forEach { (meal, group) ->
                Column {
                    if (meal != null) {
                        // the section's name with its "+" on the right
                        val name = Meals.label(meal, sections)
                        Row(Modifier.fillMaxWidth().padding(start = 12.dp, bottom = 2.dp), verticalAlignment = Alignment.CenterVertically) {
                            Text(
                                name,
                                style = MaterialTheme.typography.labelLarge,
                                // Accent only on today; the rest, neutral.
                                color = if (isToday) cs.primary else cs.onSurfaceVariant,
                                modifier = Modifier.weight(1f).semantics { heading() },
                            )
                            androidx.compose.material3.IconButton(onClick = { onAdd(AddKind.RECIPE, meal) }) {
                                Icon(Icons.Filled.Add, stringResource(R.string.plan_add_to_section, name), tint = cs.onSurfaceVariant, modifier = Modifier.size(20.dp))
                            }
                        }
                    }
                    // the library's small (row) cards: two side by side on tablets and wide windows
                    val columns = if (wide) 2 else 1
                    Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                        group.withIndex().chunked(columns).forEach { row ->
                            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                                row.forEach { (gi, e) ->
                                    Box(Modifier.weight(1f)) {
                                        EntryRow(
                                            entry = e,
                                            recipe = e.recipeId?.let { recipesById[it] },
                                            style = style,
                                            canMoveUp = gi > 0,
                                            canMoveDown = gi < group.lastIndex,
                                            onOpen = { onOpen(e) },
                                            onCook = { onCookEntry(e) },
                                            onChange = { onChange(e) },
                                            onMove = { onMove(e) },
                                            onMoveTo = { target -> onMoveTo(e, target) },
                                            onSetMeal = { m -> onSetMeal(e, m) },
                                            onShopping = { onEntryShopping(e) },
                                            onRemove = { onRemove(e) },
                                            onShift = { delta ->
                                                val other = group[gi + delta]
                                                val list = entries.toMutableList()
                                                val a = list.indexOf(e)
                                                val b = list.indexOf(other)
                                                list[a] = other
                                                list[b] = e
                                                onReorder(list)
                                            },
                                        )
                                    }
                                }
                                repeat(columns - row.size) { Spacer(Modifier.weight(1f)) }
                            }
                        }
                    }
                }
            }
        }
    }
}

/** The day's "…": start cooking, to shopping, remove its recipes. */
@Composable
private fun DayMenu(expanded: Boolean, onDismiss: () -> Unit, onCookDay: () -> Unit, onShopping: () -> Unit, onClearDay: () -> Unit) {
    val ctxRes = LocalResources.current
    PankoMenu(expanded, onDismiss) {
        group {
            item(ctxRes.getString(R.string.plan_start_cooking), Icons.Outlined.PlayArrow) { onDismiss(); onCookDay() }
            item(ctxRes.getString(R.string.detail_add_to_shopping_ellipsis), Icons.Outlined.AddShoppingCart) { onDismiss(); onShopping() }
        }
        group { destructiveItem(ctxRes.getString(R.string.plan_remove_recipes), Icons.Outlined.DeleteSweep) { onDismiss(); onClearDay() } }
    }
}

private val WeekGridMinWidth = 1000.dp
private val WeekGridMinColumn = 130.dp
private val WeekGridPadding = 16.dp
private val WeekGridGap = 6.dp

/** The week calendar (§4.8) at 1000 dp or wider, each column at least 130 dp, below an accessibility font scale. */
private fun showsWeekGrid(width: androidx.compose.ui.unit.Dp, fontScale: Float): Boolean {
    if (fontScale > 1.3f || width < WeekGridMinWidth) return false
    return (width - WeekGridPadding * 2 - WeekGridGap * 6) / 7 >= WeekGridMinColumn
}

/**
 * The week as a grid (docs/ARCHITECTURE.md §4.8, like the web's): the days as seven equal columns under a sticky header
 * (weekday, date, today badged, the day's "…"), the sections (custom ones included, "No section" last) as rows with
 * their name above, several entries per cell as the library's square cards (notes as note cards); an empty cell is a
 * dashed slot with its "+". Today's column is tinted. Entries move from their menu, as in the agenda.
 */
@OptIn(ExperimentalFoundationApi::class)
@Composable
private fun WeekGrid(
    days: List<LocalDate>,
    byDay: Map<String, List<MealPlanEntryEntity>>,
    today: LocalDate,
    recipesById: Map<String, RecipeEntity>,
    onAdd: (LocalDate, AddKind, String?) -> Unit,
    onCookDay: (List<MealPlanEntryEntity>) -> Unit,
    onShopping: (List<MealPlanEntryEntity>) -> Unit,
    onClearDay: (List<MealPlanEntryEntity>) -> Unit,
    onOpen: (LocalDate, MealPlanEntryEntity) -> Unit,
    onCookEntry: (MealPlanEntryEntity) -> Unit,
    onChange: (MealPlanEntryEntity) -> Unit,
    onMove: (MealPlanEntryEntity) -> Unit,
    onMoveTo: (MealPlanEntryEntity, LocalDate) -> Unit,
    onSetMeal: (MealPlanEntryEntity, String?) -> Unit,
    onEntryShopping: (MealPlanEntryEntity) -> Unit,
    onRemove: (MealPlanEntryEntity) -> Unit,
    onReorder: (List<MealPlanEntryEntity>) -> Unit,
) {
    val cs = MaterialTheme.colorScheme
    val sections = com.panko.ui.components.rememberMealSections()
    val rows: List<String?> = remember(sections) { sections.map { it.ref } + listOf(null) }
    val style = com.panko.ui.components.libraryCardStyle()
    val todayIndex = days.indexOf(today)
    val noSection = stringResource(R.string.meal_none)
    LazyColumn(
        Modifier.fillMaxSize(),
        contentPadding = PaddingValues(
            start = WeekGridPadding, end = WeekGridPadding, top = 4.dp,
            bottom = 24.dp + com.panko.ui.navigation.LocalBottomBarInset.current,
        ),
        verticalArrangement = Arrangement.spacedBy(14.dp),
    ) {
        stickyHeader(key = "days", contentType = "days") {
            Box(Modifier.fillMaxWidth().background(cs.background).padding(vertical = 6.dp)) {
                WeekGridRow(highlight = -1) {
                    days.forEach { day ->
                        val list = byDay[day.toString()].orEmpty()
                        GridDayHeader(
                            day = day,
                            isToday = day == today,
                            isPast = day < today,
                            empty = list.isEmpty(),
                            onCookDay = { onCookDay(list) },
                            onShopping = { onShopping(list) },
                            onClearDay = { onClearDay(list) },
                        )
                    }
                }
            }
        }
        items(rows, key = { it ?: "none" }, contentType = { "section" }) { meal ->
            val name = if (meal == null) noSection else Meals.label(meal, sections)
            Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
                Text(
                    name.uppercase(AppLocale.locale()),
                    style = MaterialTheme.typography.labelMedium,
                    fontWeight = FontWeight.Bold,
                    color = cs.onSurfaceVariant,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis,
                    modifier = Modifier.padding(start = 4.dp).semantics { heading() },
                )
                WeekGridRow(highlight = todayIndex) {
                    days.forEach { day ->
                        val dayList = byDay[day.toString()].orEmpty()
                        val cell = dayList.filter { Meals.effective(it.meal, sections) == meal }
                        Column(Modifier.padding(4.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
                            cell.forEachIndexed { i, e ->
                                EntryRow(
                                    entry = e,
                                    recipe = e.recipeId?.let { recipesById[it] },
                                    style = style,
                                    canMoveUp = i > 0,
                                    canMoveDown = i < cell.lastIndex,
                                    onOpen = { onOpen(day, e) },
                                    onCook = { onCookEntry(e) },
                                    onChange = { onChange(e) },
                                    onMove = { onMove(e) },
                                    onMoveTo = { target -> onMoveTo(e, target) },
                                    onSetMeal = { m -> onSetMeal(e, m) },
                                    onShopping = { onEntryShopping(e) },
                                    onRemove = { onRemove(e) },
                                    onShift = { delta ->
                                        val other = cell[i + delta]
                                        val list = dayList.toMutableList()
                                        val a = list.indexOf(e)
                                        val b = list.indexOf(other)
                                        list[a] = other
                                        list[b] = e
                                        onReorder(list)
                                    },
                                    layout = com.panko.ui.components.SmallCardLayout.SQUARE,
                                )
                            }
                            GridAddSlot(day, meal, name, empty = cell.isEmpty(), isToday = day == today) { kind -> onAdd(day, kind, meal) }
                        }
                    }
                }
            }
        }
    }
}

/**
 * Seven equal columns [WeekGridGap] apart, as tall as the tallest; [highlight] (a column index, or −1) gets today's tint
 * behind it, the row's full height.
 */
@Composable
private fun WeekGridRow(highlight: Int, cells: @Composable () -> Unit) {
    val tint = MaterialTheme.colorScheme.primary.copy(alpha = 0.08f)
    androidx.compose.ui.layout.Layout(
        contents = listOf(
            { if (highlight >= 0) Box(Modifier.clip(RoundedCornerShape(14.dp)).background(tint)) },
            cells,
        ),
        modifier = Modifier.fillMaxWidth(),
    ) { (backs, items), constraints ->
        val gap = WeekGridGap.roundToPx()
        val column = ((constraints.maxWidth - gap * 6) / 7).coerceAtLeast(0)
        val placed = items.map { it.measure(androidx.compose.ui.unit.Constraints.fixedWidth(column)) }
        val height = placed.maxOfOrNull { it.height } ?: 0
        val back = backs.firstOrNull()?.measure(androidx.compose.ui.unit.Constraints.fixed(column, height))
        layout(constraints.maxWidth, height) {
            back?.place(highlight * (column + gap), 0)
            placed.forEachIndexed { i, p -> p.place(i * (column + gap), 0) }
        }
    }
}

/** A column's header: the short weekday, the date (today badged when it fits) and the day's "…". */
@Composable
private fun GridDayHeader(
    day: LocalDate,
    isToday: Boolean,
    isPast: Boolean,
    empty: Boolean,
    onCookDay: () -> Unit,
    onShopping: () -> Unit,
    onClearDay: () -> Unit,
) {
    val cs = MaterialTheme.colorScheme
    var menu by remember { mutableStateOf(false) }
    val dayLabel = "${dayNameFormatter.format(day)} ${day.dayOfMonth}"
    val todayLabel = stringResource(R.string.common_today)
    Row(Modifier.padding(start = 4.dp), verticalAlignment = Alignment.CenterVertically) {
        Column(
            Modifier.weight(1f).semantics(mergeDescendants = true) {
                heading()
                contentDescription = if (isToday) "${dayLabel.cap()}, $todayLabel" else dayLabel.cap()
            },
        ) {
            Text(
                DateTimeFormatter.ofPattern("EEE", AppLocale.locale()).format(day).cap(),
                style = MaterialTheme.typography.labelLarge,
                color = if (isToday) cs.primary else cs.onSurfaceVariant,
                maxLines = 1,
            )
            Row(verticalAlignment = Alignment.CenterVertically) {
                Text(
                    "${day.dayOfMonth}",
                    style = MaterialTheme.typography.titleLarge,
                    fontWeight = FontWeight.ExtraBold,
                    color = when {
                        isToday -> cs.primary
                        isPast -> cs.onSurfaceVariant
                        else -> cs.onSurface
                    },
                    maxLines = 1,
                )
                if (isToday) {
                    Spacer(Modifier.width(6.dp))
                    Surface(color = cs.primaryContainer, contentColor = cs.onPrimaryContainer, shape = CircleShape) {
                        Text(
                            todayLabel,
                            style = MaterialTheme.typography.labelSmall,
                            maxLines = 1,
                            overflow = TextOverflow.Ellipsis,
                            modifier = Modifier.padding(horizontal = 7.dp, vertical = 2.dp),
                        )
                    }
                }
            }
        }
        Box {
            IconButton(onClick = { menu = true }, enabled = !empty) {
                Icon(Icons.Filled.MoreVert, stringResource(R.string.plan_day_options, dayLabel), tint = cs.onSurfaceVariant)
            }
            DayMenu(menu, { menu = false }, onCookDay, onShopping, onClearDay)
        }
    }
}

/** A cell's "+" (Recipe, Random recipe or Note into that day and section): a dashed slot when the cell is empty. */
@Composable
private fun GridAddSlot(day: LocalDate, meal: String?, name: String, empty: Boolean, isToday: Boolean, onPick: (AddKind) -> Unit) {
    val cs = MaterialTheme.colorScheme
    val ctxRes = LocalResources.current
    var menu by remember { mutableStateOf(false) }
    val label = stringResource(R.string.plan_add_to_section, name) + ", " + "${dayNameFormatter.format(day)} ${day.dayOfMonth}"
    Box {
        Box(
            Modifier.fillMaxWidth().heightIn(min = if (empty) 64.dp else 32.dp).clip(RoundedCornerShape(14.dp))
                .clickable(onClickLabel = label) { menu = true }
                .semantics { contentDescription = label }
                .then(
                    if (empty) Modifier.drawBehind {
                        drawRoundRect(
                            color = if (isToday) cs.primary.copy(alpha = 0.55f) else cs.outlineVariant,
                            cornerRadius = androidx.compose.ui.geometry.CornerRadius(14.dp.toPx()),
                            style = androidx.compose.ui.graphics.drawscope.Stroke(
                                width = 1.5.dp.toPx(),
                                pathEffect = androidx.compose.ui.graphics.PathEffect.dashPathEffect(floatArrayOf(5.dp.toPx(), 4.dp.toPx())),
                            ),
                        )
                    } else Modifier,
                ),
            contentAlignment = Alignment.Center,
        ) {
            Icon(Icons.Filled.Add, null, tint = cs.onSurfaceVariant, modifier = Modifier.size(20.dp))
        }
        PankoMenu(menu, { menu = false }) {
            item(ctxRes.getString(AddKind.RECIPE.label), Icons.Outlined.MenuBook) { menu = false; onPick(AddKind.RECIPE) }
            item(ctxRes.getString(AddKind.RANDOM.label), Icons.Outlined.Casino) { menu = false; onPick(AddKind.RANDOM) }
            item(ctxRes.getString(AddKind.NOTE.label), Icons.AutoMirrored.Outlined.StickyNote2) { menu = false; onPick(AddKind.NOTE) }
        }
    }
}

/**
 * An entry: the recipe book's card in its small (row) size, in the library's design (§4.8), or a note (a neutral card
 * with the note icon). Cook, open, change, move… live in the long-press menu.
 */
@OptIn(ExperimentalFoundationApi::class)
@Composable
private fun EntryRow(
    entry: MealPlanEntryEntity,
    recipe: RecipeEntity?,
    style: com.panko.ui.components.LibraryCardStyle,
    canMoveUp: Boolean,
    canMoveDown: Boolean,
    onOpen: () -> Unit,
    onCook: () -> Unit,
    onChange: () -> Unit,
    onMove: () -> Unit,
    onMoveTo: (LocalDate) -> Unit,
    onSetMeal: (String?) -> Unit,
    onShopping: () -> Unit,
    onRemove: () -> Unit,
    onShift: (Int) -> Unit,
    layout: com.panko.ui.components.SmallCardLayout = com.panko.ui.components.SmallCardLayout.ROW,
) {
    var menu by remember { mutableStateOf(false) }
    val isNote = entry.kind == MealKinds.NOTE || entry.recipeId == null
    val cs = MaterialTheme.colorScheme
    val ctx = LocalContext.current
    val ctxRes = LocalResources.current
    val container = rememberAppContainer()
    Box {
        val click = Modifier.clip(RoundedCornerShape(15.dp))
            .combinedClickable(onClick = onOpen, onLongClick = { menu = true }, onLongClickLabel = ctxRes.getString(R.string.plan_options))
        if (isNote) {
            com.panko.ui.components.PlanNoteCard(entry.title.ifBlank { ctxRes.getString(R.string.plan_note) }, click)
        } else {
            val state = remember(recipe?.cutouts, recipe?.imageHash) {
                recipe?.let { com.panko.core.Cutout.state(com.panko.core.Cutout.parse(it.cutouts), it.imageHash) }
            }
            val ready = (state as? com.panko.core.Cutout.State.Ready)?.entry?.takeIf { it.hash != null && recipe?.imageHash != null }
            val hash = if (style != com.panko.ui.components.LibraryCardStyle.Photo) ready?.hash else null
            com.panko.ui.components.SmallRecipeCard(
                title = (recipe?.title ?: entry.title).ifBlank { ctxRes.getString(R.string.plan_deleted_recipe) },
                servings = entry.servings,
                minutes = recipe?.let { com.panko.ui.components.rememberCardMinutes(it) } ?: 0,
                plate = hash?.let { h -> com.panko.ui.components.CardImage("cutout-$h") { container.imageStore.readBlob(h) } },
                tint = if (hash != null) ready?.tint else null,
                style = style,
                cover = recipe?.takeIf { it.imageHash != null }?.let { r -> com.panko.ui.components.CardImage("photo-${r.id}-${r.imageHash}") { container.imageStore.read(r.id) } },
                note = if (recipe == null) ctxRes.getString(R.string.plan_deleted_recipe) else null,
                modifier = click,
                layout = layout,
            ) {
                if (recipe != null) RecipeImage(recipe, Modifier.fillMaxSize()) else Box(Modifier.fillMaxSize().background(cs.surfaceContainerHighest))
            }
        }
        val today = remember { LocalDate.now() }
        val current = runCatching { LocalDate.parse(entry.day) }.getOrNull()
        // The next seven days (from today), without the entry's own day.
        val moveTargets = (0L..7L).map { today.plusDays(it) }.filter { it != current }.take(7)
        val sections = com.panko.ui.components.rememberMealSections()
        // An entry whose section was deleted shows under "No section".
        val shownMeal = Meals.effective(entry.meal, sections)
        val moveToLabel = ctxRes.getString(R.string.plan_move_to)
        val sectionLabel = ctxRes.getString(R.string.dialog_meal_section)
        PankoMenu(menu, { menu = false }) {
            group {
                when {
                    isNote -> item(ctxRes.getString(R.string.plan_edit_note), Icons.Outlined.Edit) { menu = false; onOpen() }
                    recipe != null -> {
                        item(ctxRes.getString(R.string.plan_cook), Icons.Outlined.PlayArrow) { menu = false; onCook() }
                        item(ctxRes.getString(R.string.actions_to_shopping), Icons.Outlined.AddShoppingCart, enabled = recipe.ingredientsText.isNotBlank()) {
                            menu = false; onShopping()
                        }
                        item(ctxRes.getString(R.string.plan_open_recipe), Icons.AutoMirrored.Outlined.OpenInNew) { menu = false; onOpen() }
                    }
                    // The recipe was deleted: point the entry at another one instead of leaving it orphaned.
                    else -> item(ctxRes.getString(R.string.plan_pick_other_recipe), Icons.Outlined.SwapHoriz) { menu = false; onChange() }
                }
            }
            group {
                submenu(moveToLabel, Icons.AutoMirrored.Outlined.ArrowForward) {
                    group {
                        moveTargets.forEach { d ->
                            val name = when (d) {
                                today -> ctxRes.getString(R.string.common_today)
                                today.plusDays(1) -> ctxRes.getString(R.string.common_tomorrow)
                                else -> "${dayNameFormatter.format(d).cap()} ${d.dayOfMonth}"
                            }
                            item(name, null) { menu = false; onMoveTo(d) }
                        }
                    }
                    group { item(ctxRes.getString(R.string.plan_other_day), Icons.Outlined.CalendarMonth) { menu = false; onMove() } }
                }
                submenu(sectionLabel, Icons.Outlined.Restaurant) {
                    group {
                        selectableItem(ctxRes.getString(R.string.meal_none), selected = shownMeal == null) { menu = false; onSetMeal(null) }
                        sections.forEach { m -> selectableItem(Meals.name(m), selected = shownMeal == m.ref) { menu = false; onSetMeal(m.ref) } }
                    }
                }
                if (recipe != null) item(ctxRes.getString(R.string.plan_change_recipe), Icons.Outlined.SwapHoriz) { menu = false; onChange() }
            }
            group {
                if (canMoveUp) item(ctxRes.getString(R.string.plan_move_up), Icons.Outlined.ArrowUpward) { menu = false; onShift(-1) }
                if (canMoveDown) item(ctxRes.getString(R.string.plan_move_down), Icons.Outlined.ArrowDownward) { menu = false; onShift(1) }
            }
            group {
                destructiveItem(
                    ctxRes.getString(if (isNote) R.string.plan_remove_note else R.string.plan_remove_from_plan),
                    Icons.Outlined.RemoveCircleOutline,
                ) { menu = false; onRemove() }
            }
        }
    }
}

@Composable
private fun NoteDialog(
    day: LocalDate,
    existing: MealPlanEntryEntity?,
    initialMeal: String? = null,
    onDismiss: () -> Unit,
    onSave: (String, String?) -> Unit,
    onDelete: (() -> Unit)?,
) {
    var text by remember { mutableStateOf(existing?.title.orEmpty()) }
    var meal by remember { mutableStateOf(existing?.meal ?: initialMeal) }
    AlertDialog(
        onDismissRequest = onDismiss,
        icon = { Icon(Icons.AutoMirrored.Outlined.StickyNote2, null) },
        title = { Text(if (existing == null) stringResource(R.string.plan_note_for, dayNameFormatter.format(day)) else stringResource(R.string.plan_edit_note)) },
        text = {
            Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
                OutlinedTextField(
                    value = text,
                    onValueChange = { text = it },
                    label = { Text(stringResource(R.string.plan_note)) },
                    placeholder = { Text(stringResource(R.string.plan_note_placeholder)) },
                    modifier = Modifier.fillMaxWidth(),
                )
                MealChips(meal) { meal = it }
            }
        },
        confirmButton = { TextButton(enabled = text.isNotBlank(), onClick = { onSave(text.trim(), meal) }) { Text(stringResource(R.string.common_save)) } },
        dismissButton = {
            Row {
                if (onDelete != null) TextButton(onClick = onDelete) { Text(stringResource(R.string.common_delete), color = MaterialTheme.colorScheme.error) }
                TextButton(onClick = onDismiss) { Text(stringResource(R.string.common_cancel)) }
            }
        },
    )
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
private fun MoveDayDialog(initial: LocalDate, onDismiss: () -> Unit, onConfirm: (LocalDate) -> Unit) {
    val state = rememberDatePickerState(initialSelectedDateMillis = initial.atStartOfDay().toInstant(ZoneOffset.UTC).toEpochMilli())
    DatePickerDialog(
        onDismissRequest = onDismiss,
        confirmButton = {
            TextButton(enabled = state.selectedDateMillis != null, onClick = {
                state.selectedDateMillis?.let { onConfirm(Instant.ofEpochMilli(it).atZone(ZoneOffset.UTC).toLocalDate()) }
            }) { Text(stringResource(R.string.plan_move)) }
        },
        dismissButton = { TextButton(onClick = onDismiss) { Text(stringResource(R.string.common_cancel)) } },
    ) {
        DatePicker(state, title = { Text(stringResource(R.string.plan_move_to_day), Modifier.padding(start = 24.dp, top = 16.dp)) }, showModeToggle = false)
    }
}

@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun GenerateWeekDialog(
    weekStart: LocalDate,
    collections: List<CollectionEntity>,
    tags: List<TagEntity>,
    recipes: List<RecipeEntity>,
    onDismiss: () -> Unit,
    onGenerate: (List<RecipeEntity>) -> Unit,
) {
    // "all" | "c:<id>" | "t:<id>"
    var filter by remember { mutableStateOf("all") }
    val pool = when {
        filter.startsWith("c:") -> recipes.filter { filter.removePrefix("c:") in it.collectionIds }
        filter.startsWith("t:") -> recipes.filter { filter.removePrefix("t:") in it.tagIds }
        else -> recipes
    }
    AlertDialog(
        onDismissRequest = onDismiss,
        icon = { Icon(Icons.Outlined.AutoAwesome, null) },
        title = { Text(stringResource(R.string.plan_generate_title)) },
        text = {
            Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
                Text(
                    stringResource(R.string.plan_generate_message, shortFormatter.format(weekStart)),
                    style = MaterialTheme.typography.bodyMedium,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                )
                FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    @Composable
                    fun chip(key: String, label: String) = FilterChip(
                        selected = filter == key,
                        onClick = { filter = key },
                        label = { Text(label) },
                        leadingIcon = if (filter == key) {
                            { Icon(Icons.Filled.Check, null, Modifier.size(FilterChipDefaults.IconSize)) }
                        } else null,
                    )
                    chip("all", stringResource(R.string.plan_filter_all))
                    collections.forEach { c -> chip("c:${c.id}", c.name) }
                    tags.forEach { t -> chip("t:${t.id}", "#${t.name}") }
                }
                Text(
                    pluralStringResource(R.plurals.plan_recipes_available, pool.size, pool.size),
                    style = MaterialTheme.typography.bodySmall,
                    color = if (pool.isEmpty()) MaterialTheme.colorScheme.error else MaterialTheme.colorScheme.onSurfaceVariant,
                )
            }
        },
        confirmButton = { TextButton(enabled = pool.isNotEmpty(), onClick = { onGenerate(pool) }) { Text(stringResource(R.string.plan_generate)) } },
        dismissButton = { TextButton(onClick = onDismiss) { Text(stringResource(R.string.common_cancel)) } },
    )
}

/** "yyyy-MM-dd" of a record (may come malformed via sync from another client): must never break the plan. */
private fun parseDayOrToday(day: String): LocalDate = runCatching { LocalDate.parse(day) }.getOrElse { LocalDate.now() }

/** Month and year picker: year with arrows and a grid of 12 months; the current one is marked. */
@Composable
private fun MonthYearPickerDialog(initial: YearMonth, current: YearMonth, onDismiss: () -> Unit, onPick: (YearMonth) -> Unit) {
    var year by remember { mutableIntStateOf(initial.year) }
    val cs = MaterialTheme.colorScheme
    val shortMonth = DateTimeFormatter.ofPattern("MMM", AppLocale.locale())
    AlertDialog(
        onDismissRequest = onDismiss,
        title = { Text(stringResource(R.string.plan_go_to_month)) },
        text = {
            Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
                    IconButton(onClick = { year-- }) { Icon(Icons.AutoMirrored.Filled.KeyboardArrowLeft, stringResource(R.string.plan_prev_year)) }
                    Text(
                        year.toString(),
                        style = MaterialTheme.typography.titleMedium,
                        textAlign = TextAlign.Center,
                        modifier = Modifier.weight(1f),
                    )
                    IconButton(onClick = { year++ }) { Icon(Icons.AutoMirrored.Filled.KeyboardArrowRight, stringResource(R.string.plan_next_year)) }
                }
                (0 until 4).forEach { r ->
                    Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                        (1..3).forEach { c ->
                            val m = YearMonth.of(year, r * 3 + c)
                            val isInitial = m == initial
                            Surface(
                                onClick = { onPick(m) },
                                shape = CircleShape,
                                color = if (isInitial) cs.primary.copy(alpha = 0.22f) else Color.Transparent,
                                modifier = Modifier.weight(1f).height(40.dp),
                            ) {
                                Box(contentAlignment = Alignment.Center) {
                                    Text(
                                        shortMonth.format(m).trimEnd('.').cap(),
                                        style = MaterialTheme.typography.labelLarge,
                                        color = if (m == current && !isInitial) cs.primary else cs.onSurface,
                                    )
                                }
                            }
                        }
                    }
                }
            }
        },
        confirmButton = { TextButton(onClick = onDismiss) { Text(stringResource(R.string.common_cancel)) } },
    )
}

/** "Today" icon: a calendar with the day number drawn on it. */
@Composable
private fun TodayIcon(day: Int) {
    val color = androidx.compose.material3.LocalContentColor.current
    Column(
        Modifier
            .size(width = 20.dp, height = 20.dp)
            .border(1.5.dp, color, RoundedCornerShape(4.dp))
            .clip(RoundedCornerShape(4.dp)),
        horizontalAlignment = Alignment.CenterHorizontally,
    ) {
        Box(Modifier.fillMaxWidth().height(4.dp).background(color))
        Text(
            day.toString(),
            color = color,
            fontSize = 10.sp,
            lineHeight = 12.sp,
            fontWeight = FontWeight.Bold,
            modifier = Modifier.padding(top = 0.5.dp),
        )
    }
}
