package com.panko.core

import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.boolean
import kotlinx.serialization.json.double
import kotlinx.serialization.json.int
import kotlinx.serialization.json.intOrNull
import kotlinx.serialization.json.long
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import org.junit.Assert.assertEquals
import org.junit.Test
import kotlin.math.hypot
import kotlin.math.roundToLong

/** Cutout card rules against shared/vectors/cutouts.json (docs/ARCHITECTURE.md §4.6). */
class CutoutTest {
    private val v = Fixtures.vector("cutouts.json").jsonObject

    private fun cover(r: JsonObject): String? =
        r["images"]?.jsonArray?.firstOrNull()?.jsonObject?.get("hash")?.let { (it as? JsonPrimitive)?.content }

    @Test
    fun constants() {
        val c = v["constants"]!!.jsonObject
        assertEquals(c["keepPrevious"]!!.jsonPrimitive.int, Cutout.KEEP_PREVIOUS)
        assertEquals(c["maxEntries"]!!.jsonPrimitive.int, Cutout.MAX_ENTRIES)
        assertEquals(c["maxSide"]!!.jsonPrimitive.int, Cutout.MAX_SIDE)
        assertEquals(c["minCoverage"]!!.jsonPrimitive.double, Cutout.MIN_COVERAGE, 0.0)
        assertEquals(c["maxBorderRun"]!!.jsonPrimitive.double, Cutout.MAX_BORDER_RUN, 0.0)
        assertEquals(c["floodTolerance"]!!.jsonPrimitive.int, Cutout.FLOOD_TOLERANCE)
        assertEquals(c["floodFeather"]!!.jsonPrimitive.int, Cutout.FLOOD_FEATHER)
        assertEquals(c["auraOverscan"]!!.jsonPrimitive.double, Cutout.AURA_OVERSCAN, 0.0)
        assertEquals(c["auraBlur"]!!.jsonPrimitive.double, Cutout.AURA_BLUR, 0.0)
        assertEquals(c["auraSaturation"]!!.jsonPrimitive.double, Cutout.AURA_SATURATION, 0.0)
        assertEquals(c["auraBrightness"]!!.jsonPrimitive.double, Cutout.AURA_BRIGHTNESS, 0.0)
        assertEquals(c["auraBaseShare"]!!.jsonPrimitive.double, Cutout.AURA_BASE_SHARE, 0.0)
        assertEquals(c["edgeSolid"]!!.jsonPrimitive.int, Cutout.EDGE_SOLID)
        assertEquals(c["edgeBleed"]!!.jsonPrimitive.int, Cutout.EDGE_BLEED)
    }

    @Test
    fun selection() {
        for (c in v["select"]!!.jsonArray.map { it.jsonObject }) {
            val r = c["recipe"]!!.jsonObject
            val name = c["name"]!!.jsonPrimitive.content
            val expect = c["expect"]!!.jsonObject
            when (val s = Cutout.state(Cutout.entries(r["cutouts"]), cover(r))) {
                is Cutout.State.Ready -> {
                    assertEquals(name, "ready", expect["state"]!!.jsonPrimitive.content)
                    assertEquals(name, expect["hash"]!!.jsonPrimitive.content, s.entry.hash)
                }
                Cutout.State.None -> assertEquals(name, "none", expect["state"]!!.jsonPrimitive.content)
                Cutout.State.Off -> assertEquals(name, "off", expect["state"]!!.jsonPrimitive.content)
                Cutout.State.Pending -> assertEquals(name, "pending", expect["state"]!!.jsonPrimitive.content)
            }
        }
    }

    @Test
    fun needs() {
        val recipes = v["select"]!!.jsonArray.associate { it.jsonObject["name"]!!.jsonPrimitive.content to it.jsonObject["recipe"]!!.jsonObject }
        for (c in v["needs"]!!.jsonArray.map { it.jsonObject }) {
            val r = recipes.getValue(c["name"]!!.jsonPrimitive.content)
            val name = "${c["name"]!!.jsonPrimitive.content} / ${c["method"]!!.jsonPrimitive.content}"
            val list = Cutout.entries(r["cutouts"])
            val cv = cover(r)
            val m = Cutout.Method.of(c["method"]!!.jsonPrimitive.content)!!
            fun b(k: String) = c[k]!!.jsonPrimitive.boolean
            assertEquals(name, b("device"), Cutout.needsDevice(list, cv, m))
            assertEquals(name, b("aiBatch"), Cutout.needsAi(list, cv, m, batch = true))
            assertEquals(name, b("aiBatchDevice"), Cutout.needsAi(list, cv, m, batch = true, deviceAvailable = true))
            assertEquals(name, b("aiAuto"), Cutout.needsAi(list, cv, m, deviceAvailable = true))
            assertEquals(name, b("aiAutoNoDevice"), Cutout.needsAi(list, cv, m, deviceAvailable = false))
            assertEquals(name, b("aiAutoOldCover"), Cutout.needsAi(list, cv, m, deviceAvailable = false, coverAt = 1000, methodAt = 2000))
            assertEquals(name, b("aiAutoNewCover"), Cutout.needsAi(list, cv, m, deviceAvailable = false, coverAt = 3000, methodAt = 2000))
        }
    }

    @Test
    fun batchSplit() {
        for (c in v["batch"]!!.jsonArray.map { it.jsonObject }) {
            val name = c["name"]!!.jsonPrimitive.content
            val items = c["items"]!!.jsonArray.map {
                val o = it.jsonObject
                val id = o["recipeId"]!!.jsonPrimitive.content
                Cutout.BatchCandidate(id, o["viewedAt"]!!.jsonPrimitive.long, o["updatedAt"]!!.jsonPrimitive.long, id)
            }
            val remaining = (c["remaining"] as? JsonPrimitive)?.takeIf { !it.isString }?.intOrNull
            val (send, later) = Cutout.splitBatch(items, remaining)
            assertEquals(name, c["send"]!!.jsonArray.map { it.jsonPrimitive.content }, send.map { it.item })
            assertEquals(name, c["later"]!!.jsonArray.map { it.jsonPrimitive.content }, later.map { it.item })
        }
    }

    @Test
    fun putAndPrune() {
        for (c in v["put"]!!.jsonArray.map { it.jsonObject }) {
            val cover = (c["cover"] as? JsonPrimitive)?.takeIf { it.isString }?.content
            val got = Cutout.put(Cutout.entries(c["list"]), Cutout.Entry.of(c["entry"])!!, cover)
            assertEquals(c["name"]!!.jsonPrimitive.content, c["expect"], Cutout.json(got))
        }
    }

    @Test
    fun borderRule() {
        for (c in v["judge"]!!.jsonArray.map { it.jsonObject }) {
            val rows = c["rows"]!!.jsonArray.map { it.jsonPrimitive.content }
            val w = rows[0].length
            val a = IntArray(w * rows.size)
            rows.forEachIndexed { y, r -> r.forEachIndexed { x, ch -> if (ch == '#') a[y * w + x] = 255 } }
            val expect = (c["expect"] as? JsonPrimitive)?.takeIf { it.isString }?.content
            assertEquals(c["name"]!!.jsonPrimitive.content, expect, Cutout.judgeMask(a, w, rows.size))
        }
    }

    @Test
    fun floodTintBounds() {
        val f = v["flood"]!!.jsonObject
        val w = f["w"]!!.jsonPrimitive.int
        val h = f["h"]!!.jsonPrimitive.int
        val img = IntArray(w * h * 4)
        for (y in 0 until h) for (x in 0 until w) {
            val d = hypot((x - 24).toDouble(), (y - 20).toDouble())
            var c = intArrayOf(230, 230, 230)
            if (d < 14) c = intArrayOf(200, 60, 40)
            if (d < 4) c = intArrayOf(230, 230, 230)
            if (d >= 13.5 && d < 14.5) c = intArrayOf(215, 145, 135)
            val i = (y * w + x) * 4
            img[i] = c[0]; img[i + 1] = c[1]; img[i + 2] = c[2]; img[i + 3] = 255
        }
        val share = Cutout.floodFill(img, w, h)
        assertEquals(f["opaqueShare"]!!.jsonPrimitive.double, (share * 1000).roundToLong() / 1000.0, 1e-9)
        for (p in f["points"]!!.jsonArray.map { it.jsonObject }) {
            val x = p["x"]!!.jsonPrimitive.int
            val y = p["y"]!!.jsonPrimitive.int
            assertEquals("($x,$y)", p["alpha"]!!.jsonPrimitive.int, img[(y * w + x) * 4 + 3])
        }
        assertEquals(f["tint"]!!.jsonPrimitive.content, Cutout.tint(img, w, h))
        val b = f["bounds"]!!.jsonObject
        assertEquals(
            Cutout.Rect(b["x"]!!.jsonPrimitive.int, b["y"]!!.jsonPrimitive.int, b["w"]!!.jsonPrimitive.int, b["h"]!!.jsonPrimitive.int),
            Cutout.alphaBounds(img, w, h),
        )
    }

    @Test
    fun mix() {
        for (c in v["mix"]!!.jsonArray.map { it.jsonObject }) {
            assertEquals(
                c["expect"]!!.jsonPrimitive.content,
                Cutout.mix(c["tint"]!!.jsonPrimitive.content, c["card"]!!.jsonPrimitive.content, c["share"]!!.jsonPrimitive.double),
            )
        }
    }

    @Test
    fun aura() {
        val aura = v["aura"]!!.jsonObject
        for (c in aura["base"]!!.jsonArray.map { it.jsonObject })
            assertEquals(c["expect"]!!.jsonPrimitive.content, Cutout.auraBase(c["tint"]!!.jsonPrimitive.content))
        val want = aura["matrix"]!!.jsonArray.map { it.jsonPrimitive.double }
        val m = Cutout.auraMatrix()
        assertEquals(20, m.size)
        m.forEachIndexed { i, x -> assertEquals(want[i], x, 1e-6) }
    }

    @Test
    fun cleanEdges() {
        val e = v["edges"]!!.jsonObject
        val w = e["w"]!!.jsonPrimitive.int
        val h = e["h"]!!.jsonPrimitive.int
        fun px(k: String): IntArray {
            val hex = e[k]!!.jsonArray.joinToString("") { it.jsonPrimitive.content }
            return IntArray(hex.length / 2) { hex.substring(it * 2, it * 2 + 2).toInt(16) }
        }
        val img = px("input")
        assertEquals(w * h * 4, img.size)
        Cutout.cleanEdges(img, w, h)
        assertEquals(px("expect").toList(), img.toList())
    }
}
