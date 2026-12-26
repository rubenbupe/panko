package com.panko.account

import android.content.Context
import android.os.Build
import android.util.Log
import com.panko.app.BuildConfig
import com.panko.app.R
import com.panko.data.db.ActiveSpaceEntity
import com.panko.data.db.PankoDatabase
import com.panko.data.db.SpaceEntity
import com.panko.i18n.AppLocale
import com.panko.sync.SyncEngine
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import kotlinx.serialization.builtins.ListSerializer
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.booleanOrNull
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import kotlinx.serialization.json.longOrNull
import kotlinx.serialization.json.put
import kotlinx.serialization.json.putJsonObject
import java.util.Locale

/** Account state for the UI. */
data class AccountState(
    val serverUrl: String = "",
    val user: ApiUser? = null,
    /** The session was closed from the server (device revoked): pending notice. */
    val revoked: Boolean = false,
    /** The account was just deleted on the server: the UI asks whether to keep a copy on this device. */
    val deletedPending: Boolean = false,
) {
    val signedIn: Boolean get() = user != null
}

/** User capabilities (AR §6.6) with the clients' visibility rules. */
data class Capabilities(val json: JsonObject?, val fetchedAt: Long, val signedIn: Boolean) {
    private val ai get() = json?.get("ai")?.jsonObject

    /** Rule 1: session + user cache + less than 7 days old + ai.enabled + ai.kinds[kind]. */
    fun aiKind(kind: String): Boolean {
        if (!signedIn || json == null) return false
        if (System.currentTimeMillis() - fetchedAt > MAX_STALE_MS) return false
        if (ai?.get("enabled")?.jsonPrimitive?.booleanOrNull != true) return false
        return ai?.get("kinds")?.jsonObject?.get(kind)?.jsonPrimitive?.booleanOrNull == true
    }

    /** Remaining quota (`ai` or `video`) if it's ≤ 5 (rule 6), or null. */
    fun lowQuota(kind: String = "ai"): Pair<Long, Long?>? {
        val q = ai?.get("quota")?.jsonObject?.get(kind) as? JsonObject ?: return null
        val remaining = q["remaining"]?.jsonPrimitive?.longOrNull ?: return null
        return if (remaining <= 5) remaining to q["resetAt"]?.jsonPrimitive?.longOrNull else null
    }

    /** AI cutouts (docs/ARCHITECTURE.md §4.6): `cutout` object of the capabilities, or null (older server). */
    val cutout: JsonObject? get() = if (signedIn) json?.get("cutout") as? JsonObject else null

    /** Why AI cutouts aren't available: null = allowed; "signed_out", "not_configured" or "ai_disabled". */
    val cutoutAiReason: String? get() {
        if (!signedIn) return "signed_out"
        val c = cutout ?: return "not_configured"
        if (c["ai"]?.jsonPrimitive?.booleanOrNull == true) return null
        return if (c["reason"]?.jsonPrimitive?.contentOrNull == "ai_disabled") "ai_disabled" else "not_configured"
    }

    val mcpUrl: String? get() = json?.get("mcp")?.jsonObject?.takeIf { it["enabled"]?.jsonPrimitive?.booleanOrNull == true }
        ?.get("url")?.jsonPrimitive?.content

    companion object {
        const val MAX_STALE_MS = 7L * 24 * 3600 * 1000
    }
}

/**
 * account (docs/ARCHITECTURE.md §3, §5.9–5.10, §6.3–6.6): sign-in, sign-up, sign-out, verification, password,
 * spaces and invitations, capabilities, MCP connections. Orchestrates sync ([sync]) and the SSE stream ([events]).
 */
class AccountService(
    private val context: Context,
    private val db: PankoDatabase,
    val store: AccountStore,
    val sync: SyncEngine,
    private val scope: CoroutineScope,
) {
    private val dao = db.syncDao()
    private val _state = MutableStateFlow(loadState())
    val state: StateFlow<AccountState> = _state.asStateFlow()
    private val _capabilities = MutableStateFlow(loadCapabilities())
    val capabilities: StateFlow<Capabilities> = _capabilities.asStateFlow()
    val spaces: Flow<List<SpaceEntity>> = dao.observeSpaces()
    val activeSpace: Flow<String?> = dao.observeActiveSpace()

    val events = EventStream(this, scope)

    init {
        sync.client = { client() }
        sync.onRevoked = { handleRevoked() }
        sync.onSpaceGone = { id -> removeSpace(id) }
        sync.refreshSpaces = { refreshSpaces() }
        scope.launch { state.collect { com.panko.i18n.AppLocale.userLocale = it.user?.locale } }
    }

    private fun loadState(): AccountState {
        val user = store.userJson?.let { runCatching { ApiJson.decodeFromString(ApiUser.serializer(), it) }.getOrNull() }
        return AccountState(
            serverUrl = store.serverUrl, user = user.takeIf { store.token != null }, revoked = store.revokedNotice,
            deletedPending = store.deletedAccountPersonal != null,
        )
    }

    private fun loadCapabilities(): Capabilities {
        val user = loadState().user
        val json = store.capabilitiesJson?.takeIf { user != null && store.capabilitiesUserId == user.id }
            ?.let { runCatching { ApiJson.parseToJsonElement(it).jsonObject }.getOrNull() }
        return Capabilities(json, store.capabilitiesFetchedAt, user != null)
    }

    fun client(): ApiClient? {
        val token = store.token ?: return null
        if (store.serverUrl.isBlank()) return null
        return ApiClient(store.serverUrl, token)
    }

    private fun anonymous(serverUrl: String = store.serverUrl) = ApiClient(serverUrl, null)

    private fun requireClient(): ApiClient = client() ?: throw ApiException(401, "unauthorized", AppLocale.str(R.string.error_sign_in))

    // ------------------------------------------------------------------ authentication

    suspend fun meta(serverUrl: String): ApiMeta = io {
        ApiJson.decodeFromJsonElement(ApiMeta.serializer(), anonymous(serverUrl).get("/v1/meta")!!)
    }

    private fun deviceJson() = buildJsonObject {
        put("name", (Build.MANUFACTURER.replaceFirstChar { it.uppercase() } + " " + Build.MODEL).trim())
        put("platform", "android")
        put("appVersion", "${BuildConfig.VERSION_NAME} (${BuildConfig.VERSION_CODE})")
    }

    suspend fun login(serverUrl: String, email: String, password: String) {
        val body = buildJsonObject {
            put("email", email.trim())
            put("password", password)
            put("device", deviceJson())
            put("session", "token")
        }
        val session = io { anonymous(serverUrl).post("/v1/auth/login", body)!! }
        startSession(serverUrl, ApiJson.decodeFromJsonElement(ApiSession.serializer(), session))
    }

    suspend fun register(serverUrl: String, name: String, email: String, password: String, inviteToken: String?) {
        val body = buildJsonObject {
            put("email", email.trim())
            put("password", password)
            put("name", name.trim())
            put("locale", com.panko.i18n.AppLocale.localeTag())
            inviteToken?.let { put("inviteToken", it) }
            put("device", deviceJson())
            put("session", "token")
        }
        val session = io { anonymous(serverUrl).post("/v1/auth/register", body)!! }
        startSession(serverUrl, ApiJson.decodeFromJsonElement(ApiSession.serializer(), session))
    }

    suspend fun forgotPassword(serverUrl: String, email: String) = io {
        anonymous(serverUrl).post("/v1/auth/password/forgot", buildJsonObject { put("email", email.trim()) })
        Unit
    }

    suspend fun resendVerification() = io { requireClient().post("/v1/auth/verify-email/resend"); Unit }

    /**
     * Confirms the email with the token from the verification link (`{PUBLIC_URL}/verify-email?token=` or
     * `panko://verify-email?token=`). [serverUrl]: the link's origin when there's no server configured yet.
     */
    suspend fun verifyEmail(token: String, serverUrl: String? = null) {
        val server = store.serverUrl.ifBlank { serverUrl.orEmpty() }
        io { anonymous(server).post("/v1/auth/verify-email", buildJsonObject { put("token", token) }); Unit }
        if (_state.value.signedIn) refreshMe()
    }

    suspend fun changePassword(current: String, new: String) = io {
        requireClient().post("/v1/auth/password/change", buildJsonObject { put("currentPassword", current); put("newPassword", new) })
        Unit
    }

    /**
     * New session: saves token and user, refreshes spaces and, the first time, assigns local data to the personal
     * space with every field dirty (AR §5.9). Then syncs.
     */
    private suspend fun startSession(serverUrl: String, session: ApiSession) {
        store.serverUrl = serverUrl
        store.token = session.token
        store.deviceId = session.device?.id
        store.userJson = ApiJson.encodeToString(ApiUser.serializer(), session.user)
        store.revokedNotice = false
        session.capabilities?.let { saveCapabilities(session.user.id, it) }
        _state.value = AccountState(serverUrl = store.serverUrl, user = session.user, revoked = false)
        _capabilities.value = loadCapabilities()
        Log.i(TAG, "signed in: ${session.spaces.size} spaces")
        applySpaces(session.spaces, session.user)
        val target = dao.activeSpace()?.takeIf { id -> session.spaces.any { it.id == id } }
            ?: session.user.defaultSpaceId ?: session.user.personalSpaceId ?: session.spaces.firstOrNull()?.id
        if (target != null) {
            dao.setActive(ActiveSpaceEntity(spaceId = target))
            val personal = session.user.personalSpaceId ?: target
            sync.assignUnassigned(personal)
            Log.i(TAG, "local data assigned to $personal")
        }
        events.start()
        scope.launch { sync.syncAll() }
    }

    /**
     * Sign out (AR §5.10). [keepCopy]: personal space records become local-only and those of shared
     * spaces are deleted; otherwise everything local to the account is deleted.
     */
    suspend fun logout(keepCopy: Boolean) {
        runCatching { io { client()?.post("/v1/auth/logout") } }.onFailure { Log.w(TAG, "logout", it) }
        val personal = _state.value.user?.personalSpaceId
        for (s in dao.spaces()) {
            if (keepCopy && s.spaceId == personal) sync.detachSpace(s.spaceId) else sync.deleteSpaceData(s.spaceId)
        }
        dao.deleteAllSpaces()
        dao.clearActive()
        endSession(revoked = false)
    }

    /** 401 device_revoked: sync stops and the token is deleted; data stays visible and editable. */
    suspend fun handleRevoked() {
        if (store.token == null) return
        endSession(revoked = true)
    }

    private fun endSession(revoked: Boolean) {
        events.stop()
        store.clearSession()
        store.revokedNotice = revoked
        _state.value = AccountState(serverUrl = store.serverUrl, user = null, revoked = revoked)
        _capabilities.value = Capabilities(null, 0, false)
    }

    /** "Continue without an account" after a revocation: like signing out while keeping a copy. */
    suspend fun continueWithoutAccount() {
        val personal = store.userJson?.let { runCatching { ApiJson.decodeFromString(ApiUser.serializer(), it) }.getOrNull() }?.personalSpaceId
        for (s in dao.spaces()) if (s.spaceId == personal) sync.detachSpace(s.spaceId) else sync.deleteSpaceData(s.spaceId)
        dao.deleteAllSpaces()
        dao.clearActive()
        dismissRevoked()
    }

    fun dismissRevoked() {
        store.revokedNotice = false
        _state.value = _state.value.copy(revoked = false)
    }

    // ------------------------------------------------------------------ user and capabilities

    /**
     * Deletes the account on the server (`DELETE /v1/me`, the password confirms it). The server refuses with
     * `transfer_ownership_required` while the user is the only owner of a shared space with other members.
     * Then, like signing out, the UI asks whether to keep a copy on this device ([AccountState.deletedPending] →
     * [finishAccountDeletion]); meanwhile the session is closed and the data stays as it was.
     */
    suspend fun deleteAccount(password: String) {
        io { requireClient().delete("/v1/me", buildJsonObject { put("password", password) }) }
        store.deletedAccountPersonal = _state.value.user?.personalSpaceId.orEmpty()
        endSession(revoked = false)
        _state.value = _state.value.copy(deletedPending = true)
    }

    /**
     * After deleting the account, as [logout]: [keepCopy] keeps the personal space's records local-only; the shared
     * spaces' (and, without [keepCopy], everything the account brought) are deleted.
     */
    suspend fun finishAccountDeletion(keepCopy: Boolean) {
        val personal = store.deletedAccountPersonal?.takeIf { it.isNotEmpty() }
        for (s in dao.spaces()) if (keepCopy && s.spaceId == personal) sync.detachSpace(s.spaceId) else sync.deleteSpaceData(s.spaceId)
        dao.deleteAllSpaces()
        dao.clearActive()
        store.deletedAccountPersonal = null
        _state.value = _state.value.copy(deletedPending = false)
    }

    /** The active space as a `.panko` archive from the server (`GET /v1/me/export`), streamed into [out]. */
    suspend fun exportData(out: java.io.OutputStream) {
        val space = dao.activeSpace()
        val path = "/v1/me/export" + (space?.let { "?spaceId=$it" } ?: "")
        io { requireClient().download(path, out) }
    }

    suspend fun devices(): List<ApiDevice> = io {
        val items = requireClient().get("/v1/me/devices")!!.jsonObject["items"]!!
        ApiJson.decodeFromJsonElement(ListSerializer(ApiDevice.serializer()), items)
    }

    /** Signs out another device (its sync stops; its data stays on it). */
    suspend fun revokeDevice(id: String) = io { requireClient().delete("/v1/me/devices/$id"); Unit }

    suspend fun refreshMe() {
        val me = guard { io { requireClient().get("/v1/me")!!.jsonObject } } ?: return
        val user = ApiJson.decodeFromJsonElement(ApiUser.serializer(), me["user"]!!)
        store.userJson = ApiJson.encodeToString(ApiUser.serializer(), user)
        (me["capabilities"] as? JsonObject)?.let { saveCapabilities(user.id, it) }
        _state.value = _state.value.copy(user = user)
        _capabilities.value = loadCapabilities()
    }

    suspend fun updateProfile(name: String? = null, units: String? = null) {
        val body = buildJsonObject {
            name?.let { put("name", it) }
            units?.let { put("units", it) }
        }
        val user = guard { io { ApiJson.decodeFromJsonElement(ApiUser.serializer(), requireClient().patch("/v1/me", body)!!) } } ?: return
        store.userJson = ApiJson.encodeToString(ApiUser.serializer(), user)
        _state.value = _state.value.copy(user = user)
    }

    /** `PATCH /v1/me` with the card style and/or cutout method (docs/ARCHITECTURE.md §4.6). Throws on failure. */
    suspend fun updateCardPrefs(cardPhotos: String?, cutoutMethod: String?) {
        if (!_state.value.signedIn) return
        val body = buildJsonObject {
            cardPhotos?.let { put("cardPhotos", it) }
            cutoutMethod?.let { put("cutoutMethod", it) }
        }
        val user = io { ApiJson.decodeFromJsonElement(ApiUser.serializer(), requireClient().patch("/v1/me", body)!!) }
        store.userJson = ApiJson.encodeToString(ApiUser.serializer(), user)
        _state.value = _state.value.copy(user = user)
    }

    /** `PATCH /v1/me { cardDesign }` (docs/ARCHITECTURE.md §4.7); the answer replaces the user. Throws on failure. */
    suspend fun uploadCardDesign(value: JsonObject) {
        if (!_state.value.signedIn) throw IllegalStateException("signed out")
        val body = buildJsonObject { put("cardDesign", value) }
        val user = io { ApiJson.decodeFromJsonElement(ApiUser.serializer(), requireClient().patch("/v1/me", body)!!) }
        store.userJson = ApiJson.encodeToString(ApiUser.serializer(), user)
        _state.value = _state.value.copy(user = user)
    }

    suspend fun refreshCapabilities() {
        val user = _state.value.user ?: return
        val caps = guard { io { requireClient().get("/v1/me/capabilities")!!.jsonObject } } ?: return
        saveCapabilities(user.id, caps)
        _capabilities.value = loadCapabilities()
    }

    /** On startup / returning to the foreground: refreshes if the cache is older than ttlSec. */
    fun refreshCapabilitiesIfStale() {
        val caps = _capabilities.value
        val ttl = (caps.json?.get("ttlSec")?.jsonPrimitive?.longOrNull ?: 3600) * 1000
        if (_state.value.signedIn && System.currentTimeMillis() - caps.fetchedAt > ttl) scope.launch { runCatching { refreshCapabilities() } }
    }

    /** 403 ai_not_allowed mid-flow (rule 4): hide AI right away and refresh in the background. */
    fun markAiDisabled() {
        val json = _capabilities.value.json ?: return
        val ai = json["ai"]?.jsonObject ?: return
        val updated = JsonObject(json + ("ai" to JsonObject(ai + ("enabled" to kotlinx.serialization.json.JsonPrimitive(false)))))
        _state.value.user?.let { saveCapabilities(it.id, updated, keepFetchedAt = true) }
        _capabilities.value = loadCapabilities()
        scope.launch { runCatching { refreshCapabilities() } }
    }

    private fun saveCapabilities(userId: String, json: JsonObject, keepFetchedAt: Boolean = false) {
        store.capabilitiesJson = json.toString()
        store.capabilitiesUserId = userId
        if (!keepFetchedAt) store.capabilitiesFetchedAt = System.currentTimeMillis()
    }

    // ------------------------------------------------------------------ espacios

    suspend fun refreshSpaces() {
        val items = guard { io { requireClient().get("/v1/spaces")!!.jsonObject["items"]!!.jsonArray } } ?: return
        val spaces = ApiJson.decodeFromJsonElement(ListSerializer(ApiSpace.serializer()), items)
        applySpaces(spaces, _state.value.user)
    }

    /** Insert/update spaces; those that disappear are deleted locally (AR §5.10). */
    private suspend fun applySpaces(spaces: List<ApiSpace>, user: ApiUser?) {
        val existing = dao.spaces().associateBy { it.spaceId }
        for (s in spaces) {
            val old = existing[s.id]
            dao.upsertSpace(
                (old ?: SpaceEntity(spaceId = s.id, name = s.name, kind = s.kind, role = s.role)).copy(
                    name = s.name, kind = s.kind, role = s.role, memberCount = s.memberCount, seq = s.seq,
                ),
            )
        }
        for (gone in existing.keys - spaces.map { it.id }.toSet()) removeSpace(gone)
        store.spacesRefreshedAt = System.currentTimeMillis()
        if (dao.activeSpace() == null || spaces.none { it.id == dao.activeSpace() }) {
            (user?.personalSpaceId ?: spaces.firstOrNull()?.id)?.let { dao.setActive(ActiveSpaceEntity(spaceId = it)) }
        }
    }

    private suspend fun removeSpace(spaceId: String) {
        sync.deleteSpaceData(spaceId)
        if (dao.activeSpace() == spaceId) {
            _state.value.user?.personalSpaceId?.let { dao.setActive(ActiveSpaceEntity(spaceId = it)) }
        }
    }

    suspend fun cursorOf(spaceId: String): Long? = dao.space(spaceId)?.cursor

    suspend fun setActiveSpace(spaceId: String) {
        dao.setActive(ActiveSpaceEntity(spaceId = spaceId))
        sync.requestSync(0)
    }

    suspend fun createSpace(name: String): ApiSpace {
        val space = io { ApiJson.decodeFromJsonElement(ApiSpace.serializer(), requireClient().post("/v1/spaces", buildJsonObject { put("name", name.trim()) })!!) }
        refreshSpaces()
        return space
    }

    suspend fun renameSpace(spaceId: String, name: String) {
        io { requireClient().patch("/v1/spaces/$spaceId", buildJsonObject { put("name", name.trim()) }) }
        refreshSpaces()
    }

    suspend fun members(spaceId: String): List<ApiMember> = io {
        val o = requireClient().get("/v1/spaces/$spaceId")!!.jsonObject
        ApiJson.decodeFromJsonElement(ListSerializer(ApiMember.serializer()), o["members"] ?: kotlinx.serialization.json.JsonArray(emptyList()))
    }

    suspend fun leaveSpace(spaceId: String) {
        io { requireClient().delete("/v1/spaces/$spaceId/members/me") }
        removeSpace(spaceId)
        refreshSpaces()
    }

    suspend fun deleteSpace(spaceId: String) {
        io { requireClient().delete("/v1/spaces/$spaceId") }
        removeSpace(spaceId)
        refreshSpaces()
    }

    /** Owner only: changes a member's role (409 `last_owner` for the only owner). */
    suspend fun setMemberRole(spaceId: String, userId: String, role: String) {
        io { requireClient().patch("/v1/spaces/$spaceId/members/$userId", buildJsonObject { put("role", role) }) }
        refreshSpaces()
    }

    /** Owner only: removes a member from the space. */
    suspend fun removeMember(spaceId: String, userId: String) {
        io { requireClient().delete("/v1/spaces/$spaceId/members/$userId") }
        refreshSpaces()
    }

    /** Pending (usable) invitations of a space; editor or owner. */
    suspend fun invites(spaceId: String): List<ApiInvite> = io {
        val items = requireClient().get("/v1/spaces/$spaceId/invites")!!.jsonObject["items"]!!
        ApiJson.decodeFromJsonElement(ListSerializer(ApiInvite.serializer()), items)
    }

    suspend fun revokeInvite(spaceId: String, inviteId: String) = io { requireClient().delete("/v1/spaces/$spaceId/invites/$inviteId"); Unit }

    /** Creates an invitation (role ≤ own); returns the URL `{PUBLIC_URL}/i/{token}` (only shown once). */
    suspend fun createInvite(spaceId: String, role: String, maxUses: Int = 1, expiresInHours: Int? = null): ApiInvite = io {
        val body = buildJsonObject { put("role", role); put("maxUses", maxUses); expiresInHours?.let { put("expiresInHours", it) } }
        ApiJson.decodeFromJsonElement(ApiInvite.serializer(), requireClient().post("/v1/spaces/$spaceId/invites", body)!!)
    }

    suspend fun invitePreview(serverUrl: String, token: String): ApiInvitePreview = io {
        ApiJson.decodeFromJsonElement(ApiInvitePreview.serializer(), anonymous(serverUrl).get("/v1/invites/$token")!!)
    }

    suspend fun acceptInvite(token: String): ApiSpace {
        val space = io { ApiJson.decodeFromJsonElement(ApiSpace.serializer(), requireClient().post("/v1/invites/$token/accept")!!) }
        refreshSpaces()
        dao.setActive(ActiveSpaceEntity(spaceId = space.id))
        sync.requestSync(0)
        return space
    }

    // ------------------------------------------------------------------ conexiones MCP

    suspend fun connections(): List<ApiConnection> = io {
        val items = requireClient().get("/v1/me/connections")!!.jsonObject["items"]!!
        ApiJson.decodeFromJsonElement(ListSerializer(ApiConnection.serializer()), items)
    }

    suspend fun revokeConnection(id: String) = io { requireClient().delete("/v1/me/connections/$id"); Unit }

    // ------------------------------------------------------------------ util

    /** Authenticated calls: 401 device_revoked/unauthorized → sign out (AR §5.10). Returns null on failure. */
    private suspend fun <T> guard(block: suspend () -> T): T? = try {
        block()
    } catch (e: ApiException) {
        if (e.status == 401 && store.token != null) handleRevoked()
        Log.w(TAG, "api ${e.code}", e)
        null
    } catch (e: java.io.IOException) {
        Log.w(TAG, "red", e)
        null
    }

    private suspend fun <T> io(block: () -> T): T = withContext(Dispatchers.IO) { block() }

    /** App startup: SSE if there's a session and an initial sync. */
    fun onAppStart() {
        if (!_state.value.signedIn) return
        events.start()
        refreshCapabilitiesIfStale()
        sync.requestSync(0)
    }

    companion object {
        private const val TAG = "PankoAccount"
        const val INVITE_PREFIX = "pk_i_"

        /** Token of an email verification link: `https://…/verify-email?token=…` or `panko://verify-email?token=…`. */
        fun verifyEmailToken(uri: String?): String? {
            val u = runCatching { android.net.Uri.parse(uri?.trim() ?: return null) }.getOrNull() ?: return null
            val isLink = when (u.scheme?.lowercase()) {
                "panko" -> u.host == "verify-email"
                "http", "https" -> u.path?.trimEnd('/') == "/verify-email"
                else -> false
            }
            return if (isLink) u.getQueryParameter("token")?.takeIf { it.isNotBlank() } else null
        }

        /** Invitation token from `https://…/i/{token}` or `panko://invite/{token}`. */
        fun inviteToken(uri: String?): String? {
            if (uri == null) return null
            val m = Regex("^(?:https?://[^/]+/i/|panko://invite/)(pk_i_[A-Za-z0-9_-]{20,80})/?(?:[?#].*)?$").find(uri.trim())
            return m?.groupValues?.get(1)
        }
    }
}
