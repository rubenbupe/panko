package com.panko.ui.detail

import androidx.compose.foundation.ExperimentalFoundationApi
import androidx.compose.foundation.combinedClickable
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.MoreVert
import androidx.compose.material.icons.outlined.Delete
import androidx.compose.material.icons.outlined.Edit
import androidx.compose.material.icons.outlined.EditNote
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.res.pluralStringResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.unit.dp
import com.panko.app.R
import com.panko.i18n.AppLocale
import com.panko.sync.CookLogCodec
import com.panko.sync.CookLogEntry
import com.panko.ui.components.ConfirmDeleteDialog
import com.panko.ui.components.PankoMenu
import java.time.Instant
import java.time.LocalDate
import java.time.ZoneId
import java.time.format.DateTimeFormatter
import java.time.temporal.ChronoUnit

private const val COLLAPSED_ENTRIES = 5

private fun dayOf(ms: Long): LocalDate = Instant.ofEpochMilli(ms).atZone(ZoneId.systemDefault()).toLocalDate()

/** "today", "yesterday", "3 days ago"… for a cook date. */
@Composable
private fun relativeCooked(ms: Long): String {
    val days = ChronoUnit.DAYS.between(dayOf(ms), LocalDate.now()).toInt()
    return when {
        days <= 0 -> stringResource(R.string.cooklog_relative_today)
        days == 1 -> stringResource(R.string.history_relative_yesterday)
        days < 7 -> pluralStringResource(R.plurals.history_relative_days, days, days)
        days < 60 -> pluralStringResource(R.plurals.history_relative_weeks, days / 7, days / 7)
        days < 365 -> pluralStringResource(R.plurals.history_relative_months, days / 30, days / 30)
        else -> stringResource(R.string.history_relative_over_year)
    }
}

/** The most recent non-empty note, shown above the ingredients so it's at hand when cooking again. */
@Composable
fun LastCookNoteCallout(entries: List<CookLogEntry>, modifier: Modifier = Modifier) {
    val last = entries.firstOrNull { it.note.isNotBlank() } ?: return
    Surface(
        color = MaterialTheme.colorScheme.surfaceContainerHigh,
        shape = MaterialTheme.shapes.extraLarge,
        modifier = modifier.fillMaxWidth(),
    ) {
        Row(Modifier.padding(horizontal = 18.dp, vertical = 16.dp)) {
            Icon(Icons.Outlined.EditNote, null, tint = MaterialTheme.colorScheme.primary, modifier = Modifier.size(24.dp))
            Spacer(Modifier.width(14.dp))
            Column(Modifier.weight(1f)) {
                Text(
                    stringResource(R.string.cooklog_last_note) + " · " + relativeCooked(last.cookedAt),
                    style = MaterialTheme.typography.labelLarge,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                )
                Text(last.note, style = MaterialTheme.typography.bodyLarge, modifier = Modifier.padding(top = 4.dp))
            }
        }
    }
}

/**
 * "Cooking log": how many times the recipe was cooked and when, then the entries (date, servings, note). Each entry's
 * ⋮ menu (or a long press) edits its note or deletes it (tombstone, after confirming).
 */
@Composable
fun CookLogSection(
    entries: List<CookLogEntry>,
    onEditNote: (CookLogEntry, String) -> Unit,
    onDelete: (CookLogEntry) -> Unit,
) {
    if (entries.isEmpty()) return
    var expanded by rememberSaveable { mutableStateOf(false) }
    var deleting by remember { mutableStateOf<CookLogEntry?>(null) }
    var editing by remember { mutableStateOf<CookLogEntry?>(null) }

    Text(stringResource(R.string.cooklog_section_title), style = MaterialTheme.typography.titleLarge, modifier = Modifier.padding(top = 28.dp))
    Text(
        pluralStringResource(R.plurals.cooklog_summary, entries.size, entries.size, relativeCooked(entries.first().cookedAt)),
        style = MaterialTheme.typography.bodyMedium,
        color = MaterialTheme.colorScheme.onSurfaceVariant,
        modifier = Modifier.padding(top = 4.dp, bottom = 12.dp),
    )
    val shown = if (expanded) entries else entries.take(COLLAPSED_ENTRIES)
    Surface(color = MaterialTheme.colorScheme.surfaceContainerLow, shape = MaterialTheme.shapes.extraLarge, modifier = Modifier.fillMaxWidth()) {
        Column(Modifier.padding(vertical = 4.dp)) {
            shown.forEachIndexed { i, e ->
                CookLogRow(e, onEdit = { editing = e }, onDelete = { deleting = e })
                if (i < shown.lastIndex) HorizontalDivider(color = MaterialTheme.colorScheme.outlineVariant, modifier = Modifier.padding(horizontal = 20.dp))
            }
        }
    }
    if (entries.size > COLLAPSED_ENTRIES) {
        TextButton(onClick = { expanded = !expanded }, modifier = Modifier.padding(top = 4.dp)) {
            Text(if (expanded) stringResource(R.string.cooklog_show_less) else stringResource(R.string.cooklog_show_all, entries.size))
        }
    }

    deleting?.let { e ->
        ConfirmDeleteDialog(
            title = stringResource(R.string.cooklog_delete_title),
            message = stringResource(R.string.cooklog_delete_message),
            onDismiss = { deleting = null },
            onConfirm = { deleting = null; onDelete(e) },
        )
    }
    editing?.let { e ->
        EditNoteDialog(e.note, onDismiss = { editing = null }, onSave = { editing = null; onEditNote(e, it) })
    }
}

@OptIn(ExperimentalFoundationApi::class)
@Composable
private fun CookLogRow(e: CookLogEntry, onEdit: () -> Unit, onDelete: () -> Unit) {
    var menu by remember { mutableStateOf(false) }
    val pattern = stringResource(R.string.history_day_pattern)
    val date = remember(e.cookedAt, pattern) {
        DateTimeFormatter.ofPattern(pattern, AppLocale.locale()).format(dayOf(e.cookedAt)).replaceFirstChar { it.titlecase(AppLocale.locale()) }
    }
    Row(
        Modifier.fillMaxWidth().heightIn(min = 56.dp)
            .combinedClickable(onClick = {}, onLongClick = { menu = true })
            .padding(start = 20.dp, end = 4.dp, top = 6.dp, bottom = 6.dp),
        verticalAlignment = if (e.note.isBlank()) Alignment.CenterVertically else Alignment.Top,
    ) {
        Column(Modifier.weight(1f).padding(vertical = 6.dp)) {
            Row(verticalAlignment = Alignment.CenterVertically) {
                Text(date, style = MaterialTheme.typography.titleSmall)
                e.servings?.let {
                    Text(
                        " · " + pluralStringResource(R.plurals.cooklog_servings, it, it),
                        style = MaterialTheme.typography.bodyMedium,
                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                    )
                }
            }
            if (e.note.isNotBlank()) {
                Text(e.note, style = MaterialTheme.typography.bodyMedium, modifier = Modifier.padding(top = 4.dp))
            }
        }
        Box {
            IconButton(onClick = { menu = true }) { Icon(Icons.Filled.MoreVert, stringResource(R.string.common_more)) }
            PankoMenu(menu, { menu = false }) {
                group {
                    item(AppLocale.str(R.string.cooklog_edit_note), Icons.Outlined.Edit) { menu = false; onEdit() }
                    destructiveItem(AppLocale.str(R.string.common_delete), Icons.Outlined.Delete) { menu = false; onDelete() }
                }
            }
        }
    }
}

@Composable
private fun EditNoteDialog(initial: String, onDismiss: () -> Unit, onSave: (String) -> Unit) {
    var note by rememberSaveable { mutableStateOf(initial) }
    AlertDialog(
        onDismissRequest = onDismiss,
        title = { Text(stringResource(R.string.cooklog_edit_note)) },
        text = {
            OutlinedTextField(
                value = note,
                onValueChange = { if (it.length <= CookLogCodec.MAX_NOTE) note = it },
                label = { Text(stringResource(R.string.cooklog_note_label)) },
                placeholder = { Text(stringResource(R.string.cooklog_finish_note_placeholder)) },
                minLines = 3,
                maxLines = 8,
                modifier = Modifier.fillMaxWidth(),
            )
        },
        confirmButton = { TextButton(onClick = { onSave(note.trim()) }) { Text(stringResource(R.string.common_save)) } },
        dismissButton = { TextButton(onClick = onDismiss) { Text(stringResource(R.string.common_cancel)) } },
    )
}
