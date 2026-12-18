@file:OptIn(androidx.compose.material3.ExperimentalMaterial3ExpressiveApi::class)

package com.panko.ui.settings

import android.content.Intent
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.text.input.rememberTextFieldState
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.outlined.Logout
import androidx.compose.material.icons.outlined.AccountCircle
import androidx.compose.material.icons.outlined.Add
import androidx.compose.material.icons.outlined.CloudSync
import androidx.compose.material.icons.outlined.Group
import androidx.compose.material.icons.outlined.Hub
import androidx.compose.material.icons.outlined.Link
import androidx.compose.material.icons.outlined.MarkEmailUnread
import androidx.compose.material.icons.outlined.Person
import androidx.compose.material.icons.outlined.PersonAdd
import androidx.compose.material.icons.outlined.WarningAmber
import androidx.compose.material.icons.outlined.Badge
import androidx.compose.material.icons.outlined.Straighten
import androidx.compose.material.icons.outlined.Key
import androidx.compose.material.icons.outlined.Devices
import androidx.compose.material.icons.outlined.Download
import androidx.compose.material.icons.outlined.PersonRemove
import androidx.compose.material.icons.outlined.MarkEmailRead
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Button
import androidx.compose.material3.LoadingIndicator
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedSecureTextField
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.RadioButton
import androidx.compose.material3.SegmentedButton
import androidx.compose.material3.SegmentedButtonDefaults
import androidx.compose.material3.SingleChoiceSegmentedButtonRow
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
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
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalResources
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import com.panko.account.ApiConnection
import com.panko.account.ApiException
import com.panko.app.R
import com.panko.i18n.AppLocale
import androidx.compose.ui.res.pluralStringResource
import androidx.compose.ui.res.stringResource
import com.panko.core.RelativeTime
import com.panko.data.db.SpaceEntity
import com.panko.ui.components.rememberAppContainer
import kotlinx.coroutines.launch

internal fun errorText(e: Throwable): String = when (e) {
    is ApiException -> e.message ?: AppLocale.str(R.string.account_server_error)
    is java.io.IOException -> AppLocale.str(R.string.account_connect_error)
    else -> e.message ?: AppLocale.str(R.string.account_error)
}

@Composable
internal fun roleLabel(role: String) = stringResource(
    when (role) {
        "owner" -> R.string.spaces_role_owner
        "editor" -> R.string.spaces_role_editor
        else -> R.string.spaces_role_viewer
    },
)

/**
 * Settings → Account (server): sign in / create account / recover password; with a session, profile, sync
 * status, spaces (active, create, invite, leave), MCP connections and sign out.
 */
@Composable
fun AccountScreen(onBack: () -> Unit, onOpen: (String) -> Unit) {
    val container = rememberAppContainer()
    val account = container.account
    val state by account.state.collectAsStateWithLifecycle()
    val snackbar = com.panko.ui.components.LocalAppSnackbar.current

    SettingsScaffold(stringResource(R.string.term_account), onBack, snackbar) {
        if (state.revoked) RevokedNotice()
        if (state.signedIn) SignedInContent(onOpen) else SignInForm()
    }
}

@Composable
private fun RevokedNotice() {
    val account = rememberAppContainer().account
    val scope = rememberCoroutineScope()
    SettingsGroup {
        SettingsBlock {
            Row(verticalAlignment = Alignment.CenterVertically) {
                androidx.compose.material3.Icon(Icons.Outlined.WarningAmber, null, tint = MaterialTheme.colorScheme.error)
                Spacer(Modifier.width(12.dp))
                Text(stringResource(R.string.account_revoked_title), style = MaterialTheme.typography.titleSmall)
            }
            Text(
                stringResource(R.string.account_revoked_text),
                style = MaterialTheme.typography.bodyMedium,
                color = MaterialTheme.colorScheme.onSurfaceVariant,
            )
            TextButton(onClick = { scope.launch { account.continueWithoutAccount() } }) { Text(stringResource(R.string.account_continue_without)) }
        }
    }
}

@Composable
private fun SignInForm() {
    val container = rememberAppContainer()
    val account = container.account
    val scope = rememberCoroutineScope()
    val snackbar = com.panko.ui.components.LocalAppSnackbar.current
    val pendingInvite by container.pendingInvite.collectAsStateWithLifecycle()
    var serverUrl by rememberSaveable { mutableStateOf(account.store.serverUrl) }
    var mode by rememberSaveable { mutableStateOf(if (pendingInvite != null) 1 else 0) } // 0 entrar, 1 crear, 2 recuperar
    var name by rememberSaveable { mutableStateOf("") }
    var email by rememberSaveable { mutableStateOf("") }
    val password = rememberTextFieldState()
    var busy by remember { mutableStateOf(false) }
    var openSignup by remember { mutableStateOf<Boolean?>(null) }
    val resetSentText = stringResource(R.string.account_reset_sent)
    val signedInText = stringResource(R.string.account_signed_in)

    LaunchedEffect(serverUrl) {
        openSignup = null
        if (serverUrl.length < 8) return@LaunchedEffect
        kotlinx.coroutines.delay(600)
        openSignup = runCatching { account.meta(serverUrl).openSignup }.getOrNull()
    }

    SettingsGroup {
        SettingsBlock {
            val canSignup = openSignup == true || pendingInvite != null
            SingleChoiceSegmentedButtonRow(Modifier.fillMaxWidth()) {
                val labels = listOf(stringResource(R.string.account_sign_in), stringResource(R.string.account_create))
                labels.forEachIndexed { i, label ->
                    SegmentedButton(
                        selected = mode == i || (i == 0 && mode == 2),
                        onClick = { mode = i },
                        enabled = i == 0 || canSignup,
                        shape = SegmentedButtonDefaults.itemShape(i, labels.size),
                    ) { Text(label) }
                }
            }
            if (openSignup == false && pendingInvite == null) {
                Text(
                    stringResource(R.string.account_invite_only),
                    style = MaterialTheme.typography.bodySmall,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                )
            }
            OutlinedTextField(
                value = serverUrl,
                onValueChange = { serverUrl = it },
                label = { Text(stringResource(R.string.settings_server)) },
                placeholder = { Text(stringResource(R.string.settings_server_placeholder)) },
                singleLine = true,
                keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Uri),
                modifier = Modifier.fillMaxWidth(),
            )
            if (mode == 1) {
                OutlinedTextField(
                    value = name, onValueChange = { name = it }, label = { Text(stringResource(R.string.account_name)) }, singleLine = true,
                    modifier = Modifier.fillMaxWidth(),
                )
            }
            OutlinedTextField(
                value = email, onValueChange = { email = it }, label = { Text(stringResource(R.string.account_email)) }, singleLine = true,
                keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Email),
                modifier = Modifier.fillMaxWidth(),
            )
            if (mode != 2) {
                OutlinedSecureTextField(
                    state = password,
                    label = { Text(stringResource(R.string.account_password)) },
                    supportingText = if (mode == 1) ({ Text(stringResource(R.string.account_password_min)) }) else null,
                    modifier = Modifier.fillMaxWidth(),
                )
            }
            Button(
                colors = com.panko.ui.components.accentButtonColors(),
                onClick = {
                    scope.launch {
                        busy = true
                        val result = runCatching {
                            when (mode) {
                                0 -> account.login(serverUrl, email, password.text.toString())
                                1 -> account.register(serverUrl, name, email, password.text.toString(), pendingInvite)
                                else -> account.forgotPassword(serverUrl, email)
                            }
                        }
                        busy = false
                        result.onSuccess {
                            if (mode == 2) {
                                snackbar.showSnackbar(resetSentText)
                                mode = 0
                            } else {
                                if (mode == 1) container.pendingInvite.value = null
                                snackbar.showSnackbar(signedInText)
                            }
                        }.onFailure { snackbar.showSnackbar(errorText(it)) }
                    }
                },
                enabled = !busy && serverUrl.isNotBlank() && email.isNotBlank() && (mode == 2 || password.text.isNotEmpty()) && (mode != 1 || name.isNotBlank()),
                modifier = Modifier.fillMaxWidth().heightIn(min = 48.dp),
            ) {
                if (busy) LoadingIndicator(Modifier.size(24.dp), color = MaterialTheme.colorScheme.onPrimaryContainer)
                else Text(stringResource(when (mode) { 0 -> R.string.account_sign_in; 1 -> R.string.account_create; else -> R.string.account_send_link }))
            }
            if (mode == 0) {
                TextButton(onClick = { mode = 2 }) { Text(stringResource(R.string.account_forgot)) }
            } else if (mode == 2) {
                TextButton(onClick = { mode = 0 }) { Text(stringResource(R.string.account_back_to_sign_in)) }
            }
        }
    }
}

@Composable
private fun SignedInContent(onOpen: (String) -> Unit) {
    val container = rememberAppContainer()
    val account = container.account
    val state by account.state.collectAsStateWithLifecycle()
    val user = state.user ?: return
    val status by account.sync.status.collectAsStateWithLifecycle()
    val spaces by account.spaces.collectAsStateWithLifecycle(initialValue = emptyList())
    val active by account.activeSpace.collectAsStateWithLifecycle(initialValue = null)
    val caps by account.capabilities.collectAsStateWithLifecycle()
    val scope = rememberCoroutineScope()
    val snackbar = com.panko.ui.components.LocalAppSnackbar.current
    val context = LocalContext.current
    val contextRes = LocalResources.current
    var logoutDialog by remember { mutableStateOf(false) }
    var newSpaceDialog by remember { mutableStateOf(false) }
    var editName by remember { mutableStateOf(false) }
    var editUnits by remember { mutableStateOf(false) }
    var changePassword by remember { mutableStateOf(false) }
    var verifyCode by remember { mutableStateOf(false) }
    var deleteAccount by remember { mutableStateOf(false) }
    val exportDone = stringResource(R.string.account_export_done)
    val exportLauncher = androidx.activity.compose.rememberLauncherForActivityResult(
        androidx.activity.result.contract.ActivityResultContracts.CreateDocument("application/octet-stream"),
    ) { uri ->
        if (uri == null) return@rememberLauncherForActivityResult
        scope.launch {
            snackbar.showSnackbar(contextRes.getString(R.string.account_export_progress))
            val result = runCatching {
                kotlinx.coroutines.withContext(kotlinx.coroutines.Dispatchers.IO) {
                    context.contentResolver.openOutputStream(uri)?.use { account.exportData(it) } ?: error(contextRes.getString(R.string.account_error))
                }
            }
            snackbar.currentSnackbarData?.dismiss()
            snackbar.showSnackbar(result.fold({ exportDone }, ::errorText))
        }
    }
    var connections by remember { mutableStateOf<List<ApiConnection>?>(null) }
    var revoke by remember { mutableStateOf<ApiConnection?>(null) }
    var issues by remember { mutableStateOf<List<Pair<String, String>>?>(null) }

    LaunchedEffect(user.id) {
        runCatching { account.refreshMe() }
        runCatching { account.refreshSpaces() }
        connections = runCatching { account.connections() }.getOrNull()
    }

    SettingsGroup {
        SettingsNavRow(user.name.ifBlank { user.email }, Icons.Outlined.AccountCircle, value = user.email, subtitle = state.serverUrl) { editName = true }
        if (!user.emailVerified) {
            SettingsDivider()
            val verificationSent = stringResource(R.string.account_verification_sent)
            SettingsNavRow(stringResource(R.string.account_unverified), Icons.Outlined.MarkEmailUnread, subtitle = stringResource(R.string.account_unverified_subtitle)) {
                scope.launch {
                    snackbar.showSnackbar(runCatching { account.resendVerification() }.fold({ verificationSent }, ::errorText))
                }
            }
            SettingsDivider()
            SettingsNavRow(stringResource(R.string.account_verify_with_code), Icons.Outlined.MarkEmailRead) { verifyCode = true }
        }
    }

    SettingsGroup(stringResource(R.string.account_profile)) {
        SettingsNavRow(stringResource(R.string.account_name), Icons.Outlined.Badge, value = user.name.ifBlank { "—" }) { editName = true }
        SettingsDivider()
        SettingsNavRow(
            stringResource(R.string.account_profile_units), Icons.Outlined.Straighten,
            value = stringResource(if (user.units == "imperial") R.string.account_units_imperial else R.string.account_units_metric),
        ) { editUnits = true }
        SettingsDivider()
        SettingsNavRow(stringResource(R.string.account_password_change), Icons.Outlined.Key) { changePassword = true }
        SettingsDivider()
        SettingsNavRow(stringResource(R.string.devices_title), Icons.Outlined.Devices, showChevron = true) {
            onOpen(com.panko.ui.navigation.Routes.SETTINGS_DEVICES)
        }
    }

    val syncedText = stringResource(R.string.settings_synced)
    SettingsGroup(stringResource(R.string.settings_sync_title)) {
        SettingsNavRow(
            stringResource(if (status.running) R.string.settings_syncing else R.string.account_sync_now),
            Icons.Outlined.CloudSync,
            value = when {
                status.lastError != null -> status.lastError
                status.lastSyncAt > 0 -> stringResource(R.string.settings_last_sync, RelativeTime.format(status.lastSyncAt, System.currentTimeMillis()))
                else -> stringResource(R.string.settings_never_synced)
            },
            enabled = !status.running,
        ) {
            scope.launch { account.sync.syncAll()?.let { snackbar.showSnackbar(it) } ?: snackbar.showSnackbar(syncedText) }
        }
        // Problems that don't block the rest (e.g. a photo the server doesn't accept): visible here.
        val issueCount by remember { container.database.syncDao().observeIssueCount() }.collectAsStateWithLifecycle(0)
        if (issueCount > 0) {
            SettingsDivider()
            SettingsNavRow(
                pluralStringResource(R.plurals.account_sync_issues, issueCount, issueCount),
                Icons.Outlined.WarningAmber,
                subtitle = stringResource(R.string.account_tap_for_details),
            ) {
                scope.launch { issues = account.sync.issues().map(::describeIssue) }
            }
        }
    }
    issues?.let { list ->
        AlertDialog(
            onDismissRequest = { issues = null },
            title = { Text(stringResource(R.string.account_issues_title)) },
            text = {
                Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
                    list.take(20).forEach { (name, why) ->
                        Column {
                            Text(name, style = MaterialTheme.typography.bodyLarge)
                            Text(why, style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
                        }
                    }
                    if (list.size > 20) Text(pluralStringResource(R.plurals.account_issues_more, list.size - 20, list.size - 20))
                    Text(stringResource(R.string.account_issues_footer), style = MaterialTheme.typography.bodySmall)
                }
            },
            confirmButton = { TextButton(onClick = { issues = null }) { Text(stringResource(R.string.common_close)) } },
        )
    }

    SettingsGroup(stringResource(R.string.spaces_title)) {
        spaces.forEachIndexed { i, s ->
            if (i > 0) SettingsDivider()
            SettingsNavRow(
                s.name,
                if (s.kind == "personal") Icons.Outlined.Person else Icons.Outlined.Group,
                value = listOfNotNull(
                    stringResource(if (s.kind == "personal") R.string.spaces_kind_personal else R.string.spaces_kind_shared),
                    roleLabel(s.role),
                    if (s.memberCount > 1) pluralStringResource(R.plurals.spaces_members_count, s.memberCount, s.memberCount) else null,
                ).joinToString(" · "),
                trailing = {
                    RadioButton(selected = s.spaceId == active, onClick = { scope.launch { account.setActiveSpace(s.spaceId) } })
                },
                showChevron = true,
            ) { onOpen(com.panko.ui.navigation.Routes.space(s.spaceId)) }
        }
        if (spaces.isNotEmpty()) SettingsDivider()
        SettingsNavRow(stringResource(R.string.spaces_new_shared), Icons.Outlined.Add) { newSpaceDialog = true }
    }

    SettingsGroup(
        stringResource(R.string.connections_title),
        footer = caps.mcpUrl?.let { stringResource(R.string.connections_footer_url, it) } ?: stringResource(R.string.connections_footer),
    ) {
        val list = connections
        when {
            list == null -> SettingsNavRow(stringResource(R.string.connections_load_error), Icons.Outlined.Hub) {
                scope.launch { connections = runCatching { account.connections() }.getOrNull() }
            }
            list.isEmpty() -> SettingsNavRow(stringResource(R.string.connections_none), Icons.Outlined.Hub) {}
            else -> list.forEachIndexed { i, c ->
                if (i > 0) SettingsDivider()
                SettingsNavRow(
                    c.clientName.ifBlank { stringResource(R.string.connections_default_name) }, Icons.Outlined.Hub,
                    value = c.lastUsedAt?.let { stringResource(R.string.connections_last_used, RelativeTime.format(it, System.currentTimeMillis())) }
                        ?: stringResource(R.string.connections_unused),
                    subtitle = stringResource(R.string.connections_tap_to_revoke),
                ) { revoke = c }
            }
        }
    }

    SettingsGroup(stringResource(R.string.account_data_title), footer = stringResource(R.string.account_export_footer)) {
        SettingsNavRow(stringResource(R.string.account_export), Icons.Outlined.Download) {
            exportLauncher.launch("panko-" + java.time.LocalDate.now() + ".panko")
        }
    }

    SettingsGroup {
        SettingsNavRow(stringResource(R.string.account_sign_out), Icons.AutoMirrored.Outlined.Logout) { logoutDialog = true }
        SettingsDivider()
        SettingsNavRow(stringResource(R.string.account_delete), Icons.Outlined.PersonRemove) { deleteAccount = true }
    }

    if (editName) EditNameDialog(user.name) { editName = false }
    if (editUnits) ImportUnitsDialog(user.units) { editUnits = false }
    if (changePassword) ChangePasswordDialog { changePassword = false }
    if (verifyCode) VerifyCodeDialog { verifyCode = false }
    if (deleteAccount) DeleteAccountDialog { deleteAccount = false }

    if (logoutDialog) {
        val signedOutText = stringResource(R.string.account_signed_out)
        AlertDialog(
            onDismissRequest = { logoutDialog = false },
            title = { Text(stringResource(R.string.account_logout_title)) },
            text = { Text(stringResource(R.string.account_logout_text)) },
            confirmButton = {
                TextButton(onClick = {
                    logoutDialog = false
                    scope.launch { account.logout(keepCopy = true); snackbar.showSnackbar(signedOutText) }
                }) { Text(stringResource(R.string.account_logout_keep)) }
            },
            dismissButton = {
                Row {
                    TextButton(onClick = { logoutDialog = false }) { Text(stringResource(R.string.common_cancel)) }
                    TextButton(onClick = {
                        logoutDialog = false
                        scope.launch { account.logout(keepCopy = false); snackbar.showSnackbar(signedOutText) }
                    }) { Text(stringResource(R.string.account_logout_delete), color = MaterialTheme.colorScheme.error) }
                }
            },
        )
    }

    if (newSpaceDialog) {
        var name by remember { mutableStateOf("") }
        AlertDialog(
            onDismissRequest = { newSpaceDialog = false },
            title = { Text(stringResource(R.string.spaces_new_shared)) },
            text = {
                OutlinedTextField(
                    name, { name = it },
                    label = { Text(stringResource(R.string.account_name)) },
                    placeholder = { Text(stringResource(R.string.spaces_name_placeholder)) },
                    singleLine = true,
                )
            },
            confirmButton = {
                TextButton(enabled = name.isNotBlank(), onClick = {
                    newSpaceDialog = false
                    scope.launch {
                        runCatching { account.createSpace(name) }
                            .onSuccess { snackbar.showSnackbar(contextRes.getString(R.string.spaces_created, it.name)) }
                            .onFailure { snackbar.showSnackbar(errorText(it)) }
                    }
                }) { Text(stringResource(R.string.common_create)) }
            },
            dismissButton = { TextButton(onClick = { newSpaceDialog = false }) { Text(stringResource(R.string.common_cancel)) } },
        )
    }

    revoke?.let { c ->
        AlertDialog(
            onDismissRequest = { revoke = null },
            title = { Text(stringResource(R.string.connections_revoke_title, c.clientName)) },
            text = { Text(stringResource(R.string.connections_revoke_text)) },
            confirmButton = {
                TextButton(onClick = {
                    revoke = null
                    scope.launch {
                        runCatching { account.revokeConnection(c.id) }
                            .onSuccess { connections = connections?.filterNot { it.id == c.id }; snackbar.showSnackbar(contextRes.getString(R.string.connections_revoked)) }
                            .onFailure { snackbar.showSnackbar(errorText(it)) }
                    }
                }) { Text(stringResource(R.string.connections_revoke), color = MaterialTheme.colorScheme.error) }
            },
            dismissButton = { TextButton(onClick = { revoke = null }) { Text(stringResource(R.string.common_cancel)) } },
        )
    }
}

/** Internal "no server" marker (the visible text is `account_invite_no_server`). */
private const val NO_SERVER = "\u0000no_server"

/** Invitation opened from a link (`/i/{token}` or `panko://invite/{token}`): preview and accept. */
@Composable
fun InviteHost(onOpenAccount: () -> Unit) {
    val container = rememberAppContainer()
    val account = container.account
    val token by container.pendingInvite.collectAsStateWithLifecycle()
    val state by account.state.collectAsStateWithLifecycle()
    val scope = rememberCoroutineScope()
    val snackbar = com.panko.ui.components.LocalAppSnackbar.current
    val context = LocalContext.current
    val contextRes = LocalResources.current
    val t = token ?: return
    var preview by remember(t) { mutableStateOf<com.panko.account.ApiInvitePreview?>(null) }
    var error by remember(t) { mutableStateOf<String?>(null) }
    var dismissed by remember(t) { mutableStateOf(false) }
    var awaitingLogin by remember(t) { mutableStateOf(false) }
    // After signing in from the invitation: accept automatically (signing up with it already accepts it on creation).
    LaunchedEffect(state.signedIn, awaitingLogin) {
        if (state.signedIn && awaitingLogin) {
            awaitingLogin = false
            runCatching { account.acceptInvite(t) }
                .onSuccess { snackbar.showSnackbar(contextRes.getString(R.string.account_invite_joined, it.name)) }
                .onFailure { snackbar.showSnackbar(errorText(it)) }
            container.pendingInvite.value = null
        }
    }
    LaunchedEffect(t, state.serverUrl) {
        val server = state.serverUrl.ifBlank { container.pendingInviteServer ?: "" }
        if (server.isBlank()) { error = NO_SERVER; return@LaunchedEffect }
        runCatching { account.invitePreview(server, t) }.onSuccess { preview = it }.onFailure { error = errorText(it) }
    }
    if (dismissed) return
    AlertDialog(
        onDismissRequest = { dismissed = true; container.pendingInvite.value = null },
        title = {
            Text(
                preview?.takeIf { it.kind != "signup" }?.let { stringResource(R.string.account_invite_join_title, it.spaceName) }
                    ?: stringResource(R.string.account_invite_title),
            )
        },
        text = {
            Text(
                when {
                    error == NO_SERVER -> stringResource(R.string.account_invite_no_server)
                    error != null -> error!!
                    preview == null -> stringResource(R.string.common_loading)
                    !preview!!.valid -> stringResource(
                        when (preview!!.reason) {
                            "expired" -> R.string.account_invite_expired
                            "used_up" -> R.string.account_invite_used_up
                            "revoked" -> R.string.account_invite_revoked
                            else -> R.string.account_invite_invalid
                        },
                    )
                    preview!!.kind == "signup" && state.signedIn -> stringResource(R.string.account_invite_signup_signed_in)
                    preview!!.kind == "signup" -> stringResource(R.string.account_invite_signup)
                    state.signedIn -> stringResource(
                        R.string.account_invite_as_role,
                        preview!!.invitedBy ?: stringResource(R.string.account_invite_someone),
                        roleLabel(preview!!.role).lowercase(AppLocale.locale()),
                    )
                    else -> stringResource(R.string.account_invite_share, preview!!.invitedBy ?: stringResource(R.string.account_invite_someone))
                },
            )
        },
        confirmButton = {
            val p = preview
            if (error == NO_SERVER) {
                TextButton(onClick = { dismissed = true; onOpenAccount() }) { Text(stringResource(R.string.account_open_account)) }
            } else if (p != null && p.valid && !(p.kind == "signup" && state.signedIn)) {
                TextButton(onClick = {
                    if (!state.signedIn) {
                        dismissed = true
                        awaitingLogin = p.kind != "signup"
                        onOpenAccount()
                        return@TextButton
                    }
                    dismissed = true
                    scope.launch {
                        runCatching { account.acceptInvite(t) }
                            .onSuccess { snackbar.showSnackbar(contextRes.getString(R.string.account_invite_joined, it.name)); container.pendingInvite.value = null }
                            .onFailure { snackbar.showSnackbar(errorText(it)) }
                    }
                }) { Text(stringResource(if (state.signedIn) R.string.account_join else if (p.kind == "signup") R.string.account_create else R.string.account_sign_in)) }
            }
        },
        dismissButton = {
            TextButton(onClick = { dismissed = true; container.pendingInvite.value = null }) { Text(stringResource(R.string.common_close)) }
        },
    )
}

/** Problematic record → (readable name, reason). The reason is the server's message or the rejection JSON. */
private fun describeIssue(r: com.panko.data.db.SyncRecordEntity): Pair<String, String> {
    val fields = runCatching { com.panko.sync.SyncEngine.decodeFields(r.fields) }.getOrNull().orEmpty()
    fun text(k: String) = (fields[k]?.v as? kotlinx.serialization.json.JsonPrimitive)?.takeIf { it.isString }?.content
    val kind = when (r.type) {
        "recipe" -> AppLocale.str(R.string.account_issue_recipe)
        "collection" -> AppLocale.str(R.string.account_issue_folder)
        "tag" -> AppLocale.str(R.string.account_issue_tag)
        "mealPlanEntry" -> AppLocale.str(R.string.account_issue_plan)
        "shoppingItem" -> AppLocale.str(R.string.account_issue_shopping)
        "feed" -> AppLocale.str(R.string.account_issue_feed)
        else -> r.type
    }
    val name = text("title") ?: text("name") ?: text("url") ?: r.id
    val issue = r.syncIssue.orEmpty()
    val why = runCatching {
        val o = kotlinx.serialization.json.Json.parseToJsonElement(issue) as kotlinx.serialization.json.JsonObject
        (o["message"] ?: o["detail"] ?: o["reason"])?.let { (it as? kotlinx.serialization.json.JsonPrimitive)?.content ?: it.toString() }
    }.getOrNull() ?: issue
    return AppLocale.str(R.string.account_issue_item, kind, name) to why
}
