package com.panko.widget

import android.app.PendingIntent
import android.appwidget.AppWidgetManager
import android.appwidget.AppWidgetProvider
import android.content.Context
import android.content.Intent
import android.widget.RemoteViews
import android.widget.RemoteViewsService
import com.panko.app.R
import com.panko.appContainer
import com.panko.core.DeepLink
import com.panko.core.ShoppingCategorizer
import com.panko.data.ShoppingRepository
import com.panko.data.db.ShoppingItemEntity
import com.panko.i18n.AppLocale
import com.panko.widget.PankoWidgets.async
import com.panko.widget.PankoWidgets.bindList
import kotlinx.coroutines.runBlocking

/** "Shopping list" widget: pending items; tapping a row marks it as bought. "+" opens the add field. */
class ShoppingWidgetProvider : AppWidgetProvider() {
    override fun onUpdate(context: Context, manager: AppWidgetManager, ids: IntArray) {
        async(context.appContainer.appScope) {
            updateAll(context, manager, ids)
            @Suppress("DEPRECATION")
            manager.notifyAppWidgetViewDataChanged(ids, R.id.widget_list)
        }
    }

    override fun onReceive(context: Context, intent: Intent) {
        if (intent.action != ACTION_TOGGLE) return super.onReceive(context, intent)
        val id = intent.getStringExtra(EXTRA_ITEM_ID) ?: return
        val container = context.appContainer
        async(container.appScope) {
            // Same logic as the Shopping screen: toggle() marks dirty and updates updatedAt → it syncs by itself.
            val item = container.shopping.get(id)
            if (item != null && !item.deleted && !item.isChecked) container.shopping.toggle(item)
            PankoWidgets.refreshShopping(context)
        }
    }

    companion object {
        const val ACTION_TOGGLE = "com.panko.widget.action.TOGGLE_SHOPPING_ITEM"
        const val EXTRA_ITEM_ID = "itemId"

        suspend fun updateAll(context: Context, manager: AppWidgetManager, ids: IntArray) {
            val pending = context.appContainer.shopping.getItems().count { !it.isChecked }
            ids.forEach { manager.updateAppWidget(it, views(context, it, pending)) }
        }

        private fun views(context: Context, id: Int, pending: Int): RemoteViews {
            val views = RemoteViews(context.packageName, R.layout.widget_shopping)
            views.setTextViewText(
                R.id.widget_label,
                if (pending == 0) AppLocale.str(R.string.widget_shopping_nothing_pending) else AppLocale.plural(R.plurals.widget_shopping_pending, pending, pending),
            )
            // The launcher resolves layout texts with the system language: they're set with the app's.
            views.setTextViewText(R.id.widget_title, AppLocale.str(R.string.widget_shopping_title))
            views.setTextViewText(R.id.widget_empty, AppLocale.str(R.string.widget_shopping_empty))
            views.setContentDescription(R.id.widget_add, AppLocale.str(R.string.widget_shopping_add))
            views.setOnClickPendingIntent(R.id.widget_header, PankoWidgets.openLink(context, DeepLink.Shopping, REQ_HEADER))
            views.setOnClickPendingIntent(R.id.widget_empty, PankoWidgets.openLink(context, DeepLink.Shopping, REQ_HEADER))
            views.setOnClickPendingIntent(R.id.widget_add, PankoWidgets.openLink(context, DeepLink.ShoppingAdd(null), REQ_ADD))
            views.bindList(context, ShoppingWidgetService::class.java, id)
            views.setPendingIntentTemplate(
                R.id.widget_list,
                PendingIntent.getBroadcast(
                    context, REQ_TOGGLE,
                    Intent(context, ShoppingWidgetProvider::class.java).setAction(ACTION_TOGGLE),
                    PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_MUTABLE,
                ),
            )
            return views
        }

        private const val REQ_HEADER = 200
        private const val REQ_ADD = 201
        private const val REQ_TOGGLE = 202
    }
}

class ShoppingWidgetService : RemoteViewsService() {
    override fun onGetViewFactory(intent: Intent): RemoteViewsFactory = ShoppingWidgetFactory(applicationContext)
}

private class ShoppingWidgetFactory(private val context: Context) : RemoteViewsService.RemoteViewsFactory {
    @Volatile private var items: List<ShoppingItemEntity> = emptyList()

    override fun onCreate() = Unit
    override fun onDestroy() = Unit

    override fun onDataSetChanged() {
        // Same order as the Shopping screen: by aisle and, within it, by creation date.
        items = runBlocking { context.appContainer.shopping.getItems() }
            .filter { !it.isChecked }
            .sortedWith(compareBy({ ShoppingCategorizer.order(it.category) }, { it.createdAt }))
    }

    override fun getCount(): Int = items.size

    override fun getViewAt(position: Int): RemoteViews? {
        val item = items.getOrNull(position) ?: return null
        return RemoteViews(context.packageName, R.layout.widget_shopping_item).apply {
            setTextViewText(R.id.item_title, ShoppingRepository.displayText(item))
            setContentDescription(R.id.item_check, AppLocale.str(R.string.widget_shopping_check))
            val toggle = Intent().putExtra(ShoppingWidgetProvider.EXTRA_ITEM_ID, item.id)
            setOnClickFillInIntent(R.id.item_root, toggle)
            setOnClickFillInIntent(R.id.item_check, toggle)
        }
    }

    override fun getLoadingView(): RemoteViews? = null
    override fun getViewTypeCount(): Int = 1
    override fun getItemId(position: Int): Long = items.getOrNull(position)?.id?.hashCode()?.toLong() ?: position.toLong()
    override fun hasStableIds(): Boolean = true
}
