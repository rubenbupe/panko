package com.panko.account

import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import org.junit.Assert.assertEquals
import org.junit.Test

/** `User.cardDesign` (docs/ARCHITECTURE.md §4.7): absent on older servers, `null` until a device uploads one. */
class ApiUserCardDesignTest {
    private fun decode(json: String) = ApiJson.decodeFromString(ApiUser.serializer(), json)

    @Test
    fun tellsNullFromMissing() {
        assertEquals(AccountCardDesign.Absent, decode("""{"id":"u","email":"a@b.c"}""").cardDesign)
        assertEquals(AccountCardDesign.None, decode("""{"id":"u","email":"a@b.c","cardDesign":null}""").cardDesign)
        assertEquals(
            AccountCardDesign.Value(JsonObject(mapOf("preset" to JsonPrimitive("pastelKeys")))),
            decode("""{"id":"u","email":"a@b.c","cardDesign":{"preset":"pastelKeys"}}""").cardDesign,
        )
        // also through the JSON tree (GET /v1/me)
        val tree = ApiJson.parseToJsonElement("""{"id":"u","email":"a@b.c","cardDesign":null}""")
        assertEquals(AccountCardDesign.None, ApiJson.decodeFromJsonElement(ApiUser.serializer(), tree).cardDesign)
    }

    @Test
    fun keptInTheStoredUser() {
        for (v in listOf(AccountCardDesign.Absent, AccountCardDesign.None, AccountCardDesign.Value(JsonObject(mapOf("preset" to JsonPrimitive("aura")))))) {
            val user = ApiUser(id = "u", email = "a@b.c", cardDesign = v)
            assertEquals(v, decode(ApiJson.encodeToString(ApiUser.serializer(), user)).cardDesign)
        }
    }
}
