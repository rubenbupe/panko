package com.panko.ui.tabular

import android.view.View
import android.view.ViewParent
import androidx.activity.compose.BackHandler
import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.animation.slideInVertically
import androidx.compose.animation.slideOutVertically
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.defaultMinSize
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.safeDrawing
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.windowInsetsPadding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.KeyboardArrowLeft
import androidx.compose.material.icons.automirrored.filled.KeyboardArrowRight
import androidx.compose.material.icons.filled.Close
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.rememberModalBottomSheetState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.draw.drawWithContent
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.PathEffect
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.luminance
import androidx.compose.ui.layout.SubcomposeLayout
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.LocalView
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.onClick
import androidx.compose.ui.semantics.role
import androidx.compose.ui.semantics.selected
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.text.withStyle
import androidx.compose.ui.unit.Constraints
import androidx.compose.ui.unit.IntOffset
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.unit.dp
import com.panko.app.R
import com.panko.i18n.AppLocale
import androidx.compose.ui.unit.sp
import androidx.compose.ui.window.Dialog
import androidx.compose.ui.window.DialogProperties
import androidx.compose.ui.window.DialogWindowProvider
import androidx.core.view.WindowCompat
import androidx.core.view.WindowInsetsCompat
import androidx.core.view.WindowInsetsControllerCompat
import com.panko.core.IngredientFormatter
import com.panko.core.IngredientParser
import com.panko.core.Scaling
import com.panko.core.TabularRecipe
import com.panko.core.UnitSystem
import com.panko.ui.detail.IngredientText
import com.panko.ui.detail.LocalIngredientFormat
import com.panko.ui.detail.LocalMetricHint
import kotlin.math.ceil
import kotlin.math.max
import kotlin.math.min
import kotlin.math.roundToInt

/** Tab / menu entry title (same text in cook mode and on the recipe page). */
val TABULAR_VIEW_TITLE: String get() = AppLocale.str(R.string.tabular_title)

/** "× 2 · Metric", or null if there's no scaling or conversion (like `RecipeActions.tabularSubtitle` on iOS). */
fun tabularSubtitle(factor: Double, units: UnitSystem): String? {
    val parts = buildList {
        if (factor != 1.0) add("× " + Scaling.formatQuantity(factor, null))
        when (units) {
            UnitSystem.METRIC -> add(AppLocale.str(R.string.detail_units_metric))
            UnitSystem.IMPERIAL -> add(AppLocale.str(R.string.detail_units_imperial))
            UnitSystem.ORIGINAL -> {}
        }
    }
    return parts.takeIf { it.isNotEmpty() }?.joinToString(" · ")
}

/**
 * Tabular view as an overlay inside the window (cook mode: a dialog would bring back the system bars
 * in immersive mode). The step sheet also hides the bars in its own window.
 */
@Composable
fun TabularRecipeOverlay(
    visible: Boolean,
    title: String,
    ingredientLines: List<String>,
    stepLines: List<String>,
    factor: Double,
    units: UnitSystem,
    onClose: () -> Unit,
    immersive: Boolean = true,
) {
    AnimatedVisibility(
        visible = visible,
        enter = slideInVertically { it / 8 } + fadeIn(),
        exit = slideOutVertically { it / 8 } + fadeOut(),
    ) {
        TabularRecipeScreen(title, ingredientLines, stepLines, factor, units, onClose, immersive = immersive)
    }
}

/** Full-screen tabular view in its own window (recipe page). */
@Composable
fun TabularRecipeDialog(
    title: String,
    ingredientLines: List<String>,
    stepLines: List<String>,
    factor: Double,
    units: UnitSystem,
    onClose: () -> Unit,
) {
    Dialog(
        onDismissRequest = onClose,
        properties = DialogProperties(usePlatformDefaultWidth = false, decorFitsSystemWindows = false),
    ) {
        // System bar icons matching the view's background (the dialog window is edge-to-edge).
        val view = LocalView.current
        val light = MaterialTheme.colorScheme.surface.luminance() > 0.5f
        DisposableEffect(view, light) {
            view.dialogWindow()?.let { window ->
                WindowCompat.getInsetsController(window, view).apply {
                    isAppearanceLightStatusBars = light
                    isAppearanceLightNavigationBars = light
                }
            }
            onDispose {}
        }
        TabularRecipeScreen(title, ingredientLines, stepLines, factor, units, onClose, immersive = false)
    }
}

private fun View.dialogWindow(): android.view.Window? {
    var p: ViewParent? = parent
    while (p != null) {
        if (p is DialogWindowProvider) return p.window
        p = p.parent
    }
    return null
}

/**
 * Tabular view of a recipe (Cooking for Engineers style): ingredients as rows on the left (fixed
 * column) and, on the right (horizontally scrollable), one block per step spanning the rows of what it combines.
 * Port of `TabularRecipeView.swift`.
 *
 * @param immersive the step sheet hides the system bars of its window (cook mode).
 */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun TabularRecipeScreen(
    title: String,
    ingredientLines: List<String>,
    stepLines: List<String>,
    factor: Double,
    units: UnitSystem,
    onClose: () -> Unit,
    modifier: Modifier = Modifier,
    immersive: Boolean = false,
) {
    val table = remember(ingredientLines, stepLines) { TabularRecipe.build(ingredientLines, stepLines) }
    val format = LocalIngredientFormat.current
    val metricHint = LocalMetricHint.current
    // Plain text of each already scaled and converted line (accessibility and sheet names).
    val plain: (Int) -> String = remember(ingredientLines, factor, units, format, metricHint) {
        { i -> IngredientFormatter.format(ingredientLines[i], factor, units, metricHint, format).text }
    }
    var selected by rememberSaveable { mutableStateOf<Int?>(null) }
    var detail by rememberSaveable { mutableStateOf<Int?>(null) }
    val open: (Int) -> Unit = { selected = it; detail = it }

    BackHandler(onBack = onClose)

    Surface(color = MaterialTheme.colorScheme.surface, contentColor = MaterialTheme.colorScheme.onSurface, modifier = modifier.fillMaxSize()) {
        Column(Modifier.fillMaxSize().windowInsetsPadding(WindowInsets.safeDrawing)) {
            Header(title, tabularSubtitle(factor, units), onClose)
            Column(
                Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(16.dp),
                verticalArrangement = Arrangement.spacedBy(20.dp),
            ) {
                if (table.unanchoredSteps.isNotEmpty()) UnanchoredSection(table, selected, open)
                if (table.rows.isNotEmpty()) {
                    TableGrid(table, ingredientLines, factor, units, plain, selected, open)
                } else if (table.steps.isNotEmpty()) {
                    EmptyText(stringResource(R.string.tabular_no_ingredients_found))
                }
                if (table.unused.isNotEmpty()) UnusedSection(table, ingredientLines, factor, units)
                if (table.steps.isEmpty() && table.unused.isEmpty()) EmptyText(stringResource(R.string.tabular_empty))
            }
        }
    }

    detail?.let { step ->
        StepSheet(
            table = table,
            initial = step,
            ingredientLines = ingredientLines,
            factor = factor,
            units = units,
            immersive = immersive,
            onSelect = { selected = it },
            onDismiss = { detail = null },
        )
    }
}

@Composable
private fun Header(title: String, subtitle: String?, onClose: () -> Unit) {
    Row(Modifier.fillMaxWidth().padding(horizontal = 4.dp, vertical = 4.dp), verticalAlignment = Alignment.CenterVertically) {
        IconButton(onClick = onClose) { Icon(Icons.Filled.Close, stringResource(R.string.tabular_close)) }
        Column(Modifier.weight(1f).padding(start = 4.dp, end = 16.dp).semantics(mergeDescendants = true) { heading() }) {
            Text(stringResource(R.string.tabular_title), style = MaterialTheme.typography.titleLarge, maxLines = 1)
            Text(
                subtitle?.let { "$title · $it" } ?: title,
                style = MaterialTheme.typography.bodyMedium,
                color = MaterialTheme.colorScheme.onSurfaceVariant,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis,
            )
        }
    }
}

@Composable
private fun EmptyText(text: String) {
    Text(text, style = MaterialTheme.typography.bodyMedium, color = MaterialTheme.colorScheme.onSurfaceVariant)
}

// ---------- Tabla ----------

private val CardShape = RoundedCornerShape(12.dp)

@Composable
private fun stepTextStyle() = MaterialTheme.typography.bodySmall.copy(fontSize = 13.sp, lineHeight = 18.sp)

/** Text of a step's block: number in the accent color inlined at the start (like Cooking for Engineers). */
@Composable
private fun StepBlockText(step: TabularRecipe.Step, modifier: Modifier = Modifier) {
    val accent = MaterialTheme.colorScheme.primary
    val text = remember(step, accent) {
        buildAnnotatedString {
            withStyle(SpanStyle(color = accent, fontWeight = FontWeight.Black, fontFeatureSettings = "tnum")) {
                append("${step.number}  ")
            }
            append(step.text)
        }
    }
    Text(text, style = stepTextStyle(), modifier = modifier.padding(10.dp))
}

@Composable
private fun IngredientCellText(line: String, factor: Double, units: UnitSystem, modifier: Modifier = Modifier) {
    Box(modifier.padding(horizontal = 10.dp, vertical = 10.dp)) {
        IngredientText(line, factor, units, style = MaterialTheme.typography.bodyMedium)
    }
}

/**
 * Ingredients (fixed column) + steps (horizontally scrollable). First the text of each ingredient and
 * step is measured; if a step doesn't fit in the rows it spans, the missing space is spread among them (small
 * blocks first, so the large ones only add what's still missing). That way the full text is shown without clipping.
 */
@Composable
private fun TableGrid(
    table: TabularRecipe,
    ingredientLines: List<String>,
    factor: Double,
    units: UnitSystem,
    plain: (Int) -> String,
    selected: Int?,
    onOpen: (Int) -> Unit,
) {
    val colors = MaterialTheme.colorScheme
    val fontScale = LocalDensity.current.fontScale.coerceIn(1f, 1.6f)
    val scroll = rememberScrollState()
    val highlighted = selected?.let { table.rows(it) }

    SubcomposeLayout(
        Modifier.fillMaxWidth()
            .clip(CardShape)
            .background(colors.surfaceContainerLow)
            .border(1.dp, colors.outlineVariant, CardShape),
    ) { constraints ->
        val totalWidth = constraints.maxWidth
        val leftWidth = min((128.dp * fontScale).roundToPx(), max((totalWidth * 0.32f).roundToInt(), 110.dp.roundToPx()))
        val columns = max(table.columnCount, 1)
        // If they fit, the step columns share the available width.
        val columnWidth = max((134.dp * fontScale).roundToPx(), (totalWidth - leftWidth) / columns)
        val minRow = (44.dp * fontScale).roundToPx()

        val ingredientHeights = subcompose("measure-ingredients") {
            table.rows.forEach { IngredientCellText(ingredientLines[it.ingredient], factor, units) }
        }.map { it.measure(Constraints(maxWidth = leftWidth)).height }
        val heights = ingredientHeights.map { max(it, minRow).toFloat() }.toFloatArray()

        val stepHeights = subcompose("measure-steps") {
            table.blocks.forEach { StepBlockText(table.steps[it.step]) }
        }.mapIndexed { i, m ->
            m.measure(Constraints(maxWidth = table.blocks[i].columns.count() * columnWidth)).height
        }
        table.blocks.indices.sortedBy { table.blocks[it].rows.count() }.forEach { bi ->
            val block = table.blocks[bi]
            val needed = stepHeights[bi]
            val current = block.rows.sumOf { heights[it].toDouble() }.toFloat()
            if (needed > current) {
                val extra = (needed - current) / block.rows.count()
                block.rows.forEach { heights[it] += extra }
            }
        }
        val rowHeights = heights.map { ceil(it).toInt() }
        val tops = IntArray(rowHeights.size + 1).also { t -> rowHeights.forEachIndexed { i, h -> t[i + 1] = t[i] + h } }
        val totalHeight = tops.last()

        val body = subcompose("body") {
            Row(Modifier.fillMaxSize()) {
                // Fixed ingredients column: only the steps part scrolls.
                Column(
                    Modifier.width(leftWidth.toDp()).fillMaxHeight().drawWithContent {
                        drawContent()
                        drawLine(colors.outlineVariant, Offset(size.width - 1.dp.toPx() / 2, 0f), Offset(size.width - 1.dp.toPx() / 2, size.height), 1.dp.toPx())
                    },
                ) {
                    table.rows.forEachIndexed { index, row ->
                        val isHighlighted = highlighted?.contains(index) == true
                        val description = stringResource(R.string.tabular_ingredient_used_in_step, plain(row.ingredient), table.steps[row.step].number)
                        Box(
                            Modifier.fillMaxWidth().height(rowHeights[index].toDp())
                                .background(if (isHighlighted) colors.primary.copy(alpha = 0.14f) else colors.surfaceContainerLow)
                                .drawBehind { drawLine(colors.outlineVariant, Offset(0f, size.height - 0.5f), Offset(size.width, size.height - 0.5f), 1f) }
                                .clearAndSetSemantics { contentDescription = description },
                            contentAlignment = Alignment.CenterStart,
                        ) {
                            IngredientCellText(ingredientLines[row.ingredient], factor, units)
                        }
                    }
                }
                Box(Modifier.weight(1f).fillMaxHeight().horizontalScroll(scroll)) {
                    Box(
                        Modifier.width((table.columnCount * columnWidth).toDp()).height(totalHeight.toDp())
                            .drawBehind {
                                // Gap between an ingredient and the (rightmost) step it enters: dotted guide.
                                val inset = 8.dp.toPx()
                                val dots = PathEffect.dashPathEffect(floatArrayOf(0.01f, 5.dp.toPx()))
                                table.rows.forEachIndexed { index, row ->
                                    if (row.leaderEnd <= 0) return@forEachIndexed
                                    val on = highlighted?.contains(index) == true
                                    val top = tops[index].toFloat()
                                    val bottom = tops[index + 1].toFloat()
                                    val end = (row.leaderEnd * columnWidth).toFloat()
                                    if (on) drawRect(colors.primary.copy(alpha = 0.08f), Offset(0f, top), Size(end, bottom - top))
                                    val y = (top + bottom) / 2
                                    drawLine(
                                        if (on) colors.primary else colors.outline,
                                        Offset(inset, y), Offset(end - inset, y),
                                        strokeWidth = 2.dp.toPx(), cap = StrokeCap.Round, pathEffect = dots,
                                    )
                                    drawLine(colors.outlineVariant, Offset(0f, bottom - 0.5f), Offset(end, bottom - 0.5f), 1f)
                                }
                            },
                    ) {
                        table.blocks.forEach { block ->
                            val top = tops[block.rows.first]
                            val height = tops[block.rows.last + 1] - top
                            StepBlock(
                                table = table,
                                block = block,
                                plain = plain,
                                selected = selected == block.step,
                                onClick = { onOpen(block.step) },
                                modifier = Modifier
                                    .offset { IntOffset((block.columns.first - 1) * columnWidth, top) }
                                    .width((block.columns.count() * columnWidth).toDp())
                                    .height(height.toDp()),
                            )
                        }
                    }
                }
            }
        }.map { it.measure(Constraints.fixed(totalWidth, totalHeight)) }

        layout(totalWidth, totalHeight) { body.forEach { it.place(0, 0) } }
    }
}

@Composable
private fun StepBlock(
    table: TabularRecipe,
    block: TabularRecipe.Block,
    plain: (Int) -> String,
    selected: Boolean,
    onClick: () -> Unit,
    modifier: Modifier,
) {
    val colors = MaterialTheme.colorScheme
    val step = table.steps[block.step]
    val description = remember(step, block, plain) {
        val names = block.rows.map { IngredientParser.parse(plain(table.rows[it].ingredient)).name }.filter { it.isNotBlank() }
        val summary = TabularRecipe.summary(step.text, maxLength = 200)
        if (names.isEmpty()) AppLocale.str(R.string.step_summary, step.number, summary)
        else AppLocale.str(R.string.step_summary_with, step.number, summary, localizedList(names))
    }
    val showStepLabel = stringResource(R.string.tabular_show_full_step)
    Box(
        modifier
            .background(if (selected) colors.primary.copy(alpha = 0.14f) else colors.surfaceContainerLow)
            .border(if (selected) 1.5.dp else 1.dp, if (selected) colors.primary else colors.outlineVariant)
            .clickable(onClick = onClick)
            .clearAndSetSemantics {
                contentDescription = description
                role = Role.Button
                this.selected = selected
                onClick(label = showStepLabel) { onClick(); true }
            },
        contentAlignment = Alignment.CenterStart,
    ) {
        StepBlockText(step, Modifier.fillMaxWidth())
    }
}

private fun localizedList(items: List<String>): String = when (items.size) {
    0 -> ""
    1 -> items[0]
    else -> AppLocale.str(R.string.tabular_list_last, items.dropLast(1).joinToString(", "), items.last())
}

// ---------- Secciones extra ----------

@Composable
private fun SectionHeader(text: String) {
    Text(
        text,
        style = MaterialTheme.typography.titleSmall,
        color = MaterialTheme.colorScheme.onSurfaceVariant,
        modifier = Modifier.padding(start = 4.dp, bottom = 8.dp).semantics { heading() },
    )
}

@Composable
private fun SectionCard(content: @Composable () -> Unit) {
    Column(
        Modifier.fillMaxWidth()
            .clip(CardShape)
            .background(MaterialTheme.colorScheme.surfaceContainerLow)
            .border(1.dp, MaterialTheme.colorScheme.outlineVariant, CardShape),
    ) { content() }
}

@Composable
private fun UnanchoredSection(table: TabularRecipe, selected: Int?, onOpen: (Int) -> Unit) {
    Column {
        SectionHeader(stringResource(R.string.detail_no_ingredients))
        val showStepLabel = stringResource(R.string.tabular_show_full_step)
        SectionCard {
            table.unanchoredSteps.forEachIndexed { i, index ->
                val step = table.steps[index]
                val isSelected = selected == index
                val description = stringResource(R.string.step_summary, step.number, TabularRecipe.summary(step.text, maxLength = 200))
                Row(
                    Modifier.fillMaxWidth()
                        .background(if (isSelected) MaterialTheme.colorScheme.primary.copy(alpha = 0.14f) else MaterialTheme.colorScheme.surfaceContainerLow)
                        .clickable { onOpen(index) }
                        .clearAndSetSemantics {
                            contentDescription = description
                            role = Role.Button
                            this.selected = isSelected
                            onClick(label = showStepLabel) { onOpen(index); true }
                        }
                        .padding(horizontal = 12.dp, vertical = 10.dp),
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(12.dp),
                ) {
                    StepNumber(step.number, isSelected)
                    Text(TabularRecipe.summary(step.text, maxLength = 80), style = MaterialTheme.typography.bodyMedium, modifier = Modifier.weight(1f))
                }
                if (i < table.unanchoredSteps.lastIndex) HorizontalDivider(Modifier.padding(start = 12.dp), color = MaterialTheme.colorScheme.outlineVariant)
            }
        }
    }
}

@Composable
private fun StepNumber(number: Int, selected: Boolean) {
    val colors = MaterialTheme.colorScheme
    Box(
        Modifier.defaultMinSize(24.dp, 24.dp).clip(CircleShape)
            .background(if (selected) colors.primaryContainer else colors.surfaceContainerHighest),
        contentAlignment = Alignment.Center,
    ) {
        Text(
            "$number",
            style = MaterialTheme.typography.labelMedium.copy(fontWeight = FontWeight.Bold, fontFeatureSettings = "tnum"),
            color = if (selected) colors.onPrimaryContainer else colors.onSurfaceVariant,
            modifier = Modifier.padding(horizontal = 6.dp),
        )
    }
}

@Composable
private fun UnusedSection(table: TabularRecipe, ingredientLines: List<String>, factor: Double, units: UnitSystem) {
    Column {
        SectionHeader(stringResource(R.string.tabular_unused))
        SectionCard {
            table.unused.forEachIndexed { i, index ->
                Box(Modifier.fillMaxWidth().padding(horizontal = 12.dp, vertical = 12.dp)) {
                    IngredientText(ingredientLines[index], factor, units, style = MaterialTheme.typography.bodyMedium)
                }
                if (i < table.unused.lastIndex) HorizontalDivider(Modifier.padding(start = 12.dp), color = MaterialTheme.colorScheme.outlineVariant)
            }
        }
    }
}

// ---------- Step sheet ----------

/** Full text of a step with its ingredients; arrows to go to the previous or next one. */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
private fun StepSheet(
    table: TabularRecipe,
    initial: Int,
    ingredientLines: List<String>,
    factor: Double,
    units: UnitSystem,
    immersive: Boolean,
    onSelect: (Int) -> Unit,
    onDismiss: () -> Unit,
) {
    var step by rememberSaveable(initial) { mutableStateOf(initial) }
    val go: (Int) -> Unit = { step = it; onSelect(it) }
    ModalBottomSheet(
        onDismissRequest = onDismiss,
        sheetState = rememberModalBottomSheetState(),
        containerColor = MaterialTheme.colorScheme.surfaceContainerLow,
    ) {
        if (immersive) HideSystemBarsInSheetWindow()
        val s = table.steps[step]
        val rows = table.rows(step)?.map { table.rows[it].ingredient }.orEmpty()
        val direct = s.mentioned.toSet()
        Column(Modifier.fillMaxWidth().verticalScroll(rememberScrollState()).padding(bottom = 24.dp)) {
            Row(Modifier.fillMaxWidth().padding(horizontal = 8.dp), verticalAlignment = Alignment.CenterVertically) {
                IconButton(onClick = { go(step - 1) }, enabled = step > 0) {
                    Icon(Icons.AutoMirrored.Filled.KeyboardArrowLeft, stringResource(R.string.step_previous))
                }
                Text(
                    stringResource(R.string.step_n_of_total, s.number, table.steps.size),
                    style = MaterialTheme.typography.titleMedium,
                    textAlign = androidx.compose.ui.text.style.TextAlign.Center,
                    modifier = Modifier.weight(1f).semantics { heading() },
                )
                IconButton(onClick = { go(step + 1) }, enabled = step < table.steps.lastIndex) {
                    Icon(Icons.AutoMirrored.Filled.KeyboardArrowRight, stringResource(R.string.step_next))
                }
            }
            Column(Modifier.padding(horizontal = 24.dp, vertical = 12.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
                s.section?.let {
                    Text(it, style = MaterialTheme.typography.labelLarge, color = MaterialTheme.colorScheme.primary)
                }
                Text(s.text, style = MaterialTheme.typography.bodyLarge)
            }
            if (rows.isNotEmpty()) {
                Text(
                    stringResource(R.string.term_ingredients),
                    style = MaterialTheme.typography.titleSmall,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                    modifier = Modifier.padding(start = 24.dp, end = 24.dp, top = 12.dp, bottom = 8.dp).semantics { heading() },
                )
                Column(
                    Modifier.padding(horizontal = 16.dp).fillMaxWidth()
                        .clip(CardShape)
                        .background(MaterialTheme.colorScheme.surfaceContainerHighest),
                ) {
                    rows.forEachIndexed { i, index ->
                        Row(
                            Modifier.fillMaxWidth().semantics(mergeDescendants = true) {}.padding(horizontal = 12.dp, vertical = 12.dp),
                            verticalAlignment = Alignment.CenterVertically,
                        ) {
                            Box(Modifier.weight(1f)) {
                                IngredientText(ingredientLines[index], factor, units, style = MaterialTheme.typography.bodyMedium)
                            }
                            if (index !in direct) {
                                Spacer(Modifier.width(8.dp))
                                Text(stringResource(R.string.tabular_from_previous_step), style = MaterialTheme.typography.labelMedium, color = MaterialTheme.colorScheme.onSurfaceVariant)
                            }
                        }
                        if (i < rows.lastIndex) HorizontalDivider(Modifier.padding(start = 12.dp), color = MaterialTheme.colorScheme.outlineVariant)
                    }
                }
            }
        }
    }
}

/** In cook mode the sheet (which is another window) must not bring back the system bars. */
@Composable
private fun HideSystemBarsInSheetWindow() {
    val view = LocalView.current
    DisposableEffect(view) {
        view.dialogWindow()?.let { window ->
            WindowCompat.getInsetsController(window, view).apply {
                systemBarsBehavior = WindowInsetsControllerCompat.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE
                hide(WindowInsetsCompat.Type.systemBars())
            }
        }
        onDispose {}
    }
}
