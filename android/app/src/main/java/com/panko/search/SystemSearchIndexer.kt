package com.panko.search

import android.content.Context
import android.os.Build
import android.util.Log
import androidx.appsearch.app.AppSearchSchema
import androidx.appsearch.app.AppSearchSession
import androidx.appsearch.app.GenericDocument
import androidx.appsearch.app.PutDocumentsRequest
import androidx.appsearch.app.RemoveByDocumentIdRequest
import androidx.appsearch.app.SearchSpec
import androidx.appsearch.app.SetSchemaRequest
import androidx.appsearch.platformstorage.PlatformStorage
import com.panko.AppContainer
import com.panko.app.R
import com.panko.i18n.AppLocale
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.FlowPreview
import kotlinx.coroutines.flow.debounce
import kotlinx.coroutines.launch
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.withContext

/**
 * System search (launcher / device search) for recipes, the Android counterpart of iOS Spotlight
 * (ios/Panko/App/SpotlightIndexer.swift): every visible recipe (not deleted, in the active space) is a document in
 * AppSearch **platform storage** (Android 12+), displayed by the system, with the recipe's title, a
 * "servings · prep · cook" line, its ingredient names and its folders/tags as keywords, and the deep link
 * `panko://recipe/<id>` that opens it.
 *
 * Kept in sync from Room's InvalidationTracker (recipes, folders, tags and the active space: local edits, sync,
 * space switches and sign-out all write there), debounced, re-putting only what changed. On every process start the
 * namespace is rebuilt from scratch, so the index never keeps stale recipes. Fails soft: before Android 12 (no
 * platform storage) or if AppSearch errors, it logs and does nothing.
 */
object SystemSearchIndexer {
    private const val TAG = "PankoSearchIndex"
    private const val DATABASE = "panko"
    const val NAMESPACE = "recipes"
    const val SCHEMA_TYPE = "Recipe"
    private const val SCHEMA_VERSION = 1

    private val mutex = Mutex()
    private var session: AppSearchSession? = null
    /** id → signature of what's in the index (this process). null = not built yet. */
    private var indexed: MutableMap<String, String>? = null

    val schema: AppSearchSchema = AppSearchSchema.Builder(SCHEMA_TYPE)
        .addProperty(textProperty("name", indexed = true))
        .addProperty(textProperty("description", indexed = true))
        .addProperty(textProperty("ingredients", indexed = true))
        .addProperty(textProperty("keywords", indexed = true, repeated = true))
        .addProperty(textProperty("url", indexed = false))
        .build()

    private fun textProperty(name: String, indexed: Boolean, repeated: Boolean = false) =
        AppSearchSchema.StringPropertyConfig.Builder(name)
            .setCardinality(if (repeated) AppSearchSchema.PropertyConfig.CARDINALITY_REPEATED else AppSearchSchema.PropertyConfig.CARDINALITY_OPTIONAL)
            .setIndexingType(if (indexed) AppSearchSchema.StringPropertyConfig.INDEXING_TYPE_PREFIXES else AppSearchSchema.StringPropertyConfig.INDEXING_TYPE_NONE)
            .setTokenizerType(if (indexed) AppSearchSchema.StringPropertyConfig.TOKENIZER_TYPE_PLAIN else AppSearchSchema.StringPropertyConfig.TOKENIZER_TYPE_NONE)
            .build()

    fun document(e: RecipeSearchEntry): GenericDocument =
        GenericDocument.Builder<GenericDocument.Builder<*>>(NAMESPACE, e.id, SCHEMA_TYPE)
            .setPropertyString("name", e.title)
            .setPropertyString("description", e.description)
            .setPropertyString("ingredients", e.ingredients)
            .setPropertyString("keywords", *e.keywords.toTypedArray())
            .setPropertyString("url", e.url)
            .setCreationTimestampMillis(e.updatedAt.takeIf { it > 0 } ?: System.currentTimeMillis())
            .build()

    val supported: Boolean get() = Build.VERSION.SDK_INT >= Build.VERSION_CODES.S

    @OptIn(FlowPreview::class)
    fun start(context: Context, container: AppContainer) {
        if (!supported) return
        val app = context.applicationContext
        container.appScope.launch {
            container.database.invalidationTracker
                .createFlow("recipes", "collections", "tags", "active_space", emitInitialState = true)
                .debounce(1_000)
                .collect { reindex(app, container) }
        }
    }

    suspend fun reindex(context: Context, container: AppContainer) = withContext(Dispatchers.IO) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.S) return@withContext
        mutex.withLock {
            runCatching {
                val entries = RecipeSearchDocuments.entries(
                    container.recipes.getAllRecipes(),
                    container.database.collectionDao().getAll(),
                    container.database.tagDao().getAll(),
                    AppLabels,
                )
                apply(context, entries)
            }.onFailure { Log.w(TAG, "System search index not updated", it) }
        }
    }

    @androidx.annotation.RequiresApi(Build.VERSION_CODES.S)
    private fun apply(context: Context, entries: List<RecipeSearchEntry>) {
        val s = session ?: open(context).also { session = it }
        val previous = indexed ?: run {
            // First pass of this process: start from an empty namespace (recipes deleted while we weren't running).
            s.removeAsync("", SearchSpec.Builder().addFilterNamespaces(NAMESPACE).build()).get()
            mutableMapOf<String, String>().also { indexed = it }
        }
        val current = entries.associate { it.id to it.signature }
        val changed = entries.filter { previous[it.id] != it.signature }
        val removed = previous.keys - current.keys
        changed.chunked(100).forEach { batch ->
            val result = s.putAsync(PutDocumentsRequest.Builder().addGenericDocuments(batch.map(::document)).build()).get()
            if (!result.isSuccess) Log.w(TAG, "Some recipes not indexed: ${result.failures.size}")
        }
        if (removed.isNotEmpty()) {
            s.removeAsync(RemoveByDocumentIdRequest.Builder(NAMESPACE).addIds(removed).build()).get()
        }
        if (changed.isNotEmpty() || removed.isNotEmpty()) s.requestFlushAsync().get()
        previous.clear()
        previous.putAll(current)
    }

    // Only reached when `supported` (Android 12+): platform storage is the system's own AppSearch.
    @androidx.annotation.RequiresApi(Build.VERSION_CODES.S)
    private fun open(context: Context): AppSearchSession {
        val s = PlatformStorage.createSearchSessionAsync(PlatformStorage.SearchContext.Builder(context, DATABASE).build()).get()
        s.setSchemaAsync(
            SetSchemaRequest.Builder()
                .addSchemas(schema)
                .setSchemaTypeDisplayedBySystem(SCHEMA_TYPE, true)
                .setVersion(SCHEMA_VERSION)
                .setForceOverride(true)
                .build(),
        ).get()
        return s
    }

    private object AppLabels : RecipeSearchLabels {
        override fun servings(count: Int) = "$count ${AppLocale.plural(R.plurals.scale_servings_unit, count)}"
        override val prep get() = AppLocale.str(R.string.detail_fact_prep)
        override val cook get() = AppLocale.str(R.string.detail_fact_cook)
        override val recipeKeyword get() = AppLocale.str(R.string.search_index_keyword)
    }
}
