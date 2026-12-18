package com.panko.sync

import com.panko.core.IngredientParser
import com.panko.core.RecipeText
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.put
import java.net.URI
import java.net.URLDecoder
import java.net.URLEncoder
import java.security.MessageDigest
import java.util.UUID

/** JSON helpers for record values. */
internal object J {
    fun num(d: Double?): JsonElement = when {
        d == null || !d.isFinite() -> JsonNull
        d == Math.rint(d) && kotlin.math.abs(d) < 9.0e15 -> JsonPrimitive(d.toLong())
        else -> JsonPrimitive(d)
    }

    fun str(s: String?): JsonElement = if (s == null) JsonNull else JsonPrimitive(s)

    fun JsonElement?.string(): String? = (this as? JsonPrimitive)?.takeIf { it.isString }?.content

    fun JsonElement?.double(): Double? = (this as? JsonPrimitive)?.takeIf { !it.isString }?.content?.toDoubleOrNull()

    fun JsonElement?.long(): Long? = double()?.toLong()

    fun JsonElement?.bool(): Boolean? = (this as? JsonPrimitive)?.takeIf { !it.isString }?.content?.toBooleanStrictOrNull()

    fun JsonElement?.obj(): JsonObject? = this as? JsonObject

    fun JsonElement?.arr(): JsonArray? = this as? JsonArray

    fun clip(s: String, max: Int): String {
        if (s.codePointCount(0, s.length) <= max) return s
        return s.substring(0, s.offsetByCodePoints(0, max))
    }
}

/** Duraciones ISO 8601 (vectores durations.json). */
object Durations {
    private val ISO = Regex("^P(?:(\\d+)W)?(?:(\\d+)D)?(?:T(?:(\\d+(?:\\.\\d+)?)H)?(?:(\\d+(?:\\.\\d+)?)M)?(?:(\\d+(?:\\.\\d+)?)S)?)?$")

    fun parseMinutes(iso: String?): Int? {
        val s = iso?.trim()?.uppercase() ?: return null
        val m = ISO.matchEntire(s) ?: return null
        val g = (1..5).map { m.groups[it]?.value }
        if (g.all { it == null }) return null
        fun n(i: Int) = g[i]?.toDouble() ?: 0.0
        val total = n(0) * 7 * 24 * 60 + n(1) * 24 * 60 + n(2) * 60 + n(3) + n(4) / 60
        return kotlin.math.floor(minOf(total, 366.0 * 24 * 60)).toInt()
    }

    fun formatMinutes(minutes: Int): String {
        val total = maxOf(0, minutes)
        val h = total / 60
        val m = total % 60
        if (h == 0 && m == 0) return "PT0M"
        return "PT" + (if (h > 0) "${h}H" else "") + (if (m > 0) "${m}M" else "")
    }

    fun normalize(iso: String?): String? = parseMinutes(iso)?.let(::formatMinutes)
}

/** Text ⇄ ingredient/step sections (AR §4.2; sections.json vectors). */
object Sections {
    fun splitLines(text: String): List<String> = text.split(Regex("\r\n|\r|\n"))

    fun ingredientItem(text: String): JsonObject {
        val p = IngredientParser.parse(text)
        return buildJsonObject {
            put("text", text)
            put("quantity", J.num(p.quantity))
            put("quantityMax", J.num(p.quantityMax))
            put("unit", J.str(p.unit))
            put("name", J.str(p.name.ifEmpty { null }))
        }
    }

    /** Lines (text convention: trailing ':' or leading '#' = header) → sections. kind = "ingredients" | "steps". */
    fun toSections(lines: List<String>, kind: String): JsonArray {
        val sections = mutableListOf<Pair<String?, MutableList<JsonElement>>>()
        for (raw in lines) {
            val line = raw.trim()
            if (line.isEmpty()) continue
            if (RecipeText.isSection(line)) {
                sections += RecipeText.sectionName(line) to mutableListOf()
                continue
            }
            if (sections.isEmpty()) sections += null to mutableListOf()
            sections.last().second += if (kind == "ingredients") ingredientItem(line) else buildJsonObject { put("text", line) }
        }
        return JsonArray(sections.map { (name, items) -> buildJsonObject { put("name", J.str(name)); put("items", JsonArray(items)) } })
    }

    /** Inverse: `<name>:` header and the items by their `text`. */
    fun fromSections(sections: JsonElement?): List<String> {
        val out = mutableListOf<String>()
        for (s in (sections as? JsonArray).orEmpty()) {
            val o = s as? JsonObject ?: continue
            val name = (o["name"] as? JsonPrimitive)?.takeIf { it.isString }?.content?.trim()
            if (!name.isNullOrEmpty()) out += "$name:"
            for (it in (o["items"] as? JsonArray).orEmpty()) {
                val t = ((it as? JsonObject)?.get("text") as? JsonPrimitive)?.content?.trim()
                if (!t.isNullOrEmpty()) out += t
            }
        }
        return out
    }

    /**
     * Text editor rule (AR §4.2 rule 1): lines whose text exactly matches an existing item
     * keep that item (note, optional, timers, video, imageHash…); the rest are parsed.
     */
    fun mergeEdited(lines: List<String>, kind: String, previous: JsonElement?): JsonArray {
        val pool = HashMap<String, ArrayDeque<JsonElement>>()
        for (s in (previous as? JsonArray).orEmpty()) {
            for (it in ((s as? JsonObject)?.get("items") as? JsonArray).orEmpty()) {
                val t = ((it as? JsonObject)?.get("text") as? JsonPrimitive)?.content ?: continue
                pool.getOrPut(t) { ArrayDeque() }.addLast(it)
            }
        }
        val fresh = toSections(lines, kind)
        return JsonArray(fresh.map { s ->
            val o = s.jsonObject
            val items = (o["items"] as JsonArray).map { item ->
                val t = (item.jsonObject["text"] as JsonPrimitive).content
                pool[t]?.removeFirstOrNull() ?: item
            }
            JsonObject(o + ("items" to JsonArray(items)))
        })
    }
}

/** Result of normalizeUrl (AR §8.3; url-normalize.json vectors). */
data class NormalizedUrl(val url: String, val platform: String?, val videoId: String?, val shortLink: Boolean)

object UrlNormalizer {
    private val tracking = setOf(
        "fbclid", "gclid", "dclid", "msclkid", "yclid", "mc_cid", "mc_eid", "igsh", "igshid", "si", "feature", "ref", "ref_src", "_ga", "_gl",
    )
    private val ytHosts = setOf(
        "youtube.com", "www.youtube.com", "m.youtube.com", "music.youtube.com", "youtube-nocookie.com", "www.youtube-nocookie.com", "youtu.be",
    )
    private val ytId = Regex("^[A-Za-z0-9_-]{6,20}$")

    fun normalize(input: String): NormalizedUrl? {
        var s = input.trim()
        if (s.isEmpty() || s.any { it.isWhitespace() }) return null
        if (!Regex("^[a-zA-Z][a-zA-Z0-9+.-]*:").containsMatchIn(s)) s = "https://$s"
        val u = runCatching { URI(s) }.getOrNull() ?: return null
        val scheme = u.scheme?.lowercase() ?: return null
        if (scheme != "http" && scheme != "https") return null
        val host = u.host?.lowercase() ?: return null
        if (!host.contains('.') && host != "localhost") return null
        val path = u.rawPath.orEmpty().ifEmpty { "/" }
        val params = u.rawQuery?.split('&')?.filter { it.isNotEmpty() }?.map {
            val i = it.indexOf('=')
            val k = decode(if (i < 0) it else it.substring(0, i))
            val v = if (i < 0) "" else decode(it.substring(i + 1))
            k to v
        }.orEmpty()
        video(host, path, params)?.let { return it }
        val kept = params.filter { (k, _) -> !k.lowercase().startsWith("utm_") && k.lowercase() !in tracking }.sortedBy { it.first }
        var p = path
        if (p.length > 1 && p.endsWith("/")) p = p.trimEnd('/').ifEmpty { "/" }
        val query = if (kept.isEmpty()) "" else "?" + kept.joinToString("&") { (k, v) -> encode(k) + "=" + encode(v) }
        val port = u.port.takeIf { it != -1 && !(scheme == "http" && it == 80) && !(scheme == "https" && it == 443) }
        return NormalizedUrl("$scheme://$host${port?.let { ":$it" } ?: ""}$p$query", null, null, false)
    }

    private fun video(host: String, path: String, params: List<Pair<String, String>>): NormalizedUrl? {
        if (host in ytHosts) {
            val id = when {
                host == "youtu.be" -> path.split('/').getOrNull(1)?.ifEmpty { null }
                path == "/watch" -> params.firstOrNull { it.first == "v" }?.second
                else -> Regex("^/(shorts|embed|live)/([^/?#]+)").find(path)?.groupValues?.get(2)
            }
            return if (id != null && ytId.matches(id)) NormalizedUrl("https://www.youtube.com/watch?v=$id", "youtube", id, false) else null
        }
        if (host == "tiktok.com" || host.endsWith(".tiktok.com")) {
            if (host == "vm.tiktok.com" || host == "vt.tiktok.com") {
                return NormalizedUrl("https://$host${path.trimEnd('/')}", "tiktok", null, true)
            }
            val m = Regex("^/(@[^/]+)/video/(\\d+)").find(path) ?: return null
            return NormalizedUrl("https://www.tiktok.com/${m.groupValues[1]}/video/${m.groupValues[2]}", "tiktok", m.groupValues[2], false)
        }
        if (host == "instagram.com" || host == "www.instagram.com" || host == "m.instagram.com") {
            Regex("^/(?:reel|reels|tv)/([^/?#]+)").find(path)?.let {
                val c = it.groupValues[1]
                return NormalizedUrl("https://www.instagram.com/reel/$c/", "instagram", c, false)
            }
            Regex("^/p/([^/?#]+)").find(path)?.let {
                val c = it.groupValues[1]
                return NormalizedUrl("https://www.instagram.com/p/$c/", "instagram", c, false)
            }
        }
        return null
    }

    private fun decode(s: String) = runCatching { URLDecoder.decode(s, "UTF-8") }.getOrDefault(s)
    private fun encode(s: String) = URLEncoder.encode(s, "UTF-8")
}

/** Ids deterministas UUIDv5 (vectores ids.json). */
object DeterministicIds {
    val NAMESPACE: UUID = UUID.fromString("6f0b6c1e-7a52-4c1f-9a0d-3c2b8f1e5a10")

    fun uuidv5(namespace: UUID, name: String): String {
        val ns = java.nio.ByteBuffer.allocate(16).putLong(namespace.mostSignificantBits).putLong(namespace.leastSignificantBits).array()
        val sha = MessageDigest.getInstance("SHA-1").apply { update(ns); update(name.toByteArray(Charsets.UTF_8)) }.digest()
        sha[6] = ((sha[6].toInt() and 0x0f) or 0x50).toByte()
        sha[8] = ((sha[8].toInt() and 0x3f) or 0x80).toByte()
        val bb = java.nio.ByteBuffer.wrap(sha, 0, 16)
        return UUID(bb.long, bb.long).toString()
    }

    fun feedItemStateId(itemId: String) = uuidv5(NAMESPACE, itemId)
    fun feedItemId(sourceId: String, guid: String) = uuidv5(NAMESPACE, sourceId + "\n" + guid)
}
