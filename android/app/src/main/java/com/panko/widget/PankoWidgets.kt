package com.panko.widget

import android.app.AlarmManager
import android.app.PendingIntent
import android.appwidget.AppWidgetManager
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.widget.RemoteViews
import com.panko.AppContainer
import com.panko.MainActivity
import com.panko.app.R
import com.panko.core.DeepLink
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.FlowPreview
import kotlinx.coroutines.flow.debounce
import kotlinx.coroutines.flow.drop
import kotlinx.coroutines.launch
import java.time.LocalDate
import java.time.ZoneId

/**
 * Coordination of the home screen widgets (classic RemoteViews, no Glance).
 *
 * They're refreshed:
 * - when the relevant Room tables change (local writes, the widget itself and sync all go
 *   through the same database, so the process's InvalidationTracker is enough);
 * - at midnight (inexact alarm) and when the time/time zone changes, so "today" moves forward;
 * - when the system asks (onUpdate / resize).
 */
object PankoWidgets {
    const val ACTION_MIDNIGHT = "com.panko.widget.action.MIDNIGHT"

    @OptIn(FlowPreview::class)
    fun start(context: Context, container: AppContainer) {
        val app = context.applicationContext
        val tracker = container.database.invalidationTracker
        container.appScope.launch {
            tracker.createFlow("meal_plan", "recipes", emitInitialState = false).debounce(400).collect { refreshPlan(app) }
        }
        // A renamed, moved or deleted meal section changes the plan widgets' labels and order.
        container.appScope.launch {
            container.mealSections.sections.drop(1).debounce(400).collect { refreshPlan(app) }
        }
        container.appScope.launch {
            tracker.createFlow("shopping_items", emitInitialState = false).debounce(250).collect { refreshShopping(app) }
        }
    }

    fun ids(context: Context, provider: Class<*>): IntArray =
        AppWidgetManager.getInstance(context).getAppWidgetIds(ComponentName(context, provider))

    /** Header + content of every plan widget. */
    fun refreshPlan(context: Context) {
        val manager = AppWidgetManager.getInstance(context)
        val ids = ids(context, PlanWidgetProvider::class.java)
        if (ids.isEmpty()) return
        ids.forEach { PlanWidgetProvider.update(context, manager, it) }
        @Suppress("DEPRECATION")
        manager.notifyAppWidgetViewDataChanged(ids, R.id.widget_list)
        scheduleMidnight(context)
    }

    suspend fun refreshShopping(context: Context) {
        val manager = AppWidgetManager.getInstance(context)
        val ids = ids(context, ShoppingWidgetProvider::class.java)
        if (ids.isEmpty()) return
        ShoppingWidgetProvider.updateAll(context, manager, ids)
        @Suppress("DEPRECATION")
        manager.notifyAppWidgetViewDataChanged(ids, R.id.widget_list)
    }

    /** Asks the launcher to pin a widget ("plan" | "shopping"). Only used from debug. */
    fun requestPin(context: Context, which: String): Boolean {
        val manager = AppWidgetManager.getInstance(context)
        if (!manager.isRequestPinAppWidgetSupported) return false
        val provider = if (which == "shopping") ShoppingWidgetProvider::class.java else PlanWidgetProvider::class.java
        return manager.requestPinAppWidget(ComponentName(context, provider), null, null)
    }

    // ---------- Medianoche ----------

    fun scheduleMidnight(context: Context) {
        val alarms = context.getSystemService(AlarmManager::class.java) ?: return
        val zone = ZoneId.systemDefault()
        val next = LocalDate.now(zone).plusDays(1).atStartOfDay(zone).toInstant().toEpochMilli() + 5_000
        // Inexact (10 min window): no precision needed and it doesn't wake the device.
        alarms.setWindow(AlarmManager.RTC, next, 10 * 60_000L, midnightIntent(context))
    }

    fun cancelMidnight(context: Context) {
        context.getSystemService(AlarmManager::class.java)?.cancel(midnightIntent(context))
    }

    private fun midnightIntent(context: Context): PendingIntent = PendingIntent.getBroadcast(
        context, 0,
        Intent(context, PlanWidgetProvider::class.java).setAction(ACTION_MIDNIGHT),
        PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
    )

    // ---------- Intents ----------

    /** Opens the app at a panko://… link (same path as shortcuts and notifications). */
    fun openLink(context: Context, link: DeepLink, requestCode: Int): PendingIntent = PendingIntent.getActivity(
        context, requestCode, linkIntent(context).setData(Uri.parse(link.toUri())),
        PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
    )

    /** Template for list rows: each row provides its link with setOnClickFillInIntent. */
    fun linkTemplate(context: Context, requestCode: Int): PendingIntent = PendingIntent.getActivity(
        context, requestCode, linkIntent(context),
        PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_MUTABLE,
    )

    fun fillInLink(link: DeepLink): Intent = Intent().setData(Uri.parse(link.toUri()))

    private fun linkIntent(context: Context) = Intent(context, MainActivity::class.java)
        .setAction(Intent.ACTION_VIEW)
        .addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP or Intent.FLAG_ACTIVITY_NEW_TASK)

    /** RemoteViewsService intent, unique per widget (otherwise the launcher reuses another one's factory). */
    fun serviceIntent(context: Context, service: Class<*>, widgetId: Int): Intent =
        Intent(context, service)
            .putExtra(AppWidgetManager.EXTRA_APPWIDGET_ID, widgetId)
            .also { it.data = Uri.parse(it.toUri(Intent.URI_INTENT_SCHEME)) }

    fun RemoteViews.bindList(context: Context, service: Class<*>, widgetId: Int) {
        @Suppress("DEPRECATION")
        setRemoteAdapter(R.id.widget_list, serviceIntent(context, service, widgetId))
        setEmptyView(R.id.widget_list, R.id.widget_empty)
    }

    /** Runs [block] off the main thread from a BroadcastReceiver (goAsync). */
    fun android.content.BroadcastReceiver.async(scope: CoroutineScope, block: suspend () -> Unit) {
        val pending = goAsync()
        scope.launch {
            try { block() } finally { pending.finish() }
        }
    }
}
