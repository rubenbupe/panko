package com.panko.ui.components

import com.panko.app.R
import androidx.compose.ui.res.stringResource
import com.panko.i18n.AppLocale
import androidx.compose.material.icons.outlined.CalendarMonth

import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.KeyboardArrowLeft
import androidx.compose.material.icons.automirrored.filled.KeyboardArrowRight
import androidx.compose.material.icons.filled.Add
import androidx.compose.material.icons.filled.Check
import androidx.compose.material.icons.filled.Remove
import androidx.compose.material.icons.outlined.Folder
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.selection.selectable
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.AssistChip
import androidx.compose.material3.AssistChipDefaults
import androidx.compose.material3.FilledIconButton
import androidx.compose.material3.Surface
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.material3.Button
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.FilterChip
import androidx.compose.material3.FilterChipDefaults
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.rememberModalBottomSheetState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateListOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.unit.dp
import com.panko.data.db.CollectionEntity
import com.panko.data.db.Meals
import com.panko.data.db.TagEntity
import com.panko.ui.theme.PankoTints
import com.panko.ui.theme.TagColors
import kotlinx.coroutines.launch
import java.time.LocalDate
import java.time.format.DateTimeFormatter

fun formatDayLong(day: LocalDate): String {
    val locale = AppLocale.locale()
    return DateTimeFormatter.ofPattern(AppLocale.str(R.string.dialog_day_long_pattern), locale).format(day)
        .replaceFirstChar { it.titlecase(locale) }
}

/** Servings stepper: neutral round − / + buttons with the value in the middle. */
@Composable
fun ServingsStepper(servings: Int, onChange: (Int) -> Unit, modifier: Modifier = Modifier, min: Int = 1) {
    Row(modifier = modifier, verticalAlignment = Alignment.CenterVertically) {
        FilledIconButton(onClick = { onChange(servings - 1) }, enabled = servings > min, colors = neutralIconButtonColors()) {
            Icon(Icons.Default.Remove, contentDescription = stringResource(R.string.dialog_decrease))
        }
        Text(
            "$servings",
            style = MaterialTheme.typography.titleMedium,
            textAlign = TextAlign.Center,
            modifier = Modifier.widthIn(min = 36.dp).padding(horizontal = 4.dp),
        )
        FilledIconButton(onClick = { onChange(servings + 1) }, colors = neutralIconButtonColors()) {
            Icon(Icons.Default.Add, contentDescription = stringResource(R.string.dialog_increase))
        }
    }
}

/** Day section: null = "No section". The space's sections, in order (AR §4.5). */
@Composable
fun MealChips(selected: String?, onSelect: (String?) -> Unit) {
    val check: @Composable () -> Unit = { Icon(Icons.Default.Check, null, Modifier.size(FilterChipDefaults.IconSize)) }
    val sections = rememberMealSections()
    // An entry whose section was deleted shows (and is edited) as "No section".
    val current = Meals.effective(selected, sections)
    FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
        FilterChip(
            selected = current == null, onClick = { onSelect(null) }, label = { Text(stringResource(R.string.meal_none)) },
            leadingIcon = if (current == null) check else null,
        )
        sections.forEach { s ->
            FilterChip(
                selected = current == s.ref, onClick = { onSelect(s.ref) }, label = { Text(Meals.name(s)) },
                leadingIcon = if (current == s.ref) check else null,
            )
        }
    }
}

/** The active space's meal sections, in order (Settings → Plan → Sections). */
@Composable
fun rememberMealSections(): List<com.panko.sync.MealSection> {
    val sections by rememberAppContainer().mealSections.sections.collectAsStateWithLifecycle()
    return sections
}

@Composable
fun AddToPlanDialog(
    defaultServings: Int,
    onDismiss: () -> Unit,
    onConfirm: (day: LocalDate, meal: String?, servings: Int) -> Unit,
    /** false for several recipes at once: each keeps its own servings. */
    showServings: Boolean = true,
    subtitle: String? = null,
) {
    var day by remember { mutableStateOf(LocalDate.now()) }
    var meal by remember { mutableStateOf<String?>(null) }
    var servings by remember { mutableIntStateOf(defaultServings.coerceAtLeast(1)) }
    var pickingDate by remember { mutableStateOf(false) }
    if (pickingDate) {
        PlanDatePickerDialog(day, onDismiss = { pickingDate = false }) { day = it; pickingDate = false }
    }
    AlertDialog(
        onDismissRequest = onDismiss,
        icon = { Icon(Icons.Outlined.CalendarMonth, null) },
        title = { Text(stringResource(R.string.dialog_add_to_plan)) },
        text = {
            Column {
                if (subtitle != null) {
                    Text(subtitle, style = MaterialTheme.typography.bodyMedium, color = MaterialTheme.colorScheme.onSurfaceVariant)
                    Spacer(Modifier.height(12.dp))
                }
                // Date in a tonal container: the arrows move day by day; tapping the date opens the M3 DatePicker.
                Surface(color = MaterialTheme.colorScheme.surfaceContainerHighest, shape = MaterialTheme.shapes.large) {
                    Row(Modifier.padding(4.dp), verticalAlignment = Alignment.CenterVertically) {
                        IconButton(onClick = { day = day.minusDays(1) }) {
                            Icon(Icons.AutoMirrored.Filled.KeyboardArrowLeft, contentDescription = stringResource(R.string.dialog_previous_day))
                        }
                        Column(
                            Modifier.weight(1f).clip(MaterialTheme.shapes.medium).clickable { pickingDate = true }.padding(vertical = 6.dp),
                            horizontalAlignment = Alignment.CenterHorizontally,
                        ) {
                            Text(formatDayLong(day), style = MaterialTheme.typography.titleMedium, textAlign = TextAlign.Center)
                            val rel = when (day) {
                                LocalDate.now() -> stringResource(R.string.common_today)
                                LocalDate.now().plusDays(1) -> stringResource(R.string.common_tomorrow)
                                else -> null
                            }
                            if (rel != null) Text(rel, style = MaterialTheme.typography.labelLarge, color = MaterialTheme.colorScheme.primary)
                        }
                        IconButton(onClick = { day = day.plusDays(1) }) {
                            Icon(Icons.AutoMirrored.Filled.KeyboardArrowRight, contentDescription = stringResource(R.string.dialog_next_day))
                        }
                    }
                }
                Spacer(Modifier.height(16.dp))
                Text(stringResource(R.string.dialog_meal_section), style = MaterialTheme.typography.labelLarge, color = MaterialTheme.colorScheme.onSurfaceVariant)
                Spacer(Modifier.height(4.dp))
                MealChips(meal) { meal = it }
                if (showServings) {
                    Spacer(Modifier.height(12.dp))
                    Row(verticalAlignment = Alignment.CenterVertically) {
                        Text(stringResource(R.string.term_servings), style = MaterialTheme.typography.bodyLarge, modifier = Modifier.weight(1f))
                        ServingsStepper(servings, { servings = it.coerceIn(1, 99) })
                    }
                }
            }
        },
        confirmButton = { TextButton(onClick = { onConfirm(day, meal, servings) }) { Text(stringResource(R.string.common_add)) } },
        dismissButton = { TextButton(onClick = onDismiss) { Text(stringResource(R.string.common_cancel)) } },
    )
}

/** M3 DatePickerDialog over a [LocalDate] (the DatePicker state works in UTC). */
@OptIn(androidx.compose.material3.ExperimentalMaterial3Api::class)
@Composable
fun PlanDatePickerDialog(initial: LocalDate, onDismiss: () -> Unit, onPick: (LocalDate) -> Unit) {
    val state = androidx.compose.material3.rememberDatePickerState(
        initialSelectedDateMillis = initial.atStartOfDay(java.time.ZoneOffset.UTC).toInstant().toEpochMilli(),
    )
    androidx.compose.material3.DatePickerDialog(
        onDismissRequest = onDismiss,
        confirmButton = {
            TextButton(enabled = state.selectedDateMillis != null, onClick = {
                state.selectedDateMillis?.let { onPick(java.time.Instant.ofEpochMilli(it).atZone(java.time.ZoneOffset.UTC).toLocalDate()) }
            }) { Text(stringResource(R.string.common_ok)) }
        },
        dismissButton = { TextButton(onClick = onDismiss) { Text(stringResource(R.string.common_cancel)) } },
    ) {
        androidx.compose.material3.DatePicker(state, showModeToggle = false)
    }
}

@Composable
fun NameDialog(
    title: String,
    initial: String,
    confirmLabel: String,
    onDismiss: () -> Unit,
    onConfirm: (String) -> Unit,
    placeholder: String = stringResource(R.string.dialog_name),
) {
    var name by remember { mutableStateOf(initial) }
    AlertDialog(
        onDismissRequest = onDismiss,
        title = { Text(title) },
        text = {
            OutlinedTextField(value = name, onValueChange = { name = it }, singleLine = true, label = { Text(placeholder) })
        },
        confirmButton = {
            TextButton(enabled = name.isNotBlank(), onClick = { onConfirm(name.trim()) }) { Text(confirmLabel) }
        },
        dismissButton = { TextButton(onClick = onDismiss) { Text(stringResource(R.string.common_cancel)) } },
    )
}

/** Crear / editar etiqueta: nombre + color. */
@Composable
fun TagEditorDialog(
    title: String,
    initialName: String = "",
    initialColor: String = "blue",
    confirmLabel: String,
    onDismiss: () -> Unit,
    onConfirm: (name: String, color: String) -> Unit,
) {
    var name by remember { mutableStateOf(initialName) }
    var color by remember { mutableStateOf(initialColor) }
    AlertDialog(
        onDismissRequest = onDismiss,
        title = { Text(title) },
        text = {
            Column {
                OutlinedTextField(
                    value = name,
                    onValueChange = { name = it },
                    singleLine = true,
                    label = { Text(stringResource(R.string.dialog_tag_name)) },
                )
                Spacer(Modifier.height(16.dp))
                Text(stringResource(R.string.dialog_color), style = MaterialTheme.typography.labelLarge, color = MaterialTheme.colorScheme.onSurfaceVariant)
                Spacer(Modifier.height(8.dp))
                val dark = PankoTints.isDark()
                FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                    TagColors.keys.forEach { key ->
                        val t = TagColors.tint(key, dark)
                        val on = color == key
                        // Tonal swatches of the tag color; the chosen one has a ✓ and a rounded selection shape.
                        Box(
                            Modifier
                                .size(40.dp)
                                .clip(if (on) MaterialTheme.shapes.medium else CircleShape)
                                .background(if (on) t.content else t.container)
                                .selectable(selected = on, role = Role.RadioButton) { color = key }
                                .semantics { contentDescription = TagColors.label(key) },
                            contentAlignment = Alignment.Center,
                        ) {
                            if (on) Icon(Icons.Default.Check, null, tint = t.container, modifier = Modifier.size(20.dp))
                            else ColorDot(t.content, 16.dp)
                        }
                    }
                }
                if (name.isNotBlank()) {
                    Spacer(Modifier.height(16.dp))
                    TagChip(TagEntity(id = "", name = name, color = color), onClick = {})
                }
            }
        },
        confirmButton = {
            TextButton(enabled = name.isNotBlank(), onClick = { onConfirm(name.trim(), color) }) { Text(confirmLabel) }
        },
        dismissButton = { TextButton(onClick = onDismiss) { Text(stringResource(R.string.common_cancel)) } },
    )
}

@Composable
fun ConfirmDeleteDialog(title: String, message: String, onDismiss: () -> Unit, onConfirm: () -> Unit, confirmLabel: String = stringResource(R.string.common_delete)) {
    AlertDialog(
        onDismissRequest = onDismiss,
        title = { Text(title) },
        text = { Text(message) },
        confirmButton = {
            TextButton(onClick = onConfirm) { Text(confirmLabel, color = MaterialTheme.colorScheme.error) }
        },
        dismissButton = { TextButton(onClick = onDismiss) { Text(stringResource(R.string.common_cancel)) } },
    )
}

/**
 * "Folders and tags" sheet. For several recipes, [mixedFolders]/[mixedTags] are in only some of them and show
 * half-checked: checked adds to all, unchecked removes from all, half-checked stays as it is ([onSave]'s
 * last two lists are the ones still half-checked).
 */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun FoldersTagsSheet(
    title: String,
    collections: List<CollectionEntity>,
    tags: List<TagEntity>,
    initialFolders: Set<String>,
    initialTags: Set<String>,
    onDismiss: () -> Unit,
    onCreateFolder: suspend (String) -> String,
    onCreateTag: suspend (String, String) -> String,
    onSave: (folders: List<String>, tags: List<String>, mixedFolders: Set<String>, mixedTags: Set<String>) -> Unit,
    subtitle: String? = null,
    mixedFolders: Set<String> = emptySet(),
    mixedTags: Set<String> = emptySet(),
) {
    val scope = rememberCoroutineScope()
    val folders = remember { mutableStateListOf<String>().apply { addAll(initialFolders) } }
    val selectedTags = remember { mutableStateListOf<String>().apply { addAll(initialTags) } }
    val halfFolders = remember { mutableStateListOf<String>().apply { addAll(mixedFolders) } }
    val halfTags = remember { mutableStateListOf<String>().apply { addAll(mixedTags) } }
    val mixedLabel = stringResource(R.string.organize_mixed)
    var newFolder by remember { mutableStateOf(false) }
    var newTag by remember { mutableStateOf(false) }
    val sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true)

    ModalBottomSheet(onDismissRequest = onDismiss, sheetState = sheetState) {
        Column(
            Modifier
                .fillMaxWidth()
                .verticalScroll(rememberScrollState())
                .padding(horizontal = 20.dp)
                .navigationBarsPadding(),
        ) {
            Text(title, style = MaterialTheme.typography.titleLarge)
            if (subtitle != null) {
                Text(subtitle, style = MaterialTheme.typography.bodyMedium, color = MaterialTheme.colorScheme.onSurfaceVariant)
            }
            SectionHeader(stringResource(R.string.term_folders))
            FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                collections.forEach { c ->
                    val on = c.id in folders
                    val half = c.id in halfFolders
                    FilterChip(
                        selected = on,
                        onClick = {
                            when {
                                half -> { halfFolders.remove(c.id); folders.add(c.id) }
                                on -> folders.remove(c.id)
                                else -> folders.add(c.id)
                            }
                        },
                        label = { Text(if (half) "${c.name} · $mixedLabel" else c.name) },
                        leadingIcon = {
                            Icon(
                                when { on -> Icons.Default.Check; half -> Icons.Default.Remove; else -> Icons.Outlined.Folder },
                                null, Modifier.size(FilterChipDefaults.IconSize),
                            )
                        },
                    )
                }
                AssistChip(
                    onClick = { newFolder = true },
                    label = { Text(stringResource(R.string.dialog_new_folder)) },
                    leadingIcon = { Icon(Icons.Default.Add, null, Modifier.size(AssistChipDefaults.IconSize)) },
                )
            }
            SectionHeader(stringResource(R.string.term_tags))
            FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                tags.forEach { t ->
                    val on = t.id in selectedTags
                    val half = t.id in halfTags
                    // M3 FilterChip; the tag's color lives only in its label icon.
                    FilterChip(
                        selected = on,
                        onClick = {
                            when {
                                half -> { halfTags.remove(t.id); selectedTags.add(t.id) }
                                on -> selectedTags.remove(t.id)
                                else -> selectedTags.add(t.id)
                            }
                        },
                        label = { Text(if (half) "${t.name} · $mixedLabel" else t.name) },
                        leadingIcon = when {
                            on -> { { Icon(Icons.Default.Check, null, Modifier.size(FilterChipDefaults.IconSize)) } }
                            half -> { { Icon(Icons.Default.Remove, null, Modifier.size(FilterChipDefaults.IconSize)) } }
                            else -> { { TagIcon(t.color, size = FilterChipDefaults.IconSize) } }
                        },
                    )
                }
                AssistChip(
                    onClick = { newTag = true },
                    label = { Text(stringResource(R.string.dialog_new_tag)) },
                    leadingIcon = { Icon(Icons.Default.Add, null, Modifier.size(AssistChipDefaults.IconSize)) },
                )
            }
            Spacer(Modifier.height(24.dp))
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp, Alignment.End), modifier = Modifier.fillMaxWidth()) {
                TextButton(onClick = onDismiss) { Text(stringResource(R.string.common_cancel)) }
                Button(colors = com.panko.ui.components.accentButtonColors(), onClick = { onSave(folders.toList(), selectedTags.toList(), halfFolders.toSet(), halfTags.toSet()) }) { Text(stringResource(R.string.common_save)) }
            }
            Spacer(Modifier.height(16.dp))
        }
    }

    if (newFolder) {
        NameDialog(stringResource(R.string.dialog_new_folder), "", stringResource(R.string.common_create), { newFolder = false }, { name ->
            newFolder = false
            scope.launch { folders.add(onCreateFolder(name)) }
        })
    }
    if (newTag) {
        TagEditorDialog(stringResource(R.string.dialog_new_tag), confirmLabel = stringResource(R.string.common_create), onDismiss = { newTag = false }, onConfirm = { name, color ->
            newTag = false
            scope.launch { selectedTags.add(onCreateTag(name, color)) }
        })
    }
}
