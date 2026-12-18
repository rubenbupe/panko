package com.panko.ui.detail

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.AddCircleOutline
import androidx.compose.material.icons.outlined.CalendarMonth
import androidx.compose.material.icons.outlined.Edit
import androidx.compose.material.icons.outlined.Restaurant
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.Text
import androidx.compose.material3.rememberModalBottomSheetState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.res.pluralStringResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.unit.dp
import com.panko.app.R
import com.panko.i18n.AppLocale
import com.panko.data.PlanRepository
import com.panko.data.db.Meals
import com.panko.data.db.RecipeEntity
import java.time.Instant
import java.time.LocalDate
import java.time.ZoneId
import java.time.format.DateTimeFormatter

private data class HistoryEvent(val key: String, val date: LocalDate, val time: Long?, val title: String, val detail: String?, val icon: ImageVector)

/**
 * A recipe's history: when it was made (past plan days), when it's planned and when it was created or
 * last edited. Opened from the recipe page's ⋮ menu.
 */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun RecipeHistorySheet(recipe: RecipeEntity, plan: PlanRepository, onDismiss: () -> Unit) {
    val entries by remember(recipe.id) { plan.observeForRecipe(recipe.id) }.collectAsState(initial = emptyList())
    val today = LocalDate.now()
    val zone = ZoneId.systemDefault()

    val dated = entries.mapNotNull { e -> runCatching { LocalDate.parse(e.day) }.getOrNull()?.let { it to e } }
    val todayLabel = stringResource(R.string.common_today)
    val plannedLabel = stringResource(R.string.history_planned)
    val madeLabel = stringResource(R.string.history_made)
    val upcoming = dated.filter { !it.first.isBefore(today) }.sortedBy { it.first }.map { (d, e) ->
        HistoryEvent(e.id, d, null, if (d == today) todayLabel else plannedLabel, Meals.label(e.meal).ifEmpty { null }, Icons.Outlined.CalendarMonth)
    }
    val made = dated.filter { it.first.isBefore(today) }.map { (d, e) ->
        HistoryEvent(e.id, d, null, madeLabel, Meals.label(e.meal).ifEmpty { null }, Icons.Outlined.Restaurant)
    }
    val editedLabel = stringResource(R.string.history_last_edit)
    val origin = recipe.sourceName?.let { stringResource(R.string.history_imported_from, it) }
        ?: if (recipe.sourceUrl != null) stringResource(R.string.history_imported) else stringResource(R.string.history_created)
    val past = buildList {
        addAll(made)
        if (recipe.updatedAt - recipe.createdAt > 60_000) {
            add(HistoryEvent("edited", Instant.ofEpochMilli(recipe.updatedAt).atZone(zone).toLocalDate(), recipe.updatedAt, editedLabel, null, Icons.Outlined.Edit))
        }
        if (recipe.createdAt > 0) {
            add(HistoryEvent("created", Instant.ofEpochMilli(recipe.createdAt).atZone(zone).toLocalDate(), recipe.createdAt, origin, null, Icons.Outlined.AddCircleOutline))
        }
    }.sortedByDescending { it.time ?: it.date.atStartOfDay(zone).toInstant().toEpochMilli() }

    ModalBottomSheet(onDismissRequest = onDismiss, sheetState = rememberModalBottomSheetState()) {
        LazyColumn(Modifier.fillMaxWidth().padding(horizontal = 24.dp).padding(bottom = 24.dp), verticalArrangement = Arrangement.spacedBy(4.dp)) {
            item {
                Text(stringResource(R.string.history_title), style = MaterialTheme.typography.titleLarge, fontWeight = FontWeight.SemiBold)
                if (made.isNotEmpty()) {
                    val last = made.maxOf { it.date }
                    Text(
                        pluralStringResource(R.plurals.history_made_summary, made.size, made.size, relative(last, today)),
                        style = MaterialTheme.typography.bodyMedium,
                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                        modifier = Modifier.padding(top = 2.dp, bottom = 8.dp),
                    )
                }
            }
            if (upcoming.isNotEmpty()) {
                item { SectionLabel(stringResource(R.string.history_upcoming)) }
                items(upcoming, key = { "u" + it.key }) { HistoryRow(it, zone) }
            }
            item { SectionLabel(stringResource(R.string.history_past)) }
            items(past, key = { "p" + it.key }) { HistoryRow(it, zone) }
        }
    }
}

@Composable
private fun SectionLabel(text: String) {
    Text(
        text,
        style = MaterialTheme.typography.labelLarge,
        color = MaterialTheme.colorScheme.primary,
        modifier = Modifier.padding(top = 16.dp, bottom = 4.dp),
    )
}

@Composable
private fun HistoryRow(e: HistoryEvent, zone: ZoneId) {
    val dayPattern = stringResource(R.string.history_day_pattern)
    val timePattern = stringResource(R.string.history_time_pattern)
    val dayFormat = remember(dayPattern) { DateTimeFormatter.ofPattern(dayPattern, AppLocale.locale()) }
    val timeFormat = remember(timePattern) { DateTimeFormatter.ofPattern(timePattern, AppLocale.locale()) }
    Row(Modifier.fillMaxWidth().padding(vertical = 8.dp), verticalAlignment = Alignment.CenterVertically) {
        Icon(e.icon, null, tint = MaterialTheme.colorScheme.primary, modifier = Modifier.size(22.dp))
        Column(Modifier.weight(1f).padding(start = 16.dp)) {
            Text(e.title, style = MaterialTheme.typography.bodyLarge)
            e.detail?.let { Text(it, style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant) }
        }
        Text(
            e.time?.let { timeFormat.format(Instant.ofEpochMilli(it).atZone(zone)) } ?: dayFormat.format(e.date),
            style = MaterialTheme.typography.bodyMedium,
            color = MaterialTheme.colorScheme.onSurfaceVariant,
        )
    }
}

@Composable
private fun relative(day: LocalDate, today: LocalDate): String {
    val days = java.time.temporal.ChronoUnit.DAYS.between(day, today).toInt()
    return when {
        days <= 1 -> stringResource(R.string.history_relative_yesterday)
        days < 7 -> pluralStringResource(R.plurals.history_relative_days, days, days)
        days < 60 -> pluralStringResource(R.plurals.history_relative_weeks, days / 7, days / 7)
        days < 365 -> pluralStringResource(R.plurals.history_relative_months, days / 30, days / 30)
        else -> stringResource(R.string.history_relative_over_year)
    }
}
