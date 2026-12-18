package com.panko.core

import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import java.io.File
import java.util.Locale

/** Loads the shared fixtures (shared/fixtures). Tests run with working dir = android/app. */
object Fixtures {
    private val candidates = listOf("../../shared/fixtures", "../shared/fixtures", "shared/fixtures")

    fun file(name: String): File {
        for (dir in candidates) {
            val f = File(dir, name)
            if (f.exists()) return f
        }
        error("Fixture not found: $name (cwd=${File(".").absolutePath})")
    }

    fun text(name: String): String = file(name).readText(Charsets.UTF_8)

    fun json(name: String): JsonElement = Json.parseToJsonElement(text(name))

    /**
     * A fixture and its per-language extensions: shared/fixtures/<name> plus every shared/fixtures/lang/<code>/<name>
     * (same shape; its cases default to `lang: <code>`), like fixtureDocs in core/test/helpers.ts. Arrays stay arrays;
     * documents ({ cases, … }) get `lang` in each case.
     */
    fun docs(name: String): List<JsonElement> {
        val docs = mutableListOf(json(name))
        val langDir = candidates.map { File(it, "lang") }.firstOrNull { it.isDirectory } ?: return docs
        for (code in langDir.list().orEmpty().sorted()) {
            val f = File(File(langDir, code), name)
            if (!f.isFile) continue
            val doc = Json.parseToJsonElement(f.readText(Charsets.UTF_8))
            fun withLang(cases: JsonArray) = JsonArray(cases.map { c ->
                val o = c.jsonObject
                if ("lang" in o) o else JsonObject(mapOf("lang" to JsonPrimitive(code)) + o)
            })
            docs += if (doc is JsonArray) withLang(doc) else {
                val o = doc.jsonObject
                JsonObject(o + ("cases" to withLang(o["cases"]?.jsonArray ?: JsonArray(emptyList()))))
            }
        }
        return docs
    }

    /** Every case of an array fixture, with its per-language extensions. */
    fun cases(name: String): List<JsonObject> = docs(name).flatMap { it.jsonArray }.map { it.jsonObject }

    /** Conformance vectors (shared/vectors). */
    fun vector(name: String): JsonElement {
        for (dir in listOf("../../shared/vectors", "../shared/vectors", "shared/vectors")) {
            val f = File(dir, name)
            if (f.exists()) return Json.parseToJsonElement(f.readText(Charsets.UTF_8))
        }
        error("Vector not found: $name (cwd=${File(".").absolutePath})")
    }
}

/** Runs [block] with the display locale (unit names, decimal separator) set to [tag]; null keeps the default (es). */
fun <T> withDisplayLocale(tag: String?, block: () -> T): T {
    if (tag == null) return block()
    CoreText.localeOverride = Locale.forLanguageTag(tag)
    try {
        return block()
    } finally {
        CoreText.localeOverride = null
    }
}
