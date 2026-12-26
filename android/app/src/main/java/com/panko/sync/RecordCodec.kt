package com.panko.sync

import com.panko.core.Lexicon
import com.panko.data.db.CollectionEntity
import com.panko.data.db.FeedEntity
import com.panko.data.db.MealKinds
import com.panko.data.db.MealPlanEntryEntity
import com.panko.data.db.RecipeEntity
import com.panko.data.db.ShoppingItemEntity
import com.panko.data.db.TagEntity
import com.panko.sync.J.arr
import com.panko.sync.J.bool
import com.panko.sync.J.clip
import com.panko.sync.J.double
import com.panko.sync.J.long
import com.panko.sync.J.obj
import com.panko.sync.J.string
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put

typealias Values = Map<String, JsonElement>

/** Record types (sync protocol) the app has. */
object RecordTypes {
    const val RECIPE = "recipe"
    const val COLLECTION = "collection"
    const val TAG = "tag"
    const val MEAL_PLAN_ENTRY = "mealPlanEntry"
    const val SHOPPING_ITEM = "shoppingItem"
    const val FEED = "feed"
    /** No UI table: lives only in sync_records (personal space). */
    const val FEED_ITEM_STATE = "feedItemState"
    /** No UI table: lives only in sync_records (see [CookLogCodec]). */
    const val COOK_LOG = "cookLog"
    /** No UI table: lives only in sync_records (see [MealSections]). */
    const val MEAL_SECTION = "mealSection"

    val all = listOf(RECIPE, COLLECTION, TAG, MEAL_PLAN_ENTRY, SHOPPING_ITEM, FEED)

    /** Fields the client writes (server ones, x-panko-writer=server, are never uploaded). */
    val clientFields: Map<String, List<String>> = mapOf(
        RECIPE to listOf(
            "deleted", "createdAt", "title", "summary", "language", "source", "author", "yield", "prepTime", "cookTime",
            "totalTime", "ingredients", "steps", "notes", "nutrition", "images", "video", "categories", "cuisines", "rating",
            "isFavorite", "collectionIds", "tagIds", "cutouts",
        ),
        COLLECTION to listOf("deleted", "createdAt", "name", "sortIndex"),
        TAG to listOf("deleted", "createdAt", "name", "color"),
        MEAL_PLAN_ENTRY to listOf("deleted", "createdAt", "day", "kind", "meal", "recipeId", "title", "servings", "sortIndex"),
        SHOPPING_ITEM to listOf("deleted", "createdAt", "name", "quantity", "unit", "category", "isChecked", "recipeId", "recipeTitle", "recipes"),
        FEED to listOf("deleted", "createdAt", "url", "title"),
    )
}

/**
 * Conversion between Room entities (UI model, flat columns) and record values (SPEC.md → Mapping to the record
 * schemas).
 *
 * - [toValues] = entity → record values, preserving what the UI doesn't represent
 *   (`prev`: current record values): structured items whose text doesn't change (rule 1 of §4.2), images by hash,
 *   source, `language`, `author`, `video`, `categories`, `totalTime`…
 * - [project] = record values → entity (what the UI shows and edits).
 *
 * Local edit detection (see SyncEngine.reconcile): a field changed if `toValues(entity)` differs from
 * `toValues(project(prev))`; that way a lossy conversion (e.g. `PT90M` → 90 min → `PT1H30M`) isn't taken as an edit.
 */
object RecordCodec {
    private val UUID_RE = Regex("^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$")
    private val SHA_RE = Regex("^[0-9a-f]{64}$")
    private val MEALS = setOf("breakfast", "lunch", "dinner", "dessert", "snack")
    private val CATEGORIES = setOf("produce", "meat", "dairy", "bakery", "pantry", "spices", "frozen", "drinks", "other")
    private val COLORS = setOf("red", "orange", "yellow", "green", "teal", "blue", "indigo", "purple", "pink", "gray")

    /**
     * Lexicon nutrition field → schema.org key. Nutrition text ("Calorías: 320 kcal") is parsed with the labels and
     * aliases of every lexicon ([Lexicon.nutritionFieldOf]); salt and sodium both map to `sodiumContent`.
     */
    private val NUTRITION_KEYS = mapOf(
        "servingSize" to "servingSize", "calories" to "calories", "fat" to "fatContent", "saturatedFat" to "saturatedFatContent",
        "unsaturatedFat" to "unsaturatedFatContent", "transFat" to "transFatContent", "cholesterol" to "cholesterolContent",
        "carbs" to "carbohydrateContent", "sugar" to "sugarContent", "fiber" to "fiberContent", "protein" to "proteinContent",
        "sodium" to "sodiumContent", "salt" to "sodiumContent",
    )

    /** schema.org key → lexicon field whose label is written (default language, es), in display order. */
    private val NUTRITION_DISPLAY = linkedMapOf(
        "servingSize" to "servingSize", "calories" to "calories", "fatContent" to "fat", "saturatedFatContent" to "saturatedFat",
        "unsaturatedFatContent" to "unsaturatedFat", "transFatContent" to "transFat", "cholesterolContent" to "cholesterol",
        "carbohydrateContent" to "carbs", "sugarContent" to "sugar", "fiberContent" to "fiber",
        "proteinContent" to "protein", "sodiumContent" to "salt",
    )

    // ---------- record values of an entity ----------

    fun toValues(type: String, entity: Any, prev: Values?): Values = when (type) {
        RecordTypes.RECIPE -> recipe(entity as RecipeEntity, prev)
        RecordTypes.COLLECTION -> collection(entity as CollectionEntity, prev)
        RecordTypes.TAG -> tag(entity as TagEntity)
        RecordTypes.MEAL_PLAN_ENTRY -> mealPlan(entity as MealPlanEntryEntity)
        RecordTypes.SHOPPING_ITEM -> shopping(entity as ShoppingItemEntity, prev)
        RecordTypes.FEED -> feed(entity as FeedEntity)
        else -> error("unknown type: $type")
    }

    private fun base(createdAt: Long, updatedAt: Long, deleted: Boolean) = mapOf(
        "createdAt" to JsonPrimitive(if (createdAt > 0) createdAt else maxOf(0L, updatedAt)),
        "deleted" to JsonPrimitive(deleted),
    )

    private fun uuidList(ids: List<String>): JsonArray =
        JsonArray(ids.map { it.lowercase() }.filter { UUID_RE.matches(it) }.distinct().map(::JsonPrimitive))

    fun recipe(e: RecipeEntity, prev: Values?): Values {
        val hashes = (listOfNotNull(e.imageHash) + e.extraImageHashes).map { it.lowercase() }.filter { SHA_RE.matches(it) }.distinct().take(20)
        val prevImages = prev?.get("images").arr().orEmpty().mapNotNull { it.obj() }.associateBy { it["hash"].string() }
        val servings = e.servings
        val prevYield = prev?.get("yield").obj()
        val yieldValue: JsonElement = when {
            servings <= 0 -> JsonNull
            prevYield != null && prevYield["servings"].long() == servings.toLong() -> prevYield
            else -> buildJsonObject { put("servings", minOf(servings, 1000)); put("text", JsonNull) }
        }
        return base(e.createdAt, e.updatedAt, e.deleted) + mapOf(
            "title" to JsonPrimitive(clip(e.title.trim().ifEmpty { Lexicon.untitledRecipe() }, 300)),
            "summary" to JsonPrimitive(clip(e.summary, 5000)),
            "language" to (prev?.get("language") ?: JsonNull),
            "source" to source(e.sourceUrl, e.sourceName, prev?.get("source").obj()),
            "author" to (prev?.get("author") ?: JsonNull),
            "yield" to yieldValue,
            "prepTime" to minutes(e.prepMinutes),
            "cookTime" to minutes(e.cookMinutes),
            "totalTime" to (prev?.get("totalTime") ?: JsonNull),
            "ingredients" to Sections.mergeEdited(Sections.splitLines(e.ingredientsText), "ingredients", prev?.get("ingredients")),
            "steps" to Sections.mergeEdited(Sections.splitLines(e.stepsText), "steps", prev?.get("steps")),
            "notes" to JsonPrimitive(clip(e.notes, 20000)),
            "nutrition" to nutritionFromText(e.nutrition),
            "images" to JsonArray(hashes.map { h -> prevImages[h] ?: buildJsonObject { put("hash", h) } }),
            "video" to (prev?.get("video") ?: JsonNull),
            "categories" to (prev?.get("categories") ?: JsonArray(emptyList())),
            "cuisines" to (prev?.get("cuisines") ?: JsonArray(emptyList())),
            "rating" to JsonPrimitive(e.rating.coerceIn(0, 5)),
            "isFavorite" to JsonPrimitive(e.isFavorite),
            "collectionIds" to uuidList(e.collectionIds),
            "tagIds" to uuidList(e.tagIds),
        ).let { values ->
            // Written once the recipe has a cutout (or the record already carries the field): older records without
            // it don't read as a local edit.
            if (e.cutouts.isEmpty() && prev?.containsKey("cutouts") != true) values
            else values + ("cutouts" to com.panko.core.Cutout.json(com.panko.core.Cutout.parse(e.cutouts)))
        }
    }

    private fun minutes(m: Int): JsonElement = if (m > 0) JsonPrimitive(Durations.formatMinutes(m)) else JsonNull

    private fun source(url: String?, name: String?, prev: JsonObject?): JsonElement {
        val u = url?.trim()?.ifEmpty { null }
        val n = name?.trim()?.ifEmpty { null }?.let { clip(it, 300) }
        // Same URL as the current source: it's kept (kind book/text/image, platform, page…) changing only the name.
        if (prev != null && (prev["url"].string() ?: "") == (u ?: "") && (u != null || n != null)) {
            return JsonObject(prev + ("name" to J.str(n)))
        }
        if (u != null) {
            val norm = UrlNormalizer.normalize(u)
            if (norm?.platform != null) {
                return buildJsonObject { put("kind", "video"); put("url", norm.url); put("name", J.str(n)); put("platform", norm.platform) }
            }
            return buildJsonObject { put("kind", "web"); put("url", clip(norm?.url ?: u, 2000)); put("name", J.str(n)) }
        }
        if (n != null) return buildJsonObject { put("kind", "manual"); put("url", JsonNull); put("name", n) }
        return JsonNull
    }

    fun nutritionFromText(text: String?): JsonElement {
        if (text.isNullOrBlank()) return JsonNull
        val out = LinkedHashMap<String, JsonElement>()
        val other = mutableListOf<String>()
        for (raw in Sections.splitLines(text)) {
            val line = raw.trim()
            if (line.isEmpty()) continue
            val m = Regex("^([^:]+):\\s*(.+)$").find(line)
            val key = m?.let { Lexicon.nutritionFieldOf(it.groupValues[1].trim()) }?.let { NUTRITION_KEYS[it] }
            if (m != null && key != null && key !in out) out[key] = JsonPrimitive(clip(m.groupValues[2].trim(), 50)) else other += line
        }
        if (other.isNotEmpty()) out["other"] = JsonPrimitive(clip(other.joinToString("\n"), 2000))
        return if (out.isEmpty()) JsonNull else JsonObject(out)
    }

    fun nutritionToText(v: JsonElement?): String {
        val o = v.obj() ?: return ""
        val lines = NUTRITION_DISPLAY.mapNotNull { (k, field) ->
            o[k].string()?.let { "${Lexicon.nutritionLabel(field, Lexicon.defaultLanguage)}: $it" }
        }
        return (lines + listOfNotNull(o["other"].string())).joinToString("\n")
    }

    fun collection(e: CollectionEntity, prev: Values?): Values = base(e.createdAt, e.updatedAt, e.deleted) + mapOf(
        "name" to JsonPrimitive(clip(e.name.trim().ifEmpty { Lexicon.unnamed() }, 100)),
        "sortIndex" to (prev?.get("sortIndex") ?: JsonPrimitive(0)),
    )

    fun tag(e: TagEntity): Values = base(e.createdAt, e.updatedAt, e.deleted) + mapOf(
        "name" to JsonPrimitive(clip(e.name.trim().ifEmpty { Lexicon.unnamed() }, 60)),
        "color" to JsonPrimitive(e.color.takeIf { it in COLORS } ?: "blue"),
    )

    fun mealPlan(e: MealPlanEntryEntity): Values {
        val kind = if (e.kind == MealKinds.NOTE) "note" else "recipe"
        return base(e.createdAt, e.updatedAt, e.deleted) + mapOf(
            "day" to JsonPrimitive(e.day.ifEmpty { "1970-01-01" }),
            "kind" to JsonPrimitive(kind),
            "meal" to J.str(e.meal?.lowercase()?.takeIf { it in MEALS || UUID_RE.matches(it) }), // built-in key or custom section id (AR §4.5)
            "recipeId" to J.str(if (kind == "note") null else e.recipeId?.lowercase()?.takeIf { UUID_RE.matches(it) }),
            "title" to JsonPrimitive(clip(e.title, 1000)),
            "servings" to JsonPrimitive(e.servings.coerceIn(0, 1000)),
            "sortIndex" to JsonPrimitive(e.sortIndex),
        )
    }

    fun shopping(e: ShoppingItemEntity, prev: Values?): Values = base(e.createdAt, e.updatedAt, e.deleted) + mapOf(
        "name" to JsonPrimitive(clip(e.name.trim().ifEmpty { "?" }, 300)),
        "quantity" to J.num(e.quantity?.takeIf { it >= 0 }),
        "unit" to J.str(e.unit?.let { clip(it, 30) }),
        "category" to JsonPrimitive(e.category.takeIf { it in CATEGORIES } ?: "other"),
        "isChecked" to JsonPrimitive(e.isChecked),
    ) + shoppingRecipes(e, prev)

    /**
     * `recipes` and the legacy pair (= its first entry). A row from before the column ([ShoppingItemEntity.recipes] null)
     * keeps the stored values; `recipeId` isn't in the entity, so it comes from the list or the stored value.
     */
    private fun shoppingRecipes(e: ShoppingItemEntity, prev: Values?): Values {
        if (e.recipes == null) return mapOf(
            "recipeId" to (prev?.get("recipeId") ?: JsonNull),
            "recipeTitle" to J.str(e.recipeTitle?.let { clip(it, 300) }),
            "recipes" to (prev?.get("recipes") ?: JsonArray(emptyList())),
        )
        val list = ShoppingRecipes.value(ShoppingRecipes.decode(e.recipes))
        val first = list.firstOrNull()?.obj()
        return mapOf(
            "recipeId" to (first?.get("id")?.takeIf { it != JsonNull } ?: prev?.get("recipeId") ?: JsonNull),
            "recipeTitle" to (first?.get("title") ?: J.str(e.recipeTitle?.let { clip(it, 300) })),
            "recipes" to list,
        )
    }

    fun feed(e: FeedEntity): Values = base(e.createdAt, e.updatedAt, e.deleted) + mapOf(
        "url" to JsonPrimitive(clip(e.url, 2000)),
        "title" to JsonPrimitive(clip(e.title, 300)),
    )

    // ---------- valores del registro → entidad ----------

    /**
     * UI entity from the record values. [base] = current local entity (keeps local-only data, e.g.
     * lastViewedAt). `dirty` (old per-row flag, unused) isn't touched.
     */
    fun project(type: String, id: String, v: Values, base: Any?, updatedAt: Long, spaceId: String?): Any {
        val createdAt = v["createdAt"].long() ?: 0L
        val deleted = v["deleted"].bool() ?: false
        return when (type) {
            RecordTypes.RECIPE -> {
                val b = base as? RecipeEntity ?: RecipeEntity(id = id)
                val images = v["images"].arr().orEmpty().mapNotNull { it.obj()?.get("hash").string() }
                val source = v["source"].obj()
                b.copy(
                    title = v["title"].string() ?: "",
                    summary = v["summary"].string() ?: "",
                    sourceUrl = source?.get("url").string(),
                    sourceName = source?.get("name").string(),
                    imageHash = images.firstOrNull(),
                    extraImageHashes = images.drop(1),
                    servings = v["yield"].obj()?.get("servings").long()?.toInt() ?: 0,
                    prepMinutes = Durations.parseMinutes(v["prepTime"].string()) ?: 0,
                    cookMinutes = Durations.parseMinutes(v["cookTime"].string()) ?: 0,
                    ingredientsText = Sections.fromSections(v["ingredients"]).joinToString("\n"),
                    stepsText = Sections.fromSections(v["steps"]).joinToString("\n"),
                    notes = v["notes"].string() ?: "",
                    nutrition = nutritionToText(v["nutrition"]),
                    rating = (v["rating"].long()?.toInt() ?: 0).coerceIn(0, 5),
                    isFavorite = v["isFavorite"].bool() ?: false,
                    collectionIds = v["collectionIds"].arr().orEmpty().mapNotNull { it.string() },
                    tagIds = v["tagIds"].arr().orEmpty().mapNotNull { it.string() },
                    cutouts = com.panko.core.Cutout.encode(com.panko.core.Cutout.entries(v["cutouts"])),
                    createdAt = createdAt, updatedAt = updatedAt, deleted = deleted, spaceId = spaceId,
                )
            }
            RecordTypes.COLLECTION -> (base as? CollectionEntity ?: CollectionEntity(id = id)).copy(
                name = v["name"].string() ?: "", createdAt = createdAt, updatedAt = updatedAt, deleted = deleted, spaceId = spaceId,
            )
            RecordTypes.TAG -> (base as? TagEntity ?: TagEntity(id = id)).copy(
                name = v["name"].string() ?: "", color = v["color"].string() ?: "blue",
                createdAt = createdAt, updatedAt = updatedAt, deleted = deleted, spaceId = spaceId,
            )
            RecordTypes.MEAL_PLAN_ENTRY -> (base as? MealPlanEntryEntity ?: MealPlanEntryEntity(id = id)).copy(
                day = v["day"].string() ?: "", kind = if (v["kind"].string() == "note") MealKinds.NOTE else MealKinds.RECIPE,
                meal = v["meal"].string(), recipeId = v["recipeId"].string(), title = v["title"].string() ?: "",
                servings = v["servings"].long()?.toInt() ?: 0, sortIndex = v["sortIndex"].long()?.toInt() ?: 0,
                createdAt = createdAt, updatedAt = updatedAt, deleted = deleted, spaceId = spaceId,
            )
            RecordTypes.SHOPPING_ITEM -> (base as? ShoppingItemEntity ?: ShoppingItemEntity(id = id)).copy(
                name = v["name"].string() ?: "", quantity = v["quantity"].double(), unit = v["unit"].string(),
                category = v["category"].string() ?: "other", isChecked = v["isChecked"].bool() ?: false,
                recipeTitle = v["recipeTitle"].string(),
                recipes = ShoppingRecipes.encode(ShoppingRecipes.list(v["recipes"])),
                createdAt = createdAt, updatedAt = updatedAt, deleted = deleted, spaceId = spaceId,
            )
            RecordTypes.FEED -> (base as? FeedEntity ?: FeedEntity(id = id)).copy(
                url = v["url"].string() ?: "", title = v["title"].string() ?: "",
                createdAt = createdAt, updatedAt = updatedAt, deleted = deleted, spaceId = spaceId,
            )
            else -> error("unknown type: $type")
        }
    }

    /**
     * Locally edited fields: compares the current entity with the projection of the stored values (both passed through
     * [toValues]). Returns the new values of the fields that changed.
     */
    fun localEdits(type: String, id: String, entity: Any, prev: Values?, spaceId: String?): Values {
        val current = toValues(type, entity, prev)
        if (prev == null) return current
        val baseline = toValues(type, project(type, id, prev, entity, 0, spaceId), prev)
        val out = LinkedHashMap<String, JsonElement>()
        for ((k, v) in current) {
            if (k !in prev || Canon.of(v) != Canon.of(baseline[k])) out[k] = v
        }
        return out
    }
}
