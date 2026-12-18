package com.panko.ui.recipes

import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Add
import androidx.compose.material.icons.filled.Close
import androidx.compose.material.icons.filled.MoreVert
import androidx.compose.material.icons.outlined.CreateNewFolder
import androidx.compose.material.icons.outlined.NewLabel
import androidx.compose.material.icons.outlined.FileOpen
import androidx.compose.material.icons.outlined.Notes
import androidx.compose.material.icons.outlined.EditNote
import androidx.compose.material.icons.outlined.Language
import androidx.compose.material.icons.outlined.PhotoCamera
import androidx.compose.material.icons.outlined.Search
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.ExperimentalMaterial3ExpressiveApi
import androidx.compose.material3.ExtendedFloatingActionButton
import androidx.compose.material3.FloatingActionButtonMenu
import androidx.compose.material3.FloatingActionButtonMenuItem
import androidx.compose.material3.ToggleFloatingActionButton
import androidx.compose.material3.ToggleFloatingActionButtonDefaults
import androidx.compose.material3.ToggleFloatingActionButtonDefaults.animateIcon
import androidx.activity.compose.BackHandler
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.stateDescription
import androidx.compose.material3.SearchBarDefaults
import androidx.compose.foundation.background
import androidx.compose.ui.draw.clip
import androidx.compose.ui.platform.LocalFocusManager
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.material3.TextField
import androidx.compose.material3.TextFieldDefaults
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.unit.dp
import com.panko.app.R
import com.panko.ui.components.TintedIconButton
import com.panko.ui.importer.LocalImportController

/**
 * M3 search bar (resting SearchBar: 56 dp pill in surfaceContainerHigh) under the large title.
 * Filters inline, without opening the full-screen search view.
 */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun LibrarySearchField(
    query: String,
    onQueryChange: (String) -> Unit,
    placeholder: String,
    modifier: Modifier = Modifier,
    trailing: (@Composable () -> Unit)? = null,
) {
    val focus = LocalFocusManager.current
    SearchBarDefaults.InputField(
        query = query,
        onQueryChange = onQueryChange,
        onSearch = { focus.clearFocus() },
        expanded = false,
        onExpandedChange = {},
        modifier = modifier
            .fillMaxWidth()
            .clip(SearchBarDefaults.inputFieldShape)
            .background(MaterialTheme.colorScheme.surfaceContainerHigh),
        placeholder = { Text(placeholder, maxLines = 1) },
        leadingIcon = { Icon(Icons.Outlined.Search, contentDescription = null) },
        trailingIcon = if (query.isEmpty() && trailing == null) null else {
            {
                Row {
                    if (query.isNotEmpty()) {
                        IconButton(onClick = { onQueryChange("") }) { Icon(Icons.Default.Close, contentDescription = stringResource(R.string.library_clear_search)) }
                    }
                    trailing?.invoke()
                }
            }
        },
    )
}

/**
 * Main action of the recipe screens: M3 Expressive FAB menu. With [label] the resting button is an extended
 * FAB ("New") that collapses to icon-only when scrolling ([expanded] = false); when opened it morphs into ✕
 * and reveals the add options: Add manually, From link…, From text…, Import file….
 */
@OptIn(ExperimentalMaterial3ExpressiveApi::class)
@Composable
fun AddRecipeFab(
    expanded: Boolean,
    modifier: Modifier = Modifier,
    label: String? = null,
    onNewFolder: (() -> Unit)? = null,
    onNewTag: (() -> Unit)? = null,
) {
    val importer = LocalImportController.current
    var open by rememberSaveable { mutableStateOf(false) }
    BackHandler(open) { open = false }
    val close = { open = false }
    val newRecipeLabel = stringResource(R.string.library_new_recipe)
    val closeLabel = stringResource(R.string.common_close)
    val collapsedLabel = stringResource(R.string.library_fab_collapsed)
    val expandedLabel = stringResource(R.string.library_fab_expanded)
    FloatingActionButtonMenu(
        expanded = open,
        modifier = modifier,
        button = {
            if (label != null && !open) {
                ExtendedFloatingActionButton(
                    onClick = { open = true },
                    expanded = expanded,
                    containerColor = MaterialTheme.colorScheme.primaryContainer,
                    contentColor = MaterialTheme.colorScheme.onPrimaryContainer,
                    icon = { Icon(Icons.Default.Add, contentDescription = null) },
                    text = { Text(label) },
                    modifier = Modifier.semantics {
                        contentDescription = newRecipeLabel
                        stateDescription = collapsedLabel
                    },
                )
            } else {
                ToggleFloatingActionButton(
                    checked = open,
                    onCheckedChange = { open = it },
                    containerColor = androidx.compose.material3.ToggleFloatingActionButtonDefaults.containerColor(
                        MaterialTheme.colorScheme.primaryContainer, MaterialTheme.colorScheme.primaryContainer,
                    ),
                    modifier = Modifier.semantics {
                        contentDescription = if (open) closeLabel else newRecipeLabel
                        stateDescription = if (open) expandedLabel else collapsedLabel
                    },
                ) {
                    val progress = checkedProgress
                    Icon(
                        if (progress > 0.5f) Icons.Default.Close else Icons.Default.Add,
                        contentDescription = null,
                        tint = MaterialTheme.colorScheme.onPrimaryContainer,
                        modifier = Modifier.animateIcon({ progress }),
                    )
                }
            }
        },
    ) {
        FloatingActionButtonMenuItem(
            containerColor = MaterialTheme.colorScheme.surfaceContainerHigh,
            contentColor = MaterialTheme.colorScheme.onSurface,
            onClick = { close(); importer.createManual() },
            text = { Text(stringResource(R.string.library_add_manual)) },
            icon = { Icon(Icons.Outlined.EditNote, null) },
        )
        FloatingActionButtonMenuItem(
            containerColor = MaterialTheme.colorScheme.surfaceContainerHigh,
            contentColor = MaterialTheme.colorScheme.onSurface,
            onClick = { close(); importer.fromLink() },
            text = { Text(stringResource(R.string.library_add_from_link)) },
            icon = { Icon(Icons.Outlined.Language, null) },
        )
        FloatingActionButtonMenuItem(
            containerColor = MaterialTheme.colorScheme.surfaceContainerHigh,
            contentColor = MaterialTheme.colorScheme.onSurface,
            onClick = { close(); importer.fromText() },
            text = { Text(stringResource(R.string.library_add_from_text)) },
            icon = { Icon(Icons.Outlined.Notes, null) },
        )
        FloatingActionButtonMenuItem(
            containerColor = MaterialTheme.colorScheme.surfaceContainerHigh,
            contentColor = MaterialTheme.colorScheme.onSurface,
            onClick = { close(); importer.fromMedia() },
            text = { Text(stringResource(R.string.library_add_from_media)) },
            icon = { Icon(Icons.Outlined.PhotoCamera, null) },
        )
        FloatingActionButtonMenuItem(
            containerColor = MaterialTheme.colorScheme.surfaceContainerHigh,
            contentColor = MaterialTheme.colorScheme.onSurface,
            onClick = { close(); importer.fromFile() },
            text = { Text(stringResource(R.string.library_add_from_file)) },
            icon = { Icon(Icons.Outlined.FileOpen, null) },
        )
        onNewFolder?.let { f ->
            FloatingActionButtonMenuItem(
                onClick = { close(); f() },
                text = { Text(stringResource(R.string.folders_new)) },
                icon = { Icon(Icons.Outlined.CreateNewFolder, null) },
            )
        }
        onNewTag?.let { f ->
            FloatingActionButtonMenuItem(
                onClick = { close(); f() },
                text = { Text(stringResource(R.string.library_tag_new)) },
                icon = { Icon(Icons.Outlined.NewLabel, null) },
            )
        }
    }
}

/** Standard overflow button (⋮). */
@Composable
fun MoreDisc(onClick: () -> Unit, description: String = stringResource(R.string.library_options)) {
    IconButton(onClick = onClick) { Icon(Icons.Default.MoreVert, contentDescription = description) }
}

@Composable
fun BarSpacer() = Spacer(Modifier.width(8.dp).size(8.dp))
