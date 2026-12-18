package com.panko.sync

import com.panko.account.ApiException
import com.panko.data.db.SpaceEntity
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.buildJsonArray
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put
import kotlinx.serialization.json.putJsonArray
import kotlinx.serialization.json.addJsonObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.IOException

/** Move/copy recipes between spaces (docs/ARCHITECTURE.md §5.10): the pure part of [TransferPlan]. */
class TransferPlanTest {
    private val h1 = "a".repeat(64)
    private val h2 = "b".repeat(64)
    private val h3 = "c".repeat(64)

    private val values: Values = mapOf(
        "title" to JsonPrimitive("Lentejas"),
        "createdAt" to JsonPrimitive(1000L),
        "updatedAt" to JsonPrimitive(2000L),
        "deleted" to JsonPrimitive(false),
        "author" to buildJsonObject { put("name", "Ana") },
        "video" to buildJsonObject { put("url", "https://example.com/v") },
        "language" to JsonPrimitive("es"),
        "ingredients" to buildJsonArray {
            addJsonObject { put("name", JsonNull); putJsonArray("items") { addJsonObject { put("text", "1 kg lentejas"); put("quantity", 1) } } }
        },
        "images" to buildJsonArray { addJsonObject { put("hash", h1) }; addJsonObject { put("hash", h2) } },
        "steps" to buildJsonArray {
            addJsonObject {
                putJsonArray("items") {
                    addJsonObject { put("text", "Paso"); put("imageHash", h3) }
                    addJsonObject { put("text", "Otro"); put("imageHash", h1) }
                    addJsonObject { put("text", "Sin foto") }
                }
            }
        },
        "rating" to JsonPrimitive(4),
        "isFavorite" to JsonPrimitive(true),
        "collectionIds" to JsonArray(listOf(JsonPrimitive("old-folder"))),
        "tagIds" to JsonArray(listOf(JsonPrimitive("old-tag"))),
    )

    @Test
    fun copyKeepsEverythingTheRecipeIs() {
        val out = TransferPlan.copiedValues(values, listOf("f2"), listOf("t2"), TransferMode.COPY, now = 9999L)
        assertEquals(JsonPrimitive("Lentejas"), out["title"]) // the original title, no "(copy)"
        for (k in listOf("author", "video", "language", "ingredients", "images", "steps", "rating", "isFavorite")) assertEquals(k, values[k], out[k])
        assertEquals(JsonArray(listOf(JsonPrimitive("f2"))), out["collectionIds"])
        assertEquals(JsonArray(listOf(JsonPrimitive("t2"))), out["tagIds"])
        assertEquals(JsonPrimitive(9999L), out["createdAt"]) // a copy is new
        assertEquals(JsonPrimitive(false), out["deleted"])
        assertFalse("updatedAt" in out)
    }

    @Test
    fun moveKeepsWhenItWasAdded() {
        val out = TransferPlan.copiedValues(values, emptyList(), emptyList(), TransferMode.MOVE, now = 9999L)
        assertEquals(JsonPrimitive(1000L), out["createdAt"])
        assertEquals(JsonArray(emptyList()), out["collectionIds"])
    }

    @Test
    fun hashesFromGalleryAndStepsOnceEach() {
        assertEquals(listOf(h1, h2, h3), TransferPlan.blobHashes(values))
        assertEquals(emptyList<String>(), TransferPlan.blobHashes(emptyMap()))
    }

    @Test
    fun namesMatchIgnoringCaseAccentsAndSpaces() {
        val wanted = listOf(
            TransferPlan.Named("s1", " Postres "), TransferPlan.Named("s2", "Cocción"), TransferPlan.Named("s3", "Nuevo"),
            TransferPlan.Named("s4", "nuevo"), TransferPlan.Named("s5", "   "),
        )
        val target = listOf(TransferPlan.Named("t1", "postres"), TransferPlan.Named("t2", "COCCION"), TransferPlan.Named("t3", ""))
        val (matched, missing) = TransferPlan.matchByName(wanted, target)
        assertEquals(mapOf("s1" to "t1", "s2" to "t2"), matched)
        assertEquals(listOf(TransferPlan.Named("s3", "Nuevo")), missing) // created once per name; blank ignored
        val all = TransferPlan.withCreated(wanted, matched, missing, listOf("n1"))
        assertEquals(mapOf("s1" to "t1", "s2" to "t2", "s3" to "n1", "s4" to "n1"), all)
        assertEquals(listOf("t1", "n1"), TransferPlan.remap(listOf("s1", "s3", "s4", "unknown"), all))
    }

    @Test
    fun targetsAreOtherWritableSpacesPersonalFirst() {
        val spaces = listOf(
            SpaceEntity("a", "Zeta", "shared", "editor"),
            SpaceEntity("b", "Alfa", "shared", "viewer"),
            SpaceEntity("c", "Mis recetas", "personal", "owner"),
            SpaceEntity("d", "Beta", "shared", "owner"),
            SpaceEntity("e", "Actual", "shared", "owner"),
        )
        assertEquals(listOf("c", "d", "a"), TransferPlan.targets("e", spaces, signedIn = true).map { it.spaceId })
        assertEquals(emptyList<SpaceEntity>(), TransferPlan.targets("e", spaces, signedIn = false))
        assertEquals(emptyList<SpaceEntity>(), TransferPlan.targets(null, spaces, signedIn = true))
    }

    @Test
    fun whichLinkFailuresAreFatal() {
        val notFound = ApiException(404, "not_found", "x")
        val forbidden = ApiException(403, "forbidden", "x")
        val server = ApiException(500, "internal", "x")
        val offline = IOException("offline")
        assertFalse(TransferPlan.linkFailureIsFatal(notFound, photoOnDevice = false))
        assertTrue(TransferPlan.linkFailureIsFatal(forbidden, photoOnDevice = true))
        assertTrue(TransferPlan.linkFailureIsFatal(ApiException(404, "space_not_found", "x"), photoOnDevice = false))
        assertFalse(TransferPlan.linkFailureIsFatal(server, photoOnDevice = true))
        assertTrue(TransferPlan.linkFailureIsFatal(server, photoOnDevice = false))
        assertFalse(TransferPlan.linkFailureIsFatal(offline, photoOnDevice = true))
        assertTrue(TransferPlan.linkFailureIsFatal(offline, photoOnDevice = false))
    }

    @Test
    fun uuidv7IsLowercaseTimeOrdered() {
        val id = TransferPlan.uuidv7(0x0189_0000_0000L)
        assertTrue(Regex("^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$").matches(id))
        assertTrue(id.startsWith("01890000-0000"))
        assertTrue(TransferPlan.uuidv7(1000L) < TransferPlan.uuidv7(2000L))
    }
}
