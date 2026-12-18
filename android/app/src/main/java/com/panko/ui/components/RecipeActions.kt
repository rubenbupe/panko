package com.panko.ui.components

import com.panko.app.R
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.res.pluralStringResource
import com.panko.i18n.AppLocale
import android.content.Context
import android.content.Intent
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.Sell
import androidx.compose.material.icons.outlined.CalendarMonth
import androidx.compose.material.icons.outlined.ContentCopy
import androidx.compose.material.icons.outlined.FileCopy
import androidx.compose.material.icons.automirrored.outlined.DriveFileMove
import androidx.compose.material.icons.outlined.Delete
import androidx.compose.material.icons.outlined.Edit
import androidx.compose.material.icons.outlined.AddShoppingCart
import androidx.compose.material.icons.outlined.PlayArrow
import androidx.compose.material.icons.outlined.Share
import androidx.compose.material.icons.outlined.Link
import androidx.compose.material.icons.outlined.PictureAsPdf
import androidx.compose.material.icons.outlined.FileDownload
import androidx.compose.material.icons.automirrored.outlined.Notes
import androidx.compose.ui.graphics.toArgb
import kotlinx.coroutines.flow.first
import androidx.compose.material.icons.outlined.History
import androidx.compose.material3.SnackbarHostState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.SideEffect
import androidx.compose.runtime.Stable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import com.panko.AppContainer
import com.panko.core.RecipeText
import androidx.compose.ui.platform.LocalContext
import com.panko.data.db.RecipeEntity
import com.panko.ui.shopping.AddToShoppingSheet
import com.panko.ui.shopping.ShoppingPick
import com.panko.ui.shopping.addPicked
import com.panko.data.db.TagEntity
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.launch

/** Common recipe actions (context menus, detail, multi-select) and their dialogs. */
@Stable
class RecipeActionsState(
    internal val container: AppContainer,
    internal val scope: CoroutineScope,
    internal val snackbar: SnackbarHostState?,
    internal val onEdit: (String) -> Unit,
    internal val onOpen: (String) -> Unit,
    internal val onCook: ((String) -> Unit)?,
    internal val onHistory: ((String) -> Unit)? = null,
) {
    var planFor by mutableStateOf<RecipeEntity?>(null)
    var foldersFor by mutableStateOf<List<RecipeEntity>?>(null)
    var foldersAdditive by mutableStateOf(false)
    var deleteFor by mutableStateOf<List<RecipeEntity>?>(null)
    /** Open "Add to shopping" ingredient picker. */
    var shoppingFor by mutableStateOf<List<ShoppingPick>?>(null)
    internal var afterDelete: (() -> Unit)? = null

    /** Tags, for sharing (kept up to date by [RecipeActionsHost]). */
    var tags by mutableStateOf<List<TagEntity>>(emptyList())
        internal set

    val canCook: Boolean get() = onCook != null

    fun cook(r: RecipeEntity) { onCook?.invoke(r.id) }
    fun history(r: RecipeEntity) { onHistory?.invoke(r.id) }
    fun addToPlan(r: RecipeEntity) { planFor = r }
    fun edit(r: RecipeEntity) = onEdit(r.id)
    fun editFoldersTags(r: RecipeEntity) { foldersAdditive = false; foldersFor = listOf(r) }
    /** Multi-select "Folders and tags": check adds to all, uncheck removes from all, half-checked stays. */
    fun organize(list: List<RecipeEntity>) { foldersAdditive = true; foldersFor = list }

    /** Several recipes to the plan on the same day and meal, each with its own servings. */
    var planForMany by mutableStateOf<List<RecipeEntity>?>(null)
    fun addManyToPlan(list: List<RecipeEntity>) { planForMany = list }

    /** Ingredient picker for several recipes at once. */
    fun addManyToShopping(list: List<RecipeEntity>) {
        val picks = list.filter { it.ingredientsText.isNotBlank() }.map { ShoppingPick(it, 1.0) }
        if (picks.isEmpty()) scope.launch { snackbar?.showSnackbar(AppLocale.str(R.string.bulk_nothing_to_add)) } else shoppingFor = picks
    }

    /** Recipes waiting for the "save as" picker of a `.panko` export ([RecipeActionsHost] launches it). */
    var pankoExport by mutableStateOf<List<RecipeEntity>?>(null)
    fun exportPanko(list: List<RecipeEntity>) { if (list.isNotEmpty()) pankoExport = list }

    /** Several recipes in one PDF, each on a new page (docs/RECIPE-PDF.md), shared like a single recipe's. */
    fun exportPdf(context: Context, list: List<RecipeEntity>, accentArgb: Int, format: com.panko.core.IngredientFormat) {
        if (list.size == 1) return exportPdf(context, list.first(), accentArgb, format)
        scope.launch {
            val title = AppLocale.plural(R.plurals.bulk_pdf_title, list.size, list.size)
            val file = runCatching {
                com.panko.data.RecipePdfExporter.exportMany(
                    context, list.map { it to container.recipes.imageFile(it) },
                    container.preferences.defaultUnits.value, accentArgb, title, format = format,
                )
            }.getOrNull()
            if (file == null) snackbar?.showSnackbar(AppLocale.str(R.string.detail_pdf_error))
            else com.panko.data.RecipePdfExporter.share(context, file, title)
        }
    }
    fun delete(list: List<RecipeEntity>, after: (() -> Unit)? = null) { afterDelete = after; deleteFor = list }

    /** «Move to…» / «Copy to…» another space: open picker ([TransferDialog]). */
    var transferFor by mutableStateOf<TransferRequest?>(null)
    internal var afterTransfer: (() -> Unit)? = null
    fun transfer(mode: com.panko.sync.TransferMode, list: List<RecipeEntity>, after: (() -> Unit)? = null) {
        if (list.isEmpty()) return
        afterTransfer = after
        transferFor = TransferRequest(mode, list)
    }

    fun share(context: Context, r: RecipeEntity) {
        RecipeShare.send(context, r, RecipeShare.plainText(r, tags.filter { it.id in r.tagIds }))
    }

    fun shareMarkdown(context: Context, r: RecipeEntity) {
        RecipeShare.send(context, r, RecipeShare.markdown(r, tags.filter { it.id in r.tagIds }))
    }

    /** the recipe as a PDF, as from its page's share menu (unscaled, in the default units) */
    fun exportPdf(context: Context, r: RecipeEntity, accentArgb: Int, format: com.panko.core.IngredientFormat) {
        scope.launch {
            val file = runCatching {
                com.panko.data.RecipePdfExporter.export(
                    context, r, container.recipes.imageFile(r), 1.0,
                    container.preferences.defaultUnits.value, accentArgb, format = format,
                )
            }.getOrNull()
            if (file == null) snackbar?.showSnackbar(AppLocale.str(R.string.detail_pdf_error))
            else com.panko.data.RecipePdfExporter.share(context, file, r.title)
        }
    }

    fun duplicate(r: RecipeEntity, openAfter: Boolean = false) {
        scope.launch {
            val id = container.recipes.duplicate(r.id) ?: return@launch
            if (openAfter) onOpen(id) else snackbar?.showSnackbar(AppLocale.str(R.string.actions_recipe_duplicated))
        }
    }

    /** Opens the ingredient picker for the recipe, scaled by [factor]. */
    fun addToShopping(r: RecipeEntity, factor: Double = 1.0) { shoppingFor = listOf(ShoppingPick(r, factor)) }

    /** Adds every ingredient of [r] right away (no picker). */
    fun addToShoppingNow(r: RecipeEntity, factor: Double = 1.0) {
        scope.launch {
            val n = container.shopping.addRecipeScaled(r, factor)
            snackbar?.showSnackbar(AppLocale.plural(R.plurals.actions_ingredients_added, n, n))
        }
    }
}

@Composable
fun rememberRecipeActions(
    snackbar: SnackbarHostState?,
    onEdit: (String) -> Unit,
    onOpen: (String) -> Unit,
    onCook: ((String) -> Unit)? = null,
    onHistory: ((String) -> Unit)? = null,
): RecipeActionsState {
    val container = rememberAppContainer()
    val scope = rememberCoroutineScope()
    return remember(container, scope, snackbar) { RecipeActionsState(container, scope, snackbar, onEdit, onOpen, onCook, onHistory) }
}

/** Dialogs and sheets of [RecipeActionsState]. Place once per screen. */
@Composable
fun RecipeActionsHost(state: RecipeActionsState) {
    val container = state.container
    val scope = state.scope
    val collections by remember { container.recipes.observeCollections() }.collectAsStateWithLifecycle(initialValue = emptyList())
    val tags by remember { container.recipes.observeTags() }.collectAsStateWithLifecycle(initialValue = emptyList())
    SideEffect { state.tags = tags }
    state.shoppingFor?.let { picks ->
        AddToShoppingSheet(
            picks = picks,
            units = container.preferences.defaultUnits.value,
            onDismiss = { state.shoppingFor = null },
            onAdd = { chosen ->
                state.shoppingFor = null
                scope.launch {
                    val n = container.shopping.addPicked(chosen)
                    state.snackbar?.showSnackbar(AppLocale.plural(R.plurals.actions_ingredients_added, n, n))
                }
            },
        )
    }
    state.planForMany?.let { list ->
        AddToPlanDialog(
            defaultServings = 1,
            showServings = false,
            subtitle = pluralStringResource(R.plurals.actions_recipes_selected, list.size, list.size),
            onDismiss = { state.planForMany = null },
            onConfirm = { day, meal, _ ->
                state.planForMany = null
                scope.launch {
                    for (r in list) container.plan.add(day.toString(), meal, r.id, r.title, r.servings.coerceAtLeast(1))
                    state.snackbar?.showSnackbar(AppLocale.plural(R.plurals.bulk_added_to_plan, list.size, list.size, formatDayLong(day)))
                }
            },
        )
    }
    // ".panko" export: the system "save as" picker, then the archive (one recipe or several, with their photos).
    val context = LocalContext.current
    val exportLauncher = androidx.activity.compose.rememberLauncherForActivityResult(
        androidx.activity.result.contract.ActivityResultContracts.CreateDocument("application/octet-stream"),
    ) { uri ->
        val list = state.pankoExport
        state.pankoExport = null
        if (uri == null || list == null) return@rememberLauncherForActivityResult
        scope.launch {
            val result = runCatching {
                kotlinx.coroutines.withContext(kotlinx.coroutines.Dispatchers.IO) {
                    context.contentResolver.openOutputStream(uri)?.use { out ->
                        if (list.size == 1) { container.backup.exportRecipe(list.first().id, out); null }
                        else container.backup.export(out, only = list.map { it.id }.toSet())
                    } ?: error(AppLocale.str(R.string.settings_file_open_error))
                }
            }
            state.snackbar?.showSnackbar(
                result.fold(
                    { stats ->
                        if (stats == null) AppLocale.str(R.string.export_recipe_done)
                        else AppLocale.plural(R.plurals.bulk_exported, stats.recipes, stats.recipes)
                    },
                    { AppLocale.str(R.string.import_failed_reason, it.message ?: it.javaClass.simpleName) },
                ),
            )
        }
    }
    val pending = state.pankoExport
    androidx.compose.runtime.LaunchedEffect(pending) {
        if (pending == null) return@LaunchedEffect
        val name = if (pending.size == 1) com.panko.data.RecipePdfExporter.fileName(pending.first().title).removeSuffix(".pdf") + ".panko"
        else AppLocale.str(R.string.bulk_export_file, pending.size, java.time.LocalDate.now().toString())
        runCatching { exportLauncher.launch(name) }.onFailure { state.pankoExport = null }
    }
    state.planFor?.let { r ->
        AddToPlanDialog(
            defaultServings = r.servings,
            onDismiss = { state.planFor = null },
            onConfirm = { day, meal, servings ->
                state.planFor = null
                scope.launch {
                    container.plan.add(day.toString(), meal, r.id, r.title, servings)
                    state.snackbar?.showSnackbar(AppLocale.str(R.string.actions_added_to_plan, formatDayLong(day)))
                }
            },
        )
    }
    state.foldersFor?.let { list ->
        val single = list.singleOrNull()
        FoldersTagsSheet(
            title = stringResource(R.string.actions_folders_tags),
            subtitle = if (single != null) single.title else stringResource(R.string.organize_bulk_hint, list.size),
            collections = collections,
            tags = tags,
            // Several recipes: in all of them → checked; in some → half-checked.
            initialFolders = list.map { it.collectionIds.toSet() }.reduce { a, b -> a intersect b },
            initialTags = list.map { it.tagIds.toSet() }.reduce { a, b -> a intersect b },
            mixedFolders = list.flatMap { it.collectionIds }.toSet() - list.map { it.collectionIds.toSet() }.reduce { a, b -> a intersect b },
            mixedTags = list.flatMap { it.tagIds }.toSet() - list.map { it.tagIds.toSet() }.reduce { a, b -> a intersect b },
            onDismiss = { state.foldersFor = null },
            onCreateFolder = { container.recipes.createCollection(it) },
            onCreateTag = { name, color -> container.recipes.createTag(name, color) },
            onSave = { folders, tagIds, keepFolders, keepTags ->
                state.foldersFor = null
                scope.launch {
                    if (state.foldersAdditive) {
                        container.recipes.organize(list.map { it.id }, folders, tagIds, keepFolders, keepTags)
                        state.snackbar?.showSnackbar(AppLocale.str(R.string.actions_recipes_updated))
                    } else if (single != null) {
                        container.recipes.setFoldersAndTags(single.id, folders, tagIds)
                    }
                }
            },
        )
    }
    state.transferFor?.let { request ->
        TransferDialog(
            request = request,
            onDismiss = { state.transferFor = null },
            onDone = { message ->
                state.transferFor = null
                state.afterTransfer?.invoke()
                scope.launch { state.snackbar?.showSnackbar(message) }
            },
            onError = { message ->
                state.transferFor = null
                scope.launch { state.snackbar?.showSnackbar(message) }
            },
        )
    }
    state.deleteFor?.let { list ->
        val single = list.singleOrNull()
        ConfirmDeleteDialog(
            title = if (single != null) stringResource(R.string.actions_delete_recipe_title) else pluralStringResource(R.plurals.actions_delete_recipes_title, list.size, list.size),
            message = if (single != null) stringResource(R.string.actions_delete_recipe_message, single.title)
            else stringResource(R.string.actions_delete_recipes_message),
            onDismiss = { state.deleteFor = null },
            onConfirm = {
                state.deleteFor = null
                val after = state.afterDelete
                scope.launch {
                    container.recipes.deleteAll(list.map { it.id })
                    after?.invoke()
                }
            },
        )
    }
}

/**
 * Context menu of a recipe card: quick actions (Cook · To plan · To shopping), then Edit · Folders & tags ·
 * Duplicate · Move to… · Copy to… (only with another space to go to) · Share, and Delete.
 */
@Composable
fun RecipeContextMenu(expanded: Boolean, r: RecipeEntity, actions: RecipeActionsState, onDismiss: () -> Unit) {
    val context = LocalContext.current
    val cookLabel = stringResource(R.string.detail_cook)
    val addToPlanLabel = stringResource(R.string.actions_to_plan)
    val toShoppingLabel = stringResource(R.string.actions_to_shopping)
    val editLabel = stringResource(R.string.common_edit)
    val foldersTagsLabel = stringResource(R.string.actions_folders_tags)
    val duplicateLabel = stringResource(R.string.actions_duplicate)
    val shareLabel = stringResource(R.string.common_share)
    val shareTextLabel = stringResource(R.string.detail_share_text)
    val shareLinkLabel = stringResource(R.string.detail_share_link)
    val exportPdfLabel = stringResource(R.string.detail_export_pdf)
    val exportPankoLabel = stringResource(R.string.export_recipe_panko)
    val url = r.sourceUrl?.takeIf { it.isNotBlank() }
    val accentArgb = androidx.compose.material3.MaterialTheme.colorScheme.primaryContainer.toArgb()
    val ingredientFormat = com.panko.ui.detail.LocalIngredientFormat.current
    val deleteLabel = stringResource(R.string.actions_delete_recipe)
    val historyLabel = stringResource(R.string.revisions_title)
    val showHistory = actions.onHistory != null && com.panko.ui.revisions.rememberHistoryAvailable(r)
    val canTransfer = rememberTransferTargets(listOf(r)).isNotEmpty()
    val moveToLabel = stringResource(R.string.actions_move_to)
    val copyToLabel = stringResource(R.string.actions_copy_to)
    val hasIngredients = r.ingredientsText.isNotBlank()
    PankoMenu(expanded, onDismiss) {
        group {
            if (actions.canCook) {
                item(cookLabel, Icons.Outlined.PlayArrow, enabled = hasIngredients || r.stepsText.isNotBlank()) { onDismiss(); actions.cook(r) }
            }
            item(addToPlanLabel, Icons.Outlined.CalendarMonth) { onDismiss(); actions.addToPlan(r) }
            item(toShoppingLabel, Icons.Outlined.AddShoppingCart, enabled = hasIngredients) { onDismiss(); actions.addToShopping(r) }
        }
        group {
            item(editLabel, Icons.Outlined.Edit) { onDismiss(); actions.edit(r) }
            if (showHistory) item(historyLabel, Icons.Outlined.History) { onDismiss(); actions.history(r) }
            item(foldersTagsLabel, Icons.Outlined.Sell) { onDismiss(); actions.editFoldersTags(r) }
            item(duplicateLabel, Icons.Outlined.ContentCopy) { onDismiss(); actions.duplicate(r) }
            if (canTransfer) {
                item(moveToLabel, Icons.AutoMirrored.Outlined.DriveFileMove) { onDismiss(); actions.transfer(com.panko.sync.TransferMode.MOVE, listOf(r)) }
                item(copyToLabel, Icons.Outlined.FileCopy) { onDismiss(); actions.transfer(com.panko.sync.TransferMode.COPY, listOf(r)) }
            }
            // the same choices as the share button on the recipe's page
            submenu(shareLabel, Icons.Outlined.Share) {
                group {
                    item(shareTextLabel, Icons.Outlined.Share) { onDismiss(); actions.share(context, r) }
                    item("Markdown", Icons.AutoMirrored.Outlined.Notes) { onDismiss(); actions.shareMarkdown(context, r) }
                    if (url != null) item(shareLinkLabel, Icons.Outlined.Link) { onDismiss(); RecipeShare.send(context, r, url) }
                }
                group {
                    item(exportPdfLabel, Icons.Outlined.PictureAsPdf) { onDismiss(); actions.exportPdf(context, r, accentArgb, ingredientFormat) }
                    item(exportPankoLabel, Icons.Outlined.FileDownload) { onDismiss(); actions.exportPanko(listOf(r)) }
                }
            }
        }
        group { destructiveItem(deleteLabel, Icons.Outlined.Delete) { onDismiss(); actions.delete(listOf(r)) } }
    }
}

// ---------- Compartir ----------

object RecipeShare {
    fun plainText(recipe: RecipeEntity, tags: List<TagEntity> = emptyList()): String = buildString {
        appendLine(recipe.title)
        recipe.sourceUrl?.takeIf { it.isNotBlank() }?.let { appendLine(it) }
        if (recipe.summary.isNotBlank()) {
            appendLine()
            appendLine(recipe.summary)
        }
        val meta = listOfNotNull(
            recipe.servings.takeIf { it > 0 }?.let { AppLocale.str(R.string.actions_share_meta, AppLocale.str(R.string.term_servings), it.toString()) },
            recipe.prepMinutes.takeIf { it > 0 }?.let { AppLocale.str(R.string.actions_share_meta, AppLocale.str(R.string.actions_share_prep), com.panko.core.TextUtils.formatMinutes(it)) },
            recipe.cookMinutes.takeIf { it > 0 }?.let { AppLocale.str(R.string.actions_share_meta, AppLocale.str(R.string.actions_share_cook), com.panko.core.TextUtils.formatMinutes(it)) },
        )
        if (meta.isNotEmpty()) {
            appendLine()
            appendLine(meta.joinToString(" · "))
        }
        val ingredients = RecipeText.lines(recipe.ingredientsText)
        if (ingredients.isNotEmpty()) {
            appendLine()
            appendLine(AppLocale.str(R.string.term_ingredients))
            ingredients.forEach { line ->
                if (RecipeText.isSection(line)) appendLine(RecipeText.sectionName(line) + ":") else appendLine("• $line")
            }
        }
        val steps = RecipeText.stepLines(recipe.stepsText)
        if (steps.isNotEmpty()) {
            appendLine()
            appendLine(AppLocale.str(R.string.term_steps))
            steps.forEach { s ->
                when (s) {
                    is RecipeText.StepLine.Section -> appendLine(s.name + ":")
                    is RecipeText.StepLine.Numbered -> appendLine("${s.step.number}. ${s.step.text}")
                }
            }
        }
        if (recipe.notes.isNotBlank()) {
            appendLine()
            appendLine(AppLocale.str(R.string.term_notes))
            appendLine(recipe.notes)
        }
        if (recipe.nutrition.isNotBlank()) {
            appendLine()
            appendLine(AppLocale.str(R.string.actions_share_nutrition))
            appendLine(recipe.nutrition)
        }
        if (tags.isNotEmpty()) {
            appendLine()
            appendLine(tags.joinToString(" ") { "#" + it.name.replace(" ", "") })
        }
    }.trimEnd()

    fun markdown(recipe: RecipeEntity, tags: List<TagEntity> = emptyList()): String = buildString {
        appendLine("# ${recipe.title}")
        recipe.sourceUrl?.takeIf { it.isNotBlank() }?.let {
            appendLine()
            appendLine(AppLocale.str(R.string.actions_share_meta, AppLocale.str(R.string.actions_share_source), "[${recipe.sourceName ?: it}]($it)"))
        }
        if (recipe.summary.isNotBlank()) {
            appendLine()
            appendLine("_${recipe.summary}_")
        }
        val meta = listOfNotNull(
            recipe.servings.takeIf { it > 0 }?.let { "**${AppLocale.str(R.string.term_servings)}:** $it" },
            recipe.prepMinutes.takeIf { it > 0 }?.let { "**${AppLocale.str(R.string.actions_share_prep)}:** ${com.panko.core.TextUtils.formatMinutes(it)}" },
            recipe.cookMinutes.takeIf { it > 0 }?.let { "**${AppLocale.str(R.string.actions_share_cook)}:** ${com.panko.core.TextUtils.formatMinutes(it)}" },
        )
        if (meta.isNotEmpty()) {
            appendLine()
            appendLine(meta.joinToString(" · "))
        }
        val ingredients = RecipeText.lines(recipe.ingredientsText)
        if (ingredients.isNotEmpty()) {
            appendLine()
            appendLine("## " + AppLocale.str(R.string.term_ingredients))
            appendLine()
            ingredients.forEach { line ->
                if (RecipeText.isSection(line)) {
                    appendLine()
                    appendLine("### ${RecipeText.sectionName(line)}")
                    appendLine()
                } else {
                    appendLine("- $line")
                }
            }
        }
        val steps = RecipeText.stepLines(recipe.stepsText)
        if (steps.isNotEmpty()) {
            appendLine()
            appendLine("## " + AppLocale.str(R.string.term_steps))
            appendLine()
            steps.forEach { s ->
                when (s) {
                    is RecipeText.StepLine.Section -> {
                        appendLine()
                        appendLine("### ${s.name}")
                        appendLine()
                    }
                    is RecipeText.StepLine.Numbered -> appendLine("${s.step.number}. ${s.step.text}")
                }
            }
        }
        if (recipe.notes.isNotBlank()) {
            appendLine()
            appendLine("## " + AppLocale.str(R.string.term_notes))
            appendLine()
            appendLine(recipe.notes)
        }
        if (recipe.nutrition.isNotBlank()) {
            appendLine()
            appendLine("## " + AppLocale.str(R.string.actions_share_nutrition))
            appendLine()
            RecipeText.lines(recipe.nutrition).forEach { appendLine("- $it") }
        }
        if (tags.isNotEmpty()) {
            appendLine()
            appendLine(tags.joinToString(" ") { "`${it.name}`" })
        }
    }.trimEnd()

    fun send(context: Context, recipe: RecipeEntity, text: String) {
        val send = Intent(Intent.ACTION_SEND).apply {
            type = "text/plain"
            putExtra(Intent.EXTRA_SUBJECT, recipe.title)
            putExtra(Intent.EXTRA_TEXT, text)
        }
        context.startActivity(Intent.createChooser(send, AppLocale.str(R.string.discover_share_recipe)))
    }
}
