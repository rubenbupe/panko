package com.panko.ui.components

import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.AnimatedContent
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.animation.togetherWith
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.interaction.collectIsPressedAsState
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Add
import androidx.compose.material.icons.filled.Remove
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.res.pluralStringResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.selected
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.TextRange
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.input.TextFieldValue
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.panko.app.R
import com.panko.core.IngredientParser
import com.panko.core.Scaling
import com.panko.core.UnitConverter
import kotlinx.coroutines.delay
import kotlin.math.abs
import kotlin.math.roundToInt

private val multipliers = listOf(0.5, 1.0, 2.0, 3.0)

/**
 * Recipe scaling shared by the recipe page and cook mode: a big servings counter with − / + (or the multiplier
 * when the recipe has no servings) and quick multiplier tiles. Scaling to one ingredient's amount lives in that
 * ingredient's long-press menu ("Adjust"), see [IngredientAdjustDialog].
 */
@Composable
fun ScaleControls(servings: Int, factor: Double, onFactor: (Double) -> Unit, modifier: Modifier = Modifier) {
    val byServings = servings > 0
    val current = (servings * factor).roundToInt().coerceAtLeast(1)
    // Custom = the factor doesn't come from the counter or a tile (e.g. scaled to an ingredient).
    val custom = when {
        multipliers.any { abs(it - factor) < 0.001 } -> false
        byServings -> abs(servings * factor - current) > 0.001
        else -> abs((factor / 0.25).roundToInt() * 0.25 - factor) > 0.001
    }
    val change = { delta: Int ->
        if (byServings) {
            onFactor((current + delta).coerceIn(1, 99).toDouble() / servings)
        } else {
            onFactor((((factor / 0.25).roundToInt() + delta) * 0.25).coerceIn(0.25, 10.0))
        }
    }
    Column(modifier, verticalArrangement = Arrangement.spacedBy(14.dp)) {
        Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
            RoundRepeatButton(
                Icons.Filled.Remove,
                stringResource(if (byServings) R.string.cook_fewer_servings else R.string.cook_decrease),
                enabled = if (byServings) current > 1 else factor > 0.25 + 1e-9,
            ) { change(-1) }
            Column(Modifier.weight(1f), horizontalAlignment = Alignment.CenterHorizontally) {
                val value = if (byServings) "$current" else "×" + Scaling.formatQuantity(factor, null, decimals = true)
                AnimatedContent(value, transitionSpec = { fadeIn() togetherWith fadeOut() }, label = "scale-value") { v ->
                    Text(v, fontSize = 40.sp, lineHeight = 44.sp, fontWeight = FontWeight.Bold, color = MaterialTheme.colorScheme.onSurface)
                }
                Text(
                    if (byServings) pluralStringResource(R.plurals.scale_servings_unit, current) else stringResource(R.string.scale_amount),
                    style = MaterialTheme.typography.titleSmall,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                )
            }
            RoundRepeatButton(
                Icons.Filled.Add,
                stringResource(if (byServings) R.string.cook_more_servings else R.string.cook_increase),
                enabled = if (byServings) current < 99 else factor < 10 - 1e-9,
            ) { change(1) }
        }
        Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            multipliers.forEach { m ->
                val selected = abs(m - factor) < 0.001
                val label = Scaling.formatQuantity(m, null)
                val description = stringResource(R.string.scale_multiply_by, label)
                Surface(
                    onClick = { onFactor(m) },
                    shape = MaterialTheme.shapes.large,
                    color = MaterialTheme.colorScheme.surfaceContainerHigh,
                    contentColor = if (selected) MaterialTheme.colorScheme.primary else MaterialTheme.colorScheme.onSurface,
                    border = if (selected) BorderStroke(2.dp, MaterialTheme.colorScheme.primary) else null,
                    modifier = Modifier.weight(1f).heightIn(min = 48.dp).semantics {
                        contentDescription = description
                        this.selected = selected
                    },
                ) {
                    Box(contentAlignment = Alignment.Center) {
                        Text("×$label", style = MaterialTheme.typography.titleMedium, fontWeight = FontWeight.Bold)
                    }
                }
            }
        }
        AnimatedVisibility(custom, enter = fadeIn(), exit = fadeOut()) {
            Row(verticalAlignment = Alignment.CenterVertically) {
                Text(
                    "× " + Scaling.formatQuantity(factor, null, decimals = true) + " " + stringResource(R.string.scale_adjusted_to_ingredient),
                    style = MaterialTheme.typography.bodySmall,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                    modifier = Modifier.weight(1f),
                )
                TextButton(onClick = { onFactor(1.0) }) { Text(stringResource(R.string.scale_reset), fontWeight = FontWeight.SemiBold) }
            }
        }
    }
}

/** Neutral round − / + button; holding it repeats the action. */
@Composable
private fun RoundRepeatButton(icon: ImageVector, description: String, enabled: Boolean, onClick: () -> Unit) {
    val action by rememberUpdatedState(onClick)
    val isEnabled by rememberUpdatedState(enabled)
    val interaction = remember { MutableInteractionSource() }
    val pressed by interaction.collectIsPressedAsState()
    // Set when holding already repeated the action, so the release doesn't add one more.
    var repeated by remember { mutableStateOf(false) }
    LaunchedEffect(pressed) {
        if (!pressed) return@LaunchedEffect
        repeated = false
        delay(450)
        while (isEnabled) {
            repeated = true
            action()
            delay(90)
        }
    }
    Surface(
        onClick = { if (!repeated) action(); repeated = false },
        enabled = enabled,
        shape = CircleShape,
        color = MaterialTheme.colorScheme.surfaceContainerHigh,
        contentColor = MaterialTheme.colorScheme.onSurface,
        interactionSource = interaction,
        modifier = Modifier.size(52.dp).alpha(if (enabled) 1f else 0.38f).semantics { contentDescription = description },
    ) {
        Box(contentAlignment = Alignment.Center) { Icon(icon, null, Modifier.size(24.dp)) }
    }
}

/** True when the ingredient line has a quantity, so the recipe can be scaled to it. */
fun canAdjustTo(line: String): Boolean = (IngredientParser.parse(line).quantity ?: 0.0) > 0.0

/**
 * "Adjust to <ingredient>": asks how much of the ingredient there is and scales the whole recipe to match
 * (factor = value / original quantity).
 */
@Composable
fun IngredientAdjustDialog(line: String, factor: Double, onDismiss: () -> Unit, onFactor: (Double) -> Unit) {
    val parsed = remember(line) { IngredientParser.parse(line) }
    val original = parsed.quantity?.takeIf { it > 0 } ?: run {
        LaunchedEffect(Unit) { onDismiss() }
        return
    }
    val name = parsed.name.ifBlank { line.trim() }
    val unit = UnitConverter.displayUnit(parsed.unit, 2.0).ifBlank { null }
    val initial = Scaling.formatQuantity(original * factor, parsed.unit, decimals = true)
    var text by remember(line) { mutableStateOf(TextFieldValue(initial, TextRange(0, initial.length))) }
    val focus = remember { FocusRequester() }
    LaunchedEffect(Unit) { focus.requestFocus() }
    val value = IngredientParser.parse(text.text.trim().ifEmpty { "x" } + " x").quantity
        ?: text.text.trim().replace(',', '.').toDoubleOrNull()
    val valid = value != null && value.isFinite() && value > 0
    val apply = {
        if (valid) {
            onFactor((value!! / original).coerceIn(0.01, 1000.0))
            onDismiss()
        }
    }
    AlertDialog(
        onDismissRequest = onDismiss,
        title = { Text(stringResource(R.string.ingredient_adjust_title, name)) },
        text = {
            Column {
                Text(
                    if (unit != null) stringResource(R.string.ingredient_adjust_message_unit, unit)
                    else stringResource(R.string.ingredient_adjust_message),
                )
                Spacer(Modifier.height(16.dp))
                OutlinedTextField(
                    value = text,
                    onValueChange = { text = it },
                    singleLine = true,
                    label = { Text(stringResource(R.string.cook_quantity)) },
                    keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Decimal, imeAction = ImeAction.Done),
                    keyboardActions = KeyboardActions(onDone = { apply() }),
                    modifier = Modifier.fillMaxWidth().focusRequester(focus),
                )
            }
        },
        confirmButton = { TextButton(onClick = apply, enabled = valid) { Text(stringResource(R.string.ingredient_adjust)) } },
        dismissButton = { TextButton(onClick = onDismiss) { Text(stringResource(R.string.common_cancel)) } },
    )
}
