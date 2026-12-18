package com.panko.ui.components

import com.panko.app.R
import androidx.compose.ui.res.stringResource
import androidx.compose.foundation.layout.width

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Add
import androidx.compose.material.icons.filled.Close
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.FilterChip
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.Button
import androidx.compose.material3.AssistChip
import androidx.compose.material3.AssistChipDefaults
import androidx.compose.material3.FilterChipDefaults
import androidx.compose.material3.LocalContentColor
import androidx.compose.material.icons.filled.Check
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.rememberModalBottomSheetState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateListOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import com.panko.data.db.CollectionEntity
import com.panko.data.db.RecipeEntity
import com.panko.data.db.TagEntity
import com.panko.ui.theme.PankoTints
import com.panko.ui.theme.TagColors
import kotlinx.coroutines.launch

/**
 * "Folders and tags" sheet when saving a recipe from the web:
 * ✕ on the left, "Save" in the accent color on the right, a grid of folders with their recipe count
 * (selectable, "+" to create) and tags below.
 */
@OptIn(ExperimentalMaterial3Api::class, ExperimentalLayoutApi::class)
@Composable
fun SaveToFoldersSheet(
    collections: List<CollectionEntity>,
    recipes: List<RecipeEntity>,
    tags: List<TagEntity>,
    saving: Boolean,
    onDismiss: () -> Unit,
    onCreateFolder: suspend (String) -> String,
    onCreateTag: suspend (String, String) -> String,
    onSave: (folders: List<String>, tags: List<String>) -> Unit,
    title: String = stringResource(R.string.actions_folders_tags),
) {
    val scope = rememberCoroutineScope()
    val folders = remember { mutableStateListOf<String>() }
    val selectedTags = remember { mutableStateListOf<String>() }
    var newFolder by remember { mutableStateOf(false) }
    var newTag by remember { mutableStateOf(false) }
    val byFolder = remember(recipes) {
        val map = HashMap<String, MutableList<RecipeEntity>>()
        recipes.forEach { r -> r.collectionIds.forEach { map.getOrPut(it) { mutableListOf() } += r } }
        map
    }

    ModalBottomSheet(onDismissRequest = { if (!saving) onDismiss() }, sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true)) {
        Column(Modifier.fillMaxWidth().navigationBarsPadding()) {
            // Header: ✕ · title · Save
            Row(Modifier.fillMaxWidth().padding(start = 8.dp, end = 16.dp), verticalAlignment = Alignment.CenterVertically) {
                IconButton(onClick = onDismiss, enabled = !saving) { Icon(Icons.Filled.Close, stringResource(R.string.common_close)) }
                Text(
                    title,
                    style = MaterialTheme.typography.titleLarge,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis,
                    modifier = Modifier.weight(1f).padding(start = 4.dp),
                )
                Button(colors = com.panko.ui.components.accentButtonColors(), onClick = { onSave(folders.toList(), selectedTags.toList()) }, enabled = !saving) {
                    if (saving) {
                        CircularProgressIndicator(Modifier.size(18.dp), strokeWidth = 2.dp, color = LocalContentColor.current)
                    } else {
                        Text(stringResource(R.string.common_save))
                    }
                }
            }
            Column(
                Modifier
                    .fillMaxWidth()
                    .verticalScroll(rememberScrollState())
                    .padding(horizontal = 16.dp),
            ) {
                Row(Modifier.fillMaxWidth().padding(top = 18.dp, bottom = 4.dp), verticalAlignment = Alignment.CenterVertically) {
                    Text(stringResource(R.string.term_folders), style = MaterialTheme.typography.titleMedium, modifier = Modifier.weight(1f))
                    androidx.compose.material3.TextButton(onClick = { newFolder = true }) {
                        Icon(Icons.Filled.Add, null, Modifier.size(18.dp))
                        Spacer(Modifier.width(6.dp))
                        Text(stringResource(R.string.dialog_new_folder))
                    }
                }
                if (collections.isEmpty()) {
                    Text(
                        stringResource(R.string.ui_no_folders_hint),
                        style = MaterialTheme.typography.bodyMedium,
                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                        modifier = Modifier.padding(vertical = 8.dp),
                    )
                }
                BoxWithConstraints(Modifier.fillMaxWidth()) {
                    val columns = (maxWidth / 130.dp).toInt().coerceIn(2, 6)
                    Column {
                        collections.chunked(columns).forEach { row ->
                            Row(Modifier.fillMaxWidth()) {
                                row.forEach { c ->
                                    val on = c.id in folders
                                    FolderTile(
                                        c.name,
                                        byFolder[c.id].orEmpty(),
                                        onClick = { if (on) folders.remove(c.id) else folders.add(c.id) },
                                        selected = on,
                                        modifier = Modifier.weight(1f).padding(4.dp),
                                    )
                                }
                                repeat(columns - row.size) { Spacer(Modifier.weight(1f)) }
                            }
                        }
                    }
                }
                Text(
                    stringResource(R.string.term_tags),
                    style = MaterialTheme.typography.titleMedium,
                    modifier = Modifier.padding(top = 18.dp, bottom = 10.dp),
                )
                FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                    tags.forEach { t ->
                        val on = t.id in selectedTags
                        FilterChip(
                            selected = on,
                            onClick = { if (on) selectedTags.remove(t.id) else selectedTags.add(t.id) },
                            label = { Text(t.name) },
                            leadingIcon = {
                                if (on) Icon(Icons.Filled.Check, null, Modifier.size(FilterChipDefaults.IconSize))
                                else TagIcon(t.color, size = FilterChipDefaults.IconSize)
                            },
                        )
                    }
                    AssistChip(
                        onClick = { newTag = true },
                        label = { Text(stringResource(R.string.dialog_new_tag)) },
                        leadingIcon = { Icon(Icons.Filled.Add, null, Modifier.size(AssistChipDefaults.IconSize)) },
                    )
                }
                Spacer(Modifier.height(24.dp))
            }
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
