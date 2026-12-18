package com.panko.ui.cook

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Button
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.input.KeyboardCapitalization
import androidx.compose.ui.unit.dp
import com.panko.app.R
import com.panko.sync.CookLogCodec
import com.panko.ui.components.ServingsStepper

/**
 * "How did it go?" content shown when cooking is finished: an optional note and the servings cooked.
 * Save and Skip both register the cook ([onSkip] with an empty note); the caller then leaves cook mode.
 *
 * @param noteRecipeTitle with several recipes in the session, the one the note goes to (shown as a hint).
 * @param initialServings null = the recipe has no servings (the stepper is hidden).
 */
@Composable
fun FinishCookingContent(
    noteRecipeTitle: String?,
    initialServings: Int?,
    onSave: (note: String, servings: Int?) -> Unit,
    onSkip: (servings: Int?) -> Unit,
    modifier: Modifier = Modifier,
) {
    var note by rememberSaveable { mutableStateOf("") }
    var servings by rememberSaveable { mutableIntStateOf(initialServings ?: 0) }
    Column(
        modifier.fillMaxWidth().verticalScroll(rememberScrollState()).padding(horizontal = 24.dp, vertical = 20.dp),
    ) {
        Text(stringResource(R.string.cooklog_finish_title), style = MaterialTheme.typography.headlineSmall)
        if (noteRecipeTitle != null) {
            Text(
                stringResource(R.string.cooklog_finish_note_for, noteRecipeTitle),
                style = MaterialTheme.typography.bodyMedium,
                color = MaterialTheme.colorScheme.onSurfaceVariant,
                modifier = Modifier.padding(top = 4.dp),
            )
        }
        Spacer(Modifier.height(16.dp))
        OutlinedTextField(
            value = note,
            onValueChange = { if (it.length <= CookLogCodec.MAX_NOTE) note = it },
            placeholder = { Text(stringResource(R.string.cooklog_finish_note_placeholder)) },
            minLines = 3,
            maxLines = 8,
            keyboardOptions = KeyboardOptions(capitalization = KeyboardCapitalization.Sentences),
            shape = MaterialTheme.shapes.large,
            modifier = Modifier.fillMaxWidth().heightIn(min = 112.dp),
        )
        if (initialServings != null) {
            Row(Modifier.fillMaxWidth().padding(top = 12.dp), verticalAlignment = Alignment.CenterVertically) {
                Text(stringResource(R.string.cooklog_finish_servings), style = MaterialTheme.typography.titleMedium, modifier = Modifier.weight(1f))
                ServingsStepper(servings, { servings = it.coerceIn(1, 1000) })
            }
        }
        Row(
            Modifier.fillMaxWidth().padding(top = 20.dp),
            horizontalArrangement = Arrangement.spacedBy(8.dp, Alignment.End),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            TextButton(onClick = { onSkip(if (initialServings != null) servings else null) }) { Text(stringResource(R.string.cooklog_finish_skip)) }
            // Solid primary (not the pastel accent): the main action of the sheet.
            Button(onClick = { onSave(note.trim(), if (initialServings != null) servings else null) }) {
                Text(stringResource(R.string.common_save))
            }
        }
    }
}
