package com.panko

import android.app.Application
import android.content.Context
import com.panko.data.AppPreferences
import com.panko.cook.CookNotifier
import com.panko.data.BackupManager
import com.panko.data.CookSessionStore
import com.panko.data.DiscoverRepository
import com.panko.data.FeedRepository
import com.panko.data.ImageStore
import com.panko.data.PlanRepository
import com.panko.data.RecipeDraft
import com.panko.data.RecipeImportService
import com.panko.data.RecipeRepository
import com.panko.data.ShoppingRepository
import com.panko.data.db.PankoDatabase
import com.panko.timer.TimerManager
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import coil3.ImageLoader
import coil3.PlatformContext
import coil3.SingletonImageLoader
import coil3.request.crossfade
import kotlinx.coroutines.launch
import com.panko.data.HttpImageFetcher
import com.panko.widget.PankoWidgets

/** Manual dependency injection. */
class AppContainer(context: Context) {
    val appScope = CoroutineScope(SupervisorJob() + Dispatchers.Default)
    // Everything lazy: startup only builds what the first screen draws; the rest (sync, Discover,
    // backups…) is created on use or in the background from PankoApp.onCreate.
    val database: PankoDatabase by lazy { PankoDatabase.build(context) }
    val imageStore by lazy { ImageStore(context) }
    val recipes by lazy { RecipeRepository(database, imageStore) }
    val plan by lazy { PlanRepository(database) }
    /** Meal plan sections shared by the space (AR §4.5). */
    val mealSections by lazy { com.panko.data.MealSectionRepository(database, { syncEngine }, appScope) }
    val feeds by lazy { FeedRepository(database) }
    val preferences by lazy { AppPreferences(context) }
    val timers by lazy { TimerManager(context.applicationContext, appScope, preferences.timerNotifications.flow) }
    val cookSession by lazy { CookSessionStore(context.applicationContext) }
    /** Unsaved recipe editor state (survives the app being killed). */
    val editorDrafts by lazy { com.panko.data.EditorDraftStore(context.applicationContext) }
    val shopping by lazy { ShoppingRepository(database) }
    val backup by lazy { BackupManager(imageStore) { syncEngine } }
    val importer by lazy { RecipeImportService(imageStore) }
    val videoCapture by lazy { com.panko.data.VideoCapture(context.applicationContext, imageStore) }
    val mediaImport by lazy { com.panko.data.MediaImportService(context.applicationContext, imageStore) }
    /** Images/PDFs shared with Panko, pending to be opened in the editor (ImportHost). */
    val sharedMedia = kotlinx.coroutines.flow.MutableStateFlow<com.panko.data.SharedMedia?>(null)
    val archiveImport by lazy { com.panko.data.ArchiveImportService(context.applicationContext, database, imageStore, appScope) }
    val discoverServer by lazy { com.panko.account.DiscoverServer(account) }
    val discover by lazy {
        DiscoverRepository(context.applicationContext, feeds, importer, appScope) { discoverServer.takeIf { account.state.value.signedIn } }
    }
    val accountStore by lazy { com.panko.account.AccountStore(context.applicationContext) }
    val syncEngine by lazy { com.panko.sync.SyncEngine(database, imageStore, accountStore, appScope) }
    /** server account: session, spaces, capabilities, SSE and sync. */
    val aiImport by lazy { com.panko.account.AiImportService(account, imageStore, preferences) }
    val account by lazy { com.panko.account.AccountService(context.applicationContext, database, accountStore, syncEngine, appScope) }
    /** Server edit history of recipes (read-only; restores go through [syncEngine]). */
    /** Cutout cards (docs/ARCHITECTURE.md §4.6). */
    val cutouts by lazy { com.panko.cutout.CutoutService(database, imageStore, account, syncEngine, preferences, appScope) }
    /** The library cards' design, synced with the account (docs/ARCHITECTURE.md §4.7). */
    val cardDesigns by lazy { com.panko.data.CardDesignStore(preferences, account, appScope) }
    val revisions by lazy { com.panko.account.RecipeRevisions(account) }
    val transfer by lazy { com.panko.data.RecipeTransfer(database, imageStore, recipes, syncEngine, account) }
    val cookNotifier by lazy {
        CookNotifier(context.applicationContext, cookSession, recipes, timers, preferences, appScope) { cooked ->
            val now = System.currentTimeMillis()
            for (r in cooked) syncEngine.addCookLog(r.id, now, com.panko.sync.CookLogCodec.servingsCooked(r.servings, 1.0), "", r.spaceId)
        }
    }

    val appContext: Context = context.applicationContext
    /** Space invitation opened from a link (token pk_i_…) and the link's server. */
    val pendingInvite = kotlinx.coroutines.flow.MutableStateFlow<String?>(null)
    @Volatile var pendingInviteServer: String? = null
    /** Email verification link opened in the app: (token, the link's server origin or null). */
    val pendingVerifyEmail = kotlinx.coroutines.flow.MutableStateFlow<Pair<String, String?>?>(null)

    /** Imported draft pending to be opened in the editor. */
    @Volatile
    var pendingDraft: RecipeDraft? = null
}

class PankoApp : Application(), SingletonImageLoader.Factory {
    lateinit var container: AppContainer
        private set
    private var startedActivities = 0

    /** Foreground ↔ background: SSE open only while the app is visible (AR §7.1). */
    private val foregroundTracker = object : ActivityLifecycleCallbacks {
        override fun onActivityStarted(activity: android.app.Activity) {
            if (startedActivities++ == 0) container.appScope.launch { container.account.onAppStart() }
        }
        override fun onActivityStopped(activity: android.app.Activity) {
            if (--startedActivities == 0) container.account.events.stop()
        }
        override fun onActivityCreated(activity: android.app.Activity, savedInstanceState: android.os.Bundle?) = Unit
        override fun onActivityResumed(activity: android.app.Activity) = Unit
        override fun onActivityPaused(activity: android.app.Activity) = Unit
        override fun onActivitySaveInstanceState(activity: android.app.Activity, outState: android.os.Bundle) = Unit
        override fun onActivityDestroyed(activity: android.app.Activity) = Unit
    }

    override fun onCreate() {
        super.onCreate()
        com.panko.i18n.AppLocale.init(this)
        container = AppContainer(this)
        registerActivityLifecycleCallbacks(foregroundTracker)
        // Off the first frame's critical path: sync and the "recipe in progress" notification (rebuilt from the
        // saved session, also after the process is killed) are prepared in the background.
        container.appScope.launch {
            container.cookNotifier.start()
            container.syncEngine.start()
            container.cutouts.start()
            container.cardDesigns.start()
            container.mediaImport.recognizer = container.aiImport.recognizer
            com.panko.sync.SyncJobService.schedule(this@PankoApp)
            // Meal sections: loaded before the widgets draw (labels and order of the plan).
            container.mealSections.current()
            // Widgets: refreshed when the plan, recipes or shopping list change (local, widget or sync).
            PankoWidgets.start(this@PankoApp, container)
            // System search (launcher / device search): recipes in AppSearch, kept in sync with the database.
            com.panko.search.SystemSearchIndexer.start(this@PankoApp, container)
        }
        // App icon = the chosen one or, with "auto", the accent color's: at startup (fixes the alias if
        // needed) and on every change (Settings → App color / icon). Only touches PackageManager if the alias changes.
        container.appScope.launch {
            val prefs = container.preferences
            kotlinx.coroutines.flow.combine(prefs.accent, prefs.appIcon.flow) { accent, icon -> accent to icon }
                .collect { (accent, icon) -> AppIcons.sync(this@PankoApp, accent, icon) }
        }
    }

    /** Coil with its own http fetcher (Discover images) and disk cache. */
    override fun newImageLoader(context: PlatformContext): ImageLoader =
        ImageLoader.Builder(context)
            .components { add(HttpImageFetcher.Factory(java.io.File(cacheDir, "remote_images"))) }
            // Short fade when the image arrives (not on memory cache hits, which are drawn instantly).
            .crossfade(150)
            .build()
}

val Context.appContainer: AppContainer
    get() = (applicationContext as PankoApp).container
