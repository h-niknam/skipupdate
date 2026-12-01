package com.skipupdate

import java.net.URI

/** One key of a payload (SPEC section 3). `value` is the raw JSON value. */
internal data class KeyEntry(
    val type: String,
    val value: Any?,
    val apply: String = "instant",
    val plural: Boolean = false,
    val options: List<String>? = null,
) {
    val nextLaunch: Boolean get() = apply == "next_launch"
}

/** A downloaded payload or the bundled defaults (same shape). Unknown fields are ignored. */
internal data class Payload(
    val release: Int,
    val environment: String,
    val languages: List<String>,
    val defaultLanguage: String,
    val publishedAt: String,
    val keys: Map<String, KeyEntry>,
) {
    companion object {
        /** Returns null when the text isn't JSON or has no `keys` object. */
        fun parse(text: String): Payload? = try {
            from(Json.parse(text))
        } catch (e: Exception) {
            null
        }

        fun from(json: Any?): Payload? {
            val root = json as? Map<*, *> ?: return null
            val rawKeys = root["keys"] as? Map<*, *> ?: return null
            val keys = LinkedHashMap<String, KeyEntry>()
            for ((name, raw) in rawKeys) {
                val key = raw as? Map<*, *> ?: continue
                val type = key["type"] as? String ?: continue
                keys[name as String] = KeyEntry(
                    type = type,
                    value = key["value"],
                    apply = key["apply"] as? String ?: "instant",
                    plural = key["plural"] == true,
                    options = (key["options"] as? List<*>)?.filterIsInstance<String>(),
                )
            }
            val languages = (root["languages"] as? List<*>)?.filterIsInstance<String>().orEmpty()
            return Payload(
                release = (root["release"] as? Number)?.toInt() ?: 0,
                environment = root["environment"] as? String ?: "",
                languages = languages,
                defaultLanguage = root["defaultLanguage"] as? String ?: languages.firstOrNull() ?: "en",
                publishedAt = root["publishedAt"] as? String ?: "",
                keys = keys,
            )
        }
    }
}

/**
 * SPEC section 5: the payload to use after [downloaded] arrives while [current] is active
 * (null = only the bundled [defaults] so far).
 *
 * Every key takes its new value right away, except `next_launch` keys the app already knows: they keep
 * the value they had at launch (the download is saved, so the next start() uses it). App fields
 * (release, languages, ...) always come from the download.
 */
internal fun applyDownload(current: Payload?, defaults: Payload?, downloaded: Payload): Payload {
    // Start from what we have, so a next_launch key keeps its launch value and a key the server
    // dropped keeps working until the next launch (the saved cache no longer has it).
    val keys = LinkedHashMap(current?.keys.orEmpty())
    for ((name, entry) in downloaded.keys) {
        val known = current?.keys?.containsKey(name) == true || defaults?.keys?.containsKey(name) == true
        if (entry.nextLaunch && known) continue
        keys[name] = entry
    }
    return downloaded.copy(keys = keys)
}

/** The client key `https://su_live_…@api.example.com` (SPEC section 2). */
internal data class ClientKey(val token: String, val baseUrl: String) {
    val environment: String get() = if (token.startsWith("su_live_")) "live" else "test"

    companion object {
        private val TOKEN = Regex("su_(test|live)_[A-Za-z0-9]{8,}")

        /** Returns null for anything that isn't `http(s)://<token>@host[:port]` with no path. */
        fun parse(key: String?): ClientKey? {
            val uri = try {
                URI(key?.trim().orEmpty())
            } catch (e: Exception) {
                return null
            }
            val scheme = uri.scheme?.lowercase()
            if (scheme != "http" && scheme != "https") return null
            val token = uri.rawUserInfo ?: return null
            if (!TOKEN.matches(token)) return null
            val host = uri.host ?: return null
            if (uri.rawPath.orEmpty() !in setOf("", "/") || uri.rawQuery != null || uri.rawFragment != null) return null
            val port = if (uri.port == -1) "" else ":${uri.port}"
            return ClientKey(token, "$scheme://$host$port")
        }
    }
}
