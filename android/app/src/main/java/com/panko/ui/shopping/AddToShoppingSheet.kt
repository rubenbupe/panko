package com.panko.ui.shopping

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.selection.toggleable
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.CheckCircle
import androidx.compose.material.icons.outlined.Circle
import androidx.compose.material3.Button
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.rememberModalBottomSheetState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import com.panko.app.R
import com.panko.core.RecipeText
import com.panko.core.Scaling
import com.panko.core.UnitSystem
import com.panko.data.db.RecipeEntity
import com.panko.ui.detail.IngredientText

/** A recipe and the scale its ingredients are added with. */
data class ShoppingPick(val recipe: RecipeEntity, val factor: Double = 1.0) {
    companion object {
        /** Scaled to [servings] (e.g. a plan entry); 1 if either side is unknown. */
        fun forServings(recipe: RecipeEntity, servings: Int) = ShoppingPick(recipe, Scaling.factor(servings, recipe.servings))
    }
}

/** Selected ingredient: line [line] of pick [pick]. */
private data class LineId(val pick: Int, val line: Int)

/**
 * Modal sheet to choose which ingredients of one or more recipes go to the shopping list (all selected at
 * first). [onAdd] receives, per pick, the selected lines; the caller adds them and reports the count.
 */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun AddToShoppingSheet(
    picks: List<ShoppingPick>,
    units: UnitSystem,
    onDismiss: () -> Unit,
    onAdd: (List<Pair<ShoppingPick, List<String>>>) -> Unit,
) {
    ModalBottomSheet(onDismissRequest = onDismiss, sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true)) {
        AddToShoppingContent(picks, units, onCancel = onDismiss, onAdd = onAdd, modifier = Modifier.navigationBarsPadding())
    }
}

/** Content of [AddToShoppingSheet], also usable inside an in-window overlay (cook mode). */
@Composable
fun AddToShoppingContent(
    picks: List<ShoppingPick>,
    units: UnitSystem,
    onCancel: () -> Unit,
    onAdd: (List<Pair<ShoppingPick, List<String>>>) -> Unit,
    modifier: Modifier = Modifier,
) {
    val lines = remember(picks) { picks.map { RecipeText.lines(it.recipe.ingredientsText) } }
    val allIds = remember(lines) {
        lines.flatMapIndexed { p, list -> list.indices.filter { !RecipeText.isSection(list[it]) }.map { LineId(p, it) } }.toSet()
    }
    var selected by remember(allIds) { mutableStateOf(allIds) }
    val allSelected = selected.size == allIds.size

    Column(modifier.fillMaxWidth()) {
        // Header: Cancel · title · Add
        Row(Modifier.fillMaxWidth().padding(start = 8.dp, end = 16.dp), verticalAlignment = Alignment.CenterVertically) {
            TextButton(onClick = onCancel) { Text(stringResource(R.string.common_cancel)) }
            Text(
                stringResource(R.string.detail_add_to_shopping),
                style = MaterialTheme.typography.titleMedium,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis,
                modifier = Modifier.weight(1f).padding(horizontal = 4.dp),
            )
            Button(
                colors = com.panko.ui.components.accentButtonColors(),
                enabled = selected.isNotEmpty(),
                onClick = {
                    onAdd(
                        picks.mapIndexedNotNull { p, pick ->
                            val chosen = lines[p].filterIndexed { i, _ -> LineId(p, i) in selected }
                            if (chosen.isEmpty()) null else pick to chosen
                        },
                    )
                },
            ) { Text(stringResource(R.string.common_add)) }
        }
        LazyColumn(
            Modifier.weight(1f, fill = false).fillMaxWidth(),
            contentPadding = androidx.compose.foundation.layout.PaddingValues(horizontal = 16.dp, vertical = 8.dp),
        ) {
            picks.forEachIndexed { p, pick ->
                if (picks.size > 1) item(key = "title-$p") {
                    Text(
                        pick.recipe.title,
                        style = MaterialTheme.typography.titleSmall,
                        color = MaterialTheme.colorScheme.primary,
                        maxLines = 2,
                        overflow = TextOverflow.Ellipsis,
                        modifier = Modifier.padding(start = 4.dp, top = if (p == 0) 4.dp else 20.dp, bottom = 4.dp).semantics { heading() },
                    )
                }
                lines[p].forEachIndexed { i, line ->
                    item(key = "line-$p-$i") {
                        if (RecipeText.isSection(line)) {
                            Text(
                                RecipeText.sectionName(line).uppercase(),
                                style = MaterialTheme.typography.labelMedium,
                                color = MaterialTheme.colorScheme.onSurfaceVariant,
                                modifier = Modifier.padding(start = 4.dp, top = 12.dp, bottom = 4.dp).semantics { heading() },
                            )
                        } else {
                            val id = LineId(p, i)
                            val on = id in selected
                            IngredientCheckRow(on, onToggle = { selected = if (on) selected - id else selected + id }) {
                                IngredientText(line, pick.factor, units)
                            }
                        }
                    }
                }
            }
        }
        Row(Modifier.fillMaxWidth().padding(horizontal = 8.dp, vertical = 4.dp), horizontalArrangement = Arrangement.Center) {
            TextButton(onClick = { selected = if (allSelected) emptySet() else allIds }) {
                Text(stringResource(if (allSelected) R.string.shopping_pick_deselect_all else R.string.shopping_pick_select_all))
            }
        }
    }
}

@Composable
private fun IngredientCheckRow(on: Boolean, onToggle: () -> Unit, content: @Composable () -> Unit) {
    Row(
        Modifier
            .fillMaxWidth()
            .heightIn(min = 48.dp)
            .toggleable(value = on, role = Role.Checkbox, onValueChange = { onToggle() })
            .padding(horizontal = 4.dp, vertical = 6.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Icon(
            if (on) Icons.Filled.CheckCircle else Icons.Outlined.Circle,
            null,
            tint = if (on) MaterialTheme.colorScheme.primary else MaterialTheme.colorScheme.outline,
            modifier = Modifier.size(24.dp),
        )
        Spacer(Modifier.width(12.dp))
        Box(Modifier.weight(1f)) {
            androidx.compose.runtime.CompositionLocalProvider(
                androidx.compose.material3.LocalContentColor provides
                    if (on) MaterialTheme.colorScheme.onSurface else MaterialTheme.colorScheme.onSurfaceVariant,
            ) { content() }
        }
    }
}

/** Adds the lines chosen in [AddToShoppingSheet] (each with its factor and recipe); returns how many were added. */
suspend fun com.panko.data.ShoppingRepository.addPicked(chosen: List<Pair<ShoppingPick, List<String>>>): Int {
    var n = 0
    for ((pick, lines) in chosen) n += addLines(lines, pick.factor, com.panko.data.ShoppingRepository.ref(pick.recipe))
    return n
}
