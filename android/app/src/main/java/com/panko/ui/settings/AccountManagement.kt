@file:OptIn(androidx.compose.material3.ExperimentalMaterial3ExpressiveApi::class)

package com.panko.ui.settings

import android.content.ClipData
import android.content.ClipboardManager
import android.content.Context
import android.content.Intent
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.selection.selectable
import androidx.compose.foundation.selection.selectableGroup
import androidx.compose.foundation.selection.toggleable
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.text.input.rememberTextFieldState
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.outlined.Logout
import androidx.compose.material.icons.outlined.Delete
import androidx.compose.material.icons.outlined.DriveFileRenameOutline
import androidx.compose.material.icons.outlined.Laptop
import androidx.compose.material.icons.outlined.Link
import androidx.compose.material.icons.outlined.Person
import androidx.compose.material.icons.outlined.PersonAdd
import androidx.compose.material.icons.outlined.PhoneAndroid
import androidx.compose.material.icons.outlined.PhoneIphone
import androidx.compose.material.icons.outlined.RadioButtonChecked
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Checkbox
import androidx.compose.material3.LoadingIndicator
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedSecureTextField
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.RadioButton
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalResources
import androidx.compose.ui.res.pluralStringResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import com.panko.account.ApiDevice
import com.panko.account.ApiInvite
import com.panko.account.ApiMember
import com.panko.app.R
import com.panko.core.RelativeTime
import com.panko.i18n.AppLocale
import com.panko.ui.components.rememberAppContainer
import kotlinx.coroutines.launch
import java.time.Instant
import java.time.ZoneId
import java.time.format.DateTimeFormatter
import java.time.format.FormatStyle

private fun dateOnly(ms: Long): String =
    DateTimeFormatter.ofLocalizedDate(FormatStyle.MEDIUM).withLocale(AppLocale.locale())
        .format(Instant.ofEpochMilli(ms).atZone(ZoneId.systemDefault()))

private fun dateTime(ms: Long): String =
    DateTimeFormatter.ofLocalizedDateTime(FormatStyle.MEDIUM, FormatStyle.SHORT).withLocale(AppLocale.locale())
        .format(Instant.ofEpochMilli(ms).atZone(ZoneId.systemDefault()))

/** Opens the share sheet with an invitation link and copies it (it's only shown once). */
internal fun shareInvite(context: Context, spaceName: String, url: String) {
    (context.getSystemService(Context.CLIPBOARD_SERVICE) as? ClipboardManager)
        ?.setPrimaryClip(ClipData.newPlainText(AppLocale.str(R.string.spaces_invite_link), url))
    context.startActivity(
        Intent.createChooser(
            Intent(Intent.ACTION_SEND).setType("text/plain")
                .putExtra(Intent.EXTRA_TEXT, AppLocale.str(R.string.spaces_invite_share_text, spaceName, url)),
            AppLocale.str(R.string.spaces_invite_chooser, spaceName),
        ),
    )
}

// ------------------------------------------------------------------ space detail

/**
 * Settings → Account → a space: name (owner renames), members (owner changes roles or removes them),
 * pending invitations (editors and owners create and revoke them), leave and delete.
 */
@Composable
fun SpaceScreen(spaceId: String, onBack: () -> Unit) {
    val container = rememberAppContainer()
    val account = container.account
    val state by account.state.collectAsStateWithLifecycle()
    val spaces by account.spaces.collectAsStateWithLifecycle(initialValue = null)
    val active by account.activeSpace.collectAsStateWithLifecycle(initialValue = null)
    val snackbar = com.panko.ui.components.LocalAppSnackbar.current
    val scope = rememberCoroutineScope()
    val context = LocalContext.current
    val res = LocalResources.current
    val space = spaces?.firstOrNull { it.spaceId == spaceId }
    var reload by remember { mutableIntStateOf(0) }
    var members by remember { mutableStateOf<List<ApiMember>?>(null) }
    var invites by remember { mutableStateOf<List<ApiInvite>?>(null) }
    var loadError by remember { mutableStateOf<String?>(null) }
    var renaming by remember { mutableStateOf(false) }
    var memberMenu by remember { mutableStateOf<ApiMember?>(null) }
    var removing by remember { mutableStateOf<ApiMember?>(null) }
    var inviteDialog by remember { mutableStateOf(false) }
    var revoking by remember { mutableStateOf<ApiInvite?>(null) }
    var leaving by remember { mutableStateOf(false) }
    var deleting by remember { mutableStateOf(false) }

    // The space disappeared (left, deleted, removed from it): back to Account.
    LaunchedEffect(spaces, space) { if (spaces != null && space == null) onBack() }
    if (space == null) {
        SettingsScaffold(stringResource(R.string.spaces_title), onBack, snackbar) {}
        return
    }
    val shared = space.kind != "personal"
    val owner = space.role == "owner"
    val canInvite = shared && space.role != "viewer"

    LaunchedEffect(spaceId, reload, space.memberCount, space.role) {
        loadError = null
        runCatching { account.members(spaceId) }.onSuccess { members = it }.onFailure { loadError = errorText(it) }
        if (canInvite) invites = runCatching { account.invites(spaceId) }.getOrNull()
    }

    fun act(done: String, block: suspend () -> Unit) {
        scope.launch {
            runCatching { block() }
                .onSuccess { reload++; snackbar.showSnackbar(done) }
                .onFailure { snackbar.showSnackbar(errorText(it)) }
        }
    }

    SettingsScaffold(space.name, onBack, snackbar) {
        SettingsGroup {
            SettingsNavRow(
                space.name,
                if (shared) Icons.Outlined.DriveFileRenameOutline else Icons.Outlined.Person,
                value = stringResource(if (shared) R.string.spaces_shared else R.string.spaces_personal) + " · " + roleLabel(space.role),
                subtitle = if (shared) null else stringResource(R.string.spaces_personal_description),
                showChevron = owner && shared,
            ) { if (owner && shared) renaming = true }
            SettingsDivider()
            SettingsNavRow(
                stringResource(if (space.spaceId == active) R.string.spaces_active else R.string.spaces_use),
                Icons.Outlined.RadioButtonChecked,
                trailing = { RadioButton(selected = space.spaceId == active, onClick = null) },
            ) { if (space.spaceId != active) scope.launch { account.setActiveSpace(space.spaceId) } }
        }

        SettingsGroup(stringResource(R.string.spaces_members)) {
            val list = members
            when {
                list == null && loadError != null -> SettingsNavRow(loadError!!, Icons.Outlined.Person, subtitle = stringResource(R.string.spaces_retry)) { reload++ }
                list == null -> SettingsBlock { LoadingIndicator(Modifier.align(Alignment.CenterHorizontally)) }
                else -> list.forEachIndexed { i, m ->
                    if (i > 0) SettingsDivider()
                    val me = m.userId == state.user?.id
                    SettingsNavRow(
                        m.name.ifBlank { m.email ?: "?" } + if (me) " · " + stringResource(R.string.spaces_member_you) else "",
                        Icons.Outlined.Person,
                        value = roleLabel(m.role),
                        subtitle = listOfNotNull(m.email, stringResource(R.string.spaces_member_since, dateOnly(m.joinedAt))).joinToString(" · "),
                        showChevron = owner && shared && !me,
                    ) { if (owner && shared && !me) memberMenu = m }
                }
            }
        }

        if (canInvite) {
            SettingsGroup(stringResource(R.string.spaces_invites), footer = stringResource(R.string.spaces_invites_footer)) {
                SettingsNavRow(stringResource(R.string.spaces_invite), Icons.Outlined.PersonAdd) { inviteDialog = true }
                invites?.forEach { inv ->
                    SettingsDivider()
                    SettingsNavRow(
                        roleLabel(inv.role) + " · " + pluralStringResource(R.plurals.spaces_invite_uses, inv.maxUses, inv.uses, inv.maxUses),
                        Icons.Outlined.Link,
                        value = stringResource(R.string.spaces_invite_created_by, inv.createdBy?.name.orEmpty().ifBlank { "?" }, dateTime(inv.expiresAt)),
                        subtitle = stringResource(R.string.spaces_invite_tap_to_revoke),
                    ) { revoking = inv }
                }
            }
        }

        if (shared) {
            SettingsGroup {
                SettingsNavRow(stringResource(R.string.spaces_leave), Icons.AutoMirrored.Outlined.Logout) { leaving = true }
                if (owner) {
                    SettingsDivider()
                    SettingsNavRow(stringResource(R.string.spaces_delete), Icons.Outlined.Delete) { deleting = true }
                }
            }
        }
    }

    if (renaming) {
        com.panko.ui.components.NameDialog(stringResource(R.string.spaces_rename), space.name, stringResource(R.string.common_save), { renaming = false }, { name ->
            renaming = false
            act(res.getString(R.string.spaces_renamed)) { account.renameSpace(space.spaceId, name) }
        })
    }

    memberMenu?.let { m ->
        var role by remember(m) { mutableStateOf(m.role) }
        AlertDialog(
            onDismissRequest = { memberMenu = null },
            title = { Text(stringResource(R.string.spaces_member_role_of, m.name)) },
            text = {
                Column(Modifier.selectableGroup()) {
                    listOf("owner", "editor", "viewer").forEach { r ->
                        Row(
                            Modifier.fillMaxWidth().selectable(selected = role == r, role = Role.RadioButton) { role = r }.padding(vertical = 4.dp),
                            verticalAlignment = Alignment.CenterVertically,
                        ) {
                            RadioButton(selected = role == r, onClick = null)
                            Text(roleLabel(r), Modifier.padding(start = 12.dp))
                        }
                    }
                    TextButton(onClick = { memberMenu = null; removing = m }) {
                        Text(stringResource(R.string.spaces_member_remove, m.name), color = MaterialTheme.colorScheme.error)
                    }
                }
            },
            confirmButton = {
                TextButton(enabled = role != m.role, onClick = {
                    memberMenu = null
                    act(res.getString(R.string.spaces_member_role_changed)) { account.setMemberRole(space.spaceId, m.userId, role) }
                }) { Text(stringResource(R.string.common_save)) }
            },
            dismissButton = { TextButton(onClick = { memberMenu = null }) { Text(stringResource(R.string.common_cancel)) } },
        )
    }

    removing?.let { m ->
        ConfirmDialog(
            title = stringResource(R.string.spaces_member_remove_title, m.name),
            text = stringResource(R.string.spaces_member_remove_text),
            action = stringResource(R.string.common_remove),
            onDismiss = { removing = null },
        ) {
            removing = null
            act(res.getString(R.string.spaces_member_removed, m.name)) { account.removeMember(space.spaceId, m.userId) }
        }
    }

    revoking?.let { inv ->
        ConfirmDialog(
            title = stringResource(R.string.spaces_invite_revoke_title),
            text = stringResource(R.string.spaces_invite_revoke_text),
            action = stringResource(R.string.spaces_invite_revoke),
            onDismiss = { revoking = null },
        ) {
            revoking = null
            act(res.getString(R.string.spaces_invite_revoked)) { account.revokeInvite(space.spaceId, inv.id) }
        }
    }

    if (leaving) {
        ConfirmDialog(
            title = stringResource(R.string.spaces_leave_title, space.name),
            text = stringResource(R.string.spaces_leave_text),
            action = stringResource(R.string.spaces_leave),
            onDismiss = { leaving = false },
        ) {
            leaving = false
            scope.launch {
                runCatching { account.leaveSpace(space.spaceId) }
                    .onSuccess { snackbar.showSnackbar(res.getString(R.string.spaces_left, space.name)) }
                    .onFailure { snackbar.showSnackbar(errorText(it)) }
            }
        }
    }

    if (deleting) {
        ConfirmDialog(
            title = stringResource(R.string.spaces_delete_title, space.name),
            text = stringResource(R.string.spaces_delete_text),
            action = stringResource(R.string.spaces_delete),
            onDismiss = { deleting = false },
        ) {
            deleting = false
            scope.launch {
                runCatching { account.deleteSpace(space.spaceId) }
                    .onSuccess { snackbar.showSnackbar(res.getString(R.string.spaces_deleted)) }
                    .onFailure { snackbar.showSnackbar(errorText(it)) }
            }
        }
    }

    if (inviteDialog) {
        InviteDialog(
            roles = if (owner) listOf("editor", "viewer", "owner") else listOf("editor", "viewer"),
            onDismiss = { inviteDialog = false },
        ) { role, days, uses ->
            inviteDialog = false
            scope.launch {
                runCatching { account.createInvite(space.spaceId, role, maxUses = uses, expiresInHours = days * 24) }
                    .onSuccess { inv ->
                        reload++
                        inv.url?.let { shareInvite(context, space.name, it) }
                        snackbar.showSnackbar(res.getString(R.string.spaces_invite_copied))
                    }
                    .onFailure { snackbar.showSnackbar(errorText(it)) }
            }
        }
    }
}

/** New invitation: role, days until it expires and number of uses. */
@Composable
private fun InviteDialog(roles: List<String>, onDismiss: () -> Unit, onCreate: (role: String, days: Int, uses: Int) -> Unit) {
    var role by remember { mutableStateOf(roles.first()) }
    var days by remember { mutableStateOf("7") }
    var uses by remember { mutableStateOf("1") }
    val d = days.toIntOrNull()?.takeIf { it in 1..30 }
    val u = uses.toIntOrNull()?.takeIf { it in 1..50 }
    AlertDialog(
        onDismissRequest = onDismiss,
        title = { Text(stringResource(R.string.spaces_invite)) },
        text = {
            Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                Text(stringResource(R.string.spaces_invite_choose_role), style = MaterialTheme.typography.bodyMedium)
                Column(Modifier.selectableGroup()) {
                    roles.forEach { r ->
                        Row(
                            Modifier.fillMaxWidth().selectable(selected = role == r, role = Role.RadioButton) { role = r }.padding(vertical = 2.dp),
                            verticalAlignment = Alignment.CenterVertically,
                        ) {
                            RadioButton(selected = role == r, onClick = null)
                            Text(roleLabel(r), Modifier.padding(start = 12.dp))
                        }
                    }
                }
                Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    OutlinedTextField(
                        days, { days = it.filter(Char::isDigit).take(2) },
                        label = { Text(stringResource(R.string.spaces_invite_days)) },
                        singleLine = true, isError = d == null,
                        keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Number),
                        modifier = Modifier.weight(1f),
                    )
                    OutlinedTextField(
                        uses, { uses = it.filter(Char::isDigit).take(2) },
                        label = { Text(stringResource(R.string.spaces_invite_max_uses)) },
                        singleLine = true, isError = u == null,
                        keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Number),
                        modifier = Modifier.weight(1f),
                    )
                }
            }
        },
        confirmButton = {
            TextButton(enabled = d != null && u != null, onClick = { onCreate(role, d!!, u!!) }) { Text(stringResource(R.string.spaces_invite_create)) }
        },
        dismissButton = { TextButton(onClick = onDismiss) { Text(stringResource(R.string.common_cancel)) } },
    )
}

@Composable
internal fun ConfirmDialog(title: String, text: String, action: String, onDismiss: () -> Unit, onConfirm: () -> Unit) {
    AlertDialog(
        onDismissRequest = onDismiss,
        title = { Text(title) },
        text = { Text(text) },
        confirmButton = { TextButton(onClick = onConfirm) { Text(action, color = MaterialTheme.colorScheme.error) } },
        dismissButton = { TextButton(onClick = onDismiss) { Text(stringResource(R.string.common_cancel)) } },
    )
}

// ------------------------------------------------------------------ devices

/** Settings → Account → Devices: every device signed in to the account; sign out any other one. */
@Composable
fun DevicesScreen(onBack: () -> Unit) {
    val account = rememberAppContainer().account
    val snackbar = com.panko.ui.components.LocalAppSnackbar.current
    val scope = rememberCoroutineScope()
    val res = LocalResources.current
    var devices by remember { mutableStateOf<List<ApiDevice>?>(null) }
    var error by remember { mutableStateOf<String?>(null) }
    var reload by remember { mutableIntStateOf(0) }
    var revoking by remember { mutableStateOf<ApiDevice?>(null) }
    LaunchedEffect(reload) {
        error = null
        runCatching { account.devices() }.onSuccess { devices = it }.onFailure { error = errorText(it) }
    }
    SettingsScaffold(stringResource(R.string.devices_title), onBack, snackbar) {
        SettingsGroup(footer = stringResource(R.string.devices_footer)) {
            val list = devices
            when {
                list == null && error != null -> SettingsNavRow(error!!, Icons.Outlined.PhoneAndroid, subtitle = stringResource(R.string.spaces_retry)) { reload++ }
                list == null -> SettingsBlock { LoadingIndicator(Modifier.align(Alignment.CenterHorizontally)) }
                else -> list.sortedByDescending { it.current }.forEachIndexed { i, d ->
                    if (i > 0) SettingsDivider()
                    val platform = when (d.platform) { "ios" -> "iPhone/iPad"; "android" -> "Android"; "web" -> "Web"; else -> d.platform }
                    SettingsNavRow(
                        d.name.ifBlank { platform } + if (d.current) " · " + stringResource(R.string.devices_current) else "",
                        when (d.platform) { "ios" -> Icons.Outlined.PhoneIphone; "android" -> Icons.Outlined.PhoneAndroid; else -> Icons.Outlined.Laptop },
                        value = platform + " · " + stringResource(R.string.devices_last_used, RelativeTime.format(d.lastSeenAt ?: d.createdAt, System.currentTimeMillis())),
                        subtitle = if (d.current) null else stringResource(R.string.devices_tap_to_sign_out),
                    ) { if (!d.current) revoking = d }
                }
            }
        }
    }
    revoking?.let { d ->
        ConfirmDialog(
            title = stringResource(R.string.devices_sign_out_title, d.name),
            text = stringResource(R.string.devices_sign_out_text),
            action = stringResource(R.string.account_sign_out),
            onDismiss = { revoking = null },
        ) {
            revoking = null
            scope.launch {
                runCatching { account.revokeDevice(d.id) }
                    .onSuccess { reload++; snackbar.showSnackbar(res.getString(R.string.devices_signed_out, d.name)) }
                    .onFailure { snackbar.showSnackbar(errorText(it)) }
            }
        }
    }
}

// ------------------------------------------------------------------ profile dialogs

/** Name shown to the people in your shared spaces. */
@Composable
internal fun EditNameDialog(current: String, onDismiss: () -> Unit) {
    val account = rememberAppContainer().account
    val scope = rememberCoroutineScope()
    val snackbar = com.panko.ui.components.LocalAppSnackbar.current
    val res = LocalResources.current
    var name by remember { mutableStateOf(current) }
    AlertDialog(
        onDismissRequest = onDismiss,
        title = { Text(stringResource(R.string.account_name)) },
        text = {
            Column {
                Text(stringResource(R.string.account_profile_name_description), style = MaterialTheme.typography.bodyMedium)
                OutlinedTextField(name, { name = it.take(100) }, singleLine = true, modifier = Modifier.fillMaxWidth().padding(top = 12.dp))
            }
        },
        confirmButton = {
            TextButton(enabled = name.isNotBlank() && name.trim() != current, onClick = {
                onDismiss()
                scope.launch {
                    runCatching { account.updateProfile(name = name.trim()) }
                        .onSuccess { snackbar.showSnackbar(res.getString(R.string.account_profile_name_saved)) }
                        .onFailure { snackbar.showSnackbar(errorText(it)) }
                }
            }) { Text(stringResource(R.string.common_save)) }
        },
        dismissButton = { TextButton(onClick = onDismiss) { Text(stringResource(R.string.common_cancel)) } },
    )
}

/** Units the server converts imported recipes to (metric / imperial). */
@Composable
internal fun ImportUnitsDialog(current: String?, onDismiss: () -> Unit) {
    val account = rememberAppContainer().account
    val scope = rememberCoroutineScope()
    val snackbar = com.panko.ui.components.LocalAppSnackbar.current
    val res = LocalResources.current
    AlertDialog(
        onDismissRequest = onDismiss,
        title = { Text(stringResource(R.string.account_profile_units)) },
        text = {
            Column(Modifier.selectableGroup()) {
                Text(stringResource(R.string.account_profile_units_description), style = MaterialTheme.typography.bodyMedium, modifier = Modifier.padding(bottom = 8.dp))
                listOf("metric" to R.string.account_units_metric, "imperial" to R.string.account_units_imperial).forEach { (v, label) ->
                    Row(
                        Modifier.fillMaxWidth().selectable(selected = (current ?: "metric") == v, role = Role.RadioButton) {
                            onDismiss()
                            if (v != current) scope.launch {
                                runCatching { account.updateProfile(units = v) }
                                    .onSuccess { snackbar.showSnackbar(res.getString(R.string.account_profile_units_saved)) }
                                    .onFailure { snackbar.showSnackbar(errorText(it)) }
                            }
                        }.padding(vertical = 6.dp),
                        verticalAlignment = Alignment.CenterVertically,
                    ) {
                        RadioButton(selected = (current ?: "metric") == v, onClick = null)
                        Text(stringResource(label), Modifier.padding(start = 12.dp))
                    }
                }
            }
        },
        confirmButton = { TextButton(onClick = onDismiss) { Text(stringResource(R.string.common_close)) } },
    )
}

/** Change password: current + new twice. The server signs out the other devices. */
@Composable
internal fun ChangePasswordDialog(onDismiss: () -> Unit) {
    val account = rememberAppContainer().account
    val scope = rememberCoroutineScope()
    val snackbar = com.panko.ui.components.LocalAppSnackbar.current
    val res = LocalResources.current
    val current = rememberTextFieldState()
    val new = rememberTextFieldState()
    val repeat = rememberTextFieldState()
    var busy by remember { mutableStateOf(false) }
    var error by remember { mutableStateOf<String?>(null) }
    val mismatch = repeat.text.isNotEmpty() && repeat.text.toString() != new.text.toString()
    AlertDialog(
        onDismissRequest = { if (!busy) onDismiss() },
        title = { Text(stringResource(R.string.account_password_change)) },
        text = {
            Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                Text(stringResource(R.string.account_password_footer), style = MaterialTheme.typography.bodyMedium)
                OutlinedSecureTextField(state = current, label = { Text(stringResource(R.string.account_password_current)) }, modifier = Modifier.fillMaxWidth())
                OutlinedSecureTextField(
                    state = new, label = { Text(stringResource(R.string.account_password_new)) },
                    supportingText = { Text(stringResource(R.string.account_password_min)) }, modifier = Modifier.fillMaxWidth(),
                )
                OutlinedSecureTextField(
                    state = repeat, label = { Text(stringResource(R.string.account_password_repeat)) }, isError = mismatch,
                    supportingText = if (mismatch) ({ Text(stringResource(R.string.account_password_mismatch)) }) else null,
                    modifier = Modifier.fillMaxWidth(),
                )
                error?.let { Text(it, color = MaterialTheme.colorScheme.error, style = MaterialTheme.typography.bodySmall) }
            }
        },
        confirmButton = {
            TextButton(
                enabled = !busy && current.text.isNotEmpty() && new.text.length >= 10 && repeat.text.toString() == new.text.toString(),
                onClick = {
                    busy = true
                    error = null
                    scope.launch {
                        runCatching { account.changePassword(current.text.toString(), new.text.toString()) }
                            .onSuccess {
                                onDismiss()
                                snackbar.showSnackbar(res.getString(R.string.account_password_changed))
                            }
                            .onFailure { error = errorText(it) }
                        busy = false
                    }
                },
            ) { Text(stringResource(R.string.account_password_save)) }
        },
        dismissButton = { TextButton(onClick = onDismiss, enabled = !busy) { Text(stringResource(R.string.common_cancel)) } },
    )
}

/** Verify the email by pasting the link (or its code) from the email, as on iOS. */
@Composable
internal fun VerifyCodeDialog(onDismiss: () -> Unit) {
    val account = rememberAppContainer().account
    val scope = rememberCoroutineScope()
    val snackbar = com.panko.ui.components.LocalAppSnackbar.current
    val res = LocalResources.current
    var code by remember { mutableStateOf("") }
    var busy by remember { mutableStateOf(false) }
    var error by remember { mutableStateOf<String?>(null) }
    AlertDialog(
        onDismissRequest = { if (!busy) onDismiss() },
        title = { Text(stringResource(R.string.account_verify_title)) },
        text = {
            Column {
                Text(stringResource(R.string.account_verify_code_text), style = MaterialTheme.typography.bodyMedium)
                OutlinedTextField(
                    code, { code = it; error = null },
                    label = { Text(stringResource(R.string.account_verify_code_label)) },
                    singleLine = true, isError = error != null,
                    supportingText = error?.let { e -> { Text(e) } },
                    keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Uri),
                    modifier = Modifier.fillMaxWidth().padding(top = 12.dp),
                )
            }
        },
        confirmButton = {
            TextButton(enabled = code.isNotBlank() && !busy, onClick = {
                val token = com.panko.account.AccountService.verifyEmailToken(code.trim())
                    ?: runCatching { android.net.Uri.parse(code.trim()).getQueryParameter("token") }.getOrNull()
                    ?: code.trim()
                busy = true
                scope.launch {
                    runCatching { account.verifyEmail(token) }
                        .onSuccess { onDismiss(); snackbar.showSnackbar(res.getString(R.string.account_verify_done)) }
                        .onFailure { error = if ((it as? com.panko.account.ApiException)?.status in 400..499) res.getString(R.string.account_verify_invalid) else errorText(it) }
                    busy = false
                }
            }) { Text(stringResource(R.string.account_verify_action)) }
        },
        dismissButton = { TextButton(onClick = onDismiss, enabled = !busy) { Text(stringResource(R.string.common_cancel)) } },
    )
}

/**
 * Delete the account on the server. Strong confirmation: the password, plus ticking that it can't be undone.
 * Then [DeletedAccountHost] asks, as signing out does, whether to keep a copy on this device.
 */
@Composable
internal fun DeleteAccountDialog(onDismiss: () -> Unit) {
    val account = rememberAppContainer().account
    val scope = rememberCoroutineScope()
    val snackbar = com.panko.ui.components.LocalAppSnackbar.current
    val res = LocalResources.current
    val password = rememberTextFieldState()
    var understood by remember { mutableStateOf(false) }
    var busy by remember { mutableStateOf(false) }
    var error by remember { mutableStateOf<String?>(null) }
    AlertDialog(
        onDismissRequest = { if (!busy) onDismiss() },
        icon = { androidx.compose.material3.Icon(Icons.Outlined.Delete, null, tint = MaterialTheme.colorScheme.error) },
        title = { Text(stringResource(R.string.account_delete_title)) },
        text = {
            Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                Text(stringResource(R.string.account_delete_text), style = MaterialTheme.typography.bodyMedium)
                OutlinedSecureTextField(state = password, label = { Text(stringResource(R.string.account_password)) }, modifier = Modifier.fillMaxWidth())
                Row(
                    Modifier.fillMaxWidth().toggleable(value = understood, role = Role.Checkbox) { understood = it },
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    Checkbox(checked = understood, onCheckedChange = null)
                    Text(stringResource(R.string.account_delete_understood), Modifier.padding(start = 12.dp), style = MaterialTheme.typography.bodyMedium)
                }
                error?.let { Text(it, color = MaterialTheme.colorScheme.error, style = MaterialTheme.typography.bodySmall) }
            }
        },
        confirmButton = {
            TextButton(enabled = !busy && understood && password.text.isNotEmpty(), onClick = {
                busy = true
                error = null
                scope.launch {
                    runCatching { account.deleteAccount(password.text.toString()) }
                        .onSuccess { onDismiss() }
                        .onFailure {
                            error = if ((it as? com.panko.account.ApiException)?.code == "transfer_ownership_required") res.getString(R.string.account_delete_transfer)
                            else errorText(it)
                        }
                    busy = false
                }
            }) { Text(stringResource(R.string.account_delete_action), color = MaterialTheme.colorScheme.error) }
        },
        dismissButton = { TextButton(onClick = onDismiss, enabled = !busy) { Text(stringResource(R.string.common_cancel)) } },
    )
}

/**
 * After deleting the account (at the root: the account screen is gone by then): as signing out, keep a copy of the
 * personal recipes on this device or remove the account's data. No cancel: the account no longer exists.
 */
@Composable
fun DeletedAccountHost() {
    val account = rememberAppContainer().account
    val state by account.state.collectAsStateWithLifecycle()
    if (!state.deletedPending) return
    val scope = rememberCoroutineScope()
    val snackbar = com.panko.ui.components.LocalAppSnackbar.current
    val res = LocalResources.current
    var busy by remember { mutableStateOf(false) }
    fun finish(keepCopy: Boolean) {
        busy = true
        scope.launch {
            account.finishAccountDeletion(keepCopy)
            busy = false
            snackbar.showSnackbar(res.getString(R.string.account_deleted))
        }
    }
    AlertDialog(
        onDismissRequest = {},
        properties = androidx.compose.ui.window.DialogProperties(dismissOnBackPress = false, dismissOnClickOutside = false),
        title = { Text(stringResource(R.string.account_logout_title)) },
        text = { Text(stringResource(R.string.account_logout_text)) },
        confirmButton = { TextButton(enabled = !busy, onClick = { finish(keepCopy = true) }) { Text(stringResource(R.string.account_logout_keep)) } },
        dismissButton = {
            TextButton(enabled = !busy, onClick = { finish(keepCopy = false) }) {
                Text(stringResource(R.string.account_logout_delete), color = MaterialTheme.colorScheme.error)
            }
        },
    )
}

// ------------------------------------------------------------------ verification link

/** Email verification link opened in the app (`panko://verify-email?token=` or `{PUBLIC_URL}/verify-email?token=`). */
@Composable
fun VerifyEmailHost() {
    val container = rememberAppContainer()
    val pending by container.pendingVerifyEmail.collectAsStateWithLifecycle()
    val (token, server) = pending ?: return
    var result by remember(token) { mutableStateOf<Boolean?>(null) }
    var message by remember(token) { mutableStateOf<String?>(null) }
    LaunchedEffect(token) {
        runCatching { container.account.verifyEmail(token, server) }
            .onSuccess { result = true }
            .onFailure {
                result = false
                message = if ((it as? com.panko.account.ApiException)?.status in 400..499) AppLocale.str(R.string.account_verify_invalid) else errorText(it)
            }
    }
    AlertDialog(
        onDismissRequest = { container.pendingVerifyEmail.value = null },
        title = { Text(stringResource(R.string.account_verify_title)) },
        text = {
            when (result) {
                null -> Row(verticalAlignment = Alignment.CenterVertically) {
                    LoadingIndicator()
                    Text(stringResource(R.string.account_verify_checking), Modifier.padding(start = 12.dp))
                }
                true -> Text(stringResource(R.string.account_verify_ok))
                false -> Text(message.orEmpty())
            }
        },
        confirmButton = { TextButton(onClick = { container.pendingVerifyEmail.value = null }) { Text(stringResource(R.string.common_close)) } },
    )
}
