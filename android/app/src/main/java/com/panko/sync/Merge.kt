package com.panko.sync

import kotlinx.serialization.Serializable
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.booleanOrNull
import java.math.BigDecimal

/** A field's value with its clock (AR §5.1). */
@Serializable
data class FieldValue(val v: JsonElement, val t: String)

typealias FieldMap = Map<String, FieldValue>

/** JSON of the sync layer. */
val SyncJson: Json = Json {
    ignoreUnknownKeys = true
    explicitNulls = true
    encodeDefaults = true
}

/** Canonical JSON (AR §5.4): keys by code point, no spaces, numbers like JSON.stringify, minimal escapes. */
object Canon {
    fun of(v: JsonElement?): String = StringBuilder().also { write(v ?: JsonNull, it) }.toString()

    private fun write(v: JsonElement, out: StringBuilder) {
        when (v) {
            is JsonNull -> out.append("null")
            is JsonPrimitive -> when {
                v.isString -> string(v.content, out)
                v.content == "true" || v.content == "false" -> out.append(v.content)
                else -> out.append(number(v.content))
            }
            is JsonArray -> {
                out.append('[')
                v.forEachIndexed { i, e -> if (i > 0) out.append(','); write(e, out) }
                out.append(']')
            }
            is JsonObject -> {
                out.append('{')
                v.keys.sortedWith(::compareCodePoints).forEachIndexed { i, k ->
                    if (i > 0) out.append(',')
                    string(k, out)
                    out.append(':')
                    write(v.getValue(k), out)
                }
                out.append('}')
            }
        }
    }

    private fun string(s: String, out: StringBuilder) {
        out.append('"')
        for (ch in s) {
            when {
                ch == '"' -> out.append("\\\"")
                ch == '\\' -> out.append("\\\\")
                ch == '\b' -> out.append("\\b")
                ch == '\u000c' -> out.append("\\f")
                ch == '\n' -> out.append("\\n")
                ch == '\r' -> out.append("\\r")
                ch == '\t' -> out.append("\\t")
                ch.code < 0x20 -> out.append("\\u").append(ch.code.toString(16).padStart(4, '0'))
                else -> out.append(ch)
            }
        }
        out.append('"')
    }

    /** Number as serialized by JSON.stringify in JS. */
    fun number(raw: String): String {
        if (raw == "null") return "null"
        val d = raw.toDoubleOrNull() ?: return raw
        if (!d.isFinite()) return "null"
        if (d == 0.0) return "0"
        val bd = BigDecimal(d.toString()).stripTrailingZeros()
        val negative = bd.signum() < 0
        val digits = bd.unscaledValue().abs().toString()
        val k = digits.length
        val n = k - bd.scale()
        val body = when {
            n in k..21 -> digits + "0".repeat(n - k)
            n in 1..21 -> digits.substring(0, n) + "." + digits.substring(n)
            n in -5..0 -> "0." + "0".repeat(-n) + digits
            else -> {
                val e = n - 1
                val sign = if (e < 0) "-" else "+"
                val mant = if (k == 1) digits else digits[0] + "." + digits.substring(1)
                mant + "e" + sign + kotlin.math.abs(e)
            }
        }
        return if (negative) "-$body" else body
    }

    fun compareCodePoints(a: String, b: String): Int {
        var i = 0
        var j = 0
        while (i < a.length && j < b.length) {
            val x = a.codePointAt(i)
            val y = b.codePointAt(j)
            if (x != y) return x - y
            i += Character.charCount(x)
            j += Character.charCount(y)
        }
        return (a.length - i).compareTo(b.length - j)
    }

    fun compareUtf8(a: String, b: String): Int {
        val x = a.toByteArray(Charsets.UTF_8)
        val y = b.toByteArray(Charsets.UTF_8)
        for (i in 0 until minOf(x.size, y.size)) {
            val d = (x[i].toInt() and 0xff) - (y[i].toInt() and 0xff)
            if (d != 0) return d
        }
        return x.size - y.size
    }
}

data class MergeResult(
    val fields: FieldMap,
    /** Fields still dirty (sorted). */
    val dirty: List<String>,
    /** Fields that took the remote value (sorted). */
    val changed: List<String>,
    /** deleted.v == false; null if there's no deleted field. */
    val visible: Boolean?,
)

/** Per-field merge (AR §5.4; merge.json vectors). */
object Merge {
    fun remoteWins(local: FieldValue?, remote: FieldValue): Boolean {
        if (local == null) return true
        if (remote.t > local.t) return true
        if (remote.t < local.t) return false
        val a = Canon.of(remote.v)
        val b = Canon.of(local.v)
        if (a == b) return false
        return Canon.compareUtf8(a, b) > 0
    }

    fun mergeRecord(local: FieldMap?, localDirty: Collection<String>, remote: FieldMap): MergeResult {
        val fields = LinkedHashMap(local ?: emptyMap())
        val dirty = localDirty.toMutableSet()
        val changed = mutableListOf<String>()
        for ((name, rv) in remote) {
            if (remoteWins(fields[name], rv)) {
                fields[name] = rv
                changed += name
                dirty.remove(name)
            }
        }
        val del = fields["deleted"]
        return MergeResult(
            fields = fields,
            dirty = dirty.sorted(),
            changed = changed.sorted(),
            visible = del?.let { (it.v as? JsonPrimitive)?.booleanOrNull == false },
        )
    }

    /** Largest `wall` (ms) among a record's clocks. */
    fun maxWall(fields: FieldMap): Long = fields.values.maxOfOrNull { Hlc.wallOf(it.t) } ?: 0L
}
