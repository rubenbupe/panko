package com.panko.account

import com.panko.app.BuildConfig
import com.panko.app.R
import com.panko.i18n.AppLocale
import kotlinx.serialization.KSerializer
import kotlinx.serialization.Serializable
import kotlinx.serialization.builtins.nullable
import kotlinx.serialization.descriptors.SerialDescriptor
import kotlinx.serialization.encoding.Decoder
import kotlinx.serialization.encoding.Encoder
import kotlinx.serialization.json.JsonDecoder
import kotlinx.serialization.json.JsonEncoder
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import java.io.IOException
import java.io.InputStream
import java.net.HttpURLConnection
import java.net.URL

/** API error (docs/ARCHITECTURE.md §6.2): `code` decides, `message` (localized) can be shown. */
class ApiException(
    val status: Int,
    val code: String,
    message: String,
    val details: JsonObject? = null,
    val retryAfterSec: Long? = null,
) : IOException(message)

val ApiJson: Json = Json {
    ignoreUnknownKeys = true
    explicitNulls = false
    encodeDefaults = true
    coerceInputValues = true
}

/**
 * HTTP client for the API (blocking: call from Dispatchers.IO). `Authorization: Bearer pk_d_…`,
 * `X-Panko-Client: android`, `X-Panko-Version`.
 */
class ApiClient(baseUrl: String, private val token: String?) {
    val base: String = normalizeBase(baseUrl)

    fun get(path: String): JsonElement? = request("GET", path, null)
    fun post(path: String, body: JsonElement? = null, headers: Map<String, String> = emptyMap()): JsonElement? =
        request("POST", path, body, headers)
    fun patch(path: String, body: JsonElement): JsonElement? = request("PATCH", path, body)
    fun delete(path: String, body: JsonElement? = null): JsonElement? = request("DELETE", path, body)

    fun request(method: String, path: String, body: JsonElement?, headers: Map<String, String> = emptyMap()): JsonElement? {
        val conn = open(url(path), method)
        try {
            headers.forEach { (k, v) -> conn.setRequestProperty(k, v) }
            if (body != null) {
                val bytes = ApiJson.encodeToString(JsonElement.serializer(), body).toByteArray(Charsets.UTF_8)
                conn.doOutput = true
                conn.setRequestProperty("Content-Type", "application/json; charset=utf-8")
                conn.setFixedLengthStreamingMode(bytes.size)
                conn.outputStream.use { it.write(bytes) }
            } else if (method == "POST" || method == "PUT" || method == "PATCH") {
                conn.doOutput = true
                conn.setFixedLengthStreamingMode(0)
                conn.outputStream.close()
            }
            val code = conn.responseCode
            if (code !in 200..299) throw error(conn, code)
            if (code == 204) return null
            val text = conn.inputStream.use { it.readBytes().toString(Charsets.UTF_8) }
            return if (text.isBlank()) null else ApiJson.parseToJsonElement(text)
        } finally {
            conn.disconnect()
        }
    }

    /** PUT of bytes (space blobs or a presigned upload URL). [absolute]: full URL (putUrl), no token. */
    fun putBytes(pathOrUrl: String, bytes: ByteArray, contentType: String, absolute: Boolean = false, headers: Map<String, String> = emptyMap()) {
        val conn = if (absolute) rawOpen(pathOrUrl, "PUT") else open(url(pathOrUrl), "PUT")
        try {
            conn.doOutput = true
            conn.setRequestProperty("Content-Type", contentType)
            headers.forEach { (k, v) -> if (!k.equals("content-length", true)) conn.setRequestProperty(k, v) }
            conn.setFixedLengthStreamingMode(bytes.size)
            conn.outputStream.use { it.write(bytes) }
            val code = conn.responseCode
            if (code !in 200..299) throw error(conn, code)
        } finally {
            conn.disconnect()
        }
    }

    /** true if it exists (HEAD 200), false if 404. */
    fun head(path: String): Boolean {
        val conn = open(url(path), "HEAD")
        try {
            return when (val code = conn.responseCode) {
                in 200..299 -> true
                404 -> false
                else -> throw error(conn, code)
            }
        } finally {
            conn.disconnect()
        }
    }

    /** Bytes of a GET; null if 404. */
    fun getBytes(path: String): ByteArray? {
        val conn = open(url(path), "GET")
        try {
            return when (val code = conn.responseCode) {
                in 200..299 -> conn.inputStream.use { it.readBytes() }
                404 -> null
                else -> throw error(conn, code)
            }
        } finally {
            conn.disconnect()
        }
    }

    /** Streams the body of a GET into [out] (large downloads such as `/v1/me/export`). */
    fun download(path: String, out: java.io.OutputStream) {
        val conn = open(url(path), "GET")
        conn.setRequestProperty("Accept", "application/octet-stream")
        conn.readTimeout = 300_000
        try {
            val code = conn.responseCode
            if (code !in 200..299) throw error(conn, code)
            conn.inputStream.use { it.copyTo(out) }
        } finally {
            conn.disconnect()
        }
    }

    /** Streaming (SSE) connection. The caller closes it. */
    fun openStream(path: String, accept: String): HttpURLConnection {
        val conn = open(url(path), "GET")
        conn.readTimeout = 0 // ping every 25 s; a drop is detected via exception
        conn.setRequestProperty("Accept", accept)
        val code = conn.responseCode
        if (code !in 200..299) {
            val e = error(conn, code)
            conn.disconnect()
            throw e
        }
        return conn
    }

    private fun url(path: String) = if (path.startsWith("http://") || path.startsWith("https://")) path else base + path

    private fun open(url: String, method: String): HttpURLConnection = rawOpen(url, method).apply {
        if (!token.isNullOrEmpty()) setRequestProperty("Authorization", "Bearer $token")
        setRequestProperty("X-Panko-Client", "android")
        setRequestProperty("X-Panko-Version", BuildConfig.VERSION_NAME)
        setRequestProperty("Accept", "application/json")
        // Language of error `message`s and emails (docs/I18N.md §2), also without a session.
        setRequestProperty("Accept-Language", com.panko.i18n.AppLocale.localeTag())
    }

    private fun rawOpen(url: String, method: String): HttpURLConnection =
        (URL(url).openConnection() as HttpURLConnection).apply {
            requestMethod = method
            connectTimeout = 15_000
            readTimeout = 60_000
            instanceFollowRedirects = true
        }

    private fun error(conn: HttpURLConnection, status: Int): ApiException {
        val text = runCatching { (conn.errorStream as InputStream?)?.use { it.readBytes().toString(Charsets.UTF_8) } }.getOrNull()
        val err = runCatching { ApiJson.parseToJsonElement(text!!).jsonObject["error"]?.jsonObject }.getOrNull()
        val code = err?.get("code")?.jsonPrimitive?.contentOrNull ?: when (status) {
            401 -> "unauthorized"
            403 -> "forbidden"
            404 -> "not_found"
            410 -> "gone"
            413 -> "payload_too_large"
            429 -> "rate_limited"
            in 500..599 -> "internal"
            else -> "http_$status"
        }
        val message = err?.get("message")?.jsonPrimitive?.contentOrNull ?: when (status) {
            401 -> AppLocale.str(R.string.error_session_invalid)
            404 -> AppLocale.str(R.string.error_not_found_server)
            in 500..599 -> AppLocale.str(R.string.error_server_status, status)
            else -> AppLocale.str(R.string.error_status, status)
        }
        return ApiException(status, code, message, err?.get("details") as? JsonObject, conn.getHeaderField("Retry-After")?.toLongOrNull())
    }

    companion object {
        fun normalizeBase(url: String): String {
            val t = url.trim().trimEnd('/')
            if (t.isEmpty()) return t
            return if (t.startsWith("http://", true) || t.startsWith("https://", true)) t else "https://$t"
        }
    }
}

// ---------- Modelos (AR §6.3–6.5) ----------

@Serializable
data class ApiUser(
    val id: String,
    val email: String,
    val name: String = "",
    val locale: String? = null,
    val units: String? = null,
    val emailVerified: Boolean = false,
    val isAdmin: Boolean = false,
    val personalSpaceId: String? = null,
    val defaultSpaceId: String? = null,
    val createdAt: Long = 0,
    /** Card style and cutout method (docs/ARCHITECTURE.md §4.6); older servers don't send them. */
    val cardPhotos: String? = null,
    val cutoutMethod: String? = null,
    /** When the method last changed (ms; 0 = never). */
    val cutoutMethodAt: Long = 0,
    /** The library cards' design (docs/ARCHITECTURE.md §4.7): none yet (`null`), or absent on older servers. */
    val cardDesign: AccountCardDesign = AccountCardDesign.Absent,
)

/** `User.cardDesign`: absent (a server without the field), none yet (`null`), or the stored design. */
@Serializable(with = AccountCardDesignSerializer::class)
sealed interface AccountCardDesign {
    data object Absent : AccountCardDesign
    data object None : AccountCardDesign
    data class Value(val json: JsonObject) : AccountCardDesign
}

/**
 * Tells `null` from a missing field (a nullable descriptor, so `coerceInputValues` hands the `null` over instead of
 * the default). Kept in the stored user as the value, `null`, or `false` for absent.
 */
object AccountCardDesignSerializer : KSerializer<AccountCardDesign> {
    override val descriptor: SerialDescriptor = JsonElement.serializer().nullable.descriptor

    override fun deserialize(decoder: Decoder): AccountCardDesign {
        val e = (decoder as? JsonDecoder)?.decodeJsonElement() ?: return AccountCardDesign.Absent
        return when (e) {
            is JsonObject -> AccountCardDesign.Value(e)
            JsonNull -> AccountCardDesign.None
            else -> AccountCardDesign.Absent
        }
    }

    override fun serialize(encoder: Encoder, value: AccountCardDesign) {
        val out = encoder as? JsonEncoder ?: return
        out.encodeJsonElement(
            when (value) {
                AccountCardDesign.Absent -> JsonPrimitive(false)
                AccountCardDesign.None -> JsonNull
                is AccountCardDesign.Value -> value.json
            },
        )
    }
}

@Serializable
data class ApiSpace(
    val id: String,
    val name: String,
    val kind: String = "shared",
    val role: String = "viewer",
    val epoch: String? = null,
    val seq: Long = 0,
    val memberCount: Int = 1,
    val createdAt: Long = 0,
)

@Serializable
data class ApiDevice(
    val id: String,
    val name: String = "",
    val platform: String = "",
    val appVersion: String? = null,
    val createdAt: Long = 0,
    val lastSeenAt: Long? = null,
    val current: Boolean = false,
)

@Serializable
data class ApiSession(
    val token: String,
    val device: ApiDevice? = null,
    val user: ApiUser,
    val spaces: List<ApiSpace> = emptyList(),
    val capabilities: JsonObject? = null,
)

@Serializable
data class ApiMeta(
    val apiVersion: Int = 0,
    val serverVersion: String? = null,
    val openSignup: Boolean = false,
    val emailVerification: String = "off",
)

@Serializable
data class ApiInvite(
    val id: String,
    val spaceId: String,
    val role: String,
    val expiresAt: Long = 0,
    val maxUses: Int = 1,
    val uses: Int = 0,
    val token: String? = null,
    val url: String? = null,
    val createdBy: ApiInviteCreator? = null,
    val createdAt: Long = 0,
)

@Serializable
data class ApiInviteCreator(val id: String = "", val name: String = "")

@Serializable
data class ApiInvitePreview(
    /** "space" (space invitation) or "signup" (sign-up invitation from an admin). */
    val kind: String = "space",
    val spaceName: String = "",
    val invitedBy: String? = null,
    val role: String = "viewer",
    val expiresAt: Long = 0,
    val valid: Boolean = false,
    val reason: String? = null,
    val signupAllowed: Boolean = false,
)

@Serializable
data class ApiMember(
    val userId: String,
    val name: String = "",
    val email: String? = null,
    val role: String = "viewer",
    val joinedAt: Long = 0,
)

@Serializable
data class ApiConnection(
    val id: String,
    val clientName: String = "",
    val clientUri: String? = null,
    val scopes: List<String> = emptyList(),
    val spaceIds: List<String> = emptyList(),
    val createdAt: Long = 0,
    val lastUsedAt: Long? = null,
)
