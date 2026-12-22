package com.panko.ui.shopping

import com.panko.data.db.recipeRefs
import com.panko.sync.ShoppingRecipeRef
import com.panko.sync.ShoppingRecipes
import android.content.ClipData
import android.content.ClipboardManager
import android.content.Context
import android.content.Intent
import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.foundation.ExperimentalFoundationApi
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.combinedClickable
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Add
import androidx.compose.material.icons.filled.KeyboardArrowDown
import androidx.compose.material.icons.filled.MoreVert
import androidx.compose.material.icons.outlined.ContentCopy
import androidx.compose.material.icons.outlined.Delete
import androidx.compose.material.icons.outlined.DeleteSweep
import androidx.compose.material.icons.outlined.Edit
import androidx.compose.material.icons.outlined.Done
import androidx.compose.material.icons.outlined.RemoveDone
import androidx.compose.material.icons.outlined.Share
import androidx.compose.material.icons.outlined.ShoppingCart
import androidx.compose.material.icons.outlined.Storefront
import androidx.compose.material.icons.outlined.CheckBoxOutlineBlank
import androidx.compose.material.icons.automirrored.outlined.MenuBook
import androidx.compose.material3.Checkbox
import androidx.compose.material3.ExperimentalMaterial3ExpressiveApi
import androidx.compose.material3.FloatingToolbarDefaults
import androidx.compose.material3.VerticalFloatingToolbar
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.LargeTopAppBar
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Scaffold
import androidx.compose.material3.SnackbarDuration
import androidx.compose.material3.SnackbarHost
import androidx.compose.material3.SnackbarHostState
import androidx.compose.material3.SnackbarResult
import androidx.compose.material3.Surface
import androidx.compose.material3.SwipeToDismissBox
import androidx.compose.material3.SwipeToDismissBoxValue
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.TextField
import androidx.compose.material3.TextFieldDefaults
import androidx.compose.material3.TopAppBarDefaults
import androidx.compose.material3.rememberSwipeToDismissBoxState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.rotate
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.input.nestedscroll.nestedScroll
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalResources
import androidx.compose.ui.text.TextRange
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.KeyboardCapitalization
import androidx.compose.ui.text.input.TextFieldValue
import androidx.compose.ui.text.style.TextDecoration
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import com.panko.core.ShoppingCategorizer
import com.panko.data.ShoppingRepository
import com.panko.data.db.ShoppingItemEntity
import com.panko.ui.components.EmptyState
import com.panko.ui.components.PankoMenu
import com.panko.ui.components.rememberAppContainer
import kotlinx.coroutines.launch
import androidx.compose.ui.res.pluralStringResource
import androidx.compose.ui.res.stringResource
import com.panko.app.R

/**
 * Shopping list: grouped by aisle, inline-editable rows with the quantity in bold,
 * collapsible "Bought" section (or hidden per settings), swipe to delete and long press to change aisle.
 */
@OptIn(ExperimentalMaterial3Api::class, ExperimentalMaterial3ExpressiveApi::class)
@Composable
fun ShoppingScreen(focusAdd: Boolean = false, onFocusConsumed: () -> Unit = {}) {
    val container = rememberAppContainer()
    val context = LocalContext.current
    val contextRes = LocalResources.current
    val scope = rememberCoroutineScope()
    val snackbar = com.panko.ui.components.LocalAppSnackbar.current
    val prefs = container.preferences
    val allItems by remember { container.shopping.observeItems() }.collectAsStateWithLifecycle(initialValue = null)
    val hideMode by prefs.hideChecked.flow.collectAsStateWithLifecycle()
    // "Hide checked" instantly or after ~3 s: either way bought items end up off the list.
    val autoHide = hideMode != com.panko.data.HideChecked.NEVER
    val decimals by prefs.quantityDecimals.flow.collectAsStateWithLifecycle()
    // After ~3 s: just-checked items that stay visible (struck through) in their aisle until the delay expires.
    // id → turn, so an old timer doesn't hide an item that was unchecked and checked again.
    var lingering by remember { mutableStateOf(mapOf<String, Int>()) }
    var lingerTurn by remember { mutableStateOf(0) }
    val collapsed by prefs.checkedCollapsed.flow.collectAsStateWithLifecycle()
    var newItem by rememberSaveable { mutableStateOf("") }
    var menuOpen by remember { mutableStateOf(false) }
    var confirmClearAll by remember { mutableStateOf(false) }
    var editingId by remember { mutableStateOf<String?>(null) }
    val scrollBehavior = TopAppBarDefaults.exitUntilCollapsedScrollBehavior()
    val addFocus = remember { FocusRequester() }
    // "Add to shopping" shortcut: opens with the add field focused.
    LaunchedEffect(focusAdd) {
        if (focusAdd) {
            kotlinx.coroutines.delay(350)
            runCatching { addFocus.requestFocus() }
            onFocusConsumed()
        }
    }

    val items = allItems.orEmpty()
    // Grouped by aisle once per Room emission (not on every recomposition/keystroke in the add field).
    val pending = remember(items, lingering) { items.filter { !it.isChecked || it.id in lingering } }
    val checked = remember(items, lingering) { items.filter { it.isChecked && it.id !in lingering }.sortedByDescending { it.updatedAt } }
    val byRecipe by prefs.shoppingByRecipe.flow.collectAsStateWithLifecycle()
    val manualLabel = stringResource(R.string.shopping_added_manually)
    // (key, title, items): by aisle (categoriser order) or by recipe (first added first, manual items last).
    val groups = remember(pending, byRecipe, manualLabel) {
        if (byRecipe) {
            // An item for several recipes is listed under each of them.
            val sorted = pending.sortedBy { it.createdAt }
            val refs = mutableListOf<ShoppingRecipeRef>()
            for (item in sorted) for (r in item.recipeRefs) if (refs.none { ShoppingRecipes.same(it, r) }) refs += r
            val recipeGroups = refs.map { ref ->
                Triple("recipe-" + (ref.id ?: ref.title), ref.title, sorted.filter { item -> item.recipeRefs.any { ShoppingRecipes.same(it, ref) } })
            }
            val manual = sorted.filter { it.recipeRefs.isEmpty() }
            if (manual.isEmpty()) recipeGroups else recipeGroups + Triple("recipe-", manualLabel, manual)
        } else {
            pending.groupBy { it.category }.toList()
                .sortedBy { ShoppingCategorizer.order(it.first) }
                .map { (cat, list) -> Triple(cat, ShoppingCategorizer.label(cat), list.sortedBy { it.createdAt }) }
        }
    }
    val listState = androidx.compose.foundation.lazy.rememberLazyListState()

    fun submit() {
        val text = newItem.trim()
        if (text.isEmpty()) return
        newItem = ""
        scope.launch { container.shopping.addManual(text) }
    }

    fun undoable(message: String, removed: List<ShoppingItemEntity>) {
        scope.launch {
            val r = snackbar.showSnackbar(message, actionLabel = contextRes.getString(R.string.common_undo), duration = SnackbarDuration.Short)
            if (r == SnackbarResult.ActionPerformed) container.shopping.restore(removed)
        }
    }

    fun toggle(item: ShoppingItemEntity) {
        scope.launch { container.shopping.setChecked(item, !item.isChecked) }
        if (hideMode == com.panko.data.HideChecked.DELAYED) {
            if (item.isChecked) {
                // Unchecking within the delay cancels the hiding.
                lingering = lingering - item.id
            } else {
                val turn = ++lingerTurn
                lingering = lingering + (item.id to turn)
                scope.launch {
                    kotlinx.coroutines.delay(3_000)
                    if (lingering[item.id] == turn) lingering = lingering - item.id
                }
            }
            return
        }
        if (!item.isChecked && autoHide) {
            scope.launch {
                snackbar.currentSnackbarData?.dismiss()
                val r = snackbar.showSnackbar(contextRes.getString(R.string.shopping_bought_item, item.name), actionLabel = contextRes.getString(R.string.common_undo), duration = SnackbarDuration.Short)
                if (r == SnackbarResult.ActionPerformed) container.shopping.setChecked(item.copy(isChecked = true), false)
            }
        }
    }

    fun copyList() {
        if (pending.isEmpty()) {
            scope.launch { snackbar.showSnackbar(contextRes.getString(R.string.shopping_nothing_to_copy)) }
        } else {
            (context.getSystemService(Context.CLIPBOARD_SERVICE) as? ClipboardManager)
                ?.setPrimaryClip(ClipData.newPlainText(contextRes.getString(R.string.term_shopping_list), ShoppingRepository.copyText(items, decimals)))
            scope.launch { snackbar.showSnackbar(contextRes.getString(R.string.shopping_copied)) }
        }
    }

    fun shareList() {
        if (pending.isEmpty()) {
            scope.launch { snackbar.showSnackbar(contextRes.getString(R.string.shopping_nothing_to_share)) }
        } else {
            val send = Intent(Intent.ACTION_SEND).apply {
                type = "text/plain"
                putExtra(Intent.EXTRA_SUBJECT, contextRes.getString(R.string.term_shopping_list))
                putExtra(Intent.EXTRA_TEXT, ShoppingRepository.copyText(items, decimals))
            }
            context.startActivity(Intent.createChooser(send, contextRes.getString(R.string.shopping_share_list)))
        }
    }

    fun clearChecked() {
        scope.launch {
            val removed = container.shopping.clearChecked()
            if (removed.isEmpty()) snackbar.showSnackbar(contextRes.getString(R.string.shopping_no_checked))
            else undoable(contextRes.getQuantityString(R.plurals.shopping_items_deleted, removed.size, removed.size), removed)
        }
    }

    fun uncheckAll() {
        scope.launch {
            lingering = emptyMap()
            val unchecked = container.shopping.uncheckAll()
            if (unchecked.isEmpty()) {
                snackbar.showSnackbar(contextRes.getString(R.string.shopping_no_checked))
            } else {
                val r = snackbar.showSnackbar(
                    contextRes.getQuantityString(R.plurals.shopping_unchecked_count, unchecked.size, unchecked.size),
                    actionLabel = contextRes.getString(R.string.common_undo), duration = SnackbarDuration.Short,
                )
                if (r == SnackbarResult.ActionPerformed) container.shopping.recheck(unchecked)
            }
        }
    }

    fun delete(item: ShoppingItemEntity) {
        scope.launch { container.shopping.delete(item) }
        undoable(contextRes.getString(R.string.shopping_deleted_item, item.name), listOf(item))
    }

    /** Ends an item's inline edit: an emptied line deletes it, a changed one is read again (quantity, unit, name). */
    fun editDone(item: ShoppingItemEntity, text: String) {
        editingId = null
        if (text.isBlank()) delete(item)
        else if (text.trim() != ShoppingRepository.displayText(item)) scope.launch { container.shopping.updateText(item, text.trim()) }
    }

    Scaffold(
        modifier = Modifier.nestedScroll(scrollBehavior.nestedScrollConnection),
        contentWindowInsets = WindowInsets(0, 0, 0, 0),
        snackbarHost = { SnackbarHost(snackbar) },
        floatingActionButton = {
            // M3 Expressive: vertical floating toolbar with the list actions + main FAB (add item).
            VerticalFloatingToolbar(
                expanded = !listState.lastScrolledForward,
                floatingActionButton = {
                    // FAB in primary (key action) next to the neutral toolbar.
                    FloatingToolbarDefaults.VibrantFloatingActionButton(
                        containerColor = MaterialTheme.colorScheme.primaryContainer,
                        contentColor = MaterialTheme.colorScheme.onPrimaryContainer,
                        onClick = {
                            scope.launch {
                                listState.animateScrollToItem(0)
                                runCatching { addFocus.requestFocus() }
                            }
                        },
                    ) { Icon(Icons.Filled.Add, stringResource(R.string.shopping_add_item)) }
                },
                colors = FloatingToolbarDefaults.standardFloatingToolbarColors(),
                modifier = Modifier.imePadding(),
            ) {
                IconButton(onClick = { shareList() }) { Icon(Icons.Outlined.Share, stringResource(R.string.shopping_share_list)) }
                IconButton(onClick = { copyList() }) { Icon(Icons.Outlined.ContentCopy, stringResource(R.string.shopping_copy_list)) }
                IconButton(onClick = { clearChecked() }) { Icon(Icons.Outlined.RemoveDone, stringResource(R.string.shopping_clear_checked)) }
            }
        },
        topBar = {
            LargeTopAppBar(
                title = { Text(stringResource(R.string.term_shopping)) },
                actions = {
                    Box {
                        IconButton(onClick = { menuOpen = true }) { Icon(Icons.Filled.MoreVert, contentDescription = stringResource(R.string.shopping_list_options)) }
                        PankoMenu(menuOpen, { menuOpen = false }) {
                            group {
                                item(contextRes.getString(R.string.shopping_copy_list), Icons.Outlined.ContentCopy) { menuOpen = false; copyList() }
                                item(contextRes.getString(R.string.shopping_share_list), Icons.Outlined.Share) { menuOpen = false; shareList() }
                            }
                            group(contextRes.getString(R.string.shopping_group_by)) {
                                selectableItem(contextRes.getString(R.string.shopping_group_aisle), selected = !byRecipe, icon = Icons.Outlined.Storefront) {
                                    menuOpen = false; prefs.shoppingByRecipe.set(false)
                                }
                                selectableItem(contextRes.getString(R.string.shopping_group_recipe), selected = byRecipe, icon = Icons.AutoMirrored.Outlined.MenuBook) {
                                    menuOpen = false; prefs.shoppingByRecipe.set(true)
                                }
                            }
                            group {
                                item(contextRes.getString(R.string.shopping_uncheck_all), Icons.Outlined.CheckBoxOutlineBlank, enabled = items.any { it.isChecked }) { menuOpen = false; uncheckAll() }
                            }
                            group {
                                destructiveItem(contextRes.getString(R.string.shopping_clear_checked), Icons.Outlined.RemoveDone) { menuOpen = false; clearChecked() }
                                destructiveItem(contextRes.getString(R.string.shopping_clear_list), Icons.Outlined.DeleteSweep) { menuOpen = false; confirmClearAll = true }
                            }
                        }
                    }
                },
                scrollBehavior = scrollBehavior,
            )
        },
    ) { padding ->
        Box(Modifier.fillMaxSize().padding(padding).imePadding(), contentAlignment = Alignment.TopCenter) {
            LazyColumn(
                state = listState,
                modifier = Modifier.widthIn(max = 720.dp).fillMaxSize(),
                contentPadding = PaddingValues(start = 16.dp, end = 16.dp, bottom = 96.dp),
            ) {
                item(key = "add") {
                    TextField(
                        value = newItem,
                        onValueChange = { newItem = it },
                        modifier = Modifier.fillMaxWidth().focusRequester(addFocus),
                        placeholder = { Text(stringResource(R.string.shopping_add_placeholder)) },
                        leadingIcon = { Icon(Icons.Filled.Add, null) },
                        singleLine = true,
                        shape = MaterialTheme.shapes.extraLarge,
                        keyboardOptions = KeyboardOptions(capitalization = KeyboardCapitalization.Sentences, imeAction = ImeAction.Next),
                        // "Next" adds and keeps focus to type several in a row.
                        keyboardActions = KeyboardActions(onNext = { submit() }, onDone = { submit() }),
                        colors = TextFieldDefaults.colors(
                            focusedContainerColor = MaterialTheme.colorScheme.surfaceContainerHigh,
                            unfocusedContainerColor = MaterialTheme.colorScheme.surfaceContainerHigh,
                            focusedIndicatorColor = Color.Transparent,
                            unfocusedIndicatorColor = Color.Transparent,
                            focusedLeadingIconColor = MaterialTheme.colorScheme.primary,
                        ),
                    )
                }
                if (allItems != null && pending.isEmpty() && (checked.isEmpty() || autoHide)) {
                    item(key = "empty") {
                        EmptyState(
                            icon = Icons.Outlined.ShoppingCart,
                            title = stringResource(if (checked.isEmpty()) R.string.shopping_empty_title else R.string.shopping_all_bought),
                            message = stringResource(if (checked.isEmpty()) R.string.shopping_empty_message else R.string.shopping_all_bought_message),
                        )
                    }
                }
                groups.forEach { (category, groupTitle, list) ->
                    item(key = "header-$category") {
                        Row(verticalAlignment = Alignment.CenterVertically, modifier = Modifier.padding(start = 8.dp, top = 24.dp, bottom = 8.dp)) {
                            Text(
                                groupTitle,
                                style = MaterialTheme.typography.titleSmall,
                                color = MaterialTheme.colorScheme.primary,
                            )
                            Spacer(Modifier.width(8.dp))
                            Text("${list.size}", style = MaterialTheme.typography.labelLarge, color = MaterialTheme.colorScheme.onSurfaceVariant)
                        }
                    }
                    // One row = one lazy item (previously the whole aisle was a single item with all its rows):
                    // M3 segmented list, tonal cards 2 dp apart instead of divider lines.
                    list.forEachIndexed { i, item ->
                        // By recipe, an item for several recipes is in several groups: the key includes the group.
                        item(key = if (byRecipe) "$category/${item.id}" else item.id, contentType = "shopping-row") {
                            SegmentedRow(index = i, count = list.size, modifier = Modifier.animateItem()) {
                                SwipeRow(onDelete = { delete(item) }) {
                                    ShoppingRow(
                                        item = item,
                                        editing = editingId == item.id,
                                        onEdit = { editingId = item.id },
                                        onEditDone = { text -> editDone(item, text) },
                                        onToggle = { toggle(item) },
                                        onSetAisle = { scope.launch { container.shopping.setCategory(item, it) } },
                                        onDelete = { delete(item) },
                                        decimals = decimals,
                                        showRecipe = !byRecipe,
                                    )
                                }
                            }
                        }
                    }
                }
                if (checked.isNotEmpty() && !autoHide) {
                    item(key = "checked-header") {
                        val rotation by animateFloatAsState(if (collapsed) -90f else 0f, label = "chevron")
                        Row(
                            Modifier.fillMaxWidth().padding(top = 20.dp).clip(MaterialTheme.shapes.medium).clickable { prefs.checkedCollapsed.set(!collapsed) }
                                .padding(start = 8.dp, top = 4.dp, bottom = 4.dp),
                            verticalAlignment = Alignment.CenterVertically,
                        ) {
                            Text(
                                stringResource(R.string.shopping_bought),
                                style = MaterialTheme.typography.titleSmall,
                                color = MaterialTheme.colorScheme.onSurfaceVariant,
                            )
                            Spacer(Modifier.width(8.dp))
                            Text("${checked.size}", style = MaterialTheme.typography.labelLarge, color = MaterialTheme.colorScheme.onSurfaceVariant)
                            Spacer(Modifier.weight(1f))
                            TextButton(onClick = {
                                scope.launch {
                                    val removed = container.shopping.clearChecked()
                                    undoable(contextRes.getQuantityString(R.plurals.shopping_items_deleted, removed.size, removed.size), removed)
                                }
                            }) { Text(stringResource(R.string.shopping_clear)) }
                            Icon(
                                Icons.Filled.KeyboardArrowDown,
                                stringResource(if (collapsed) R.string.shopping_show_bought else R.string.shopping_hide_bought),
                                Modifier.padding(end = 8.dp).rotate(rotation),
                                tint = MaterialTheme.colorScheme.onSurfaceVariant,
                            )
                        }
                    }
                    if (!collapsed) {
                        checked.forEachIndexed { i, item ->
                            item(key = item.id, contentType = "shopping-row") {
                                SegmentedRow(index = i, count = checked.size, modifier = Modifier.animateItem()) {
                                    SwipeRow(onDelete = { delete(item) }) {
                                        ShoppingRow(
                                            item = item,
                                            // Tapping a bought row edits it too; only its checkbox puts it back on the list.
                                            editing = editingId == item.id,
                                            onEdit = { editingId = item.id },
                                            onEditDone = { text -> editDone(item, text) },
                                            onToggle = { toggle(item) },
                                            onSetAisle = { scope.launch { container.shopping.setCategory(item, it) } },
                                            onDelete = { delete(item) },
                                            decimals = decimals,
                                        )
                                    }
                                }
                            }
                        }
                    }
                }
                if (checked.isNotEmpty() && autoHide) {
                    item(key = "hidden-checked") {
                        Row(Modifier.fillMaxWidth().padding(top = 16.dp, start = 4.dp), verticalAlignment = Alignment.CenterVertically) {
                            Text(
                                pluralStringResource(R.plurals.shopping_hidden_bought, checked.size, checked.size),
                                style = MaterialTheme.typography.bodyMedium,
                                color = MaterialTheme.colorScheme.onSurfaceVariant,
                                modifier = Modifier.weight(1f),
                            )
                            TextButton(onClick = {
                                scope.launch {
                                    val removed = container.shopping.clearChecked()
                                    undoable(contextRes.getQuantityString(R.plurals.shopping_items_deleted, removed.size, removed.size), removed)
                                }
                            }) { Text(stringResource(R.string.shopping_clear)) }
                        }
                    }
                }
            }
        }
    }

    if (confirmClearAll) {
        AlertDialog(
            onDismissRequest = { confirmClearAll = false },
            icon = { Icon(Icons.Outlined.DeleteSweep, null) },
            title = { Text(stringResource(R.string.shopping_clear_list_title)) },
            text = { Text(stringResource(R.string.shopping_clear_list_message)) },
            confirmButton = {
                TextButton(onClick = {
                    confirmClearAll = false
                    val removed = items.toList()
                    scope.launch { container.shopping.clearAll() }
                    undoable(contextRes.getString(R.string.shopping_list_cleared), removed)
                }) { Text(stringResource(R.string.shopping_clear_confirm), color = MaterialTheme.colorScheme.error) }
            },
            dismissButton = { TextButton(onClick = { confirmClearAll = false }) { Text(stringResource(R.string.common_cancel)) } },
        )
    }
}

/** Segment of an M3 grouped list: large corners at the ends, small ones between rows, 2 dp spacing. */
@Composable
private fun SegmentedRow(index: Int, count: Int, modifier: Modifier = Modifier, content: @Composable () -> Unit) {
    val big = 20.dp
    val small = 4.dp
    val shape = RoundedCornerShape(
        topStart = if (index == 0) big else small, topEnd = if (index == 0) big else small,
        bottomStart = if (index == count - 1) big else small, bottomEnd = if (index == count - 1) big else small,
    )
    Surface(
        color = MaterialTheme.colorScheme.surfaceContainerLow,
        shape = shape,
        modifier = modifier.fillMaxWidth().padding(bottom = if (index == count - 1) 0.dp else 2.dp),
    ) { content() }
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
private fun SwipeRow(onDelete: () -> Unit, content: @Composable () -> Unit) {
    val state = rememberSwipeToDismissBoxState()
    LaunchedEffect(state.currentValue) {
        if (state.currentValue == SwipeToDismissBoxValue.EndToStart) {
            onDelete()
            state.snapTo(SwipeToDismissBoxValue.Settled)
        }
    }
    SwipeToDismissBox(
        state = state,
        enableDismissFromStartToEnd = false,
        backgroundContent = {
            Box(
                Modifier.fillMaxSize().background(MaterialTheme.colorScheme.errorContainer).padding(end = 24.dp),
                contentAlignment = Alignment.CenterEnd,
            ) { Icon(Icons.Outlined.Delete, stringResource(R.string.common_delete), tint = MaterialTheme.colorScheme.onErrorContainer) }
        },
    ) {
        Box(Modifier.background(MaterialTheme.colorScheme.surfaceContainerLow)) { content() }
    }
}

/** (quantity, name): "200 g" + "harina"; with no separable quantity, (null, full text). */
private fun splitLine(item: ShoppingItemEntity, decimals: Boolean): Pair<String?, String> {
    val full = ShoppingRepository.displayText(item, decimals)
    val qty = full.removeSuffix(item.name).trim()
    return if (qty.isNotEmpty() && full.endsWith(item.name)) qty to item.name else null to full
}

@OptIn(ExperimentalFoundationApi::class)
@Composable
private fun ShoppingRow(
    item: ShoppingItemEntity,
    editing: Boolean,
    onEdit: () -> Unit,
    onEditDone: (String) -> Unit,
    onToggle: () -> Unit,
    onSetAisle: (String) -> Unit,
    onDelete: () -> Unit,
    decimals: Boolean = false,
    showRecipe: Boolean = true,
) {
    var menu by remember { mutableStateOf(false) }
    val context = LocalContext.current
    val contextRes = LocalResources.current
    val checkDescription = stringResource(if (item.isChecked) R.string.shopping_uncheck_item else R.string.shopping_check_item, item.name)
    Box {
        Row(
            verticalAlignment = Alignment.CenterVertically,
            modifier = Modifier.fillMaxWidth().heightIn(min = 56.dp).padding(start = 4.dp, end = 16.dp),
        ) {
            Checkbox(
                checked = item.isChecked,
                onCheckedChange = { onToggle() },
                modifier = Modifier.semantics { contentDescription = checkDescription },
            )
            if (editing) {
                val initial = ShoppingRepository.displayText(item)
                var value by remember { mutableStateOf(TextFieldValue(initial, TextRange(initial.length))) }
                val focus = remember { FocusRequester() }
                LaunchedEffect(Unit) { focus.requestFocus() }
                TextField(
                    value = value,
                    onValueChange = { value = it },
                    singleLine = true,
                    modifier = Modifier.weight(1f).focusRequester(focus),
                    keyboardOptions = KeyboardOptions(capitalization = KeyboardCapitalization.Sentences, imeAction = ImeAction.Done),
                    keyboardActions = KeyboardActions(onDone = { onEditDone(value.text) }),
                    colors = TextFieldDefaults.colors(
                        focusedContainerColor = Color.Transparent,
                        unfocusedContainerColor = Color.Transparent,
                    ),
                )
            } else {
                Column(
                    Modifier.weight(1f)
                        // The text edits the item (TalkBack: "Edit <item>"); checking it off is only the checkbox's.
                        .combinedClickable(
                            onClick = onEdit,
                            onClickLabel = stringResource(R.string.shopping_edit_item, item.name),
                            role = Role.Button,
                            onLongClick = { menu = true },
                            onLongClickLabel = stringResource(R.string.shopping_change_aisle),
                        )
                        .padding(vertical = 10.dp),
                ) {
                    val (qty, name) = splitLine(item, decimals)
                    // Listed under one of its recipes ([showRecipe] false): the names show only when there are several.
                    val recipe = item.recipeRefs.map { it.title }.takeIf { it.isNotEmpty() && (showRecipe || it.size > 1) }
                    Text(
                        name,
                        style = MaterialTheme.typography.bodyLarge,
                        textDecoration = if (item.isChecked) TextDecoration.LineThrough else null,
                        color = if (item.isChecked) MaterialTheme.colorScheme.onSurfaceVariant else MaterialTheme.colorScheme.onSurface,
                    )
                    if (qty != null || (recipe != null)) {
                        Row(Modifier.padding(top = 4.dp), verticalAlignment = Alignment.CenterVertically) {
                            // Quantity as a small neutral chip.
                            if (qty != null) {
                                Surface(
                                    color = if (item.isChecked) MaterialTheme.colorScheme.surfaceContainerHighest else MaterialTheme.colorScheme.surfaceContainerHigh,
                                    contentColor = if (item.isChecked) MaterialTheme.colorScheme.onSurfaceVariant else MaterialTheme.colorScheme.onSurface,
                                    shape = MaterialTheme.shapes.small,
                                ) {
                                    Text(
                                        qty,
                                        style = MaterialTheme.typography.labelLarge,
                                        textDecoration = if (item.isChecked) TextDecoration.LineThrough else null,
                                        modifier = Modifier.padding(horizontal = 8.dp, vertical = 3.dp),
                                    )
                                }
                            }
                            if (qty != null && recipe != null) Spacer(Modifier.width(8.dp))
                            if (recipe != null) {
                                // One comma-separated list, up to two lines: a long first title doesn't hide the others.
                                Text(
                                    recipe.joinToString(", "), style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant,
                                    maxLines = 2, overflow = TextOverflow.Ellipsis, modifier = Modifier.weight(1f, fill = false),
                                )
                            }
                        }
                    }
                }
            }
        }
        PankoMenu(menu, { menu = false }) {
            group {
                item(
                    contextRes.getString(if (item.isChecked) R.string.shopping_mark_pending else R.string.shopping_mark_bought),
                    if (item.isChecked) Icons.Outlined.RemoveDone else Icons.Outlined.Done,
                ) { menu = false; onToggle() }
                item(contextRes.getString(R.string.common_edit), Icons.Outlined.Edit) { menu = false; onEdit() }
                submenu(contextRes.getString(R.string.shopping_aisle), Icons.Outlined.Storefront) {
                    group {
                        ShoppingCategorizer.aisles.forEach { a ->
                            selectableItem(a.label, selected = a.id == item.category) { menu = false; onSetAisle(a.id) }
                        }
                    }
                }
            }
            group { destructiveItem(contextRes.getString(R.string.common_delete), Icons.Outlined.Delete) { menu = false; onDelete() } }
        }
    }
}

