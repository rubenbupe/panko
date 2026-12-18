@file:OptIn(androidx.compose.material3.ExperimentalMaterial3ExpressiveApi::class)

package com.panko.ui.importer

import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.Info
import androidx.compose.material.icons.outlined.MoveToInbox
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Icon
import androidx.compose.material3.LinearWavyProgressIndicator
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.unit.dp
import androidx.compose.ui.window.DialogProperties
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import com.panko.app.R
import com.panko.core.importers.ArchiveFormat
import com.panko.data.ArchiveImportService.State
import com.panko.ui.components.rememberAppContainer

/**
 * Progress, summary and "unrecognized file" notice for the import from other apps (docs/IMPORTERS.md §10). Lives at
 * the app root: the import lives in the container and is launched from Settings or when opening/sharing a file.
 */
@Composable
fun ArchiveImportHost() {
    val service = rememberAppContainer().archiveImport
    val state by service.state.collectAsStateWithLifecycle()
    when (val s = state) {
        State.Idle -> Unit
        is State.Running -> ProgressDialog(s, onCancel = service::cancel)
        is State.Finished -> SummaryDialog(s, onDismiss = service::dismiss)
        is State.Unrecognized -> UnrecognizedDialog(onDismiss = service::dismiss)
    }
}

@Composable
private fun formatName(format: ArchiveFormat?): String? = when (format) {
    ArchiveFormat.CROUTON -> "Crouton"
    ArchiveFormat.PAPRIKA -> "Paprika"
    ArchiveFormat.MELA -> "Mela"
    ArchiveFormat.RECIPEKEEPER -> "Recipe Keeper"
    ArchiveFormat.SCHEMAORG -> "schema.org"
    ArchiveFormat.MEALIE -> "Mealie"
    ArchiveFormat.UNKNOWN, null -> null
}

@Composable
private fun ProgressDialog(state: State.Running, onCancel: () -> Unit) {
    val name = formatName(state.format)
    AlertDialog(
        onDismissRequest = {},
        properties = DialogProperties(dismissOnBackPress = false, dismissOnClickOutside = false),
        icon = { Icon(Icons.Outlined.MoveToInbox, null) },
        title = { Text(if (name != null) stringResource(R.string.import_archive_title, name) else stringResource(R.string.import_archive_preparing)) },
        text = {
            Column {
                val total = state.total
                if (total != null && total > 0) {
                    LinearWavyProgressIndicator(
                        progress = { (state.done.toFloat() / total).coerceIn(0f, 1f) },
                        modifier = Modifier.fillMaxWidth(),
                    )
                } else {
                    LinearWavyProgressIndicator(Modifier.fillMaxWidth())
                }
                Spacer(Modifier.height(12.dp))
                if (state.format != null) {
                    Text(
                        when {
                            total != null && total > 0 -> stringResource(R.string.import_archive_progress_of, (state.done + 1).coerceAtMost(total), total)
                            else -> stringResource(R.string.import_archive_progress, state.done + 1)
                        },
                        style = MaterialTheme.typography.bodyMedium,
                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                    )
                }
            }
        },
        confirmButton = {},
        dismissButton = { TextButton(onClick = onCancel) { Text(stringResource(R.string.common_cancel)) } },
    )
}

@Composable
private fun SummaryDialog(state: State.Finished, onDismiss: () -> Unit) {
    AlertDialog(
        onDismissRequest = onDismiss,
        icon = { Icon(Icons.Outlined.MoveToInbox, null) },
        title = { Text(if (state.cancelled) stringResource(R.string.import_cancelled) else stringResource(R.string.import_completed)) },
        text = {
            Column(Modifier.heightIn(max = 360.dp).verticalScroll(rememberScrollState())) {
                if (state.cancelled) {
                    Text(
                        stringResource(R.string.import_cancelled_message),
                        style = MaterialTheme.typography.bodyMedium,
                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                        modifier = Modifier.padding(bottom = 8.dp),
                    )
                }
                SummaryLine(stringResource(R.string.import_summary_imported), state.imported)
                SummaryLine(stringResource(R.string.import_summary_skipped), state.skipped)
                SummaryLine(stringResource(R.string.import_summary_failed), state.failed.size)
                if (state.failed.isNotEmpty()) {
                    Spacer(Modifier.height(12.dp))
                    Text(stringResource(R.string.import_failed_list), style = MaterialTheme.typography.titleSmall)
                    Spacer(Modifier.height(4.dp))
                    state.failed.forEach {
                        Text(
                            "• $it",
                            style = MaterialTheme.typography.bodyMedium,
                            color = MaterialTheme.colorScheme.onSurfaceVariant,
                        )
                    }
                }
            }
        },
        confirmButton = { TextButton(onClick = onDismiss) { Text(stringResource(R.string.common_done)) } },
    )
}

/** §10 step 2: "We don't recognize this file" with the supported formats; nothing else. */
@Composable
private fun UnrecognizedDialog(onDismiss: () -> Unit) {
    AlertDialog(
        onDismissRequest = onDismiss,
        icon = { Icon(Icons.Outlined.Info, null) },
        title = { Text(stringResource(R.string.import_archive_unknown_title)) },
        text = {
            Column(Modifier.heightIn(max = 360.dp).verticalScroll(rememberScrollState())) {
                Text(
                    stringResource(R.string.import_archive_unknown_message),
                    style = MaterialTheme.typography.bodyMedium,
                    modifier = Modifier.padding(bottom = 8.dp),
                )
                listOf(
                    R.string.import_archive_help_paprika,
                    R.string.import_archive_help_mela,
                    R.string.import_archive_help_recipekeeper,
                    R.string.import_archive_help_mealie,
                    R.string.import_archive_help_crouton,
                    R.string.import_archive_help_schemaorg,
                ).forEach {
                    Text(
                        "• " + stringResource(it),
                        style = MaterialTheme.typography.bodyMedium,
                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                        modifier = Modifier.padding(vertical = 2.dp),
                    )
                }
            }
        },
        confirmButton = { TextButton(onClick = onDismiss) { Text(stringResource(R.string.common_done)) } },
    )
}

@Composable
private fun SummaryLine(label: String, value: Int) {
    Text(
        stringResource(R.string.import_summary_line, label, value),
        style = MaterialTheme.typography.bodyLarge,
        modifier = Modifier.padding(vertical = 2.dp),
    )
}
