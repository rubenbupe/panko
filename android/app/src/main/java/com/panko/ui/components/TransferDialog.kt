package com.panko.ui.components

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.selection.selectable
import androidx.compose.foundation.selection.selectableGroup
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.outlined.DriveFileMove
import androidx.compose.material.icons.outlined.FileCopy
import androidx.compose.material.icons.outlined.Group
import androidx.compose.material.icons.outlined.Person
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Icon
import androidx.compose.material3.LoadingIndicator
import androidx.compose.material3.ExperimentalMaterial3ExpressiveApi
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.RadioButton
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.res.pluralStringResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import com.panko.app.R
import com.panko.data.db.RecipeEntity
import com.panko.data.db.SpaceEntity
import com.panko.i18n.AppLocale
import com.panko.sync.SyncEngine
import com.panko.sync.TransferMode
import com.panko.sync.TransferPlan
import kotlinx.coroutines.async
import kotlinx.coroutines.launch

/** Recipes waiting for the «Move to…» / «Copy to…» picker. */
data class TransferRequest(val mode: TransferMode, val recipes: List<RecipeEntity>)

/**
 * The spaces [recipes] (all from one synced space) can be moved or copied to: the account's others where the user can
 * write. Empty (the actions are hidden) without an account, for local-only recipes or with nowhere to go.
 */
@Composable
fun rememberTransferTargets(recipes: List<RecipeEntity>): List<SpaceEntity> {
    val container = rememberAppContainer()
    val account by container.account.state.collectAsStateWithLifecycle()
    val spaces by remember { container.account.spaces }.collectAsStateWithLifecycle(initialValue = emptyList())
    val from = recipes.firstOrNull()?.spaceId?.takeIf { s -> recipes.all { it.spaceId == s } }
    return remember(account.signedIn, spaces, from) { TransferPlan.targets(from, spaces, account.signedIn) }
}

/**
 * Picks one of the account's other spaces (docs/ARCHITECTURE.md §5.10), then moves or copies the recipes there.
 * [onDone] gets the success message, [onError] the error to show; both close the dialog.
 */
@OptIn(ExperimentalMaterial3ExpressiveApi::class)
@Composable
fun TransferDialog(request: TransferRequest, onDismiss: () -> Unit, onDone: (String) -> Unit, onError: (String) -> Unit) {
    val container = rememberAppContainer()
    val scope = rememberCoroutineScope()
    val targets = rememberTransferTargets(request.recipes)
    var dest by rememberSaveable { mutableStateOf<String?>(null) }
    val chosen = targets.firstOrNull { it.spaceId == dest } ?: targets.firstOrNull()
    var busy by remember { mutableStateOf(false) }
    val move = request.mode == TransferMode.MOVE
    val count = request.recipes.size

    AlertDialog(
        onDismissRequest = { if (!busy) onDismiss() },
        icon = { Icon(if (move) Icons.AutoMirrored.Outlined.DriveFileMove else Icons.Outlined.FileCopy, null) },
        title = { Text(stringResource(if (move) R.string.transfer_move_title else R.string.transfer_copy_title)) },
        text = {
            Column(Modifier.verticalScroll(rememberScrollState())) {
                Text(
                    if (count == 1) stringResource(if (move) R.string.transfer_move_hint_one else R.string.transfer_copy_hint_one)
                    else pluralStringResource(if (move) R.plurals.transfer_move_hint else R.plurals.transfer_copy_hint, count, count),
                    style = MaterialTheme.typography.bodyMedium,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                )
                Spacer(Modifier.height(12.dp))
                Column(Modifier.selectableGroup(), verticalArrangement = Arrangement.spacedBy(2.dp)) {
                    targets.forEach { s ->
                        val selected = s.spaceId == chosen?.spaceId
                        Row(
                            Modifier.fillMaxWidth().clip(MaterialTheme.shapes.large)
                                .selectable(selected, enabled = !busy, role = Role.RadioButton) { dest = s.spaceId }
                                .padding(horizontal = 4.dp, vertical = 6.dp),
                            verticalAlignment = Alignment.CenterVertically,
                        ) {
                            RadioButton(selected = selected, onClick = null, enabled = !busy)
                            Spacer(Modifier.size(12.dp))
                            Icon(
                                if (s.kind == "personal") Icons.Outlined.Person else Icons.Outlined.Group, null,
                                Modifier.size(20.dp), tint = MaterialTheme.colorScheme.onSurfaceVariant,
                            )
                            Spacer(Modifier.size(12.dp))
                            Column(Modifier.weight(1f)) {
                                Text(s.name, style = MaterialTheme.typography.bodyLarge, maxLines = 1, overflow = TextOverflow.Ellipsis)
                                Text(
                                    stringResource(if (s.kind == "personal") R.string.spaces_kind_personal else R.string.spaces_kind_shared),
                                    style = MaterialTheme.typography.bodySmall,
                                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                                )
                            }
                        }
                    }
                }
            }
        },
        confirmButton = {
            if (busy) {
                LoadingIndicator(Modifier.size(40.dp))
            } else {
                TextButton(
                    enabled = chosen != null,
                    onClick = {
                        val target = chosen ?: return@TextButton
                        busy = true
                        scope.launch {
                            // In the app scope: leaving the screen (a moved recipe's page closes) doesn't cut it short.
                            val job = container.appScope.async { runCatching { container.transfer.run(request.recipes, target.spaceId, request.mode) } }
                            job.await().fold(
                                {
                                    onDone(AppLocale.plural(if (move) R.plurals.transfer_moved else R.plurals.transfer_copied, count, count, target.name))
                                },
                                { onError(SyncEngine.describe(it)) },
                            )
                        }
                    },
                ) { Text(stringResource(if (move) R.string.transfer_move else R.string.transfer_copy)) }
            }
        },
        dismissButton = { if (!busy) TextButton(onClick = onDismiss) { Text(stringResource(R.string.common_cancel)) } },
    )
}
