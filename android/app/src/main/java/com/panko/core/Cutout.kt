package com.panko.core

import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.longOrNull
import kotlinx.serialization.json.doubleOrNull
import kotlinx.serialization.json.put
import kotlin.math.abs
import kotlin.math.max
import kotlin.math.min

/**
 * Cutout cards (docs/ARCHITECTURE.md §4.6): which cutout a recipe card shows, how the `cutouts` list of a recipe is
 * updated and pruned, the border rule that rejects device cutouts of dishes cut off by the frame, the tint of a
 * cutout, and the flood fill that makes an AI image (dish on flat light grey) transparent.
 *
 * Same rules as `core/src/domain/cutout.ts` and Swift `PankoKit/Cutout.swift`; vectors in `shared/vectors/cutouts.json`.
 */
object Cutout {
    const val KEEP_PREVIOUS = 2
    const val MAX_ENTRIES = 12
    /** Longest side of a stored cutout PNG. */
    const val MAX_SIDE = 768
    /** A device cutout is rejected below this share of opaque pixels (no subject)… */
    const val MIN_COVERAGE = 0.02
    /** …or when the mask runs along one image side for at least this share of it (the dish is cut off by the frame). */
    const val MAX_BORDER_RUN = 0.15
    const val FLOOD_TOLERANCE = 18
    const val FLOOD_FEATHER = 24
    /** Card background ("aura", see [auraMatrix] and the TS `AURA_*` constants): overscan on each side, blur
     *  (standard deviation as a share of the aura's side), saturation and brightness; share of the tint in the base. */
    const val AURA_OVERSCAN = 0.3
    const val AURA_BLUR = 0.08
    const val AURA_SATURATION = 1.5
    const val AURA_BRIGHTNESS = 0.85
    const val AURA_BASE_SHARE = 0.6
    /** [cleanEdges]: alpha below which a pixel is edge, and how many pixels deep the dish colour is pulled in. */
    const val EDGE_SOLID = 250
    const val EDGE_BLEED = 3

    enum class Method(val wire: String) {
        DEVICE("device"), DEVICE_AI("device+ai"), AI("ai");
        companion object { fun of(s: String?) = entries.firstOrNull { it.wire == s } }
    }

    enum class CardPhotos(val wire: String) {
        FULL("full"), CUTOUT("cutout");
        companion object { fun of(s: String?) = entries.firstOrNull { it.wire == s } }
    }

    data class Entry(
        val source: String,
        /** "device" | "ai" */
        val method: String,
        /** ready, rejected, pending, raw, failed, discarded */
        val status: String,
        val hash: String? = null,
        val raw: String? = null,
        val tint: String? = null,
        val at: Long,
    ) {
        fun json(): JsonObject = buildJsonObject {
            put("source", source); put("method", method); put("status", status)
            put("hash", hash?.let(::JsonPrimitive) ?: JsonNull)
            put("raw", raw?.let(::JsonPrimitive) ?: JsonNull)
            put("tint", tint?.let(::JsonPrimitive) ?: JsonNull)
            put("at", at)
        }

        companion object {
            fun of(e: JsonElement?): Entry? {
                val o = e as? JsonObject ?: return null
                fun s(k: String) = (o[k] as? JsonPrimitive)?.takeIf { it.isString }?.contentOrNull
                val source = s("source") ?: return null
                val method = s("method") ?: return null
                val status = s("status") ?: return null
                val at = (o["at"] as? JsonPrimitive)?.let { it.longOrNull ?: it.doubleOrNull?.toLong() } ?: 0L
                return Entry(source, method, status, s("hash"), s("raw"), s("tint"), at)
            }
        }
    }

    /** What a card shows for the recipe's cover. */
    sealed interface State {
        /** No cover, or no usable cutout: the normal photo card. */
        data object None : State
        /** The user discarded the cutout of this cover: photo card, never regenerated automatically. */
        data object Off : State
        /** AI requested or waiting to be finished: photo card with a sparkle badge. */
        data object Pending : State
        data class Ready(val entry: Entry) : State
    }

    fun entries(v: JsonElement?): List<Entry> = (v as? JsonArray).orEmpty().mapNotNull(Entry::of)
    fun json(list: List<Entry>): JsonArray = JsonArray(list.map { it.json() })

    /** The column value (`RecipeEntity.cutouts`): "" when empty. */
    fun encode(list: List<Entry>): String = if (list.isEmpty()) "" else json(list).toString()
    fun parse(column: String): List<Entry> =
        if (column.isEmpty()) emptyList() else runCatching { entries(Json.parseToJsonElement(column)) }.getOrDefault(emptyList())

    fun cutouts(list: List<Entry>, source: String?): List<Entry> = if (source == null) emptyList() else list.filter { it.source == source }

    /** The newest ready entry for the cover wins, whatever its method. */
    fun state(list: List<Entry>, cover: String?): State {
        val mine = cutouts(list, cover)
        if (mine.isEmpty()) return State.None
        if (mine.any { it.status == "discarded" }) return State.Off
        mine.filter { it.status == "ready" && it.hash != null }.maxByOrNull { it.at }?.let { return State.Ready(it) }
        if (mine.any { it.status == "pending" || it.status == "raw" }) return State.Pending
        return State.None
    }

    /** The cover still needs an on-device cutout (device and device+ai modes). */
    fun needsDevice(list: List<Entry>, cover: String?, method: Method): Boolean {
        if (method == Method.AI || cover == null) return false
        return cutouts(list, cover).none { it.method == "device" || it.status == "discarded" || it.status == "ready" }
    }

    /**
     * The cover should go to the AI. `batch` = counting covers for a batch: the one offered when switching to an AI
     * method, or (device+ai on a client that can cut out, `deviceAvailable = true`) the one offered once the on-device
     * pass is done, which holds only the covers the device rejected or failed (never one it hasn't tried). Otherwise
     * the automatic one-by-one request, which in device+ai waits for the device verdict unless this client has no
     * on-device segmentation. With `methodAt` (when the account chose its method) the automatic request only
     * covers a cover set after it (`coverAt`, the wall time of the `images` field's clock).
     */
    fun needsAi(
        list: List<Entry>, cover: String?, method: Method, batch: Boolean = false, deviceAvailable: Boolean? = null,
        coverAt: Long? = null, methodAt: Long? = null,
    ): Boolean {
        if (method == Method.DEVICE || cover == null) return false
        if (!batch && methodAt != null && (coverAt ?: 0L) <= methodAt) return false
        val mine = cutouts(list, cover)
        // a cover that already has a cutout (device or AI) is never sent again, nor one turned off
        if (mine.any { it.status == "ready" || it.status == "discarded" }) return false
        // one AI attempt per cover, except a failed one, which a batch (confirmed by the user) tries again
        mine.firstOrNull { it.method == "ai" }?.let { return batch && it.status == "failed" }
        if (method == Method.AI) return true
        val device = mine.firstOrNull { it.method == "device" }
        if (batch) return if (deviceAvailable == true) device != null && (device.status == "rejected" || device.status == "failed") else true
        if (device != null) return device.status == "rejected" || device.status == "failed"
        return deviceAvailable == false
    }

    /** A cover a batch could send: its recipe's id, when this device last opened it (local, 0 = never) and when the
     *  record last changed (ms). */
    data class BatchCandidate<T>(val recipeId: String, val viewedAt: Long, val updatedAt: Long, val item: T)

    /**
     * Splits a batch by the month's AI images left (`remaining`, null = no limit): the ones that go now, the rest keep
     * their photo and can be sent later. Order: most recently viewed on this device first, then most recently changed,
     * then by recipe id, so the recipes the user looks at get their cutout first and every client picks the same ones.
     */
    fun <T> splitBatch(items: List<BatchCandidate<T>>, remaining: Int?): Pair<List<BatchCandidate<T>>, List<BatchCandidate<T>>> {
        val sorted = items.sortedWith(
            compareByDescending<BatchCandidate<T>> { it.viewedAt }.thenByDescending { it.updatedAt }.thenBy { it.recipeId },
        )
        val n = if (remaining == null) sorted.size else remaining.coerceIn(0, sorted.size)
        return sorted.take(n) to sorted.drop(n)
    }

    /** Entries waiting for a client to make the AI image transparent. */
    fun rawEntries(list: List<Entry>): List<Entry> = list.filter { it.status == "raw" && it.raw != null }

    /** Writes `entry` (replacing the entry with the same source and method; a non-discarded entry also clears a
     *  `discarded` mark of its source) and prunes. */
    fun put(list: List<Entry>, entry: Entry, cover: String?): List<Entry> {
        val out = list.filterNot {
            it.source == entry.source && (it.method == entry.method || it.status == "discarded" || entry.status == "discarded")
        } + entry
        return prune(out, cover)
    }

    /** Turns the cutout of `source` off: its entries are replaced by one `discarded` mark. */
    fun discard(list: List<Entry>, source: String, cover: String?, now: Long): List<Entry> =
        put(list, Entry(source, "device", "discarded", at = now), cover)

    /** Entries of the cover plus those of the [KEEP_PREVIOUS] most recently written other sources, at most [MAX_ENTRIES]. */
    fun prune(list: List<Entry>, cover: String?): List<Entry> {
        val latest = LinkedHashMap<String, Long>()
        for (c in list) if (c.source != cover) latest[c.source] = max(latest[c.source] ?: 0L, c.at)
        // sortedByDescending is stable: ties keep first-seen order, as the TS sort.
        val keep = latest.entries.sortedByDescending { it.value }.take(KEEP_PREVIOUS).map { it.key }.toMutableSet()
        if (cover != null) keep += cover
        return list.filter { it.source in keep }
            .sortedWith(compareBy<Entry> { if (it.source == cover) 0 else 1 }.thenByDescending { it.at })
            .take(MAX_ENTRIES)
    }

    /** Blob hashes a `cutouts` value references (cutout PNGs and unfinished AI images). */
    fun blobs(list: List<Entry>): List<String> = list.flatMap { listOfNotNull(it.hash, it.raw) }

    // ---------- pixels ----------

    /**
     * Border rule for device cutouts. `alpha` is the full-frame mask (one value 0–255 per pixel, row major, ≥ 128 =
     * subject). Returns null when accepted, else "no_subject" or "cut_off".
     */
    fun judgeMask(alpha: IntArray, w: Int, h: Int): String? {
        var opaque = 0
        for (i in 0 until w * h) if (alpha[i] >= 128) opaque++
        if (opaque.toDouble() / (w * h) < MIN_COVERAGE) return "no_subject"
        val band = max(1, jsRound(min(w, h) * 0.01))
        fun run(n: Int, hit: (Int) -> Boolean): Double {
            var best = 0
            var cur = 0
            for (i in 0 until n) {
                cur = if (hit(i)) cur + 1 else 0
                if (cur > best) best = cur
            }
            return best.toDouble() / n
        }
        fun col(x: Int, y0: Int, dir: Int): Boolean = (0 until band).any { d -> alpha[(y0 + d * dir) * w + x] >= 128 }
        fun row(y: Int, x0: Int, dir: Int): Boolean = (0 until band).any { d -> alpha[y * w + x0 + d * dir] >= 128 }
        val worst = maxOf(run(w) { col(it, 0, 1) }, run(w) { col(it, h - 1, -1) }, run(h) { row(it, 0, 1) }, run(h) { row(it, w - 1, -1) })
        return if (worst >= MAX_BORDER_RUN) "cut_off" else null
    }

    /** Average colour of the pixels with alpha ≥ 200 of a straight RGBA buffer (0–255 per channel), `#rrggbb`. */
    fun tint(rgba: IntArray, w: Int, h: Int): String? {
        var r = 0L
        var g = 0L
        var b = 0L
        var n = 0
        for (i in 0 until w * h) {
            if (rgba[i * 4 + 3] < 200) continue
            r += rgba[i * 4]; g += rgba[i * 4 + 1]; b += rgba[i * 4 + 2]; n++
        }
        if (n == 0) return null
        fun hex(v: Long) = "%02x".format(jsRound(v.toDouble() / n))
        return "#${hex(r)}${hex(g)}${hex(b)}"
    }

    /** Mixes `share` of colour `a` into `b` (both `#rrggbb`), in sRGB. */
    fun mix(a: String, b: String, share: Double): String {
        fun p(s: String, i: Int) = s.substring(1 + i * 2, 3 + i * 2).toInt(16)
        return "#" + (0..2).joinToString("") { "%02x".format(jsRound(p(a, it) * share + p(b, it) * (1 - share))) }
    }

    /** The aura's base colour (`#rrggbb`): the cutout's tint, darkened. */
    fun auraBase(tint: String): String = mix(tint, "#000000", AURA_BASE_SHARE)

    /** Colour matrix of the aura, 4 × 5 row-major (rows R, G, B, A; columns r, g, b, a, offset on a 0–1 scale): CSS
     *  `saturate(AURA_SATURATION) brightness(AURA_BRIGHTNESS)`. */
    fun auraMatrix(): DoubleArray {
        val s = AURA_SATURATION; val k = AURA_BRIGHTNESS
        val rows = listOf(
            listOf(0.213 + 0.787 * s, 0.715 - 0.715 * s, 0.072 - 0.072 * s),
            listOf(0.213 - 0.213 * s, 0.715 + 0.285 * s, 0.072 - 0.072 * s),
            listOf(0.213 - 0.213 * s, 0.715 - 0.715 * s, 0.072 + 0.928 * s),
        )
        return (rows.flatMap { r -> r.map { it * k } + listOf(0.0, 0.0) } + listOf(0.0, 0.0, 0.0, 1.0, 0.0)).toDoubleArray()
    }

    /** Cleans the edge of a cutout in place (straight RGBA): thins the outer ring, then replaces the colour of the
     *  semi-transparent pixels by the dish's. See the TS version (`cleanEdges`). */
    fun cleanEdges(rgba: IntArray, w: Int, h: Int) {
        val n = w * h
        val a0 = IntArray(n) { rgba[it * 4 + 3] }
        fun at(x: Int, y: Int) = if (x < 0 || y < 0 || x >= w || y >= h) 0 else a0[y * w + x]
        for (y in 0 until h) for (x in 0 until w) {
            val lo = minOf(minOf(at(x - 1, y), at(x + 1, y)), minOf(at(x, y - 1), at(x, y + 1)))
            rgba[(y * w + x) * 4 + 3] = minOf(a0[y * w + x], lo + 96)
        }
        val solid = BooleanArray(n) { rgba[it * 4 + 3] >= EDGE_SOLID }
        repeat(EDGE_BLEED) {
            val filled = ArrayList<IntArray>()
            for (y in 0 until h) for (x in 0 until w) {
                val i = y * w + x
                if (solid[i] || rgba[i * 4 + 3] == 0) continue
                var r = 0; var g = 0; var b = 0; var k = 0
                for (dy in -1..1) for (dx in -1..1) {
                    val nx = x + dx; val ny = y + dy
                    if ((dx != 0 || dy != 0) && nx >= 0 && ny >= 0 && nx < w && ny < h && solid[ny * w + nx]) {
                        val j = (ny * w + nx) * 4
                        r += rgba[j]; g += rgba[j + 1]; b += rgba[j + 2]; k++
                    }
                }
                if (k > 0) filled += intArrayOf(i, jsRound(r.toDouble() / k), jsRound(g.toDouble() / k), jsRound(b.toDouble() / k))
            }
            for (f in filled) {
                val i = f[0]
                rgba[i * 4] = f[1]; rgba[i * 4 + 1] = f[2]; rgba[i * 4 + 2] = f[3]
                solid[i] = true
            }
        }
    }

    /** The alpha channel of straight RGBA (for [judgeMask] on a finished AI image). */
    fun alpha(rgba: IntArray, w: Int, h: Int): IntArray = IntArray(w * h) { rgba[it * 4 + 3] }

    /** Makes the flat background of an AI image transparent, in place (straight RGBA): see the TS version. Returns the
     *  share of opaque pixels. */
    fun floodFill(rgba: IntArray, w: Int, h: Int): Double {
        val n = w * h
        val border = ArrayList<Int>()
        for (x in 0 until w) { border += x; border += (h - 1) * w + x }
        for (y in 1 until h - 1) { border += y * w; border += y * w + w - 1 }
        fun median(c: Int): Int { val v = border.map { rgba[it * 4 + c] }.sorted(); return v[v.size shr 1] }
        val bg = intArrayOf(median(0), median(1), median(2))
        fun diff(i: Int) = maxOf(abs(rgba[i * 4] - bg[0]), abs(rgba[i * 4 + 1] - bg[1]), abs(rgba[i * 4 + 2] - bg[2]))
        val isBg = BooleanArray(n)
        val stack = ArrayDeque<Int>()
        for (i in border) if (!isBg[i] && diff(i) <= FLOOD_TOLERANCE) { isBg[i] = true; stack.addLast(i) }
        while (stack.isNotEmpty()) {
            val i = stack.removeLast()
            val x = i % w
            val y = i / w
            for (j in intArrayOf(if (x > 0) i - 1 else -1, if (x < w - 1) i + 1 else -1, if (y > 0) i - w else -1, if (y < h - 1) i + w else -1)) {
                if (j >= 0 && !isBg[j] && diff(j) <= FLOOD_TOLERANCE) { isBg[j] = true; stack.addLast(j) }
            }
        }
        val alpha = IntArray(n)
        for (i in 0 until n) {
            if (isBg[i]) continue
            val x = i % w
            val y = i / w
            val edge = (x > 0 && isBg[i - 1]) || (x < w - 1 && isBg[i + 1]) || (y > 0 && isBg[i - w]) || (y < h - 1 && isBg[i + w])
            alpha[i] = if (edge) jsRound((diff(i) - FLOOD_TOLERANCE).toDouble() / FLOOD_FEATHER * 255).coerceIn(0, 255) else 255
        }
        var opaque = 0
        for (i in 0 until n) {
            val x = i % w
            val y = i / w
            var a = alpha[i]
            if (x > 0 && y > 0 && x < w - 1 && y < h - 1) {
                var s = 0
                var mixed = false
                for (dy in -1..1) for (dx in -1..1) {
                    val v = alpha[i + dy * w + dx]
                    s += v
                    if (v != a) mixed = true
                }
                if (mixed) a = jsRound(s / 9.0)
            }
            rgba[i * 4 + 3] = a
            if (a >= 128) opaque++
        }
        return opaque.toDouble() / n
    }

    data class Rect(val x: Int, val y: Int, val w: Int, val h: Int)

    /** Bounding box of the pixels with alpha ≥ 16, plus `margin` (share of the box's longest side), clamped. */
    fun alphaBounds(rgba: IntArray, w: Int, h: Int, margin: Double = 0.04): Rect? {
        var x0 = w
        var y0 = h
        var x1 = -1
        var y1 = -1
        for (y in 0 until h) for (x in 0 until w) if (rgba[(y * w + x) * 4 + 3] >= 16) {
            if (x < x0) x0 = x
            if (x > x1) x1 = x
            if (y < y0) y0 = y
            if (y > y1) y1 = y
        }
        if (x1 < 0) return null
        val m = jsRound(max(x1 - x0 + 1, y1 - y0 + 1) * margin)
        val x = max(0, x0 - m)
        val y = max(0, y0 - m)
        return Rect(x, y, min(w, x1 + 1 + m) - x, min(h, y1 + 1 + m) - y)
    }

    /** JavaScript's Math.round (halves up), so every platform rounds alike. */
    private fun jsRound(v: Double): Int = kotlin.math.floor(v + 0.5).toInt()
}
