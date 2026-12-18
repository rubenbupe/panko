package com.panko.ui.discover

import com.panko.app.R
import androidx.compose.ui.res.stringResource
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Add
import androidx.compose.material.icons.outlined.Delete
import androidx.compose.material.icons.outlined.RssFeed
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.ExperimentalMaterial3ExpressiveApi
import androidx.compose.material3.LinearWavyProgressIndicator
import androidx.compose.material3.ListItem
import androidx.compose.material3.ListItemDefaults
import androidx.compose.material3.LoadingIndicator
import androidx.compose.foundation.clickable
import androidx.compose.ui.graphics.Color
import androidx.compose.material3.Button
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.SnackbarHostState
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateListOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import com.panko.core.RecipeImporter
import com.panko.data.DiscoverRepository
import com.panko.data.db.FeedEntity
import com.panko.ui.components.ConfirmDeleteDialog
import com.panko.ui.components.rememberAppContainer
import com.panko.ui.settings.SettingsDivider
import com.panko.ui.settings.SettingsGroup
import com.panko.ui.settings.SettingsScaffold
import kotlinx.coroutines.launch

/** Manage Discover feeds: list with delete, add by URL and suggestions. */
@Composable
fun FeedsScreen(onBack: () -> Unit) {
    val container = rememberAppContainer()
    val context = androidx.compose.ui.platform.LocalResources.current
    val scope = rememberCoroutineScope()
    val snackbar = com.panko.ui.components.LocalAppSnackbar.current
    val feeds by remember { container.feeds.observeFeeds() }.collectAsStateWithLifecycle(initialValue = emptyList())
    var adding by remember { mutableStateOf(false) }
    var deleting by remember { mutableStateOf<FeedEntity?>(null) }

    SettingsScaffold(stringResource(R.string.feeds_title), onBack, snackbar) {
        SettingsGroup(stringResource(R.string.feeds_your_feeds)) {
            if (feeds.isEmpty()) {
                Text(
                    stringResource(R.string.feeds_empty),
                    style = MaterialTheme.typography.bodyLarge,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                    modifier = Modifier.padding(16.dp),
                )
            }
            feeds.forEachIndexed { i, f ->
                ListItem(
                    headlineContent = { Text(f.title.ifBlank { stringResource(R.string.feeds_untitled) }, maxLines = 1, overflow = TextOverflow.Ellipsis) },
                    supportingContent = { Text(f.url, maxLines = 1, overflow = TextOverflow.Ellipsis) },
                    leadingContent = { FeedAvatar(f.title.ifBlank { f.url }, 40.dp) },
                    trailingContent = {
                        IconButton(onClick = { deleting = f }) {
                            Icon(Icons.Outlined.Delete, stringResource(R.string.feeds_delete_a11y, f.title), tint = MaterialTheme.colorScheme.error)
                        }
                    },
                    colors = ListItemDefaults.colors(containerColor = Color.Transparent),
                )
                if (i < feeds.lastIndex) SettingsDivider()
            }
            SettingsDivider(inset = false)
            ListItem(
                headlineContent = { Text(stringResource(R.string.discover_add_feed)) },
                leadingContent = { Icon(Icons.Filled.Add, null) },
                colors = ListItemDefaults.colors(
                    containerColor = Color.Transparent,
                    headlineColor = MaterialTheme.colorScheme.primary,
                    leadingIconColor = MaterialTheme.colorScheme.primary,
                ),
                modifier = Modifier.clickable { adding = true },
            )
        }
        SuggestionsCard(
            existing = feeds,
            onAdded = { name -> scope.launch { snackbar.showSnackbar(context.getString(R.string.discover_feed_added, name)) } },
            onError = { scope.launch { snackbar.showSnackbar(it) } },
            asGroup = true,
        )
    }

    if (adding) {
        AddFeedDialog(feeds, onDismiss = { adding = false }, onAdded = { name ->
            adding = false
            scope.launch { snackbar.showSnackbar(context.getString(R.string.discover_feed_added, name)) }
        })
    }
    deleting?.let { f ->
        ConfirmDeleteDialog(
            title = stringResource(R.string.feeds_unfollow_title, f.title),
            message = stringResource(R.string.feeds_unfollow_message),
            confirmLabel = stringResource(R.string.common_delete),
            onDismiss = { deleting = null },
            onConfirm = {
                deleting = null
                scope.launch { container.feeds.delete(f) }
            },
        )
    }
}

private fun host(url: String) = RecipeImporter.sourceName(url)?.lowercase()

/** Suggested feeds the user can add with one tap (they aren't added automatically). */
@OptIn(ExperimentalMaterial3ExpressiveApi::class)
@Composable
fun SuggestionsCard(existing: List<FeedEntity>, onAdded: (String) -> Unit, onError: (String) -> Unit, asGroup: Boolean = false) {
    val container = rememberAppContainer()
    val context = androidx.compose.ui.platform.LocalResources.current
    val scope = rememberCoroutineScope()
    val busy = remember { mutableStateListOf<String>() }
    val existingHosts = existing.mapNotNull { host(it.url) }.toSet()
    val pending = DiscoverRepository.suggestions.filter { host(it.url) !in existingHosts }
    if (pending.isEmpty()) return
    val content: @Composable () -> Unit = {
        Column {
            pending.forEachIndexed { i, s ->
                ListItem(
                    headlineContent = { Text(s.name) },
                    supportingContent = { Text(s.description) },
                    leadingContent = { FeedAvatar(s.name, 40.dp) },
                    colors = ListItemDefaults.colors(containerColor = Color.Transparent),
                    trailingContent = {
                    if (s.url in busy) {
                        LoadingIndicator(Modifier.size(40.dp))
                    } else {
                        androidx.compose.material3.Button(colors = com.panko.ui.components.neutralButtonColors(), onClick = {
                            busy += s.url
                            scope.launch {
                                runCatching { container.discover.addFeed(s.url, existing) }
                                    .onSuccess { onAdded(it) }
                                    .onFailure { onError(it.message ?: context.getString(R.string.feeds_add_failed_short)) }
                                busy -= s.url
                            }
                        }) { Text(stringResource(R.string.common_add)) }
                    }
                    },
                )
                if (i < pending.lastIndex) SettingsDivider()
            }
        }
    }
    if (asGroup) {
        SettingsGroup(stringResource(R.string.feeds_suggestions)) { content() }
    } else {
        Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
            Text(stringResource(R.string.feeds_suggestions), style = MaterialTheme.typography.titleMedium, modifier = Modifier.padding(start = 4.dp))
            Surface(color = MaterialTheme.colorScheme.surfaceContainer, shape = MaterialTheme.shapes.large) { content() }
        }
    }
}

/** "Feed URL": accepts a feed or a blog's website (its `<link rel="alternate">` is looked up). */
@OptIn(ExperimentalMaterial3ExpressiveApi::class)
@Composable
fun AddFeedDialog(existing: List<FeedEntity>, onDismiss: () -> Unit, onAdded: (String) -> Unit) {
    val container = rememberAppContainer()
    val context = androidx.compose.ui.platform.LocalResources.current
    val scope = rememberCoroutineScope()
    var url by remember { mutableStateOf("") }
    var loading by remember { mutableStateOf(false) }
    var error by remember { mutableStateOf<String?>(null) }
    fun submit() {
        if (url.isBlank() || loading) return
        loading = true
        error = null
        scope.launch {
            runCatching { container.discover.addFeed(url, existing) }
                .onSuccess { onAdded(it) }
                .onFailure { error = it.message ?: context.getString(R.string.feeds_add_failed) }
            loading = false
        }
    }
    AlertDialog(
        onDismissRequest = { if (!loading) onDismiss() },
        icon = { Icon(Icons.Outlined.RssFeed, null) },
        title = { Text(stringResource(R.string.discover_add_feed)) },
        text = {
            Column {
                Text(
                    stringResource(R.string.feeds_add_hint),
                    style = MaterialTheme.typography.bodyMedium,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                )
                Spacer(Modifier.size(12.dp))
                OutlinedTextField(
                    value = url,
                    onValueChange = { url = it; error = null },
                    label = { Text(stringResource(R.string.feeds_url_label)) },
                    placeholder = { Text("directoalpaladar.com") },
                    singleLine = true,
                    enabled = !loading,
                    isError = error != null,
                    supportingText = error?.let { e -> { Text(e) } },
                    keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Uri, imeAction = ImeAction.Done),
                    keyboardActions = KeyboardActions(onDone = { submit() }),
                    modifier = Modifier.fillMaxWidth(),
                )
                if (loading) {
                    Spacer(Modifier.size(8.dp))
                    LinearWavyProgressIndicator(Modifier.fillMaxWidth())
                }
            }
        },
        confirmButton = { Button(colors = com.panko.ui.components.accentButtonColors(), onClick = { submit() }, enabled = url.isNotBlank() && !loading) { Text(stringResource(R.string.common_add)) } },
        dismissButton = { TextButton(onClick = onDismiss, enabled = !loading) { Text(stringResource(R.string.common_cancel)) } },
    )
}
