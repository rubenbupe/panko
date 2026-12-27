package com.panko.ui.detail

import android.content.ClipData
import android.content.ClipboardManager
import android.content.Context
import androidx.compose.animation.AnimatedVisibility
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.IntrinsicSize
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.pager.HorizontalPager
import androidx.compose.foundation.pager.rememberPagerState
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.ArrowBack
import androidx.compose.material.icons.filled.MoreVert
import androidx.compose.material.icons.filled.PlayArrow
import androidx.compose.material.icons.outlined.Sell
import androidx.compose.material.icons.outlined.CalendarMonth
import androidx.compose.material.icons.outlined.ContentCopy
import androidx.compose.material.icons.outlined.FileCopy
import androidx.compose.material.icons.automirrored.outlined.DriveFileMove
import androidx.compose.material.icons.outlined.Delete
import androidx.compose.material.icons.outlined.Edit
import androidx.compose.material.icons.outlined.Explore
import androidx.compose.material.icons.outlined.Notes
import androidx.compose.material.icons.outlined.PictureAsPdf
import androidx.compose.material.icons.outlined.FileDownload
import androidx.compose.ui.graphics.toArgb
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.layout.statusBars
import androidx.compose.foundation.layout.asPaddingValues
import androidx.compose.foundation.shape.CornerSize
import androidx.compose.material.icons.outlined.People
import androidx.compose.material3.ButtonDefaults
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.material3.ButtonGroupDefaults
import androidx.compose.material.icons.filled.Add
import androidx.compose.material.icons.filled.Check
import androidx.compose.material.icons.filled.Remove
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.semantics.role
import androidx.compose.ui.semantics.semantics
import androidx.compose.material3.AssistChipDefaults
import androidx.compose.material3.ExperimentalMaterial3ExpressiveApi
import androidx.compose.material3.FilledIconButton
import androidx.compose.material3.FilterChip
import androidx.compose.material3.FilterChipDefaults
import androidx.compose.material3.IconButtonDefaults
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.zIndex
import com.panko.data.RecipePdfExporter
import androidx.compose.material.icons.outlined.Schedule
import androidx.compose.material.icons.outlined.Share
import androidx.compose.material.icons.outlined.Timer
import androidx.compose.material.icons.outlined.TableChart
import androidx.compose.material.icons.outlined.History
import androidx.compose.material.icons.outlined.BarChart
import androidx.compose.material.icons.outlined.Tune
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Scaffold
import androidx.compose.material3.SegmentedButton
import androidx.compose.material3.SegmentedButtonDefaults
import androidx.compose.material3.SingleChoiceSegmentedButtonRow
import androidx.compose.material3.Slider
import androidx.compose.material3.SnackbarHost
import androidx.compose.material3.SnackbarHostState
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableDoubleStateOf
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalResources
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.text.withStyle
import androidx.compose.ui.res.pluralStringResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.unit.dp
import androidx.annotation.StringRes
import com.panko.app.R
import androidx.compose.ui.unit.sp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import coil3.compose.AsyncImage
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.unit.toSize
import androidx.compose.ui.layout.positionInRoot
import androidx.compose.ui.layout.onGloballyPositioned
import com.panko.core.IngredientFormatter
import com.panko.core.IngredientParser
import com.panko.core.RecipeText
import com.panko.core.Scaling
import com.panko.core.TextUtils
import com.panko.core.UnitSystem
import com.panko.data.db.RecipeEntity
import com.panko.data.db.TagEntity
import com.panko.ui.components.PankoMenu
import com.panko.ui.components.RecipeActionsHost
import com.panko.ui.components.RecipeShare
import com.panko.ui.components.IngredientAdjustDialog
import com.panko.ui.components.ScaleControls
import com.panko.ui.components.canAdjustTo
import com.panko.ui.components.neutralButtonColors
import androidx.compose.material3.Button
import androidx.compose.foundation.combinedClickable
import com.panko.ui.components.TagChip
import com.panko.ui.theme.PankoTints
import com.panko.ui.components.TintedIconButton
import com.panko.ui.components.rememberAppContainer
import com.panko.ui.components.rememberRecipeActions
import androidx.compose.material.icons.outlined.AddShoppingCart
import androidx.compose.material.icons.outlined.Link
import com.panko.ui.timer.TimerKeypad
import com.panko.shortcuts.AppShortcuts
import kotlinx.coroutines.withContext
import kotlinx.coroutines.Dispatchers
import com.panko.ui.timer.rememberTimerStarter
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.flow.map
import kotlinx.coroutines.launch
import kotlin.math.roundToInt
import androidx.compose.material.icons.outlined.LightMode
import androidx.compose.material.icons.outlined.RestartAlt
import androidx.compose.material.icons.outlined.Smartphone
import androidx.compose.runtime.CompositionLocalProvider

@OptIn(ExperimentalMaterial3Api::class, ExperimentalMaterial3ExpressiveApi::class)
@Composable
fun RecipeDetailScreen(
    recipeId: String,
    onBack: () -> Unit,
    onEdit: (String) -> Unit,
    onOpenRecipe: (String) -> Unit,
    onCook: (factor: Double) -> Unit,
    showBack: Boolean = true,
    onHistory: (() -> Unit)? = null,
) {
    val container = rememberAppContainer()
    val context = LocalContext.current
    val contextRes = LocalResources.current
    val scope = rememberCoroutineScope()
    val snackbar = com.panko.ui.components.LocalAppSnackbar.current
    val actions = rememberRecipeActions(snackbar, onEdit = onEdit, onOpen = onOpenRecipe)
    val startTimer = rememberTimerStarter(com.panko.core.DeepLink.Recipe(recipeId).toUri())
    val ingredientFormat = LocalIngredientFormat.current

    val loaded by remember(recipeId) { container.recipes.observeRecipe(recipeId) }.collectAsStateWithLifecycle(initialValue = null)
    val allTags by remember { container.recipes.observeTags() }.collectAsStateWithLifecycle(initialValue = emptyList())
    val cookLog by remember(recipeId) {
        container.syncEngine.observeCookLogs().map { all -> all.filter { it.recipeId == recipeId.lowercase() } }
    }.collectAsStateWithLifecycle(initialValue = emptyList())
    var everLoaded by remember { mutableStateOf(false) }
    val textScale by container.preferences.detailTextScale.flow.collectAsStateWithLifecycle()
    val keepScreenOn by container.preferences.detailKeepScreenOn.flow.collectAsStateWithLifecycle()
    com.panko.ui.components.KeepScreenOn(keepScreenOn)
    val recipe = loaded
    if (recipe != null) everLoaded = true

    LaunchedEffect(recipeId) {
        container.recipes.markViewed(recipeId)
        // Missing or deleted recipe (e.g. from a plan entry): don't get stuck on "Loading…".
        val opened = container.recipes.getRecipe(recipeId)
        if (opened == null) {
            AppShortcuts.removeRecipes(context, listOf(recipeId))
            onBack()
        } else {
            // Dynamic "Cook <recipe>" shortcut (launcher and system suggestions).
            withContext(Dispatchers.IO) { AppShortcuts.pushRecipe(context, opened, container.recipes) }
        }
    }

    var factor by rememberSaveable(recipeId) { mutableDoubleStateOf(1.0) }
    var unitSystem by rememberSaveable(recipeId) { mutableStateOf(container.preferences.defaultUnits.value) }
    var scaleOpen by rememberSaveable(recipeId) { mutableStateOf(false) }
    // Ingredient whose "Adjust" dialog is open (-1 = none).
    var adjusting by rememberSaveable(recipeId) { mutableIntStateOf(-1) }
    // "Ingredients | Steps" tab (on wide screens both are shown at once).
    var menuOpen by remember { mutableStateOf(false) }
    var shareMenu by remember { mutableStateOf(false) }
    var showTabular by rememberSaveable(recipeId) { mutableStateOf(false) }
    var showHistory by rememberSaveable(recipeId) { mutableStateOf(false) }
    // Full-screen photo viewer: page it opened on (null = closed) and the cover's frame in root coordinates.
    var viewerPage by remember(recipeId) { mutableStateOf<Int?>(null) }
    var coverHidden by remember(recipeId) { mutableStateOf(false) }
    val heroFrame = remember { HeroFrame() }
    // Cut-out dish mode: the cover's dish (the viewer's first page) and its frame in root coordinates.
    var dishBitmap by remember(recipeId) { mutableStateOf<androidx.compose.ui.graphics.ImageBitmap?>(null) }
    val dishFrame = remember { HeroFrame() }

    if (recipe == null) {
        LaunchedEffect(everLoaded) { if (everLoaded) onBack() }
        // Empty surface while loading (it's also what grows from the card during the transition).
        Box(Modifier.fillMaxSize().background(MaterialTheme.colorScheme.surface))
        return
    }
    val tags = allTags.filter { it.id in recipe.tagIds }
    val accentArgb = MaterialTheme.colorScheme.primaryContainer.toArgb() // the accent fill; the PDF derives its text ink
    val url = recipe.sourceUrl?.takeIf { it.isNotBlank() }
    val surfaceArgb = MaterialTheme.colorScheme.surface.toArgb()
    val ingredientLines = remember(recipe.ingredientsText) { RecipeText.lines(recipe.ingredientsText) }
    val photos = remember(recipe.imageHash, recipe.extraImageHashes, recipe.id) { container.recipes.photoFiles(recipe) }
    val heroPager = rememberPagerState { photos.size }
    val detailCutout = rememberDetailCutout(recipe)
    // The viewer opens on the cut-out dish, with the photos after it.
    val viewerDish = dishBitmap.takeIf { detailCutout != null }

    val exportPdf: () -> Unit = {
        scope.launch {
            val file = runCatching {
                RecipePdfExporter.export(
                    context, recipe, container.recipes.imageFile(recipe), factor, unitSystem, accentArgb, format = ingredientFormat,
                )
            }.getOrNull()
            if (file == null) snackbar.showSnackbar(contextRes.getString(R.string.detail_pdf_error))
            else RecipePdfExporter.share(context, file, recipe.title)
        }
    }
    val copyIngredients: () -> Unit = {
        val text = ingredientLines.joinToString("\n") { l ->
            if (RecipeText.isSection(l)) RecipeText.sectionName(l) + ":" else IngredientFormatter.format(l, factor, unitSystem, format = ingredientFormat).text
        }
        copyToClipboard(context, contextRes.getString(R.string.term_ingredients), text)
        scope.launch { snackbar.showSnackbar(contextRes.getString(R.string.detail_ingredients_copied)) }
    }
    Scaffold(
        contentWindowInsets = WindowInsets(0, 0, 0, 0),
        snackbarHost = { SnackbarHost(snackbar) },
    ) { padding ->
        BoxWithConstraints(Modifier.fillMaxSize().padding(padding)) {
            val wide = maxWidth >= 720.dp
            val heroHeight = if (wide) 360.dp else 280.dp
            val scroll = rememberScrollState()
            val density = androidx.compose.ui.platform.LocalDensity.current
            // Past the photo, a compact top bar (surfaceContainer) with the title appears.
            val collapsed by remember(density, heroHeight) {
                androidx.compose.runtime.derivedStateOf { scroll.value > with(density) { (heroHeight - 72.dp).toPx() } }
            }
            // Text size (⋮ → Text size): scales the page's text only, not the layout's dp sizes.
            CompositionLocalProvider(androidx.compose.ui.platform.LocalDensity provides androidx.compose.ui.unit.Density(density.density, density.fontScale * textScale)) {
                Column(Modifier.fillMaxSize().verticalScroll(scroll)) {
                    Hero(
                        title = recipe.title,
                        photos = photos,
                        pager = heroPager,
                        heroHeight = heroHeight,
                        hidden = coverHidden,
                        frame = heroFrame,
                        onOpen = {
                            val page = heroPager.currentPage
                            viewerPage = if (viewerDish != null && page > 0) page + 1 else page
                        },
                        cutout = detailCutout,
                        onDish = { dishBitmap = it },
                        dishFrame = dishFrame,
                    )
                    Column(Modifier.padding(horizontal = 20.dp)) {
                        TitleBlock(recipe, onOpenSource = { url?.let { com.panko.core.InAppBrowser.open(context, it, surfaceArgb) } })
                        if (recipe.summary.isNotBlank()) {
                            Text(
                                com.panko.core.LinkText.detect(recipe.summary, MaterialTheme.colorScheme.primary),
                                style = MaterialTheme.typography.bodyLarge,
                                color = MaterialTheme.colorScheme.onSurfaceVariant,
                                modifier = Modifier.padding(top = 12.dp),
                            )
                        }
                        // Full-width "Cook" (the source link sits right above it).
                        ActionRow(onStart = { onCook(factor) })
                        // Info boxes: servings (opens scaling), prep, cook and total.
                        FactBoxes(recipe, factor, onServings = { scaleOpen = true })
                        // Last note from the cooking log: visible before cooking again.
                        LastCookNoteCallout(cookLog, Modifier.padding(top = 16.dp))

                        val ingredients: @Composable () -> Unit = {
                            IngredientsSection(
                                recipe = recipe,
                                lines = ingredientLines,
                                factor = factor,
                                unitSystem = unitSystem,
                                scaleOpen = scaleOpen,
                                showTitle = true,
                                onToggleScale = {
                                    if (scaleOpen) {
                                        scaleOpen = false
                                        factor = 1.0
                                    } else {
                                        scaleOpen = true
                                    }
                                },
                                onFactor = { if (it.isFinite() && it > 0) factor = it },
                                onAdjust = { adjusting = it },
                                onUnits = { unitSystem = it },
                                onCopy = copyIngredients,
                            )
                        }
                        val method: @Composable () -> Unit = {
                            MethodSection(
                                recipe = recipe,
                                ingredientLines = ingredientLines,
                                factor = factor,
                                unitSystem = unitSystem,
                                showTitle = true,
                                onStartTimer = { seconds, label ->
                                    startTimer(label, seconds)
                                    scope.launch { snackbar.showSnackbar(contextRes.getString(R.string.detail_timer_started, com.panko.core.TimerDetector.format(seconds))) }
                                },
                            )
                        }
                        if (wide) {
                            Row(Modifier.fillMaxWidth()) {
                                Column(Modifier.weight(0.42f)) { ingredients() }
                                Spacer(Modifier.width(24.dp))
                                Column(Modifier.weight(0.58f)) { method() }
                            }
                        } else {
                            // Single column: ingredients and, below, the steps.
                            ingredients()
                            method()
                        }
                        NotesSection(recipe.notes)
                        CookLogSection(
                            entries = cookLog,
                            onEditNote = { e, note -> scope.launch { container.syncEngine.setCookLogNote(e.id, note) } },
                            onDelete = { e -> scope.launch { container.syncEngine.deleteCookLog(e.id) } },
                        )
                        NutritionSection(recipe.nutrition)
                        // Tags close the page, as on iOS (folders aren't shown in the detail)
                        if (tags.isNotEmpty()) {
                            Text(stringResource(R.string.term_tags), style = MaterialTheme.typography.titleLarge, modifier = Modifier.padding(top = 28.dp, bottom = 12.dp))
                            FlowRow(
                                Modifier.fillMaxWidth(),
                                horizontalArrangement = Arrangement.spacedBy(8.dp),
                                verticalArrangement = Arrangement.spacedBy(8.dp),
                            ) {
                                // Tapping a chip opens the folders & tags editor for this recipe.
                                tags.forEach { TagChip(it, onClick = { actions.editFoldersTags(recipe) }) }
                            }
                        }
                        Spacer(Modifier.height(32.dp).navigationBarsPadding())
                    }
                }
            }

            AnimatedVisibility(
                visible = collapsed,
                enter = androidx.compose.animation.fadeIn(),
                exit = androidx.compose.animation.fadeOut(),
            ) {
                Surface(color = MaterialTheme.colorScheme.surfaceContainer, modifier = Modifier.fillMaxWidth()) {
                    Row(
                        Modifier.statusBarsPadding().height(64.dp).padding(start = if (showBack) 64.dp else 16.dp, end = 120.dp),
                        verticalAlignment = Alignment.CenterVertically,
                    ) {
                        Text(recipe.title.ifBlank { stringResource(R.string.detail_untitled) }, style = MaterialTheme.typography.titleLarge, maxLines = 1, overflow = TextOverflow.Ellipsis)
                    }
                }
            }
            if (showBack) {
                FilledIconButton(
                    onClick = onBack,
                    colors = IconButtonDefaults.filledIconButtonColors(
                        containerColor = MaterialTheme.colorScheme.surface,
                        contentColor = MaterialTheme.colorScheme.onSurface,
                    ),
                    modifier = Modifier.statusBarsPadding().padding(start = 12.dp, top = 8.dp).size(48.dp),
                ) { Icon(Icons.AutoMirrored.Filled.ArrowBack, stringResource(R.string.common_back)) }
            }

            // Share and ⋮ menu over the photo (and over the compact bar).
            Row(Modifier.align(Alignment.TopEnd).statusBarsPadding().padding(end = 12.dp, top = 8.dp), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
              Box {
                FilledIconButton(
                    onClick = { shareMenu = true },
                    colors = IconButtonDefaults.filledIconButtonColors(
                        containerColor = MaterialTheme.colorScheme.surface,
                        contentColor = MaterialTheme.colorScheme.onSurface,
                    ),
                    modifier = Modifier.size(48.dp),
                ) { Icon(Icons.Outlined.Share, stringResource(R.string.common_share)) }
                val shareTextLabel = stringResource(R.string.detail_share_text)
                val shareLinkLabel = stringResource(R.string.detail_share_link)
                val exportPdfLabel = stringResource(R.string.detail_export_pdf)
                val exportPankoLabel = stringResource(R.string.export_recipe_panko)
                PankoMenu(shareMenu, { shareMenu = false }) {
                    group {
                        item(shareTextLabel, Icons.Outlined.Share) { shareMenu = false; RecipeShare.send(context, recipe, RecipeShare.plainText(recipe, tags)) }
                        item("Markdown", Icons.Outlined.Notes) { shareMenu = false; RecipeShare.send(context, recipe, RecipeShare.markdown(recipe, tags)) }
                        if (url != null) item(shareLinkLabel, Icons.Outlined.Link) { shareMenu = false; RecipeShare.send(context, recipe, url) }
                    }
                    group {
                        item(exportPdfLabel, Icons.Outlined.PictureAsPdf) { shareMenu = false; exportPdf() }
                        item(exportPankoLabel, Icons.Outlined.FileDownload) { shareMenu = false; actions.exportPanko(listOf(recipe)) }
                    }
                }
              }
              Box {
                FilledIconButton(
                    onClick = { menuOpen = true },
                    colors = IconButtonDefaults.filledIconButtonColors(
                        containerColor = MaterialTheme.colorScheme.surface,
                        contentColor = MaterialTheme.colorScheme.onSurface,
                    ),
                    modifier = Modifier.size(48.dp),
                ) { Icon(Icons.Filled.MoreVert, stringResource(R.string.detail_options)) }
                val addToPlanLabel = stringResource(R.string.actions_to_plan)
                val toShoppingLabel = stringResource(R.string.detail_add_to_shopping_ellipsis)
                val timerLabel = stringResource(R.string.cook_timer)
                val editLabel = stringResource(R.string.detail_edit)
                val foldersTagsLabel = stringResource(R.string.library_folders_and_tags)
                val tabularLabel = stringResource(R.string.tabular_title)
                val activityLabel = stringResource(R.string.history_title)
                val historyLabel = stringResource(R.string.revisions_title)
                val showRevisions = onHistory != null && com.panko.ui.revisions.rememberHistoryAvailable(recipe)
                val openWebLabel = stringResource(R.string.detail_open_web)
                val duplicateLabel = stringResource(R.string.detail_duplicate)
                val moveToLabel = stringResource(R.string.actions_move_to)
                val copyToLabel = stringResource(R.string.actions_copy_to)
                val canTransfer = com.panko.ui.components.rememberTransferTargets(listOf(recipe)).isNotEmpty()
                val deleteLabel = stringResource(R.string.common_delete)
                val screenLabel = stringResource(R.string.cook_screen)
                val textSizeLabel = stringResource(R.string.cook_text_size)
                val resetSizeLabel = stringResource(R.string.cook_reset_size)
                val keepOnLabel = stringResource(R.string.settings_keep_screen_on)
                val cutoutItems = com.panko.ui.components.rememberCutoutMenu(recipe, snackbar)
                PankoMenu(menuOpen, { menuOpen = false }) {
                    val close = { menuOpen = false }
                    group {
                        item(addToPlanLabel, Icons.Outlined.CalendarMonth) { close(); actions.addToPlan(recipe) }
                        item(toShoppingLabel, Icons.Outlined.AddShoppingCart, enabled = ingredientLines.isNotEmpty()) {
                            close(); actions.addToShopping(recipe, factor)
                        }
                        item(timerLabel, Icons.Outlined.Timer) {
                            close(); TimerKeypad.create(recipe.title) { seconds -> startTimer(recipe.title, seconds) }
                        }
                    }
                    group {
                        item(editLabel, Icons.Outlined.Edit) { close(); onEdit(recipe.id) }
                        if (showRevisions) item(historyLabel, Icons.Outlined.History) { close(); onHistory?.invoke() }
                        item(foldersTagsLabel, Icons.Outlined.Sell) { close(); actions.editFoldersTags(recipe) }
                    }
                    cutoutItems?.let { items -> group { items(this, close) } }
                    group {
                        item(tabularLabel, Icons.Outlined.TableChart) { close(); showTabular = true }
                        item(activityLabel, Icons.Outlined.BarChart) { close(); showHistory = true }
                        if (url != null) item(openWebLabel, Icons.Outlined.Explore) { close(); com.panko.core.InAppBrowser.open(context, url, surfaceArgb) }
                    }
                    group {
                        submenu(screenLabel, Icons.Outlined.Smartphone) {
                            group(label = textSizeLabel) {
                                custom {
                                    com.panko.ui.components.TextScaleStepper(textScale) { container.preferences.detailTextScale.set(it) }
                                }
                                item(resetSizeLabel, Icons.Outlined.RestartAlt, enabled = textScale != 1f) { container.preferences.detailTextScale.set(1f) }
                            }
                            group {
                                selectableItem(keepOnLabel, selected = keepScreenOn, icon = Icons.Outlined.LightMode) {
                                    container.preferences.detailKeepScreenOn.set(!keepScreenOn)
                                }
                            }
                        }
                    }
                    group {
                        item(duplicateLabel, Icons.Outlined.ContentCopy) { close(); actions.duplicate(recipe, openAfter = true) }
                        if (canTransfer) {
                            item(moveToLabel, Icons.AutoMirrored.Outlined.DriveFileMove) { close(); actions.transfer(com.panko.sync.TransferMode.MOVE, listOf(recipe)) }
                            item(copyToLabel, Icons.Outlined.FileCopy) { close(); actions.transfer(com.panko.sync.TransferMode.COPY, listOf(recipe)) }
                        }
                    }
                    group { destructiveItem(deleteLabel, Icons.Outlined.Delete) { close(); actions.delete(listOf(recipe)) } }
                }
              }
            }

            LaunchedEffect(photos.isEmpty()) { if (photos.isEmpty()) { viewerPage = null; coverHidden = false } }
            viewerPage?.takeIf { photos.isNotEmpty() }?.let { start ->
                com.panko.ui.components.FullScreenOverlay {
                    PhotoViewer(
                        photos = photos,
                        startPage = start,
                        cutout = viewerDish,
                        // The dish flies from the dish; the cover photo has no page of its own under a cut-out: it fades.
                        sourceRect = { page ->
                            when {
                                viewerDish == null -> heroFrame.rect
                                page == 0 -> dishFrame.rect
                                page == 1 -> null
                                else -> heroFrame.rect
                            }
                        },
                        sourceCorner = heroCorner(),
                        onPage = { viewer ->
                            val page = if (viewerDish == null) viewer else (viewer - 1).coerceAtLeast(0)
                            if (page != heroPager.currentPage) scope.launch { heroPager.scrollToPage(page) }
                        },
                        onFlightStart = { coverHidden = true },
                        onClosed = { viewerPage = null; coverHidden = false },
                    )
                }
            }
        }
    }

    if (showTabular) {
        com.panko.ui.tabular.TabularRecipeDialog(
            title = recipe.title,
            ingredientLines = ingredientLines,
            stepLines = remember(recipe.stepsText) { RecipeText.lines(recipe.stepsText) },
            factor = factor,
            units = unitSystem,
            onClose = { showTabular = false },
        )
    }

    ingredientLines.getOrNull(adjusting)?.let { line ->
        IngredientAdjustDialog(line, factor, onDismiss = { adjusting = -1 }, onFactor = { factor = it })
    }

    if (showHistory) {
        RecipeHistorySheet(recipe = recipe, plan = container.plan, onDismiss = { showHistory = false })
    }

    RecipeActionsHost(actions)
}

// ---------- Cabecera ----------

/** Frame of the cover in root coordinates (unclipped), where the photo viewer flies from and back to. */
private class HeroFrame { var rect: androidx.compose.ui.geometry.Rect? = null }

@Composable
private fun heroCorner(): androidx.compose.ui.unit.Dp {
    val density = androidx.compose.ui.platform.LocalDensity.current
    val px = MaterialTheme.shapes.extraLargeIncreased.bottomStart.toPx(androidx.compose.ui.geometry.Size(1000f, 1000f), density)
    return with(density) { px.toDp() }
}

/**
 * Full-bleed photo(s) under the status bar, with very rounded bottom corners (M3 Expressive) and the photo
 * counter at the bottom right. Tapping opens the full-screen viewer; while it's open the cover is [hidden]
 * (the viewer draws the flying copy). No photo: a lower header with the default [com.panko.ui.components.RecipeArtwork].
 */
@Composable
private fun Hero(
    title: String,
    photos: List<java.io.File>,
    pager: androidx.compose.foundation.pager.PagerState,
    heroHeight: androidx.compose.ui.unit.Dp,
    hidden: Boolean,
    frame: HeroFrame,
    onOpen: () -> Unit,
    /** Cut-out dish mode with a ready cutout of the cover: the cover's page shows the dish on the library's card design. */
    cutout: DetailCutout? = null,
    onDish: (androidx.compose.ui.graphics.ImageBitmap) -> Unit = {},
    dishFrame: HeroFrame? = null,
) {
    val corner = MaterialTheme.shapes.extraLargeIncreased.bottomStart
    val shape = RoundedCornerShape(bottomStart = corner, bottomEnd = corner, topStart = CornerSize(0.dp), topEnd = CornerSize(0.dp))
    if (photos.isEmpty()) {
        com.panko.ui.components.RecipeArtwork(
            title,
            Modifier.fillMaxWidth().height(heroHeight * 0.6f).clip(shape),
        )
        return
    }
    val openLabel = stringResource(R.string.detail_photo_open)
    Box(
        Modifier.fillMaxWidth().height(heroHeight)
            .onGloballyPositioned { frame.rect = androidx.compose.ui.geometry.Rect(it.positionInRoot(), it.size.toSize()) }
            // Only a full photo has the rounded edge; a cut-out cover's design fades into the page, which sets its end.
            .clip(if (cutout != null && pager.currentPage == 0) androidx.compose.ui.graphics.RectangleShape else shape)
            // a cut-out cover fades into the page: nothing behind it
            .then(if (cutout == null) Modifier.background(MaterialTheme.colorScheme.surfaceContainerHighest) else Modifier)
            .clickable(onClickLabel = openLabel, interactionSource = null, indication = null, onClick = onOpen),
    ) {
        val systemDark = com.panko.ui.theme.PankoTints.isDark()
        val barsHeight = androidx.compose.foundation.layout.WindowInsets.statusBars.asPaddingValues().calculateTopPadding() + 56.dp
        // Under the viewer only the dish hides on a cut-out cover (its design stays).
        HorizontalPager(pager, Modifier.fillMaxSize().graphicsLayer { alpha = if (hidden && !(cutout != null && pager.currentPage == 0)) 0f else 1f }) { page ->
            if (page == 0 && cutout != null) {
                DetailCutoutCover(
                    cutout, systemDark, topInset = barsHeight, modifier = Modifier.fillMaxSize(),
                    hidesDish = hidden, onDish = onDish, onDishRect = { dishFrame?.rect = it },
                )
                return@HorizontalPager
            }
            val context = LocalContext.current
            val request = remember(photos[page]) {
                coil3.request.ImageRequest.Builder(context).data(photos[page]).memoryCacheKey(coverCacheKey(photos[page])).build()
            }
            AsyncImage(model = request, contentDescription = null, contentScale = ContentScale.Crop, modifier = Modifier.fillMaxSize())
        }
        // Top scrim so the status bar icons are readable over the photo (a cut-out dish's design is its own backdrop).
        if (!(cutout != null && pager.currentPage == 0)) Box(
            Modifier.fillMaxWidth().height(96.dp)
                .background(Brush.verticalGradient(listOf(Color.Black.copy(alpha = 0.35f), Color.Transparent))),
        )
        if (photos.size > 1) {
            Surface(
                shape = MaterialTheme.shapes.small,
                color = MaterialTheme.colorScheme.inverseSurface.copy(alpha = 0.75f),
                contentColor = MaterialTheme.colorScheme.inverseOnSurface,
                modifier = Modifier.align(Alignment.BottomEnd).padding(end = 16.dp, bottom = 14.dp),
            ) {
                Text(
                    "${pager.currentPage + 1} / ${photos.size}",
                    style = MaterialTheme.typography.labelLarge,
                    modifier = Modifier.padding(horizontal = 10.dp, vertical = 6.dp),
                )
            }
        }
    }
}

/** Title (headlineMedium, left-aligned) and, if there's a source URL, the source as a link. */
@Composable
private fun TitleBlock(recipe: RecipeEntity, onOpenSource: () -> Unit) {
    val url = recipe.sourceUrl?.takeIf { it.isNotBlank() }
    // Only if there's a source link: without a URL no source label is shown.
    val sourceLabel = url?.let { recipe.sourceName?.takeIf { n -> n.isNotBlank() } ?: com.panko.core.RecipeImporter.sourceName(it) }
    Column(Modifier.fillMaxWidth().padding(top = 18.dp)) {
        Text(recipe.title.ifBlank { stringResource(R.string.detail_untitled) }, style = MaterialTheme.typography.headlineMedium)
        if (sourceLabel != null) {
            Text(
                sourceLabel,
                style = MaterialTheme.typography.titleSmall,
                color = MaterialTheme.colorScheme.primary,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis,
                modifier = Modifier
                    .padding(top = 2.dp)
                    .clip(MaterialTheme.shapes.small)
                    .then(if (url != null) Modifier.clickable(onClick = onOpenSource) else Modifier)
                    .padding(vertical = 6.dp),
            )
        }
    }
}

/** Full-width M3 filled "Cook" button under the title. */
@Composable
private fun ActionRow(onStart: () -> Unit) {
    androidx.compose.material3.Button(
        colors = com.panko.ui.components.accentButtonColors(),
        onClick = onStart,
        contentPadding = ButtonDefaults.ButtonWithIconContentPadding,
        modifier = Modifier.fillMaxWidth().padding(top = 16.dp).height(48.dp),
    ) {
        Icon(Icons.Filled.PlayArrow, null, Modifier.size(ButtonDefaults.IconSize))
        Spacer(Modifier.width(ButtonDefaults.IconSpacing))
        Text(stringResource(R.string.detail_cook), style = MaterialTheme.typography.titleMedium)
    }
}

/**
 * Info boxes (previous design, with M3 surface tokens): Servings (tap opens scaling), Prep,
 * Cook and Total. Equal-width boxes in surfaceContainerHigh with the large shape.
 */
@Composable
private fun FactBoxes(recipe: RecipeEntity, factor: Double, onServings: () -> Unit) {
    val servingsValue = when {
        recipe.servings > 0 -> "${(recipe.servings * factor).roundToInt().coerceAtLeast(1)}"
        factor != 1.0 -> "×" + Scaling.formatQuantity(factor, null)
        else -> "—"
    }
    val servingsLabel = stringResource(R.string.term_servings)
    val prepLabel = stringResource(R.string.detail_fact_prep)
    val cookLabel = stringResource(R.string.detail_fact_cook)
    val totalLabel = stringResource(R.string.detail_fact_total)
    val boxes = buildList {
        add(Triple(Icons.Outlined.People, servingsValue, servingsLabel))
        if (recipe.prepMinutes > 0) add(Triple(Icons.Outlined.Schedule, TextUtils.formatMinutes(recipe.prepMinutes), prepLabel))
        if (recipe.cookMinutes > 0) add(Triple(Icons.Outlined.Timer, TextUtils.formatMinutes(recipe.cookMinutes), cookLabel))
        if (recipe.prepMinutes > 0 && recipe.cookMinutes > 0) {
            add(Triple(Icons.Outlined.Schedule, TextUtils.formatMinutes(recipe.prepMinutes + recipe.cookMinutes), totalLabel))
        }
    }
    Row(Modifier.fillMaxWidth().padding(top = 16.dp).height(IntrinsicSize.Min), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
        boxes.forEachIndexed { i, (icon, value, label) ->
            val scaled = i == 0 && factor != 1.0
            Surface(
                onClick = if (i == 0) onServings else ({}),
                enabled = i == 0,
                shape = MaterialTheme.shapes.large,
                color = MaterialTheme.colorScheme.surfaceContainerHigh,
                contentColor = if (scaled) MaterialTheme.colorScheme.primary else MaterialTheme.colorScheme.onSurface,
                border = if (scaled) androidx.compose.foundation.BorderStroke(2.dp, MaterialTheme.colorScheme.primary) else null,
                modifier = Modifier.weight(1f).fillMaxHeight(),
            ) {
                Column(
                    Modifier.padding(horizontal = 8.dp, vertical = 12.dp),
                    horizontalAlignment = Alignment.CenterHorizontally,
                ) {
                    Icon(icon, null, tint = MaterialTheme.colorScheme.primary, modifier = Modifier.size(20.dp))
                    Spacer(Modifier.height(6.dp))
                    Text(value, style = MaterialTheme.typography.titleMedium, maxLines = 1, overflow = TextOverflow.Ellipsis)
                    Text(
                        label,
                        style = MaterialTheme.typography.labelMedium,
                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                        maxLines = 1,
                        overflow = TextOverflow.Ellipsis,
                    )
                }
            }
        }
    }
}

// ---------- Ingredients ----------

@Composable
private fun IngredientsSection(
    recipe: RecipeEntity,
    lines: List<String>,
    factor: Double,
    unitSystem: UnitSystem,
    scaleOpen: Boolean,
    showTitle: Boolean,
    onToggleScale: () -> Unit,
    onFactor: (Double) -> Unit,
    onAdjust: (Int) -> Unit,
    onUnits: (UnitSystem) -> Unit,
    onCopy: () -> Unit,
) {
    var settingsMenu by remember { mutableStateOf(false) }
    // Header: "Ingredients" (+ "× factor" if scaled) and, on the right, the tonal pills
    // "Scale"/"Original" and settings (units, copy, uncheck).
    Row(
        Modifier.fillMaxWidth().padding(top = if (showTitle) 28.dp else 8.dp, bottom = 8.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        if (showTitle) Text(stringResource(R.string.term_ingredients), style = MaterialTheme.typography.titleLarge)
        if (factor != 1.0) {
            Text(
                "× " + Scaling.formatQuantity(factor, null),
                style = MaterialTheme.typography.titleMedium,
                color = MaterialTheme.colorScheme.primary,
                modifier = Modifier.padding(start = 8.dp),
            )
        }
        Spacer(Modifier.weight(1f))
        Button(
            onClick = onToggleScale,
            colors = neutralButtonColors(),
            contentPadding = PaddingValues(horizontal = 14.dp),
            modifier = Modifier.height(32.dp),
        ) { Text(if (scaleOpen) stringResource(R.string.detail_units_original) else stringResource(R.string.detail_scale), style = MaterialTheme.typography.labelLarge) }
        Spacer(Modifier.width(8.dp))
        val ingredientSettingsLabel = stringResource(R.string.detail_ingredient_settings)
        val unitsLabel = stringResource(R.string.detail_units)
        val originalLabel = stringResource(R.string.detail_units_original)
        val metricLabel = stringResource(R.string.detail_units_metric)
        val imperialLabel = stringResource(R.string.detail_units_imperial)
        val copyLabel = stringResource(R.string.detail_copy_ingredients)
        Box {
            Button(
                onClick = { settingsMenu = true },
                colors = neutralButtonColors(),
                contentPadding = PaddingValues(horizontal = 12.dp),
                modifier = Modifier.height(32.dp).semantics { contentDescription = ingredientSettingsLabel },
            ) { Icon(Icons.Outlined.Tune, null, Modifier.size(18.dp)) }
            PankoMenu(settingsMenu, { settingsMenu = false }) {
                group(label = unitsLabel) {
                    listOf(UnitSystem.ORIGINAL to originalLabel, UnitSystem.METRIC to metricLabel, UnitSystem.IMPERIAL to imperialLabel).forEach { (s, label) ->
                        selectableItem(label, selected = unitSystem == s) { settingsMenu = false; onUnits(s) }
                    }
                }
                group {
                    item(copyLabel, Icons.Outlined.ContentCopy) { settingsMenu = false; onCopy() }
                }
            }
        }
    }

    AnimatedVisibility(scaleOpen) {
        Surface(
            color = MaterialTheme.colorScheme.surfaceContainerLow,
            shape = MaterialTheme.shapes.extraLarge,
            modifier = Modifier.fillMaxWidth().padding(bottom = 12.dp),
        ) {
            ScaleControls(recipe.servings, factor, onFactor, Modifier.padding(16.dp))
        }
    }

    if (lines.isEmpty()) {
        Text(stringResource(R.string.detail_no_ingredients), color = MaterialTheme.colorScheme.onSurfaceVariant, modifier = Modifier.padding(vertical = 8.dp))
        return
    }
    // Checkable segmented list: each run between sections is a group with rounder ends and 2 dp gaps.
    val large = MaterialTheme.shapes.large
    val small = MaterialTheme.shapes.extraSmall
    Column(Modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(2.dp)) {
        lines.forEachIndexed { i, line ->
            if (RecipeText.isSection(line)) {
                Text(
                    RecipeText.sectionName(line),
                    style = MaterialTheme.typography.titleSmall,
                    color = MaterialTheme.colorScheme.primary,
                    modifier = Modifier.padding(start = 4.dp, top = if (i == 0) 4.dp else 14.dp, bottom = 6.dp),
                )
            } else {
                val first = i == 0 || RecipeText.isSection(lines[i - 1])
                val last = i == lines.lastIndex || RecipeText.isSection(lines[i + 1])
                val shape = RoundedCornerShape(
                    topStart = if (first) large.topStart else small.topStart,
                    topEnd = if (first) large.topEnd else small.topEnd,
                    bottomStart = if (last) large.bottomStart else small.bottomStart,
                    bottomEnd = if (last) large.bottomEnd else small.bottomEnd,
                )
                // Long press: "Adjust" (scale the recipe to this ingredient), only with a quantity.
                val adjustable = remember(line) { canAdjustTo(line) }
                var menu by remember { mutableStateOf(false) }
                Surface(
                    shape = shape,
                    color = MaterialTheme.colorScheme.surfaceContainerLow,
                    modifier = Modifier.fillMaxWidth(),
                ) {
                    val adjustLabel = stringResource(R.string.ingredient_adjust)
                    Box {
                    PankoMenu(menu, { menu = false }) {
                        item(adjustLabel, Icons.Outlined.Tune) { menu = false; onAdjust(i) }
                    }
                    Row(
                        Modifier
                            .fillMaxWidth()
                            .heightIn(min = 52.dp)
                            .then(
                                if (adjustable) Modifier.combinedClickable(onClick = {}, onLongClick = { menu = true }, onLongClickLabel = adjustLabel)
                                else Modifier,
                            )
                            .padding(horizontal = 16.dp, vertical = 4.dp),
                        verticalAlignment = Alignment.CenterVertically,
                    ) {
                        Box(Modifier.weight(1f).padding(vertical = 6.dp)) {
                            IngredientText(line, factor, unitSystem)
                        }
                    }
                    }
                }
            }
        }
    }
}

private val parenthesized = Regex("\\([^)]*\\)")

/** Quantity + unit in the accent color (bold); what's in parentheses, smaller and grey. */
@Composable
fun IngredientText(
    line: String,
    factor: Double,
    unitSystem: UnitSystem,
    style: TextStyle = MaterialTheme.typography.bodyLarge,
    metricHint: Boolean = LocalMetricHint.current,
    format: com.panko.core.IngredientFormat = LocalIngredientFormat.current,
) {
    val accent = MaterialTheme.colorScheme.primary
    val grey = MaterialTheme.colorScheme.onSurfaceVariant
    // Parsing + conversion + AnnotatedString only when something they depend on changes (not on every recomposition).
    val text = remember(line, factor, unitSystem, metricHint, format, accent, grey, style.fontSize) {
        val parts = IngredientFormatter.format(line, factor, unitSystem, metricHint, format)
        buildAnnotatedString {
            append(parts.lead)
            parts.emphasis?.let {
                withStyle(SpanStyle(color = accent, fontWeight = if (format.boldQuantity) FontWeight.SemiBold else null)) { append(it) }
            }
            val rest = parts.rest
            var last = 0
            parenthesized.findAll(rest).forEach { m ->
                append(rest.substring(last, m.range.first))
                withStyle(SpanStyle(color = grey, fontSize = style.fontSize * 0.85f)) { append(m.value) }
                last = m.range.last + 1
            }
            append(rest.substring(last))
            // Metric equivalent (Original mode): "2 ¾ cups flour (660 ml)".
            parts.metric?.let { withStyle(SpanStyle(color = grey, fontSize = style.fontSize * 0.85f)) { append(" ($it)") } }
        }
    }
    Text(text, style = style)
}

/** "Show metric equivalent" preference, read once per screen instead of one collector per ingredient. */
val LocalMetricHint = androidx.compose.runtime.staticCompositionLocalOf { false }

/** Settings → Ingredient format (fractions/decimals, bold, notes), read once at the root. */
val LocalIngredientFormat = androidx.compose.runtime.staticCompositionLocalOf { com.panko.core.IngredientFormat.Default }

/** Settings → Recipes → "Smart highlighting" in steps (detail and cook mode). */
val LocalSmartHighlights = androidx.compose.runtime.staticCompositionLocalOf { true }

// ---------- Steps, notes, nutrition, tags ----------

@Composable
private fun MethodSection(
    recipe: RecipeEntity,
    ingredientLines: List<String>,
    factor: Double,
    unitSystem: UnitSystem,
    showTitle: Boolean,
    onStartTimer: (seconds: Int, label: String) -> Unit,
) {
    if (showTitle) Text(stringResource(R.string.term_steps), style = MaterialTheme.typography.titleLarge, modifier = Modifier.padding(top = 28.dp, bottom = 12.dp))
    else Spacer(Modifier.height(16.dp))
    val stepLines = remember(recipe.stepsText) { RecipeText.stepLines(recipe.stepsText) }
    val context = LocalContext.current
    val contextRes = LocalResources.current
    if (stepLines.isEmpty()) {
        Text(stringResource(R.string.detail_no_steps), color = MaterialTheme.colorScheme.onSurfaceVariant, modifier = Modifier.padding(vertical = 8.dp))
        return
    }
    // Segmented list: consecutive steps joined with 2 dp gaps; the ends of each run, rounder.
    val large = MaterialTheme.shapes.extraLarge
    val small = MaterialTheme.shapes.extraSmall
    Column(verticalArrangement = Arrangement.spacedBy(2.dp)) {
        stepLines.forEachIndexed { i, line ->
            when (line) {
                is RecipeText.StepLine.Section -> Text(
                    line.name,
                    style = MaterialTheme.typography.titleSmall,
                    color = MaterialTheme.colorScheme.primary,
                    modifier = Modifier.padding(start = 4.dp, top = if (i == 0) 0.dp else 14.dp, bottom = 6.dp),
                )
                is RecipeText.StepLine.Numbered -> {
                    val first = stepLines.getOrNull(i - 1) !is RecipeText.StepLine.Numbered
                    val last = stepLines.getOrNull(i + 1) !is RecipeText.StepLine.Numbered
                    StepCard(
                        number = line.step.number,
                        text = line.step.text,
                        ingredientLines = ingredientLines,
                        factor = factor,
                        unitSystem = unitSystem,
                        onStartTimer = { s: Int -> onStartTimer(s, contextRes.getString(R.string.detail_step_timer_label, recipe.title, line.step.number)) },
                        shape = RoundedCornerShape(
                            topStart = if (first) large.topStart else small.topStart,
                            topEnd = if (first) large.topEnd else small.topEnd,
                            bottomStart = if (last) large.bottomStart else small.bottomStart,
                            bottomEnd = if (last) large.bottomEnd else small.bottomEnd,
                        ),
                    )
                }
            }
        }
    }
}

@Composable
private fun NotesSection(notes: String) {
    if (notes.isBlank()) return
    Text(stringResource(R.string.term_notes), style = MaterialTheme.typography.titleLarge, modifier = Modifier.padding(top = 28.dp, bottom = 12.dp))
    Surface(color = MaterialTheme.colorScheme.surfaceContainerLow, shape = MaterialTheme.shapes.extraLarge, modifier = Modifier.fillMaxWidth()) {
        Text(
            com.panko.core.LinkText.detect(notes, MaterialTheme.colorScheme.primary),
            style = MaterialTheme.typography.bodyLarge,
            modifier = Modifier.fillMaxWidth().heightIn(min = 56.dp).padding(20.dp),
        )
    }
}

@Composable
private fun NutritionSection(nutrition: String) {
    val rows = RecipeText.lines(nutrition)
    if (rows.isEmpty()) return
    Text(stringResource(R.string.detail_nutrition), style = MaterialTheme.typography.titleLarge, modifier = Modifier.padding(top = 28.dp, bottom = 12.dp))
    Surface(color = MaterialTheme.colorScheme.surfaceContainerLow, shape = MaterialTheme.shapes.extraLarge, modifier = Modifier.fillMaxWidth()) {
        Column(Modifier.padding(horizontal = 20.dp, vertical = 6.dp)) {
            rows.forEachIndexed { i, row ->
                val label = row.substringBefore(':', row).trim()
                val value = if (':' in row) row.substringAfter(':').trim() else ""
                Row(Modifier.fillMaxWidth().padding(vertical = 9.dp)) {
                    Text(label, style = MaterialTheme.typography.bodyLarge, modifier = Modifier.weight(1f))
                    if (value.isNotEmpty()) Text(value, style = MaterialTheme.typography.titleMedium, color = MaterialTheme.colorScheme.primary)
                }
                if (i < rows.lastIndex) HorizontalDivider(color = MaterialTheme.colorScheme.outlineVariant)
            }
        }
    }
}

private fun copyToClipboard(context: Context, label: String, text: String) {
    val cm = context.getSystemService(Context.CLIPBOARD_SERVICE) as? ClipboardManager ?: return
    cm.setPrimaryClip(ClipData.newPlainText(label, text))
}

