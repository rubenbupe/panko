package com.panko.sync

import java.net.URI

/** Detection of servers on the local network (Android 17 requires ACCESS_LOCAL_NETWORK to reach them). */
object LocalNetwork {
    const val PERMISSION = "android.permission.ACCESS_LOCAL_NETWORK"

    fun isLocalUrl(url: String): Boolean {
        val host = runCatching { URI(url.trim()).host }.getOrNull()?.lowercase()?.trim('[', ']') ?: return false
        if (host == "localhost" || host.endsWith(".local") || host.endsWith(".lan") || host.endsWith(".home.arpa")) return true
        if (!host.contains('.') && !host.contains(':')) return true // host name without a domain
        val p = host.split('.').mapNotNull { it.toIntOrNull() }
        if (p.size == 4) {
            return p[0] == 10 || p[0] == 127 || (p[0] == 192 && p[1] == 168) ||
                (p[0] == 172 && p[1] in 16..31) || (p[0] == 169 && p[1] == 254) ||
                (p[0] == 100 && p[1] in 64..127) // CGNAT / Tailscale
        }
        return host.startsWith("fe80") || host.startsWith("fc") || host.startsWith("fd")
    }
}
