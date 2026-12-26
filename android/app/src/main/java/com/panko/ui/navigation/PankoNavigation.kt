@file:OptIn(androidx.compose.material3.ExperimentalMaterial3ExpressiveApi::class)

package com.panko.ui.navigation

import com.panko.app.R
import androidx.compose.ui.res.stringResource
import com.panko.i18n.AppLocale
import android.net.Uri
import androidx.compose.animation.AnimatedContentTransitionScope
import androidx.compose.animation.EnterTransition
import androidx.compose.animation.ExitTransition
import androidx.compose.animation.core.tween
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.animation.scaleIn
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.consumeWindowInsets
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.outlined.Article
import androidx.compose.material.icons.filled.CalendarMonth
import androidx.compose.material.icons.filled.Explore
import androidx.compose.material.icons.filled.Home
import androidx.compose.material.icons.filled.MenuBook
import androidx.compose.material.icons.filled.Search
import androidx.compose.material.icons.filled.Settings
import androidx.compose.material.icons.filled.ShoppingCart
import androidx.compose.material.icons.outlined.CalendarMonth
import androidx.compose.material.icons.outlined.Explore
import androidx.compose.material.icons.outlined.Home
import androidx.compose.material.icons.outlined.Folder
import androidx.compose.material.icons.outlined.FolderOff
import androidx.compose.material.icons.outlined.MenuBook
import androidx.compose.material.icons.outlined.Search
import androidx.compose.material.icons.outlined.Settings
import androidx.compose.material.icons.outlined.ShoppingCart
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.ShortNavigationBar
import androidx.compose.material3.ShortNavigationBarItem
import androidx.compose.material3.NavigationDrawerItem
import androidx.compose.material3.NavigationDrawerItemDefaults
import androidx.compose.material3.WideNavigationRail
import androidx.compose.material3.WideNavigationRailItem
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.VerticalDivider
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.rememberCoroutineScope
import kotlinx.coroutines.launch
import androidx.compose.runtime.setValue
import com.panko.core.DeepLink
import androidx.compose.runtime.remember
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.navigation.NavBackStackEntry
import androidx.navigation.NavDestination
import androidx.navigation.NavDestination.Companion.hierarchy
import androidx.navigation.NavGraph.Companion.findStartDestination
import androidx.navigation.NavGraphBuilder
import androidx.navigation.NavHostController
import androidx.navigation.NavType
import androidx.navigation.compose.NavHost
import androidx.navigation.compose.composable
import androidx.navigation.compose.currentBackStackEntryAsState
import androidx.navigation.compose.navigation
import androidx.navigation.compose.rememberNavController
import androidx.navigation.navArgument
import com.panko.ui.components.rememberAppContainer
import com.panko.ui.components.recipeSharedBounds
import com.panko.ui.cook.CookModeScreen
import com.panko.ui.detail.RecipeDetailScreen
import com.panko.ui.editor.RecipeEditorScreen
import com.panko.ui.plan.PlanScreen
import com.panko.ui.recipes.CollectionsScreen
import com.panko.ui.recipes.RecipeFilter
import com.panko.ui.recipes.RecipeListScreen
import com.panko.ui.settings.AccentColorScreen
import com.panko.ui.settings.SettingsScreen
import com.panko.ui.shopping.ShoppingScreen
import com.panko.ui.timer.TimerOverlayHost
import androidx.compose.material3.SnackbarHost
import androidx.compose.material3.SnackbarHostState
import androidx.compose.runtime.CompositionLocalProvider
import com.panko.ui.discover.DiscoverScreen
import com.panko.ui.discover.FeedsScreen
import com.panko.ui.discover.WebRecipeScreen
import com.panko.ui.importer.ImportHost
import com.panko.ui.importer.LocalImportController
import com.panko.ui.importer.rememberImportController
import com.panko.ui.settings.AboutScreen
import com.panko.ui.settings.DataSettingsScreen
import com.panko.ui.settings.GeneralSettingsScreen

object Routes {
    // Tab graphs
    const val G_PLAN = "g_plan"
    const val G_RECIPES = "g_recipes"
    const val G_SHOPPING = "g_shopping"
    const val G_DISCOVER = "g_discover"
    const val G_SEARCH = "g_search"
    const val G_SETTINGS = "g_settings"

    const val PLAN = "plan"
    const val RECIPES = "recipes"
    const val RECIPE_LIST = "recipes/list?filter={filter}"
    const val SEARCH = "search"
    const val SHOPPING = "shopping"
    const val DISCOVER = "discover"
    const val DISCOVER_FEEDS = "discover/feeds"
    const val DISCOVER_WEB = "discover/web?url={url}&title={title}"
    const val SETTINGS = "settings"
    const val SETTINGS_GENERAL = "settings/general"
    const val SETTINGS_ACCOUNT = "settings/account"
    const val SETTINGS_SPACE = "settings/account/space/{id}"
    const val SETTINGS_DEVICES = "settings/account/devices"
    fun space(id: String) = "settings/account/space/$id"
    const val SETTINGS_ACCENT = "settings/accent"
    const val SETTINGS_DATA = "settings/data"
    const val SETTINGS_FEEDS = "settings/feeds"
    const val SETTINGS_ABOUT = "settings/about"
    const val SETTINGS_TABS = "settings/tabs"
    const val SETTINGS_MEAL_SECTIONS = "settings/meal-sections"
    const val SETTINGS_ICON = "settings/icon"
    const val SETTINGS_CARDS = "settings/cards"

    const val COOK = "cook?ids={ids}&factor={factor}"
    const val EDITOR = "editor?id={id}&draft={draft}"

    /** Each tab has its own detail route to keep its back stack. */
    fun detailPattern(tab: String) = "$tab/recipe/{id}"
    fun detail(tab: String, id: String) = "$tab/recipe/$id"
    /** Recipe edit history (server revisions) and one revision's detail, per tab like the detail. */
    fun historyPattern(tab: String) = "$tab/recipe/{id}/history"
    fun history(tab: String, id: String) = "$tab/recipe/$id/history"
    fun revisionPattern(tab: String) = "$tab/recipe/{id}/history/{rev}"
    fun revision(tab: String, id: String, rev: String) = "$tab/recipe/$id/history/$rev"
    fun recipeList(filter: RecipeFilter) = "recipes/list?filter=${Uri.encode(filter.key)}"
    fun cook(ids: List<String>, factor: Double = 1.0) = "cook?ids=${Uri.encode(ids.joinToString(","))}&factor=$factor"
    fun editRecipe(id: String) = "editor?id=$id"
    fun newRecipe() = "editor"
    fun editDraft() = "editor?draft=true"
    fun web(url: String, title: String?) = "discover/web?url=${Uri.encode(url)}&title=${Uri.encode(title.orEmpty())}"
}

private data class Tab(val graph: String, val root: String, @androidx.annotation.StringRes val label: Int, val icon: ImageVector, val selectedIcon: ImageVector)

/** Bar tabs: Recipes / Plan / Shopping / Discover / Search. (Recipes must stay at index 0.) */
private val tabs = listOf(
    Tab(Routes.G_RECIPES, Routes.RECIPES, R.string.term_recipes, Icons.Outlined.MenuBook, Icons.Filled.MenuBook),
    Tab(Routes.G_PLAN, Routes.PLAN, R.string.term_plan, Icons.Outlined.CalendarMonth, Icons.Filled.CalendarMonth),
    Tab(Routes.G_SHOPPING, Routes.SHOPPING, R.string.term_shopping, Icons.Outlined.ShoppingCart, Icons.Filled.ShoppingCart),
    Tab(Routes.G_DISCOVER, Routes.DISCOVER, R.string.term_discover, Icons.Outlined.Explore, Icons.Filled.Explore),
    Tab(Routes.G_SEARCH, Routes.SEARCH, R.string.common_search, Icons.Outlined.Search, Icons.Filled.Search),
)

/**
 * Sections outside the bar that stack on top of the current tab: Settings (gear in the Recipes top bar,
 * and at the bottom of the tablet side bar).
 */
private val secondary = listOf(
    Tab(Routes.G_SETTINGS, Routes.SETTINGS, R.string.term_settings, Icons.Outlined.Settings, Icons.Filled.Settings),
)

/** Goes to the Discover tab. */
fun NavHostController.openDiscover() = navigateToTab(tabs.first { it.graph == Routes.G_DISCOVER }, reselect = false)

/** Opens Settings on top of the current screen (back returns to it). */
fun NavHostController.openSettings() = navigate(Routes.G_SETTINGS) { launchSingleTop = true }

/** Opens a secondary section on top of the start tab (panko://discover, panko://settings links): back returns to Recipes. */
private fun NavHostController.openSecondaryFromStart(graph: String) = navigate(graph) {
    popUpTo(this@openSecondaryFromStart.graph.findStartDestination().id) { inclusive = false }
    launchSingleTop = true
}

private enum class NavStyle { BAR, RAIL, SIDEBAR }

private fun NavDestination?.tab(): Tab? = this?.hierarchy?.firstNotNullOfOrNull { d -> tabs.firstOrNull { it.graph == d.route } }

/** Secondary section (Discover / Settings) currently shown, if any. */
private fun NavDestination?.secondary(): Tab? = this?.hierarchy?.firstNotNullOfOrNull { d -> secondary.firstOrNull { it.graph == d.route } }

/**
 * App root. [startRoute] (debug only) opens a route directly.
 */
@Composable
fun PankoRoot(
    sharedUrl: String?,
    onSharedUrlConsumed: () -> Unit,
    deepLink: DeepLink? = null,
    onDeepLinkConsumed: () -> Unit = {},
    startRoute: String? = null,
) {
    val navController = rememberNavController()
    val container = rememberAppContainer()
    var focusShoppingAdd by remember { mutableStateOf(false) }
    val backStackEntry by navController.currentBackStackEntryAsState()
    val destination = backStackEntry?.destination
    val currentTab = destination.tab()
    val config = LocalConfiguration.current
    val style = when {
        config.screenWidthDp >= 840 && config.screenHeightDp >= 480 -> NavStyle.SIDEBAR
        config.screenWidthDp >= 600 -> NavStyle.RAIL
        else -> NavStyle.BAR
    }
    val snackbar = remember { SnackbarHostState() }
    val metricHint by container.preferences.showMetricEquivalent.flow.collectAsStateWithLifecycle()
    val smartHighlights by container.preferences.smartHighlights.flow.collectAsStateWithLifecycle()
    val quantityDecimals by container.preferences.quantityDecimals.flow.collectAsStateWithLifecycle()
    val boldQuantities by container.preferences.boldQuantities.flow.collectAsStateWithLifecycle()
    val showNotes by container.preferences.showIngredientNotes.flow.collectAsStateWithLifecycle()
    val ingredientFormat = remember(quantityDecimals, boldQuantities, showNotes) {
        com.panko.core.IngredientFormat(decimals = quantityDecimals, boldQuantity = boldQuantities, showNotes = showNotes)
    }
    // Settings → Tabs: order and visibility. Hidden ones stay in the graph (links and shortcuts work).
    val tabLayout by container.preferences.tabLayout.flow.collectAsStateWithLifecycle()
    val visibleTabs = remember(tabLayout) { com.panko.core.TabLayout.visible(tabLayout).mapNotNull { key -> tabs.firstOrNull { it.root == key } } }
    val search = remember { com.panko.ui.search.SearchState() }
    val importer = rememberImportController(
        openEditorDraft = { navController.navigate(Routes.editDraft()) },
        openEditorNew = { navController.navigate(Routes.newRecipe()) },
    )

    LaunchedEffect(sharedUrl) {
        if (sharedUrl != null) {
            importer.fromLink(sharedUrl, autoStart = true)
            onSharedUrlConsumed()
        }
    }
    LaunchedEffect(startRoute) {
        if (startRoute != null) runCatching {
            // As if arriving from the corresponding tab, so the side/bottom bar
            // can later go back to any other tab.
            val tab = tabs.firstOrNull { startRoute == it.root || startRoute.startsWith(it.root + "/") }
            val section = secondary.firstOrNull { startRoute == it.root || startRoute.startsWith(it.root + "/") }
            if (tab != null) {
                navController.navigateToTab(tab, reselect = false)
                if (startRoute != tab.root) navController.navigate(startRoute)
            } else if (section != null) {
                navController.openSecondaryFromStart(section.graph)
                if (startRoute != section.root) navController.navigate(startRoute)
            } else {
                navController.navigate(startRoute)
            }
        }
    }

    val linkScope = rememberCoroutineScope()
    val startTimer = com.panko.ui.timer.rememberTimerStarter()
    LaunchedEffect(deepLink) {
        val link = deepLink ?: return@LaunchedEffect
        // Consumed right away (changes this effect's key): the work runs in another scope so it isn't cancelled.
        onDeepLinkConsumed()
        linkScope.launch { runCatching {
            fun tab(graph: String) = tabs.first { it.graph == graph }
            fun openTab(graph: String) = navController.navigateToTab(tab(graph), reselect = navController.currentDestination.tab() == tab(graph))
            when (link) {
                DeepLink.PlanToday -> openTab(Routes.G_PLAN)
                DeepLink.Shopping -> openTab(Routes.G_SHOPPING)
                is DeepLink.ShoppingAdd -> {
                    openTab(Routes.G_SHOPPING)
                    val item = link.item
                    if (item == null) {
                        focusShoppingAdd = true
                    } else {
                        container.shopping.addManual(item)
                        snackbar.showSnackbar(AppLocale.str(R.string.nav_shopping_item_added, item))
                    }
                }
                DeepLink.Recipes -> openTab(Routes.G_RECIPES)
                is DeepLink.Search -> {
                    search.open(link.query.orEmpty(), entering = navController.currentDestination.tab()?.graph != Routes.G_SEARCH)
                    openTab(Routes.G_SEARCH)
                    navController.popBackStack(Routes.SEARCH, inclusive = false)
                }
                is DeepLink.Recipe -> {
                    openTab(Routes.G_RECIPES)
                    navController.navigate(Routes.detail(Routes.RECIPES, link.id))
                }
                is DeepLink.Cook -> {
                    // Resumes the session if it already includes the recipe; otherwise starts a new one.
                    val id = link.id ?: container.cookSession.session.value?.currentId
                    if (id != null) {
                        container.cookSession.begin(listOf(id))
                        navController.navigate(Routes.cook(listOf(id))) { launchSingleTop = true }
                    }
                }
                is DeepLink.Import -> importer.fromLink(link.url, autoStart = link.url != null)
                DeepLink.Discover -> openTab(Routes.G_DISCOVER)
                DeepLink.Settings -> navController.openSecondaryFromStart(Routes.G_SETTINGS)
                DeepLink.Account -> {
                    navController.openSecondaryFromStart(Routes.G_SETTINGS)
                    navController.navigate(Routes.SETTINGS_ACCOUNT) { launchSingleTop = true }
                }
                DeepLink.NewTimer -> {
                    val label = AppLocale.str(R.string.timer_notif_default_label)
                    com.panko.ui.timer.TimerKeypad.create(label) { seconds -> startTimer(label, seconds) }
                }
            }
        } }
    }

    // Search scope: the folder/tag list shown in the Recipes tab; applied when switching to the Search tab.
    var previousTab by remember { mutableStateOf<Tab?>(null) }
    LaunchedEffect(backStackEntry) {
        val entry = backStackEntry ?: return@LaunchedEffect
        when (entry.destination.route) {
            Routes.RECIPES -> search.setScope(null)
            Routes.RECIPE_LIST -> search.setScope(RecipeFilter.parse(entry.arguments?.getString("filter")))
        }
        val tab = entry.destination.tab()
        if (tab != previousTab) {
            if (tab?.graph == Routes.G_SEARCH && search.didEnter(fromRecipes = previousTab?.graph == Routes.G_RECIPES)) {
                // New scope: show its results, not a recipe pushed earlier in this tab.
                navController.popBackStack(Routes.SEARCH, inclusive = false)
            }
            previousTab = tab
        }
    }

    val currentSection = destination.secondary()
    // Bottom bar only at the root of the tabs and their stacks; the rail and side bar also in Discover/Settings.
    val showNav = currentTab != null
    val showSideNav = showNav || currentSection != null
    val rootOverlay = remember { com.panko.ui.components.RootOverlay() }
    CompositionLocalProvider(
        LocalImportController provides importer,
        com.panko.ui.components.LocalAppSnackbar provides snackbar,
        com.panko.ui.components.LocalRootOverlay provides rootOverlay,
        com.panko.ui.detail.LocalMetricHint provides metricHint,
        com.panko.ui.detail.LocalSmartHighlights provides smartHighlights,
        com.panko.ui.detail.LocalIngredientFormat provides ingredientFormat,
        com.panko.ui.search.LocalSearchState provides search,
    ) {
        Scaffold(
            contentWindowInsets = WindowInsets(0, 0, 0, 0),
            // Screens with their own Scaffold draw the shared state in their SnackbarHost (above their FAB);
            // here only for those that don't have one (cook mode, editor).
            snackbarHost = { if (destination?.route == Routes.COOK || destination?.route == Routes.EDITOR) SnackbarHost(snackbar) },
            bottomBar = {
                if (showNav && style == NavStyle.BAR) {
                    // M3 Expressive navigation bar (short, pill indicator; default colors).
                    ShortNavigationBar {
                        visibleTabs.forEach { tab ->
                            val selected = currentTab == tab
                            ShortNavigationBarItem(
                                selected = selected,
                                onClick = { search.onTabTap(tab.graph == Routes.G_SEARCH && selected); navController.navigateToTab(tab, reselect = selected) },
                                icon = { Icon(if (selected) tab.selectedIcon else tab.icon, contentDescription = null) },
                                label = { Text(stringResource(tab.label), maxLines = 1) },
                            )
                        }
                    }
                }
            },
        ) { padding ->
            CompositionLocalProvider(LocalBottomBarInset provides padding.calculateBottomPadding()) {
            Row(
                Modifier
                    .fillMaxSize()
                    // The Plan draws its list behind the bottom bar (gets its height via LocalBottomBarInset).
                    .padding(bottom = if (destination?.route == Routes.PLAN) 0.dp else padding.calculateBottomPadding())
                    // Avoids the double bottom margin (bar + keyboard) on screens with imePadding.
                    .consumeWindowInsets(padding),
            ) {
                if (showSideNav && style == NavStyle.RAIL) {
                    // M3 Expressive navigation rail (collapsed, items vertically centered).
                    WideNavigationRail(arrangement = Arrangement.Center) {
                        visibleTabs.forEach { tab ->
                            val selected = currentTab == tab
                            WideNavigationRailItem(
                                selected = selected,
                                onClick = { search.onTabTap(tab.graph == Routes.G_SEARCH && selected); navController.navigateToTab(tab, reselect = selected) },
                                icon = { Icon(if (selected) tab.selectedIcon else tab.icon, contentDescription = null) },
                                label = { Text(stringResource(tab.label), maxLines = 1) },
                                railExpanded = false,
                            )
                        }
                    }
                }
                if (showSideNav && style == NavStyle.SIDEBAR) {
                    Sidebar(navController, backStackEntry, currentTab, currentSection, visibleTabs)
                }
                PankoNavHost(
                    navController = navController,
                    focusShoppingAdd = focusShoppingAdd,
                    onShoppingFocusConsumed = { focusShoppingAdd = false },
                    modifier = Modifier.weight(1f).fillMaxHeight(),
                )
            }
            }
        }
        // Floating timers (every tab and cook mode) + timer keypad.
        if (destination?.route == Routes.COOK) {
            // The stack and the keypad follow cook mode: app theme, or dark if "Dark background" is on.
            val forceDark by container.preferences.cookDarkBackground.flow.collectAsStateWithLifecycle()
            com.panko.ui.theme.PankoTheme(forceDark = forceDark) { TimerOverlayHost() }
        } else {
            TimerOverlayHost()
        }
        ImportHost(importer, snackbar)
        // Full-screen overlays (photo viewer), above the bars and the floating timers.
        com.panko.ui.components.RootOverlayHost(rootOverlay)
    }
    // Fully drawn for the system (am start -W / Play Vitals): first screen composed and drawn.
    androidx.activity.compose.ReportDrawn()
}

@Composable
private fun PankoNavHost(
    navController: NavHostController,
    focusShoppingAdd: Boolean,
    onShoppingFocusConsumed: () -> Unit,
    modifier: Modifier,
) {
    // Shared elements: the tapped recipe card transforms into the detail (container transform).
    androidx.compose.animation.SharedTransitionLayout(modifier) {
    CompositionLocalProvider(com.panko.ui.components.LocalSharedTransitionScope provides this) {
    NavHost(
        navController = navController,
        startDestination = Routes.G_RECIPES,
        modifier = Modifier.fillMaxSize(),
        // M3 motion: "shared axis X" when stacking screens (with predictive back) and "fade through" between tabs.
        // Card → detail (and back): fade; the motion is carried by the shared bounds.
        enterTransition = { when { isSharedRecipe() -> sharedFadeIn(); isTabSwitch() -> fadeThroughIn(); else -> sharedAxisIn(forward = true) } },
        exitTransition = { when { isSharedRecipe() -> sharedFadeOut(); isTabSwitch() -> fadeThroughOut(); else -> sharedAxisOut(forward = true) } },
        popEnterTransition = { when { isSharedRecipe() -> sharedFadeIn(); isTabSwitch() -> fadeThroughIn(); else -> sharedAxisIn(forward = false) } },
        popExitTransition = { when { isSharedRecipe() -> sharedFadeOut(); isTabSwitch() -> fadeThroughOut(); else -> sharedAxisOut(forward = false) } },
    ) {
        navigation(startDestination = Routes.PLAN, route = Routes.G_PLAN) {
            composable(Routes.PLAN) {
                PlanScreen(
                    onOpenRecipe = { navController.navigate(Routes.detail(Routes.PLAN, it)) },
                    onCook = { ids -> navController.navigate(Routes.cook(ids)) },
                )
            }
            detailDestination(navController, Routes.PLAN)
        }
        navigation(startDestination = Routes.RECIPES, route = Routes.G_RECIPES) {
            composable(Routes.RECIPES) {
                CompositionLocalProvider(com.panko.ui.components.LocalNavAnimatedScope provides this) {
                CollectionsScreen(
                    onOpenFilter = { navController.navigate(Routes.recipeList(it)) },
                    onOpenRecipe = { navController.navigate(Routes.detail(Routes.RECIPES, it)) },
                    onEditRecipe = { navController.navigate(Routes.editRecipe(it)) },
                    onOpenDiscover = { navController.openDiscover() },
                    onOpenSettings = { navController.openSettings() },
                    onCook = { navController.navigate(Routes.cook(listOf(it))) },
                    onHistory = { navController.navigate(Routes.history(Routes.RECIPES, it)) },
                )
                }
            }
            composable(
                Routes.RECIPE_LIST,
                arguments = listOf(
                    navArgument("filter") { type = NavType.StringType; nullable = true; defaultValue = null },
                ),
            ) { entry ->
                CompositionLocalProvider(com.panko.ui.components.LocalNavAnimatedScope provides this) {
                RecipeListScreen(
                    filter = RecipeFilter.parse(entry.arguments?.getString("filter")),
                    onBack = { navController.popBackStack() },
                    onOpenRecipe = { navController.navigate(Routes.detail(Routes.RECIPES, it)) },
                    onEditRecipe = { navController.navigate(Routes.editRecipe(it)) },
                    onCook = { navController.navigate(Routes.cook(listOf(it))) },
                    onHistory = { navController.navigate(Routes.history(Routes.RECIPES, it)) },
                )
                }
            }
            detailDestination(navController, Routes.RECIPES)
        }
        navigation(startDestination = Routes.SHOPPING, route = Routes.G_SHOPPING) {
            composable(Routes.SHOPPING) { ShoppingScreen(focusAdd = focusShoppingAdd, onFocusConsumed = onShoppingFocusConsumed) }
        }
        navigation(startDestination = Routes.DISCOVER, route = Routes.G_DISCOVER) {
            composable(Routes.DISCOVER) {
                DiscoverScreen(
                    onOpenPost = { url, title -> navController.navigate(Routes.web(url, title)) },
                    onManageFeeds = { navController.navigate(Routes.DISCOVER_FEEDS) },
                    onOpenRecipe = { navController.navigate(Routes.detail(Routes.DISCOVER, it)) },
                )
            }
            composable(Routes.DISCOVER_FEEDS) { FeedsScreen(onBack = { navController.popBackStack() }) }
            composable(
                Routes.DISCOVER_WEB,
                arguments = listOf(
                    navArgument("url") { type = NavType.StringType; defaultValue = "" },
                    navArgument("title") { type = NavType.StringType; defaultValue = "" },
                ),
            ) { entry ->
                WebRecipeScreen(
                    url = entry.arguments?.getString("url").orEmpty(),
                    title = entry.arguments?.getString("title").orEmpty(),
                    onBack = { navController.popBackStack() },
                    onImported = { navController.navigate(Routes.editDraft()) },
                    onOpenRecipe = { navController.navigate(Routes.detail(Routes.DISCOVER, it)) },
                )
            }
            detailDestination(navController, Routes.DISCOVER)
        }
        navigation(startDestination = Routes.SEARCH, route = Routes.G_SEARCH) {
            composable(Routes.SEARCH) {
                CompositionLocalProvider(com.panko.ui.components.LocalNavAnimatedScope provides this) {
                    com.panko.ui.search.SearchScreen(
                        onOpenRecipe = { navController.navigate(Routes.detail(Routes.SEARCH, it)) },
                        onEditRecipe = { navController.navigate(Routes.editRecipe(it)) },
                        onCook = { navController.navigate(Routes.cook(listOf(it))) },
                        onHistory = { navController.navigate(Routes.history(Routes.SEARCH, it)) },
                    )
                }
            }
            detailDestination(navController, Routes.SEARCH)
        }
        navigation(startDestination = Routes.SETTINGS, route = Routes.G_SETTINGS) {
            composable(Routes.SETTINGS) { SettingsScreen(onOpen = { navController.navigate(it) }, onBack = { navController.popBackStack() }) }
            composable(Routes.SETTINGS_GENERAL) { GeneralSettingsScreen(onBack = { navController.popBackStack() }, onOpenMealSections = { navController.navigate(Routes.SETTINGS_MEAL_SECTIONS) }) }
            composable(Routes.SETTINGS_CARDS) { com.panko.ui.settings.CardDesignerScreen(onBack = { navController.popBackStack() }) }
            composable(Routes.SETTINGS_ACCOUNT) {
                com.panko.ui.settings.AccountScreen(onBack = { navController.popBackStack() }, onOpen = { navController.navigate(it) })
            }
            composable(Routes.SETTINGS_SPACE, arguments = listOf(navArgument("id") { type = NavType.StringType })) { entry ->
                com.panko.ui.settings.SpaceScreen(entry.arguments?.getString("id").orEmpty(), onBack = { navController.popBackStack() })
            }
            composable(Routes.SETTINGS_DEVICES) { com.panko.ui.settings.DevicesScreen(onBack = { navController.popBackStack() }) }
            composable(Routes.SETTINGS_ACCENT) { AccentColorScreen(onBack = { navController.popBackStack() }) }
            composable(Routes.SETTINGS_DATA) { DataSettingsScreen(onBack = { navController.popBackStack() }) }
            composable(Routes.SETTINGS_FEEDS) { FeedsScreen(onBack = { navController.popBackStack() }) }
            composable(Routes.SETTINGS_ABOUT) { AboutScreen(onBack = { navController.popBackStack() }) }
            composable(Routes.SETTINGS_MEAL_SECTIONS) { com.panko.ui.settings.MealSectionsScreen(onBack = { navController.popBackStack() }) }
            composable(Routes.SETTINGS_TABS) { com.panko.ui.settings.TabsSettingsScreen(onBack = { navController.popBackStack() }) }
            composable(Routes.SETTINGS_ICON) { com.panko.ui.settings.AppIconScreen(onBack = { navController.popBackStack() }) }
        }

        composable(
            Routes.COOK,
            arguments = listOf(
                navArgument("ids") { type = NavType.StringType; defaultValue = "" },
                navArgument("factor") { type = NavType.FloatType; defaultValue = 1f },
            ),
        ) { entry ->
            CookModeScreen(
                recipeIds = entry.arguments?.getString("ids").orEmpty().split(',').filter { it.isNotBlank() },
                factor = (entry.arguments?.getFloat("factor") ?: 1f).toDouble(),
                onClose = { navController.popBackStack() },
            )
        }
        composable(
            Routes.EDITOR,
            arguments = listOf(
                navArgument("id") { type = NavType.StringType; nullable = true; defaultValue = null },
                navArgument("draft") { type = NavType.BoolType; defaultValue = false },
            ),
        ) { entry ->
            RecipeEditorScreen(
                recipeId = entry.arguments?.getString("id"),
                fromDraft = entry.arguments?.getBoolean("draft") ?: false,
                onClose = { navController.popBackStack() },
                onSaved = { id, isNew ->
                    navController.popBackStack()
                    if (isNew) {
                        // Opens the detail in the Recipes tab.
                        navController.navigateToTab(tabs[0], reselect = false)
                        navController.navigate(Routes.detail(Routes.RECIPES, id))
                    }
                },
            )
        }
    }
    }
    }
}

// ---------- Transiciones M3 ----------

private val emphasizedDecelerate = androidx.compose.animation.core.CubicBezierEasing(0.05f, 0.7f, 0.1f, 1f)
private val emphasizedAccelerate = androidx.compose.animation.core.CubicBezierEasing(0.3f, 0f, 0.8f, 0.15f)

/** Switching between tab graphs (no hierarchy relation: fade through). */
private fun AnimatedContentTransitionScope<NavBackStackEntry>.isTabSwitch(): Boolean {
    val from = initialState.destination.tab()
    val to = targetState.destination.tab()
    return from != null && to != null && from != to
}

private fun AnimatedContentTransitionScope<NavBackStackEntry>.sharedAxisIn(forward: Boolean): EnterTransition =
    slideIntoContainer(
        if (forward) AnimatedContentTransitionScope.SlideDirection.Start else AnimatedContentTransitionScope.SlideDirection.End,
        animationSpec = tween(400, easing = emphasizedDecelerate),
        initialOffset = { it / 10 },
    ) + fadeIn(tween(250, delayMillis = 50))

private fun AnimatedContentTransitionScope<NavBackStackEntry>.sharedAxisOut(forward: Boolean): ExitTransition =
    slideOutOfContainer(
        if (forward) AnimatedContentTransitionScope.SlideDirection.Start else AnimatedContentTransitionScope.SlideDirection.End,
        animationSpec = tween(250, easing = emphasizedAccelerate),
        targetOffset = { it / 10 },
    ) + fadeOut(tween(150))

/** Recipe list screens from which a card can open the detail with shared elements. */
private fun NavBackStackEntry.isRecipeListRoot() =
    destination.route == Routes.RECIPES || destination.route == Routes.RECIPE_LIST || destination.route == Routes.SEARCH
private fun NavBackStackEntry.isRecipeDetail() = destination.route?.endsWith("/recipe/{id}") == true

/** Card → detail navigation (or back) with an annotated origin: animated with shared bounds. */
private fun AnimatedContentTransitionScope<NavBackStackEntry>.isSharedRecipe(): Boolean {
    val origin = com.panko.ui.components.RecipeSharedTransition.ORIGIN_KEY
    if (initialState.isRecipeListRoot() && targetState.isRecipeDetail()) {
        val id = targetState.arguments?.getString("id")
        return com.panko.ui.components.RecipeSharedTransition.pending?.first == id ||
            targetState.savedStateHandle.get<String>(origin) != null
    }
    if (initialState.isRecipeDetail() && targetState.isRecipeListRoot()) {
        return initialState.savedStateHandle.get<String>(origin) != null
    }
    return false
}

private fun sharedFadeIn(): EnterTransition = fadeIn(tween(300, delayMillis = 50))
private fun sharedFadeOut(): ExitTransition = fadeOut(tween(300))

private fun fadeThroughIn(): EnterTransition = fadeIn(tween(210, delayMillis = 90)) + scaleIn(tween(210, delayMillis = 90), initialScale = 0.96f)
private fun fadeThroughOut(): ExitTransition = fadeOut(tween(90))

private fun NavGraphBuilder.detailDestination(navController: NavHostController, tab: String) {
    composable(Routes.detailPattern(tab), arguments = listOf(navArgument("id") { type = NavType.StringType })) { entry ->
        val id = entry.arguments?.getString("id").orEmpty()
        // Origin of the tapped card (if arrived from one): stored in the entry to animate on the way back too.
        val origin = remember(entry) {
            val key = com.panko.ui.components.RecipeSharedTransition.ORIGIN_KEY
            entry.savedStateHandle.get<String>(key)
                ?: com.panko.ui.components.RecipeSharedTransition.pending?.takeIf { it.first == id }?.second?.also {
                    entry.savedStateHandle[key] = it
                    com.panko.ui.components.RecipeSharedTransition.pending = null
                }
        }
        CompositionLocalProvider(com.panko.ui.components.LocalNavAnimatedScope provides this) {
            androidx.compose.foundation.layout.Box(
                Modifier.fillMaxSize().recipeSharedBounds(id, origin),
            ) {
                RecipeDetailScreen(
                    recipeId = id,
                    onBack = { navController.popBackStack() },
                    onEdit = { navController.navigate(Routes.editRecipe(it)) },
                    onOpenRecipe = { navController.navigate(Routes.detail(tab, it)) },
                    onCook = { factor -> navController.navigate(Routes.cook(listOf(id), factor)) },
                    onHistory = { navController.navigate(Routes.history(tab, id)) },
                )
            }
        }
    }
    composable(Routes.historyPattern(tab), arguments = listOf(navArgument("id") { type = NavType.StringType })) { entry ->
        val id = entry.arguments?.getString("id").orEmpty()
        com.panko.ui.revisions.RecipeHistoryScreen(
            recipeId = id,
            onBack = { navController.popBackStack() },
            onOpenRevision = { rev -> navController.navigate(Routes.revision(tab, id, rev)) },
        )
    }
    composable(
        Routes.revisionPattern(tab),
        arguments = listOf(navArgument("id") { type = NavType.StringType }, navArgument("rev") { type = NavType.StringType }),
    ) { entry ->
        val id = entry.arguments?.getString("id").orEmpty()
        val rev = entry.arguments?.getString("rev").orEmpty()
        com.panko.ui.revisions.RevisionDetailScreen(
            recipeId = id,
            revisionId = rev,
            onBack = { navController.popBackStack() },
            // Back to the recipe (detail) after a restore.
            onRestored = {
                // Opened from a card's menu the recipe isn't below: replace the history screens with it.
                if (!navController.popBackStack(Routes.detailPattern(tab), inclusive = false)) {
                    navController.popBackStack(Routes.historyPattern(tab), inclusive = true)
                    navController.navigate(Routes.detail(tab, id))
                }
            },
        )
    }
}

private fun NavHostController.navigateToTab(tab: Tab, reselect: Boolean) {
    if (reselect) {
        // Already on the tab's root: nothing to do (navigating would recreate the screen, e.g. dropping
        // the Search field's focus and keyboard right after it was given)
        if (currentDestination?.route == tab.root) return
        // Back to the tab's root.
        if (!popBackStack(tab.root, inclusive = false)) {
            navigate(tab.root) {
                popUpTo(tab.graph) { inclusive = false }
                launchSingleTop = true
            }
        }
        return
    }
    navigate(tab.graph) {
        popUpTo(graph.findStartDestination().id) { saveState = true }
        launchSingleTop = true
        restoreState = true
    }
}

// ---------- Barra lateral (tablet) ----------

@Composable
private fun Sidebar(navController: NavHostController, entry: NavBackStackEntry?, currentTab: Tab?, currentSection: Tab?, visibleTabs: List<Tab>) {
    val search = com.panko.ui.search.LocalSearchState.current
    val container = rememberAppContainer()
    val folders by remember { container.recipes.observeCollections() }.collectAsStateWithLifecycle(initialValue = emptyList())
    val recipes by remember { container.recipes.observeRecipes() }.collectAsStateWithLifecycle(initialValue = emptyList())
    val showUnsorted by container.preferences.showUnsorted.flow.collectAsStateWithLifecycle()
    val currentFilter = if (entry?.destination?.route == Routes.RECIPE_LIST) entry.arguments?.getString("filter") else null
    val liveFolderIds = folders.map { it.id }.toSet()

    fun openFilter(f: RecipeFilter) {
        navController.navigate(Routes.recipeList(f)) {
            popUpTo(Routes.RECIPES) { inclusive = false }
            launchSingleTop = true
        }
    }

    // Standard M3 navigation drawer: default colors (secondaryContainer indicator), surfaceContainerLow background.
    val itemColors = NavigationDrawerItemDefaults.colors()
    Surface(color = MaterialTheme.colorScheme.surfaceContainerLow, modifier = Modifier.width(280.dp).fillMaxHeight()) {
        Column(Modifier.statusBarsPadding().navigationBarsPadding()) {
            Column(
                Modifier.weight(1f).verticalScroll(rememberScrollState()).padding(horizontal = 12.dp),
            ) {
                Text(
                    "Panko",
                    style = MaterialTheme.typography.headlineSmall,
                    color = MaterialTheme.colorScheme.primary,
                    modifier = Modifier.padding(start = 16.dp, top = 20.dp, bottom = 12.dp),
                )
                SidebarHeader(stringResource(R.string.nav_library))
                visibleTabs.forEach { tab ->
                    val selected = currentTab == tab && (tab.graph != Routes.G_RECIPES || currentFilter == null)
                    NavigationDrawerItem(
                        label = { Text(stringResource(tab.label)) },
                        icon = { Icon(if (selected) tab.selectedIcon else tab.icon, null) },
                        selected = selected,
                        onClick = { search.onTabTap(tab.graph == Routes.G_SEARCH && currentTab == tab); navController.navigateToTab(tab, reselect = currentTab == tab) },
                        colors = itemColors,
                        modifier = Modifier.heightIn(min = 48.dp),
                    )
                }
                Spacer(Modifier.size(12.dp))
                SidebarHeader(stringResource(R.string.term_folders))
                NavigationDrawerItem(
                    label = { Text(stringResource(R.string.term_all_recipes)) },
                    icon = { Icon(Icons.AutoMirrored.Outlined.Article, null) },
                    badge = { Text("${recipes.size}", style = MaterialTheme.typography.labelMedium) },
                    selected = currentFilter == RecipeFilter.All.key,
                    onClick = { openFilter(RecipeFilter.All) },
                    colors = itemColors,
                )
                folders.forEach { f ->
                    val count = recipes.count { f.id in it.collectionIds }
                    NavigationDrawerItem(
                        label = { Text(f.name, maxLines = 1, overflow = TextOverflow.Ellipsis) },
                        icon = { Icon(Icons.Outlined.Folder, null) },
                        badge = { Text("$count", style = MaterialTheme.typography.labelMedium) },
                        selected = currentFilter == RecipeFilter.Folder(f.id).key,
                        onClick = { openFilter(RecipeFilter.Folder(f.id)) },
                        colors = itemColors,
                    )
                }
                val unsorted = recipes.count { r -> r.collectionIds.none { it in liveFolderIds } }
                if (showUnsorted) NavigationDrawerItem(
                    label = { Text(stringResource(R.string.term_no_folder)) },
                    icon = { Icon(Icons.Outlined.FolderOff, null) },
                    badge = { Text("$unsorted", style = MaterialTheme.typography.labelMedium) },
                    selected = currentFilter == RecipeFilter.Unsorted.key,
                    onClick = { openFilter(RecipeFilter.Unsorted) },
                    colors = itemColors,
                )
                Spacer(Modifier.size(12.dp))
            }
            HorizontalDivider(Modifier.padding(horizontal = 28.dp), color = MaterialTheme.colorScheme.outlineVariant)
            Column(Modifier.padding(12.dp)) {
                secondary.forEach { section ->
                    val selected = currentSection == section
                    NavigationDrawerItem(
                        label = { Text(stringResource(section.label)) },
                        icon = { Icon(if (selected) section.selectedIcon else section.icon, null) },
                        selected = selected,
                        onClick = {
                            if (selected) navController.popBackStack(section.root, inclusive = false)
                            else navController.navigate(section.graph) { launchSingleTop = true }
                        },
                        colors = itemColors,
                    )
                }
            }
        }
    }
}

@Composable
private fun SidebarHeader(text: String) {
    Text(
        text,
        style = MaterialTheme.typography.titleSmall,
        color = MaterialTheme.colorScheme.onSurfaceVariant,
        modifier = Modifier.padding(start = 16.dp, top = 8.dp, bottom = 6.dp),
    )
}

/** Height of the bottom navigation bar for screens that draw behind it (the Plan). */
val LocalBottomBarInset = androidx.compose.runtime.staticCompositionLocalOf { 0.dp }
