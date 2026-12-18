package com.panko.account

import android.content.Context
import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import android.util.Base64
import com.panko.app.BuildConfig
import com.panko.sync.Hlc
import java.security.KeyStore
import javax.crypto.Cipher
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey
import javax.crypto.spec.GCMParameterSpec

/**
 * account data on the device (SharedPreferences `panko_account`).
 * The device token is stored encrypted with AES-GCM and an Android Keystore key (no new dependencies; AR §3.3).
 * Also: cached user and capabilities (AR §6.6 rule 3) and HLC clock state (AR §4.4).
 */
class AccountStore(context: Context) {
    private val prefs = context.getSharedPreferences("panko_account", Context.MODE_PRIVATE)

    var serverUrl: String
        get() = prefs.getString("serverUrl", null) ?: DEFAULT_SERVER
        set(value) = prefs.edit().putString("serverUrl", ApiClient.normalizeBase(value)).apply()

    var token: String?
        get() = prefs.getString("token", null)?.let { runCatching { decrypt(it) }.getOrNull() }
        set(value) {
            if (value == null) prefs.edit().remove("token").apply()
            else prefs.edit().putString("token", encrypt(value)).apply()
        }

    var userJson: String?
        get() = prefs.getString("user", null)
        set(value) = prefs.edit().putString("user", value).apply()

    var deviceId: String?
        get() = prefs.getString("deviceId", null)
        set(value) = prefs.edit().putString("deviceId", value).apply()

    /** Cached capabilities: JSON + userId + fetchedAt (local clock). */
    var capabilitiesJson: String?
        get() = prefs.getString("caps", null)
        set(value) = prefs.edit().putString("caps", value).apply()
    var capabilitiesUserId: String?
        get() = prefs.getString("capsUser", null)
        set(value) = prefs.edit().putString("capsUser", value).apply()
    var capabilitiesFetchedAt: Long
        get() = prefs.getLong("capsAt", 0)
        set(value) = prefs.edit().putLong("capsAt", value).apply()

    /** The session was closed from the server (device_revoked): pending notice. */
    var revokedNotice: Boolean
        get() = prefs.getBoolean("revoked", false)
        set(value) = prefs.edit().putBoolean("revoked", value).apply()

    /**
     * The account was deleted on the server and the user hasn't chosen yet whether to keep a copy on this device:
     * the id of its personal space ("" if it had none). null = nothing pending.
     */
    var deletedAccountPersonal: String?
        get() = prefs.getString("deletedPersonal", null)
        set(value) = prefs.edit().apply { if (value == null) remove("deletedPersonal") else putString("deletedPersonal", value) }.apply()

    /** `type:id` → revisionId of local restores not yet pushed (sent as the change's `restoredFrom`). JSON object. */
    var pendingRestoredJson: String?
        get() = prefs.getString("pendingRestored", null)
        set(value) = prefs.edit().putString("pendingRestored", value).apply()

    var spacesRefreshedAt: Long
        get() = prefs.getLong("spacesAt", 0)
        set(value) = prefs.edit().putLong("spacesAt", value).apply()

    // ---- HLC clock (nodeId per install; doesn't change on sign-in/sign-out) ----

    val nodeId: String
        get() = prefs.getString("hlcNode", null) ?: Hlc.randomNode().also { prefs.edit().putString("hlcNode", it).apply() }

    fun loadClock(): Hlc {
        val clock = Hlc(nodeId, maxRemote = prefs.getString("hlcMaxRemote", null) ?: Hlc.ZERO)
        clock.restore(prefs.getLong("hlcWall", 0), prefs.getInt("hlcCounter", 0))
        return clock
    }

    fun saveClock(clock: Hlc, offsetMs: Long) {
        prefs.edit()
            .putLong("hlcWall", clock.wall)
            .putInt("hlcCounter", clock.counter)
            .putString("hlcMaxRemote", clock.maxRemote)
            .putLong("clockOffsetMs", offsetMs)
            .apply()
    }

    val clockOffsetMs: Long get() = prefs.getLong("clockOffsetMs", 0)

    fun clearSession() {
        prefs.edit()
            .remove("token").remove("user").remove("deviceId")
            .remove("caps").remove("capsUser").remove("capsAt").remove("spacesAt")
            .apply()
    }

    // ---- cifrado ----

    private fun key(): SecretKey {
        val ks = KeyStore.getInstance("AndroidKeyStore").apply { load(null) }
        (ks.getEntry(KEY_ALIAS, null) as? KeyStore.SecretKeyEntry)?.let { return it.secretKey }
        val gen = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, "AndroidKeyStore")
        gen.init(
            KeyGenParameterSpec.Builder(KEY_ALIAS, KeyProperties.PURPOSE_ENCRYPT or KeyProperties.PURPOSE_DECRYPT)
                .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
                .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
                .setKeySize(256)
                .build(),
        )
        return gen.generateKey()
    }

    private fun encrypt(plain: String): String {
        val cipher = Cipher.getInstance("AES/GCM/NoPadding")
        cipher.init(Cipher.ENCRYPT_MODE, key())
        val out = cipher.iv + cipher.doFinal(plain.toByteArray(Charsets.UTF_8))
        return Base64.encodeToString(out, Base64.NO_WRAP)
    }

    private fun decrypt(stored: String): String {
        val data = Base64.decode(stored, Base64.NO_WRAP)
        val cipher = Cipher.getInstance("AES/GCM/NoPadding")
        cipher.init(Cipher.DECRYPT_MODE, key(), GCMParameterSpec(128, data, 0, 12))
        return String(cipher.doFinal(data, 12, data.size - 12), Charsets.UTF_8)
    }

    companion object {
        private const val KEY_ALIAS = "panko_device_token"

        /** Default server: in debug, the Mac's Docker one as seen from the emulator. */
        val DEFAULT_SERVER: String = if (BuildConfig.DEBUG) "http://10.0.2.2:8080" else ""
    }
}
