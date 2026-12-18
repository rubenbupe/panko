package com.panko.ui.revisions

import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.ArrowBack
import androidx.compose.material.icons.automirrored.filled.ArrowForward
import androidx.compose.material.icons.outlined.CloudOff
import androidx.compose.material.icons.outlined.ErrorOutline
import androidx.compose.material.icons.outlined.History
import androidx.compose.material.icons.outlined.Image
import androidx.compose.material.icons.outlined.Restore
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.ExperimentalMaterial3ExpressiveApi
import androidx.compose.material3.FilledTonalButton
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.LargeFlexibleTopAppBar
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.TopAppBarDefaults
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.derivedStateOf
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateListOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.produceState
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.runtime.snapshotFlow
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.input.nestedscroll.nestedScroll
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalResources
import androidx.compose.ui.res.pluralStringResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import coil3.compose.AsyncImage
import com.panko.account.ApiException
import com.panko.account.Revision
import com.panko.account.RevisionDetail
import com.panko.app.R
import com.panko.data.ImageStore
import com.panko.data.db.RecipeEntity
import com.panko.i18n.AppLocale
import com.panko.sync.Durations
import com.panko.sync.RecordCodec
import com.panko.sync.Sections
import com.panko.ui.components.LocalAppSnackbar
import com.panko.ui.components.rememberAppContainer
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.flow.distinctUntilChanged
import kotlinx.coroutines.flow.filter
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.longOrNull
import java.io.File
import java.io.IOException
import java.time.Instant
import java.time.LocalDate
import java.time.ZoneId
import java.time.format.DateTimeFormatter
import java.time.format.FormatStyle

// ---------------------------------------------------------------- availability

/** The edit history exists only for recipes of a synced space while signed in. */
@Composable
fun rememberHistoryAvailable(recipe: RecipeEntity): Boolean {
    val container = rememberAppContainer()
    val account by container.account.state.collectAsStateWithLifecycle()
    val spaces by remember { container.account.spaces }.collectAsStateWithLifecycle(initialValue = emptyList())
    val space = recipe.spaceId ?: return false
    return account.signedIn && spaces.any { it.spaceId == space }
}

private sealed interface Load<out T> {
    data object Loading : Load<Nothing>
    data object Offline : Load<Nothing>
    data object Failed : Load<Nothing>
    data class Ready<T>(val value: T) : Load<T>
}

private fun Throwable.toLoad(): Load<Nothing> = if (this is IOException) Load.Offline else Load.Failed

// ---------------------------------------------------------------- labels

private val FIELD_LABELS = mapOf(
    "title" to R.string.field_title, "summary" to R.string.field_summary, "notes" to R.string.field_notes,
    "language" to R.string.field_language, "source" to R.string.field_source, "author" to R.string.field_author,
    "yield" to R.string.field_yield, "prepTime" to R.string.field_prepTime, "cookTime" to R.string.field_cookTime,
    "totalTime" to R.string.field_totalTime, "ingredients" to R.string.field_ingredients, "steps" to R.string.field_steps,
    "nutrition" to R.string.field_nutrition, "images" to R.string.field_images, "video" to R.string.field_video,
    "categories" to R.string.field_categories, "cuisines" to R.string.field_cuisines, "rating" to R.string.field_rating,
    "collectionIds" to R.string.field_collectionIds, "tagIds" to R.string.field_tagIds,
)

private fun fieldLabel(field: String): String = FIELD_LABELS[field]?.let { AppLocale.str(it) } ?: field

/** "a", "a y b", "a, b y c", "a, b y N más". */
private fun joinList(items: List<String>): String = when (items.size) {
    0 -> ""
    1 -> items[0]
    2 -> AppLocale.str(R.string.revisions_list_two, items[0], items[1])
    3 -> AppLocale.str(R.string.revisions_list_three, items[0], items[1], items[2])
    else -> AppLocale.str(R.string.revisions_list_more, items[0], items[1], items.size - 2)
}

/** One-line human summary of a revision ("Cambió ingredientes y pasos", "Creó la receta"…). */
private fun summary(rev: Revision, known: Map<String, Revision>): String {
    val locale = AppLocale.locale()
    return when {
        rev.isCreated -> AppLocale.str(R.string.revisions_created)
        rev.isDeleted -> AppLocale.str(R.string.revisions_deleted)
        rev.isRestoredFromTrash -> AppLocale.str(R.string.revisions_restored_trash)
        rev.restoredFrom != null -> known[rev.restoredFrom]?.let { target ->
            val d = DateTimeFormatter.ofPattern(AppLocale.str(R.string.revisions_short_date_pattern), locale)
                .format(Instant.ofEpochMilli(target.updatedAt).atZone(ZoneId.systemDefault()))
            AppLocale.str(R.string.revisions_restored_version, d)
        } ?: AppLocale.str(R.string.revisions_restored_earlier)
        rev.fields.isEmpty() -> AppLocale.str(R.string.revisions_changed_nothing)
        else -> AppLocale.str(R.string.revisions_changed, joinList(rev.fields.map { fieldLabel(it).lowercase(locale) }))
    }
}

private fun authorName(rev: Revision, currentUserId: String?): String = when {
    currentUserId != null && rev.userId == currentUserId -> AppLocale.str(R.string.revisions_you)
    else -> rev.userName ?: AppLocale.str(R.string.revisions_someone)
}

private fun dayHeader(day: LocalDate, today: LocalDate): String {
    val locale = AppLocale.locale()
    return when (day) {
        today -> AppLocale.str(R.string.common_today)
        today.minusDays(1) -> AppLocale.str(R.string.common_yesterday)
        else -> {
            val pattern = if (day.year == today.year) R.string.revisions_day_pattern else R.string.revisions_day_year_pattern
            DateTimeFormatter.ofPattern(AppLocale.str(pattern), locale).format(day).replaceFirstChar { it.titlecase(locale) }
        }
    }
}

/** Relative time today ("hace 5 min"), otherwise the clock time. */
private fun rowTime(ms: Long, now: Long): String {
    val zone = ZoneId.systemDefault()
    val at = Instant.ofEpochMilli(ms).atZone(zone)
    if (at.toLocalDate() == LocalDate.now(zone)) {
        val mins = ((now - ms) / 60_000).toInt()
        return when {
            mins < 1 -> AppLocale.str(R.string.revisions_now)
            mins < 60 -> AppLocale.plural(R.plurals.revisions_minutes_ago, mins, mins)
            else -> (mins / 60).let { AppLocale.plural(R.plurals.revisions_hours_ago, it, it) }
        }
    }
    return DateTimeFormatter.ofLocalizedTime(FormatStyle.SHORT).withLocale(AppLocale.locale()).format(at)
}

private fun fullDateTime(ms: Long): String {
    val zone = ZoneId.systemDefault()
    val at = Instant.ofEpochMilli(ms).atZone(zone)
    return dayHeader(at.toLocalDate(), LocalDate.now(zone)) + ", " +
        DateTimeFormatter.ofLocalizedTime(FormatStyle.SHORT).withLocale(AppLocale.locale()).format(at)
}

// ---------------------------------------------------------------- shared scaffold

@OptIn(ExperimentalMaterial3Api::class, ExperimentalMaterial3ExpressiveApi::class)
@Composable
private fun HistoryScaffold(
    title: String,
    subtitle: String?,
    onBack: () -> Unit,
    bottomBar: @Composable () -> Unit = {},
    content: @Composable (PaddingValues) -> Unit,
) {
    val scrollBehavior = TopAppBarDefaults.exitUntilCollapsedScrollBehavior()
    Scaffold(
        modifier = Modifier.nestedScroll(scrollBehavior.nestedScrollConnection),
        contentWindowInsets = WindowInsets(0, 0, 0, 0),
        topBar = {
            LargeFlexibleTopAppBar(
                title = { Text(title, maxLines = 1, overflow = TextOverflow.Ellipsis) },
                subtitle = subtitle?.let { { Text(it, maxLines = 1, overflow = TextOverflow.Ellipsis) } },
                navigationIcon = {
                    IconButton(onClick = onBack) { Icon(Icons.AutoMirrored.Filled.ArrowBack, stringResource(R.string.common_back)) }
                },
                scrollBehavior = scrollBehavior,
            )
        },
        bottomBar = bottomBar,
        snackbarHost = { androidx.compose.material3.SnackbarHost(LocalAppSnackbar.current) },
    ) { padding -> content(padding) }
}

@Composable
private fun StateMessage(icon: androidx.compose.ui.graphics.vector.ImageVector, title: String, message: String?, onRetry: (() -> Unit)?) {
    Column(
        Modifier.fillMaxSize().padding(32.dp),
        verticalArrangement = Arrangement.Center,
        horizontalAlignment = Alignment.CenterHorizontally,
    ) {
        Icon(icon, null, Modifier.size(48.dp), tint = MaterialTheme.colorScheme.onSurfaceVariant)
        Spacer(Modifier.height(16.dp))
        Text(title, style = MaterialTheme.typography.titleMedium, textAlign = androidx.compose.ui.text.style.TextAlign.Center)
        if (message != null) {
            Spacer(Modifier.height(4.dp))
            Text(
                message, style = MaterialTheme.typography.bodyMedium, color = MaterialTheme.colorScheme.onSurfaceVariant,
                textAlign = androidx.compose.ui.text.style.TextAlign.Center,
            )
        }
        if (onRetry != null) {
            Spacer(Modifier.height(16.dp))
            FilledTonalButton(onClick = onRetry) { Text(stringResource(R.string.common_retry)) }
        }
    }
}

@Composable
private fun LoadStates(state: Load<*>, onRetry: () -> Unit) {
    when (state) {
        Load.Loading -> Box(Modifier.fillMaxSize(), contentAlignment = Alignment.Center) { CircularProgressIndicator() }
        Load.Offline -> StateMessage(
            Icons.Outlined.CloudOff, stringResource(R.string.revisions_offline_title), stringResource(R.string.revisions_offline_message), onRetry,
        )
        Load.Failed -> StateMessage(Icons.Outlined.ErrorOutline, stringResource(R.string.revisions_error_title), null, onRetry)
        is Load.Ready<*> -> Unit
    }
}

// ---------------------------------------------------------------- list

/** A recipe's edit history: revisions newest first, grouped by day, with infinite scroll. */
@Composable
fun RecipeHistoryScreen(recipeId: String, onBack: () -> Unit, onOpenRevision: (String) -> Unit) {
    val container = rememberAppContainer()
    val scope = rememberCoroutineScope()
    val recipe by remember(recipeId) { container.recipes.observeRecipe(recipeId) }.collectAsStateWithLifecycle(initialValue = null)
    val account by container.account.state.collectAsStateWithLifecycle()
    val items = remember(recipeId) { mutableStateListOf<Revision>() }
    var cursor by remember(recipeId) { mutableStateOf<String?>(null) }
    var state by remember(recipeId) { mutableStateOf<Load<Unit>>(Load.Loading) }
    var loadingMore by remember { mutableStateOf(false) }
    var moreFailed by remember { mutableStateOf(false) }
    var reload by remember { mutableIntStateOf(0) }
    val spaceId = recipe?.spaceId

    LaunchedEffect(spaceId, reload) {
        val space = spaceId ?: return@LaunchedEffect
        state = Load.Loading
        state = runCatching { container.revisions.list(space, recipeId, null) }.fold(
            onSuccess = { page -> items.clear(); items.addAll(page.revisions); cursor = page.nextCursor; Load.Ready(Unit) },
            onFailure = { it.toLoad() },
        )
    }
    val listState = rememberLazyListState()
    val loadMore: () -> Unit = {
        val space = spaceId
        val next = cursor
        if (space != null && next != null && !loadingMore) {
            loadingMore = true
            moreFailed = false
            scope.launch {
                runCatching { container.revisions.list(space, recipeId, next) }
                    .onSuccess { page -> items.addAll(page.revisions.filter { r -> items.none { it.id == r.id } }); cursor = page.nextCursor }
                    .onFailure { moreFailed = true }
                loadingMore = false
            }
        }
    }
    LaunchedEffect(listState) {
        snapshotFlow { listState.layoutInfo.visibleItemsInfo.lastOrNull()?.index to listState.layoutInfo.totalItemsCount }
            .distinctUntilChanged()
            .filter { (last, total) -> last != null && total > 0 && last >= total - 4 }
            .collect { if (!moreFailed) loadMore() }
    }

    HistoryScaffold(stringResource(R.string.revisions_title), recipe?.title, onBack) { padding ->
        Box(Modifier.fillMaxSize().padding(padding), contentAlignment = Alignment.TopCenter) {
            val s = state
            if (s !is Load.Ready) {
                LoadStates(s) { reload++ }
                return@Box
            }
            if (items.isEmpty()) {
                StateMessage(Icons.Outlined.History, stringResource(R.string.revisions_empty_title), stringResource(R.string.revisions_empty_message), null)
                return@Box
            }
            val now = remember(items.size) { System.currentTimeMillis() }
            val zone = ZoneId.systemDefault()
            val today = LocalDate.now(zone)
            val known = container.revisions.known
            val groups = remember(items.size, items.firstOrNull()?.id) {
                items.groupBy { Instant.ofEpochMilli(it.updatedAt).atZone(zone).toLocalDate() }.toList()
            }
            LazyColumn(
                state = listState,
                modifier = Modifier.widthIn(max = 720.dp).fillMaxWidth(),
                contentPadding = PaddingValues(start = 16.dp, end = 16.dp, bottom = 32.dp),
            ) {
                for ((day, revs) in groups) {
                    item(key = "h$day") {
                        Text(
                            dayHeader(day, today),
                            style = MaterialTheme.typography.labelLarge,
                            color = MaterialTheme.colorScheme.primary,
                            modifier = Modifier.padding(start = 16.dp, top = 24.dp, bottom = 8.dp).semantics { heading() },
                        )
                    }
                    item(key = "g$day") {
                        Surface(color = MaterialTheme.colorScheme.surfaceContainer, shape = MaterialTheme.shapes.large, modifier = Modifier.fillMaxWidth()) {
                            Column {
                                revs.forEachIndexed { i, rev ->
                                    RevisionRow(rev, authorName(rev, account.user?.id), summary(rev, known), rowTime(rev.updatedAt, now)) { onOpenRevision(rev.id) }
                                    if (i < revs.lastIndex) HorizontalDivider(Modifier.padding(start = 72.dp), color = MaterialTheme.colorScheme.outlineVariant.copy(alpha = 0.5f))
                                }
                            }
                        }
                    }
                }
                if (cursor != null) item(key = "more") {
                    Box(Modifier.fillMaxWidth().padding(16.dp), contentAlignment = Alignment.Center) {
                        if (moreFailed) TextButton(onClick = { moreFailed = false; loadMore() }) { Text(stringResource(R.string.common_retry)) }
                        else CircularProgressIndicator(Modifier.size(24.dp), strokeWidth = 2.dp)
                    }
                }
            }
        }
    }
}

@Composable
private fun RevisionRow(rev: Revision, name: String, summary: String, time: String, onClick: () -> Unit) {
    Row(
        Modifier.fillMaxWidth().clickable(onClick = onClick).padding(horizontal = 16.dp, vertical = 12.dp)
            .semantics(mergeDescendants = true) {},
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Column(Modifier.weight(1f)) {
            Row(verticalAlignment = Alignment.CenterVertically) {
                Text(name, style = MaterialTheme.typography.titleSmall, maxLines = 1, overflow = TextOverflow.Ellipsis, modifier = Modifier.weight(1f, fill = false))
                Text(" · $time", style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant, maxLines = 1)
            }
            Text(summary, style = MaterialTheme.typography.bodyMedium, maxLines = 2, overflow = TextOverflow.Ellipsis)
            rev.deviceName?.let {
                Text(it, style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant, maxLines = 1, overflow = TextOverflow.Ellipsis)
            }
        }
    }
}

// ---------------------------------------------------------------- detail

/** One revision: who/when, a section per changed field and "Restore this version". */
@Composable
fun RevisionDetailScreen(recipeId: String, revisionId: String, onBack: () -> Unit, onRestored: () -> Unit) {
    val container = rememberAppContainer()
    val res = LocalResources.current
    val snackbar = LocalAppSnackbar.current
    val recipe by remember(recipeId) { container.recipes.observeRecipe(recipeId) }.collectAsStateWithLifecycle(initialValue = null)
    val account by container.account.state.collectAsStateWithLifecycle()
    val spaces by remember { container.account.spaces }.collectAsStateWithLifecycle(initialValue = emptyList())
    val collections by remember { container.recipes.observeCollections() }.collectAsStateWithLifecycle(initialValue = emptyList())
    val tags by remember { container.recipes.observeTags() }.collectAsStateWithLifecycle(initialValue = emptyList())
    var state by remember(revisionId) { mutableStateOf<Load<RevisionDetail>>(Load.Loading) }
    var reload by remember { mutableIntStateOf(0) }
    var confirming by remember { mutableStateOf(false) }
    var restoring by remember { mutableStateOf(false) }
    val spaceId = recipe?.spaceId
    val readOnly = spaces.firstOrNull { it.spaceId == spaceId }?.role == "viewer"

    LaunchedEffect(spaceId, reload) {
        val space = spaceId ?: return@LaunchedEffect
        state = Load.Loading
        state = runCatching { container.revisions.get(space, recipeId, revisionId) }.fold({ Load.Ready(it) }, { it.toLoad() })
    }

    val detail = (state as? Load.Ready)?.value
    val rev = detail?.revision
    val name = rev?.let { authorName(it, account.user?.id) }
    HistoryScaffold(
        title = name ?: stringResource(R.string.revisions_detail_title),
        subtitle = null,
        onBack = onBack,
        bottomBar = {
            if (detail != null) {
                Surface(color = MaterialTheme.colorScheme.surface) {
                    Column(Modifier.fillMaxWidth().navigationBarsPadding().padding(16.dp), horizontalAlignment = Alignment.CenterHorizontally) {
                        if (readOnly) {
                            Text(
                                stringResource(R.string.revisions_read_only), style = MaterialTheme.typography.bodySmall,
                                color = MaterialTheme.colorScheme.onSurfaceVariant, modifier = Modifier.padding(bottom = 8.dp),
                            )
                        }
                        Button(
                            onClick = { confirming = true },
                            enabled = !readOnly && !detail.revision.isDeleted && !restoring,
                            colors = ButtonDefaults.buttonColors(
                                containerColor = MaterialTheme.colorScheme.primaryContainer,
                                contentColor = MaterialTheme.colorScheme.onPrimaryContainer,
                            ),
                            modifier = Modifier.widthIn(max = 720.dp).fillMaxWidth().height(56.dp),
                        ) {
                            Icon(Icons.Outlined.Restore, null)
                            Spacer(Modifier.width(8.dp))
                            Text(stringResource(R.string.revisions_restore), style = MaterialTheme.typography.titleMedium)
                        }
                    }
                }
            }
        },
    ) { padding ->
        Box(Modifier.fillMaxSize().padding(padding), contentAlignment = Alignment.TopCenter) {
            val s = state
            if (s !is Load.Ready) {
                LoadStates(s) { reload++ }
                return@Box
            }
            val d = s.value
            val space = spaceId.orEmpty()
            LazyColumn(
                modifier = Modifier.widthIn(max = 720.dp).fillMaxWidth(),
                contentPadding = PaddingValues(start = 16.dp, end = 16.dp, bottom = 24.dp),
                verticalArrangement = Arrangement.spacedBy(12.dp),
            ) {
                item(key = "header") {
                    DetailHeader(d.revision, authorName(d.revision, account.user?.id), summary(d.revision, container.revisions.known))
                }
                if (d.revision.isCreated) {
                    item(key = "created") { CreatedSummary(d.fields, space, recipeId) }
                } else {
                    if (d.revision.isDeleted || d.revision.isRestoredFromTrash) item(key = "note") {
                        Text(
                            stringResource(if (d.revision.isDeleted) R.string.revisions_deleted_note else R.string.revisions_restored_trash_note),
                            style = MaterialTheme.typography.bodyMedium, color = MaterialTheme.colorScheme.onSurfaceVariant,
                            modifier = Modifier.padding(horizontal = 4.dp),
                        )
                    }
                    items(d.revision.fields, key = { it }) { field ->
                        FieldSection(field) {
                            FieldDiff(
                                field, d.before[field], d.after[field], space, recipeId,
                                collections = collections.filter { !it.deleted }.associate { it.id to it.name },
                                tags = tags.filter { !it.deleted }.associate { it.id to it.name },
                            )
                        }
                    }
                }
            }
        }
    }

    if (confirming && detail != null) {
        AlertDialog(
            onDismissRequest = { confirming = false },
            icon = { Icon(Icons.Outlined.Restore, null) },
            title = { Text(stringResource(R.string.revisions_restore_confirm_title)) },
            text = { Text(stringResource(R.string.revisions_restore_confirm_message)) },
            confirmButton = {
                TextButton(onClick = {
                    confirming = false
                    restoring = true
                    // App scope: the snackbar outlives this screen (we navigate back to the recipe).
                    container.appScope.launch(Dispatchers.Main) {
                        val changed = runCatching { container.syncEngine.restoreRecipe(recipeId, detail.revision.id, detail.fields) }
                        restoring = false
                        val msg = changed.fold(
                            { if (it > 0) R.string.revisions_restored_toast else R.string.revisions_already_current },
                            { R.string.revisions_restore_failed },
                        )
                        // Back to the recipe only when something was restored; otherwise stay with the message.
                        if (changed.getOrNull()?.let { it > 0 } == true) onRestored()
                        snackbar.showSnackbar(res.getString(msg))
                    }
                }) { Text(stringResource(R.string.revisions_restore_action)) }
            },
            dismissButton = { TextButton(onClick = { confirming = false }) { Text(stringResource(R.string.common_cancel)) } },
        )
    }
}

@Composable
private fun DetailHeader(rev: Revision, name: String, summary: String) {
    Column(Modifier.fillMaxWidth().padding(horizontal = 4.dp, vertical = 8.dp)) {
        Text("$name · $summary", style = MaterialTheme.typography.titleMedium)
        val meta = listOfNotNull(fullDateTime(rev.updatedAt), rev.deviceName).joinToString(" · ")
        Text(meta, style = MaterialTheme.typography.bodyMedium, color = MaterialTheme.colorScheme.onSurfaceVariant)
    }
}

@Composable
private fun FieldSection(field: String, content: @Composable () -> Unit) {
    Surface(color = MaterialTheme.colorScheme.surfaceContainer, shape = MaterialTheme.shapes.large, modifier = Modifier.fillMaxWidth()) {
        Column(Modifier.padding(16.dp)) {
            Text(
                fieldLabel(field), style = MaterialTheme.typography.labelLarge, color = MaterialTheme.colorScheme.primary,
                modifier = Modifier.semantics { heading() },
            )
            Spacer(Modifier.height(8.dp))
            content()
        }
    }
}

// ---------------------------------------------------------------- field rendering

private fun JsonElement?.str(): String? = (this as? JsonPrimitive)?.takeIf { it !is JsonNull }?.contentOrNull?.takeIf { it.isNotBlank() }
private fun JsonElement?.objOrNull(): JsonObject? = this as? JsonObject
private fun JsonElement?.arrOrEmpty(): List<JsonElement> = (this as? JsonArray).orEmpty()

/** Human text of a scalar-ish field value, or null when empty. */
private fun formatValue(field: String, v: JsonElement?): String? = when (field) {
    "source" -> v.objOrNull()?.let { o -> o["url"].str() ?: o["name"].str() }
    "author" -> v.objOrNull()?.let { o -> o["name"].str() } ?: v.str()
    "yield" -> v.objOrNull()?.let { o -> o["text"].str() ?: (o["servings"] as? JsonPrimitive)?.longOrNull?.takeIf { it > 0 }?.toString() }
    "prepTime", "cookTime", "totalTime" -> Durations.parseMinutes(v.str())?.takeIf { it > 0 }?.let { com.panko.core.TextUtils.formatMinutes(it) }
    "rating" -> (v as? JsonPrimitive)?.longOrNull?.toInt()?.takeIf { it > 0 }?.let { n -> "★".repeat(n.coerceAtMost(5)) + "☆".repeat((5 - n).coerceAtLeast(0)) }
    "nutrition" -> RecordCodec.nutritionToText(v).ifBlank { null }
    "video" -> v.objOrNull()?.let { o -> o["url"].str() ?: o["name"].str() }
    else -> when (v) {
        null, JsonNull -> null
        is JsonPrimitive -> v.contentOrNull?.takeIf { it.isNotBlank() }
        is JsonArray -> v.mapNotNull { it.str() }.joinToString(", ").ifBlank { null }
        is JsonObject -> v.toString()
    }
}

@Composable
private fun FieldDiff(
    field: String, before: JsonElement?, after: JsonElement?, spaceId: String, recipeId: String,
    collections: Map<String, String>, tags: Map<String, String>,
) {
    when (field) {
        "ingredients", "steps" -> LineDiffView(Sections.fromSections(before), Sections.fromSections(after))
        "images" -> ImagesDiff(before.arrOrEmpty(), after.arrOrEmpty(), spaceId, recipeId)
        "collectionIds", "tagIds", "categories", "cuisines" -> {
            val b = before.arrOrEmpty().mapNotNull { it.str() }
            val a = after.arrOrEmpty().mapNotNull { it.str() }
            val nameOf: (String) -> String = when (field) {
                "collectionIds" -> { id -> collections[id] ?: AppLocale.str(R.string.revisions_deleted_folder) }
                "tagIds" -> { id -> tags[id] ?: AppLocale.str(R.string.revisions_deleted_tag) }
                else -> { s -> s }
            }
            SetDiff(added = a.filter { it !in b }.map(nameOf), removed = b.filter { it !in a }.map(nameOf))
        }
        else -> BeforeAfter(formatValue(field, before), formatValue(field, after))
    }
}

@Composable private fun addedColor() = MaterialTheme.colorScheme.primary
@Composable private fun removedColor() = MaterialTheme.colorScheme.error

/** Solid leading bar + symbol; the text keeps the normal colour (no pale tinted backgrounds). */
@Composable
private fun MarkedLine(symbol: String, color: Color, text: String, bold: Boolean = false, a11y: String? = null) {
    Row(
        Modifier.fillMaxWidth().height(androidx.compose.foundation.layout.IntrinsicSize.Min)
            .then(if (a11y != null) Modifier.clearAndSetSemantics { contentDescription = "$a11y: $text" } else Modifier),
    ) {
        Box(Modifier.width(3.dp).fillMaxHeight().clip(RoundedCornerShape(2.dp)).background(color))
        Text(
            symbol, color = color, fontWeight = FontWeight.Bold, style = MaterialTheme.typography.bodyMedium,
            modifier = Modifier.width(24.dp).padding(start = 8.dp, top = 2.dp, bottom = 2.dp),
        )
        Text(
            text, style = MaterialTheme.typography.bodyMedium, fontWeight = if (bold) FontWeight.SemiBold else null,
            color = MaterialTheme.colorScheme.onSurface, modifier = Modifier.weight(1f).padding(vertical = 2.dp),
        )
    }
}

@Composable
private fun BeforeAfter(before: String?, after: String?) {
    val empty = "—"
    Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
        Column {
            Text(stringResource(R.string.revisions_before), style = MaterialTheme.typography.labelMedium, color = MaterialTheme.colorScheme.onSurfaceVariant)
            MarkedLine("−", removedColor(), before ?: empty, a11y = stringResource(R.string.revisions_before))
        }
        Column {
            Text(stringResource(R.string.revisions_after), style = MaterialTheme.typography.labelMedium, color = MaterialTheme.colorScheme.onSurfaceVariant)
            MarkedLine("+", addedColor(), after ?: empty, a11y = stringResource(R.string.revisions_after))
        }
    }
}

@Composable
private fun SetDiff(added: List<String>, removed: List<String>) {
    val addedLabel = stringResource(R.string.revisions_added)
    val removedLabel = stringResource(R.string.revisions_removed)
    Column(verticalArrangement = Arrangement.spacedBy(2.dp)) {
        added.forEach { MarkedLine("+", addedColor(), it, a11y = addedLabel) }
        removed.forEach { MarkedLine("−", removedColor(), it, a11y = removedLabel) }
        if (added.isEmpty() && removed.isEmpty()) Text("—", color = MaterialTheme.colorScheme.onSurfaceVariant)
    }
}

@Composable
private fun LineDiffView(before: List<String>, after: List<String>) {
    val rows = remember(before, after) { LineDiff.rows(before, after) }
    val expanded = remember(before, after) { mutableStateListOf<Int>() }
    val addedLabel = stringResource(R.string.revisions_added)
    val removedLabel = stringResource(R.string.revisions_removed)
    Column(verticalArrangement = Arrangement.spacedBy(2.dp)) {
        rows.forEachIndexed { i, row ->
            when (row) {
                is LineDiff.Row.Same -> Row(Modifier.fillMaxWidth()) {
                    Spacer(Modifier.width(27.dp))
                    Text(
                        row.text, style = MaterialTheme.typography.bodyMedium, color = MaterialTheme.colorScheme.onSurfaceVariant,
                        fontWeight = if (LineDiff.isHeader(row.text)) FontWeight.SemiBold else null,
                        modifier = Modifier.padding(vertical = 2.dp),
                    )
                }
                is LineDiff.Row.Added -> MarkedLine("+", addedColor(), row.text, LineDiff.isHeader(row.text), addedLabel)
                is LineDiff.Row.Removed -> MarkedLine("−", removedColor(), row.text, LineDiff.isHeader(row.text), removedLabel)
                is LineDiff.Row.Collapsed -> if (i in expanded) {
                    row.lines.forEach { line ->
                        Row(Modifier.fillMaxWidth()) {
                            Spacer(Modifier.width(27.dp))
                            Text(
                                line, style = MaterialTheme.typography.bodyMedium, color = MaterialTheme.colorScheme.onSurfaceVariant,
                                fontWeight = if (LineDiff.isHeader(line)) FontWeight.SemiBold else null,
                                modifier = Modifier.padding(vertical = 2.dp),
                            )
                        }
                    }
                } else {
                    Text(
                        pluralStringResource(R.plurals.revisions_unchanged_lines, row.lines.size, row.lines.size),
                        style = MaterialTheme.typography.labelMedium,
                        color = MaterialTheme.colorScheme.primary,
                        modifier = Modifier.fillMaxWidth().clip(MaterialTheme.shapes.small).clickable { expanded += i }
                            .padding(start = 27.dp, top = 6.dp, bottom = 6.dp),
                    )
                }
            }
        }
        if (rows.isEmpty()) Text("—", color = MaterialTheme.colorScheme.onSurfaceVariant)
    }
}

@Composable
private fun ImagesDiff(before: List<JsonElement>, after: List<JsonElement>, spaceId: String, recipeId: String) {
    fun hashes(l: List<JsonElement>) = l.mapNotNull { (it as? JsonObject)?.get("hash").str() }
    val b = hashes(before)
    val a = hashes(after)
    Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
        ThumbStrip(b, spaceId, recipeId, Modifier.weight(1f), stringResource(R.string.revisions_before))
        Icon(Icons.AutoMirrored.Filled.ArrowForward, null, tint = MaterialTheme.colorScheme.onSurfaceVariant)
        ThumbStrip(a, spaceId, recipeId, Modifier.weight(1f), stringResource(R.string.revisions_after))
    }
}

@Composable
private fun ThumbStrip(hashes: List<String>, spaceId: String, recipeId: String, modifier: Modifier, label: String) {
    Column(modifier) {
        Text(label, style = MaterialTheme.typography.labelMedium, color = MaterialTheme.colorScheme.onSurfaceVariant)
        Spacer(Modifier.height(4.dp))
        if (hashes.isEmpty()) {
            Text("—", color = MaterialTheme.colorScheme.onSurfaceVariant)
        } else {
            Row(horizontalArrangement = Arrangement.spacedBy(4.dp)) {
                hashes.take(3).forEach { RevisionThumb(spaceId, recipeId, it, 56.dp) }
                if (hashes.size > 3) Text("+${hashes.size - 3}", style = MaterialTheme.typography.labelMedium, modifier = Modifier.align(Alignment.CenterVertically))
            }
        }
    }
}

/** A blob by hash: local copy (extra photo or the current cover) or downloaded from the space and cached. */
@Composable
private fun RevisionThumb(spaceId: String, recipeId: String, hash: String, size: androidx.compose.ui.unit.Dp) {
    val container = rememberAppContainer()
    val file by produceState<File?>(null, hash) {
        value = withContext(Dispatchers.IO) {
            val images = container.imageStore
            images.blobFile(hash).takeIf { it.exists() }
                ?: images.file(recipeId).takeIf { f -> f.exists() && runCatching { ImageStore.sha256(f.readBytes()) == hash }.getOrDefault(false) }
                ?: runCatching {
                    val bytes = container.account.client()?.getBytes("/v1/spaces/$spaceId/blobs/$hash")
                    if (bytes != null && ImageStore.sha256(bytes) == hash) { images.write(hash, bytes); images.blobFile(hash) } else null
                }.getOrNull()
        }
    }
    val shape = MaterialTheme.shapes.small
    Box(
        Modifier.size(size).clip(shape).background(MaterialTheme.colorScheme.surfaceContainerHighest),
        contentAlignment = Alignment.Center,
    ) {
        val f = file
        if (f != null) AsyncImage(model = f, contentDescription = stringResource(R.string.revisions_photo), contentScale = ContentScale.Crop, modifier = Modifier.fillMaxSize())
        else Icon(Icons.Outlined.Image, null, tint = MaterialTheme.colorScheme.onSurfaceVariant)
    }
}

/** "created" revision: summary of the whole recipe as it was created. */
@Composable
private fun CreatedSummary(fields: JsonObject, spaceId: String, recipeId: String) {
    val ingredients = Sections.fromSections(fields["ingredients"]).count { !LineDiff.isHeader(it) }
    val steps = Sections.fromSections(fields["steps"]).count { !LineDiff.isHeader(it) }
    val cover = fields["images"].arrOrEmpty().firstOrNull()?.let { (it as? JsonObject)?.get("hash").str() }
    Surface(color = MaterialTheme.colorScheme.surfaceContainer, shape = MaterialTheme.shapes.large, modifier = Modifier.fillMaxWidth()) {
        Row(Modifier.padding(16.dp), verticalAlignment = Alignment.CenterVertically) {
            if (cover != null) {
                RevisionThumb(spaceId, recipeId, cover, 72.dp)
                Spacer(Modifier.width(16.dp))
            }
            Column(Modifier.weight(1f)) {
                Text(fields["title"].str() ?: "—", style = MaterialTheme.typography.titleMedium)
                Text(
                    pluralStringResource(R.plurals.revisions_ingredient_count, ingredients, ingredients) + " · " +
                        pluralStringResource(R.plurals.revisions_step_count, steps, steps),
                    style = MaterialTheme.typography.bodyMedium, color = MaterialTheme.colorScheme.onSurfaceVariant,
                )
                fields["summary"].str()?.let {
                    Spacer(Modifier.height(4.dp))
                    Text(it, style = MaterialTheme.typography.bodyMedium, maxLines = 3, overflow = TextOverflow.Ellipsis)
                }
            }
        }
    }
}
