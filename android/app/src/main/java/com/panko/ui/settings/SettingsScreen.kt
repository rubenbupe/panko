@file:OptIn(androidx.compose.material3.ExperimentalMaterial3ExpressiveApi::class)

package com.panko.ui.settings

import com.panko.data.HandsFreeMode

import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.outlined.MenuBook
import androidx.compose.material.icons.outlined.CalendarMonth
import androidx.compose.material.icons.outlined.Cloud
import androidx.compose.material.icons.outlined.AccountCircle
import androidx.compose.material.icons.outlined.ContentPaste
import androidx.compose.material.icons.outlined.FileDownload
import androidx.compose.material.icons.outlined.FileUpload
import androidx.compose.material.icons.outlined.FolderOff
import androidx.compose.material.icons.outlined.MoveToInbox
import androidx.compose.material.icons.outlined.Info
import androidx.compose.material.icons.outlined.DarkMode
import androidx.compose.material.icons.outlined.Dashboard
import androidx.compose.material.icons.outlined.LightMode
import androidx.compose.material.icons.outlined.Language
import androidx.compose.material.icons.outlined.NotificationsActive
import androidx.compose.material.icons.outlined.Apps
import androidx.compose.material.icons.outlined.Palette
import androidx.compose.material.icons.outlined.RssFeed
import androidx.compose.material.icons.outlined.Scale
import androidx.compose.material.icons.outlined.Settings
import androidx.compose.material.icons.outlined.SettingsBackupRestore
import androidx.compose.material.icons.outlined.Timer
import androidx.compose.material.icons.outlined.Notifications
import androidx.compose.material.icons.outlined.ShoppingCart
import androidx.compose.material.icons.outlined.Straighten
import androidx.compose.material.icons.outlined.SwapVert
import androidx.compose.material3.ExperimentalMaterial3ExpressiveApi
import androidx.compose.material3.LoadingIndicator
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.SnackbarHostState
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.foundation.background
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalResources
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import com.panko.app.BuildConfig
import com.panko.app.R
import androidx.compose.ui.res.stringResource
import com.panko.core.RelativeTime
import com.panko.core.UnitSystem
import com.panko.ui.navigation.Routes
import com.panko.ui.components.rememberAppContainer
import com.panko.ui.theme.AccentPalette
import com.panko.data.ThemeMode
import com.panko.data.HideChecked
import com.panko.data.PlanDayTap
import androidx.compose.material.icons.outlined.AutoAwesome
import androidx.compose.material.icons.outlined.Calculate
import androidx.compose.material.icons.outlined.FormatBold
import androidx.compose.material.icons.outlined.Notes
import androidx.compose.material.icons.outlined.Restaurant
import androidx.compose.material.icons.outlined.Tab
import androidx.compose.material.icons.outlined.TouchApp
import androidx.compose.material.icons.outlined.WavingHand
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.async
import kotlinx.coroutines.launch
import com.panko.appContainer
import java.time.DayOfWeek

/** Settings root: M3 segmented lists with tonal icons and subpages. */
@Composable
fun SettingsScreen(onOpen: (String) -> Unit, onBack: (() -> Unit)? = null) {
    val container = rememberAppContainer()
    val accentKey by container.preferences.accent.collectAsStateWithLifecycle()
    val dynamicColor by container.preferences.dynamicColor.flow.collectAsStateWithLifecycle()
    val feeds by remember { container.feeds.observeFeeds() }.collectAsStateWithLifecycle(initialValue = emptyList())
    var confirmReset by remember { mutableStateOf(false) }

    SettingsScaffold(stringResource(R.string.term_settings), onBack = onBack) {
        SettingsGroup {
            SettingsNavRow(stringResource(R.string.settings_general), Icons.Outlined.Settings) { onOpen(Routes.SETTINGS_GENERAL) }
            SettingsDivider()
            val account by container.account.state.collectAsStateWithLifecycle()
            val syncEngine by container.syncEngine.status.collectAsStateWithLifecycle()
            SettingsNavRow(
                stringResource(R.string.term_account), Icons.Outlined.AccountCircle,
                value = when {
                    account.user == null -> stringResource(R.string.settings_no_account)
                    syncEngine.lastError != null -> account.user!!.email + " · " + stringResource(R.string.settings_account_sync_error)
                    syncEngine.lastSyncAt > 0 -> account.user!!.email + " · " + RelativeTime.format(syncEngine.lastSyncAt, System.currentTimeMillis())
                    else -> account.user!!.email
                },
            ) { onOpen(Routes.SETTINGS_ACCOUNT) }
            SettingsDivider()
            // Read on every composition: the activity is recreated when the language changes.
            SettingsChoiceRow(
                stringResource(R.string.settings_language),
                com.panko.i18n.AppLocale.choice(),
                listOf(com.panko.i18n.AppLocale.AUTO to stringResource(R.string.settings_language_system)) + com.panko.i18n.AppLocale.languages(),
                { com.panko.i18n.AppLocale.setChoice(it) },
                icon = Icons.Outlined.Language,
            )
            SettingsDivider()
            SettingsNavRow(
                stringResource(R.string.settings_accent), Icons.Outlined.Palette,
                value = stringResource(if (dynamicColor && com.panko.ui.theme.dynamicColorAvailable) R.string.settings_system_colors else AccentPalette.of(accentKey).labelRes),
            ) { onOpen(Routes.SETTINGS_ACCENT) }
            SettingsDivider()
            val iconChoice by container.preferences.appIcon.flow.collectAsStateWithLifecycle()
            SettingsNavRow(
                stringResource(R.string.settings_app_icon), Icons.Outlined.Apps,
                value = if (iconChoice == com.panko.data.AppPreferences.APP_ICON_AUTO) stringResource(R.string.appicon_match_accent)
                else stringResource(com.panko.AppIcon.forAccent(iconChoice).accent.labelRes),
            ) { onOpen(Routes.SETTINGS_ICON) }
            SettingsDivider()
            val tabLayout by container.preferences.tabLayout.flow.collectAsStateWithLifecycle()
            SettingsNavRow(
                stringResource(R.string.settings_tabs), Icons.Outlined.Tab,
                value = com.panko.core.TabLayout.visible(tabLayout).joinToString(" · ") { tabLabel(it) },
            ) { onOpen(Routes.SETTINGS_TABS) }
            SettingsDivider()
            // Settings → Recipe cards: the one place for how the library's cards look (docs/ARCHITECTURE.md §4.7).
            val cardPrefs by container.cutouts.cardPrefs.collectAsStateWithLifecycle()
            val cardDesign by container.cardDesigns.stored.collectAsStateWithLifecycle()
            SettingsNavRow(
                stringResource(R.string.settings_cards_title), Icons.Outlined.Dashboard,
                value = if (cardPrefs.cardPhotos == com.panko.core.Cutout.CardPhotos.CUTOUT) cardDesignName(cardDesign.preset)
                else stringResource(R.string.settings_card_photos_full),
            ) { onOpen(Routes.SETTINGS_CARDS) }
        }
        SettingsGroup {
            SettingsNavRow(stringResource(R.string.settings_import_export), Icons.Outlined.SwapVert) { onOpen(Routes.SETTINGS_DATA) }
            SettingsDivider()
            SettingsNavRow(
                stringResource(R.string.settings_discover_feeds), Icons.Outlined.RssFeed,
                value = if (feeds.isEmpty()) stringResource(R.string.settings_feeds_none) else "${feeds.size}",
            ) { onOpen(Routes.SETTINGS_FEEDS) }
        }
        SettingsGroup {
            SettingsNavRow(stringResource(R.string.settings_about_panko), Icons.Outlined.Info) { onOpen(Routes.SETTINGS_ABOUT) }
        }
        SettingsGroup(footer = stringResource(R.string.settings_reset_footer)) {
            SettingsNavRow(stringResource(R.string.settings_reset), Icons.Outlined.SettingsBackupRestore) { confirmReset = true }
        }
    }
    if (confirmReset) {
        com.panko.ui.components.ConfirmDeleteDialog(
            stringResource(R.string.settings_reset_confirm_title),
            stringResource(R.string.settings_reset_confirm_message),
            onDismiss = { confirmReset = false },
            onConfirm = {
                confirmReset = false
                container.preferences.resetToDefaults()
                // Last: on a language change the activity is recreated.
                if (com.panko.i18n.AppLocale.choice() != com.panko.i18n.AppLocale.AUTO) com.panko.i18n.AppLocale.setChoice(com.panko.i18n.AppLocale.AUTO)
            },
            confirmLabel = stringResource(R.string.settings_reset_confirm),
        )
    }
}

/** General: plan, recipes, shopping, import and cook mode. */
@Composable
fun GeneralSettingsScreen(onBack: () -> Unit, onOpenMealSections: () -> Unit = {}) {
    val p = rememberAppContainer().preferences
    val weekStart by p.weekStart.flow.collectAsStateWithLifecycle()
    val showUnsorted by p.showUnsorted.flow.collectAsStateWithLifecycle()
    val units by p.defaultUnits.flow.collectAsStateWithLifecycle()
    val metricEquivalent by p.showMetricEquivalent.flow.collectAsStateWithLifecycle()
    val hideChecked by p.hideChecked.flow.collectAsStateWithLifecycle()
    val smartHighlights by p.smartHighlights.flow.collectAsStateWithLifecycle()
    val decimals by p.quantityDecimals.flow.collectAsStateWithLifecycle()
    val boldQuantities by p.boldQuantities.flow.collectAsStateWithLifecycle()
    val showNotes by p.showIngredientNotes.flow.collectAsStateWithLifecycle()
    val mealSections by rememberAppContainer().mealSections.sections.collectAsStateWithLifecycle()
    val dayTap by p.planDayTap.flow.collectAsStateWithLifecycle()
    val detectFeeds by p.detectFeedsOnImport.flow.collectAsStateWithLifecycle()
    val cookTextScale by p.cookTextScale.flow.collectAsStateWithLifecycle()
    val handsFree by p.cookHandsFreeMode.flow.collectAsStateWithLifecycle()
    val handsFreeSensitivity by p.cookHandsFreeSensitivity.flow.collectAsStateWithLifecycle()
    val clipboard by p.clipboardDetection.flow.collectAsStateWithLifecycle()
    val keepOn by p.keepScreenOn.flow.collectAsStateWithLifecycle()
    val cookDark by p.cookDarkBackground.flow.collectAsStateWithLifecycle()
    val cookNotification by p.cookNotification.flow.collectAsStateWithLifecycle()
    val timerNotifications by p.timerNotifications.flow.collectAsStateWithLifecycle()
    val themeMode by p.themeMode.flow.collectAsStateWithLifecycle()
    val dynamicColor by p.dynamicColor.flow.collectAsStateWithLifecycle()

    SettingsScaffold(stringResource(R.string.settings_general), onBack) {
        SettingsGroup(stringResource(R.string.settings_appearance)) {
            SettingsSegmentedRow(
                stringResource(R.string.settings_theme),
                themeMode,
                listOf(
                    ThemeMode.SYSTEM to stringResource(R.string.settings_theme_system),
                    ThemeMode.LIGHT to stringResource(R.string.settings_theme_light),
                    ThemeMode.DARK to stringResource(R.string.settings_theme_dark),
                ),
                { p.themeMode.set(it) },
                icon = Icons.Outlined.DarkMode,
            )
            if (com.panko.ui.theme.dynamicColorAvailable) {
                SettingsDivider()
                SettingsSwitchRow(
                    stringResource(R.string.settings_system_colors), dynamicColor, { p.dynamicColor.set(it) },
                    icon = Icons.Outlined.Palette,
                )
            }
        }
        SettingsGroup(stringResource(R.string.term_plan)) {
            SettingsChoiceRow(
                stringResource(R.string.settings_week_start),
                weekStart,
                listOf(
                    DayOfWeek.MONDAY to stringResource(R.string.settings_monday),
                    DayOfWeek.SUNDAY to stringResource(R.string.settings_sunday),
                    DayOfWeek.SATURDAY to stringResource(R.string.settings_saturday),
                ),
                { p.weekStart.set(it) },
                icon = Icons.Outlined.CalendarMonth,
            )
            SettingsDivider()
            SettingsNavRow(
                stringResource(R.string.settings_meal_sections), Icons.Outlined.Restaurant,
                value = mealSections.joinToString(", ") { com.panko.data.db.Meals.name(it) }.ifEmpty { stringResource(R.string.meal_none) },
            ) { onOpenMealSections() }
            SettingsDivider()
            SettingsChoiceRow(
                stringResource(R.string.settings_day_tap),
                dayTap,
                listOf(
                    PlanDayTap.RECIPE to stringResource(R.string.settings_day_tap_recipe),
                    PlanDayTap.NOTE to stringResource(R.string.settings_day_tap_note),
                ),
                { p.planDayTap.set(it) },
                subtitle = stringResource(R.string.settings_day_tap_subtitle),
                icon = Icons.Outlined.TouchApp,
            )
        }
        SettingsGroup(stringResource(R.string.term_recipes)) {
            SettingsSwitchRow(
                stringResource(R.string.settings_show_unsorted), showUnsorted, { p.showUnsorted.set(it) },
                subtitle = stringResource(R.string.settings_show_unsorted_subtitle),
                icon = Icons.Outlined.FolderOff,
            )
            SettingsDivider()
            SettingsChoiceRow(
                stringResource(R.string.settings_default_units),
                units,
                listOf(
                    UnitSystem.ORIGINAL to stringResource(R.string.settings_units_original),
                    UnitSystem.METRIC to stringResource(R.string.settings_units_metric),
                    UnitSystem.IMPERIAL to stringResource(R.string.settings_units_imperial),
                ),
                { p.defaultUnits.set(it) },
                subtitle = stringResource(R.string.settings_default_units_subtitle),
                icon = Icons.Outlined.Straighten,
            )
            SettingsDivider()
            SettingsSwitchRow(
                stringResource(R.string.settings_metric_equivalent), metricEquivalent, { p.showMetricEquivalent.set(it) },
                subtitle = stringResource(R.string.settings_metric_equivalent_subtitle),
                icon = Icons.Outlined.Scale,
            )
            SettingsDivider()
            SettingsSwitchRow(
                stringResource(R.string.settings_smart_highlights), smartHighlights, { p.smartHighlights.set(it) },
                subtitle = stringResource(R.string.settings_smart_highlights_subtitle),
                icon = Icons.Outlined.AutoAwesome,
            )
        }
        SettingsGroup(stringResource(R.string.settings_ingredient_format)) {
            SettingsSegmentedRow(
                stringResource(R.string.settings_quantities),
                decimals,
                listOf(false to stringResource(R.string.settings_fractions), true to stringResource(R.string.settings_decimals)),
                { p.quantityDecimals.set(it) },
                icon = Icons.Outlined.Calculate,
            )
            SettingsDivider()
            SettingsSwitchRow(
                stringResource(R.string.settings_bold_quantities), boldQuantities, { p.boldQuantities.set(it) },
                icon = Icons.Outlined.FormatBold,
            )
            SettingsDivider()
            SettingsSwitchRow(
                stringResource(R.string.settings_show_notes), showNotes, { p.showIngredientNotes.set(it) },
                subtitle = stringResource(R.string.settings_show_notes_subtitle),
                icon = Icons.Outlined.Notes,
            )
            SettingsDivider()
            IngredientFormatPreview()
        }
        SettingsGroup(stringResource(R.string.term_shopping)) {
            SettingsChoiceRow(
                stringResource(R.string.settings_hide_checked),
                hideChecked,
                listOf(
                    HideChecked.INSTANT to stringResource(R.string.settings_hide_instant),
                    HideChecked.DELAYED to stringResource(R.string.settings_hide_delayed),
                    HideChecked.NEVER to stringResource(R.string.settings_hide_never),
                ),
                { p.hideChecked.set(it) },
                icon = Icons.Outlined.ShoppingCart,
            )
        }
        SettingsGroup(stringResource(R.string.settings_import_recipes)) {
            SettingsSwitchRow(
                stringResource(R.string.settings_clipboard), clipboard, { p.clipboardDetection.set(it) },
                icon = Icons.Outlined.ContentPaste,
            )
            SettingsDivider()
            SettingsSwitchRow(
                stringResource(R.string.settings_detect_feeds), detectFeeds, { p.detectFeedsOnImport.set(it) },
                subtitle = stringResource(R.string.settings_detect_feeds_subtitle),
                icon = Icons.Outlined.RssFeed,
            )
        }
        SettingsGroup(stringResource(R.string.settings_notifications)) {
            SettingsSwitchRow(
                stringResource(R.string.settings_timer_notifications), timerNotifications, { p.timerNotifications.set(it) },
                subtitle = stringResource(R.string.settings_timer_notifications_subtitle),
                icon = Icons.Outlined.Timer,
            )
            SettingsDivider()
            SettingsSwitchRow(
                stringResource(R.string.settings_cook_notification), cookNotification, { p.cookNotification.set(it) },
                subtitle = stringResource(R.string.settings_cook_notification_subtitle),
                icon = Icons.Outlined.NotificationsActive,
            )
            SettingsDivider()
            SystemNotificationsRow()
        }
        SettingsGroup(stringResource(R.string.term_cook_mode)) {
            SettingsSwitchRow(
                stringResource(R.string.settings_keep_screen_on), keepOn, { p.keepScreenOn.set(it) },
                subtitle = stringResource(R.string.settings_keep_screen_on_subtitle),
                icon = Icons.Outlined.LightMode,
            )
            SettingsDivider()
            SettingsSwitchRow(
                stringResource(R.string.settings_cook_dark), cookDark, { p.cookDarkBackground.set(it) },
                subtitle = stringResource(R.string.settings_cook_dark_subtitle),
                icon = Icons.Outlined.DarkMode,
            )
            SettingsDivider()
            CookTextSizeRow(cookTextScale) { p.cookTextScale.set(it) }
            // Camera hands-free only where this build and device have it (not in the foss flavor).
            if (HandsFreeMode.cameraSupported) {
                SettingsDivider()
                SettingsChoiceRow(
                    stringResource(R.string.settings_hands_free),
                    selected = handsFree,
                    options = HandsFreeMode.available.map { it to stringResource(com.panko.ui.cook.handsFreeModeLabelRes(it)) },
                    onSelect = { p.cookHandsFreeMode.set(it) },
                    subtitle = listOfNotNull(
                        com.panko.ui.cook.handsFreeModeHint(handsFree),
                        stringResource(R.string.hands_free_privacy).takeIf { handsFree.usesCamera },
                    ).joinToString("\n").ifEmpty { null },
                    icon = Icons.Outlined.WavingHand,
                )
                // A camera mode downloads its model when it's chosen (just a loader; offline → error with Retry).
                com.panko.ui.cook.rememberHandsFreeModelReady(handsFree) { p.cookHandsFreeMode.set(HandsFreeMode.OFF) }
                if (handsFree == HandsFreeMode.FACE) {
                    HandsFreeSensitivityRow(handsFreeSensitivity) { p.cookHandsFreeSensitivity.set(it) }
                }
            }
        }
    }
}

/** Face-control sensitivity, as on iOS: Pronounced … Subtle. */
@Composable
private fun HandsFreeSensitivityRow(value: Float, onChange: (Float) -> Unit) {
    Column(Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 8.dp)) {
        Text(stringResource(R.string.hands_free_sensitivity), style = MaterialTheme.typography.bodyLarge)
        androidx.compose.material3.Slider(
            value = value,
            onValueChange = onChange,
            valueRange = com.panko.core.WinkGestureDetector.MIN_SENSITIVITY.toFloat()..com.panko.core.WinkGestureDetector.MAX_SENSITIVITY.toFloat(),
        )
        Row(Modifier.fillMaxWidth()) {
            Text(stringResource(R.string.hands_free_pronounced), style = MaterialTheme.typography.bodySmall, modifier = Modifier.weight(1f))
            Text(stringResource(R.string.hands_free_subtle), style = MaterialTheme.typography.bodySmall)
        }
    }
}

/** Import / export everything as a `.panko` file. */
@Composable
fun DataSettingsScreen(onBack: () -> Unit) {
    val container = rememberAppContainer()
    val context = LocalContext.current
    val contextRes = LocalResources.current
    val scope = rememberCoroutineScope()
    val snackbar = com.panko.ui.components.LocalAppSnackbar.current
    var busy by remember { mutableStateOf(false) }

    val exportLauncher = rememberLauncherForActivityResult(ActivityResultContracts.CreateDocument("application/octet-stream")) { uri ->
        if (uri == null) return@rememberLauncherForActivityResult
        scope.launch {
            busy = true
            // In appScope: leaving the screen or rotating doesn't cancel a half-done export (truncated file).
            val result = container.appScope.async(Dispatchers.IO) {
                runCatching {
                    context.contentResolver.openOutputStream(uri)?.use { container.backup.export(it) } ?: error(contextRes.getString(R.string.settings_file_open_error))
                }
            }.await()
            busy = false
            snackbar.showSnackbar(
                if (result.isSuccess) contextRes.getString(R.string.settings_export_done)
                else contextRes.getString(R.string.settings_export_error, result.exceptionOrNull()?.message.toString()),
            )
        }
    }
    val importLauncher = rememberLauncherForActivityResult(ActivityResultContracts.OpenDocument()) { uri ->
        if (uri == null) return@rememberLauncherForActivityResult
        scope.launch {
            busy = true
            val result = container.appScope.async(Dispatchers.IO) {
                runCatching {
                    context.contentResolver.openInputStream(uri)?.use { container.backup.import(it) } ?: error(contextRes.getString(R.string.settings_file_open_error))
                }
            }.await()
            busy = false
            val r = result.getOrNull()
            snackbar.showSnackbar(
                if (r != null) {
                    val res = context.resources
                    contextRes.getString(
                        R.string.settings_import_done,
                        res.getQuantityString(R.plurals.settings_import_recipes_count, r.recipes, r.recipes),
                        res.getQuantityString(R.plurals.settings_import_folders_count, r.collections, r.collections),
                        res.getQuantityString(R.plurals.settings_import_tags_count, r.tags, r.tags),
                        res.getQuantityString(R.plurals.settings_import_plan_count, r.mealPlan, r.mealPlan),
                        res.getQuantityString(R.plurals.settings_import_items_count, r.shopping, r.shopping),
                        res.getQuantityString(R.plurals.settings_import_feeds_count, r.feeds, r.feeds),
                    )
                } else contextRes.getString(R.string.settings_import_error, result.exceptionOrNull()?.message.toString()),
            )
        }
    }

    val archiveState by container.archiveImport.state.collectAsStateWithLifecycle()
    val archiveLauncher = rememberLauncherForActivityResult(ActivityResultContracts.OpenMultipleDocuments()) { uris ->
        container.archiveImport.start(uris)
    }

    SettingsScaffold(stringResource(R.string.settings_import_export), onBack, snackbar) {
        SettingsGroup {
            SettingsNavRow(
                stringResource(R.string.settings_export_backup), Icons.Outlined.FileUpload,
                subtitle = stringResource(R.string.settings_export_backup_subtitle),
                enabled = !busy, showChevron = false,
            ) { exportLauncher.launch("panko-${java.time.LocalDate.now()}.panko") }
        }
        SettingsGroup {
            SettingsNavRow(
                stringResource(R.string.settings_import_backup), Icons.Outlined.FileDownload,
                subtitle = stringResource(R.string.settings_import_backup_subtitle),
                enabled = !busy, showChevron = false,
            ) {
                // `.panko` has no registered MIME type: any file, detected by content.
                importLauncher.launch(arrayOf("*/*"))
            }
        }
        SettingsGroup {
            SettingsNavRow(
                stringResource(R.string.settings_import_other_app), Icons.Outlined.MoveToInbox,
                subtitle = stringResource(R.string.settings_import_other_app_subtitle),
                enabled = !busy && archiveState !is com.panko.data.ArchiveImportService.State.Running, showChevron = false,
            ) {
                // Any file (.paprikarecipes, .melarecipes, .crumb… have no known MIME type): detected by content.
                archiveLauncher.launch(arrayOf("*/*"))
            }
        }
        if (busy) {
            Box(Modifier.fillMaxWidth().padding(24.dp), contentAlignment = Alignment.Center) { LoadingIndicator() }
        }
    }
}

@Composable
fun AboutScreen(onBack: () -> Unit) {
    val container = rememberAppContainer()
    val recipes by remember { container.recipes.observeRecipes() }.collectAsStateWithLifecycle(initialValue = emptyList())
    SettingsScaffold(stringResource(R.string.settings_about), onBack) {
        Column(Modifier.fillMaxWidth().padding(top = 24.dp), horizontalAlignment = Alignment.CenterHorizontally) {
            val accentKey by container.preferences.accent.collectAsStateWithLifecycle()
            val iconChoice by container.preferences.appIcon.flow.collectAsStateWithLifecycle()
            AppIconPreview(com.panko.AppIcon.effective(accentKey, iconChoice), size = 88.dp)
            Spacer(Modifier.height(12.dp))
            Text("Panko", style = MaterialTheme.typography.headlineMedium)
            Text(stringResource(R.string.settings_version, BuildConfig.VERSION_NAME), style = MaterialTheme.typography.bodyMedium, color = MaterialTheme.colorScheme.onSurfaceVariant)
            Spacer(Modifier.height(12.dp))
            Text(
                stringResource(R.string.settings_about_tagline),
                style = MaterialTheme.typography.bodyMedium,
                color = MaterialTheme.colorScheme.onSurfaceVariant,
                textAlign = TextAlign.Center,
                modifier = Modifier.padding(horizontal = 24.dp),
            )
        }
        SettingsGroup {
            SettingsNavRow(stringResource(R.string.term_recipes), Icons.AutoMirrored.Outlined.MenuBook, value = "${recipes.size}", showChevron = false, enabled = false) {}
        }
    }
}


/**
 * Shortcut to the system's notification settings for Panko (channels, sound, lock screen). Says when the system has
 * them off: then no switch above has any effect.
 */
@Composable
private fun SystemNotificationsRow() {
    val context = LocalContext.current
    val lifecycle = androidx.lifecycle.compose.LocalLifecycleOwner.current.lifecycle
    // Re-read on resume: the user may come back from the system settings with them changed.
    val resumed by lifecycle.currentStateFlow.collectAsStateWithLifecycle()
    val allowed = remember(resumed) { com.panko.timer.PankoNotify.canNotify(context) }
    SettingsNavRow(
        stringResource(R.string.settings_system_notifications), Icons.Outlined.Notifications,
        subtitle = if (allowed) stringResource(R.string.settings_system_notifications_subtitle) else stringResource(R.string.settings_system_notifications_off),
        showChevron = true,
    ) {
        val intent = android.content.Intent(android.provider.Settings.ACTION_APP_NOTIFICATION_SETTINGS)
            .putExtra(android.provider.Settings.EXTRA_APP_PACKAGE, context.packageName)
        runCatching { context.startActivity(intent) }.onFailure {
            context.startActivity(
                android.content.Intent(android.provider.Settings.ACTION_APPLICATION_DETAILS_SETTINGS, android.net.Uri.fromParts("package", context.packageName, null)),
            )
        }
    }
}
