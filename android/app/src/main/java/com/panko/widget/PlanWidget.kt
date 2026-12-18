package com.panko.widget

import android.appwidget.AppWidgetManager
import android.appwidget.AppWidgetProvider
import android.content.Context
import android.content.Intent
import android.graphics.Bitmap
import android.os.Bundle
import android.widget.RemoteViews
import android.widget.RemoteViewsService
import com.panko.app.R
import com.panko.appContainer
import com.panko.core.DeepLink
import com.panko.core.WidgetDates
import com.panko.data.PlanRepository
import com.panko.data.db.MealKinds
import com.panko.data.db.MealPlanEntryEntity
import com.panko.data.db.Meals
import com.panko.data.db.RecipeEntity
import com.panko.i18n.AppLocale
import com.panko.widget.PankoWidgets.bindList
import kotlinx.coroutines.runBlocking
import java.time.LocalDate

/** "Meal plan" widget: today (small/medium) or the next 7 days (tall). */
class PlanWidgetProvider : AppWidgetProvider() {
    override fun onUpdate(context: Context, manager: AppWidgetManager, ids: IntArray) {
        ids.forEach { update(context, manager, it) }
        @Suppress("DEPRECATION")
        manager.notifyAppWidgetViewDataChanged(ids, R.id.widget_list)
        PankoWidgets.scheduleMidnight(context)
    }

    override fun onAppWidgetOptionsChanged(context: Context, manager: AppWidgetManager, id: Int, options: Bundle) {
        // Resize: it may switch from "today" to "week".
        update(context, manager, id)
        @Suppress("DEPRECATION")
        manager.notifyAppWidgetViewDataChanged(id, R.id.widget_list)
    }

    override fun onEnabled(context: Context) = PankoWidgets.scheduleMidnight(context)
    override fun onDisabled(context: Context) = PankoWidgets.cancelMidnight(context)

    override fun onReceive(context: Context, intent: Intent) {
        when (intent.action) {
            PankoWidgets.ACTION_MIDNIGHT, Intent.ACTION_DATE_CHANGED, Intent.ACTION_TIME_CHANGED,
            Intent.ACTION_TIMEZONE_CHANGED -> PankoWidgets.refreshPlan(context)
            else -> super.onReceive(context, intent)
        }
    }

    companion object {
        /** Height (dp) from which the week is shown. */
        private const val WEEK_MIN_HEIGHT_DP = 280

        fun isWeek(manager: AppWidgetManager, id: Int): Boolean {
            val options = manager.getAppWidgetOptions(id)
            // In portrait the launcher uses the max height; in landscape, the min.
            val height = options.getInt(AppWidgetManager.OPTION_APPWIDGET_MAX_HEIGHT)
                .takeIf { it > 0 } ?: options.getInt(AppWidgetManager.OPTION_APPWIDGET_MIN_HEIGHT)
            return height >= WEEK_MIN_HEIGHT_DP
        }

        fun update(context: Context, manager: AppWidgetManager, id: Int) {
            val week = isWeek(manager, id)
            val views = RemoteViews(context.packageName, R.layout.widget_plan)
            views.setTextViewText(R.id.widget_label, AppLocale.str(if (week) R.string.widget_week else R.string.widget_today))
            views.setTextViewText(R.id.widget_title, WidgetDates.short(LocalDate.now()))
            // The launcher resolves layout texts with the system language: they're set with the app's.
            views.setTextViewText(R.id.widget_empty, AppLocale.str(R.string.widget_plan_empty_today))
            views.setOnClickPendingIntent(R.id.widget_header, PankoWidgets.openLink(context, DeepLink.PlanToday, REQ_HEADER))
            views.setOnClickPendingIntent(R.id.widget_empty, PankoWidgets.openLink(context, DeepLink.PlanToday, REQ_HEADER))
            views.bindList(context, PlanWidgetService::class.java, id)
            views.setPendingIntentTemplate(R.id.widget_list, PankoWidgets.linkTemplate(context, REQ_TEMPLATE))
            manager.updateAppWidget(id, views)
        }

        private const val REQ_HEADER = 100
        private const val REQ_TEMPLATE = 101
    }
}

class PlanWidgetService : RemoteViewsService() {
    override fun onGetViewFactory(intent: Intent): RemoteViewsFactory =
        PlanWidgetFactory(applicationContext, intent.getIntExtra(AppWidgetManager.EXTRA_APPWIDGET_ID, AppWidgetManager.INVALID_APPWIDGET_ID))
}

private class PlanEntryItem(val entry: MealPlanEntryEntity, val recipe: RecipeEntity?, val thumb: Bitmap?) {
    val isRecipe get() = entry.kind == MealKinds.RECIPE && entry.recipeId != null
    val title get() = recipe?.title?.takeIf { it.isNotBlank() } ?: entry.title
    val link: DeepLink get() = if (isRecipe && recipe != null) DeepLink.Recipe(recipe.id) else DeepLink.PlanToday
}

private sealed interface PlanRow {
    val stableId: Long
    class Entry(val item: PlanEntryItem) : PlanRow {
        override val stableId get() = item.entry.id.hashCode().toLong()
    }
    class Day(val date: LocalDate, val isToday: Boolean, val items: List<PlanEntryItem>) : PlanRow {
        override val stableId get() = date.toEpochDay()
    }
}

private class PlanWidgetFactory(private val context: Context, private val widgetId: Int) : RemoteViewsService.RemoteViewsFactory {
    @Volatile private var rows: List<PlanRow> = emptyList()

    override fun onCreate() = Unit
    override fun onDestroy() = Unit

    override fun onDataSetChanged() {
        val manager = AppWidgetManager.getInstance(context)
        val week = PlanWidgetProvider.isWeek(manager, widgetId)
        val today = LocalDate.now()
        val days = if (week) WidgetDates.days(today) else listOf(today)
        val container = context.appContainer
        rows = runBlocking {
            val entries = container.plan.getRange(WidgetDates.key(days.first()), WidgetDates.key(days.last()))
            val recipes = entries.mapNotNull { it.recipeId }.distinct()
                .associateWith { container.recipes.getRecipe(it) }
            val thumbDp = if (week) DAY_THUMB_DP else TODAY_THUMB_DP
            fun item(e: MealPlanEntryEntity): PlanEntryItem {
                val recipe = e.recipeId?.let { recipes[it] }
                val isRecipe = e.kind == MealKinds.RECIPE && recipe != null
                return PlanEntryItem(e, recipe, if (isRecipe) WidgetThumbnails.load(context, recipe, thumbDp) else null)
            }
            val byDay = entries.groupBy { it.day }
            if (week) {
                days.map { d -> PlanRow.Day(d, d == today, PlanRepository.sortForDay(byDay[WidgetDates.key(d)].orEmpty()).map(::item)) }
            } else {
                PlanRepository.sortForDay(byDay[WidgetDates.key(today)].orEmpty()).map { PlanRow.Entry(item(it)) }
            }
        }
    }

    override fun getCount(): Int = rows.size

    override fun getViewAt(position: Int): RemoteViews? {
        val row = rows.getOrNull(position) ?: return null
        return when (row) {
            is PlanRow.Entry -> entryView(row.item)
            is PlanRow.Day -> dayView(row)
        }
    }

    private fun entryView(item: PlanEntryItem): RemoteViews {
        val views = RemoteViews(context.packageName, R.layout.widget_plan_item)
        views.setTextViewText(R.id.item_title, item.title)
        when {
            item.thumb != null -> views.setImageViewBitmap(R.id.item_thumb, item.thumb)
            item.isRecipe -> views.setImageViewResource(R.id.item_thumb, R.drawable.widget_thumb_placeholder)
            else -> views.setImageViewResource(R.id.item_thumb, R.drawable.widget_note_placeholder)
        }
        val meal = Meals.label(item.entry.meal)
        if (meal.isNotEmpty()) {
            views.setTextViewText(R.id.item_subtitle, meal)
            views.setViewVisibility(R.id.item_subtitle, android.view.View.VISIBLE)
        }
        views.setOnClickFillInIntent(R.id.item_root, PankoWidgets.fillInLink(item.link))
        return views
    }

    private fun dayView(row: PlanRow.Day): RemoteViews {
        val views = RemoteViews(context.packageName, if (row.isToday) R.layout.widget_plan_day_today else R.layout.widget_plan_day)
        views.setTextViewText(R.id.day_weekday, WidgetDates.weekday(row.date))
        views.setTextViewText(R.id.day_number, row.date.dayOfMonth.toString())
        views.setOnClickFillInIntent(R.id.day_root, PankoWidgets.fillInLink(DeepLink.PlanToday))
        views.removeAllViews(R.id.day_content)
        if (row.items.isEmpty()) {
            views.addView(R.id.day_content, textView(AppLocale.str(R.string.widget_plan_empty_day)))
        }
        for (item in row.items) {
            if (item.isRecipe) {
                val child = RemoteViews(context.packageName, R.layout.widget_plan_day_recipe)
                child.setTextViewText(R.id.entry_title, item.title)
                if (item.thumb != null) child.setImageViewBitmap(R.id.entry_thumb, item.thumb)
                child.setOnClickFillInIntent(R.id.entry_root, PankoWidgets.fillInLink(item.link))
                views.addView(R.id.day_content, child)
            } else {
                views.addView(R.id.day_content, textView(item.title))
            }
        }
        return views
    }

    private fun textView(text: String) = RemoteViews(context.packageName, R.layout.widget_plan_day_text).apply {
        setTextViewText(R.id.entry_text, text)
    }

    override fun getLoadingView(): RemoteViews? = null
    override fun getViewTypeCount(): Int = 3
    override fun getItemId(position: Int): Long = rows.getOrNull(position)?.stableId ?: position.toLong()
    override fun hasStableIds(): Boolean = true

    private companion object {
        const val TODAY_THUMB_DP = 40
        const val DAY_THUMB_DP = 32
    }
}
