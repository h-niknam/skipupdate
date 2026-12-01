package com.skipupdate

import java.net.URLEncoder
import java.util.UUID
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.atomic.AtomicBoolean

internal const val SDK_VERSION = "0.1.0"

/** The HTTP layer the engine uses: HttpURLConnection on Android, a fake in tests. Throws on network errors. */
internal fun interface Http {
    fun get(url: String, headers: Map<String, String>): HttpResponse
}

internal class HttpResponse(val status: Int, val body: ByteArray = ByteArray(0), val etag: String? = null)

/** Small files kept between launches: a folder in noBackupFilesDir on Android, memory in tests. */
internal interface Storage {
    fun read(name: String): ByteArray?
    fun write(name: String, data: ByteArray)
    fun delete(name: String)
}

/** A few strings kept between launches: SharedPreferences on Android, memory in tests. */
internal interface Prefs {
    fun read(name: String): String?
    fun write(name: String, value: String)
}

private val UUID_V4 = Regex("[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}")

/**
 * SPEC section 4: the install id. Made on the very first start (a random UUID v4, lower case), saved under `id`,
 * then reused. If it can't be read or saved, a new one is returned anyway, for the caller to keep for this run.
 */
internal fun loadInstallId(prefs: Prefs, log: (String) -> Unit = {}): String {
    val saved = try {
        prefs.read("id")
    } catch (e: Exception) {
        log("Couldn't read the install id (${e.javaClass.simpleName})")
        null
    }
    if (saved != null && UUID_V4.matches(saved)) return saved
    val id = UUID.randomUUID().toString().lowercase()
    try {
        prefs.write("id", id)
    } catch (e: Exception) {
        log("Couldn't save the install id (${e.javaClass.simpleName}); using it for this run only")
    }
    return id
}

/** What a [Engine.fetch] did. */
internal enum class Fetch { CHANGED, UNCHANGED, NOT_MODIFIED, FAILED, BUSY, SKIPPED }

/**
 * The platform-independent SDK: cache, fetching and applying payloads (SPEC sections 4-5),
 * languages and reading values (sections 7-8). It needs no Android classes, so JVM tests cover it.
 *
 * Thread-safe: reads use immutable snapshots ([Payload] is never mutated) and fetches run one at a time.
 */
internal class Engine(
    val key: ClientKey?,
    private val defaults: Payload?,
    private val storage: Storage,
    private val http: Http,
    private val version: String,
    private val build: String,
    /** Sent as `id` with every request (SPEC section 4). */
    val installId: String,
    /** `options.country`, checked once below. */
    country: String? = null,
    private val deviceLanguages: () -> List<String> = { emptyList() },
    private val pluralCategory: (language: String, count: Int) -> String = Plurals::category,
    private val log: (String) -> Unit = {},
) {
    /** Sent as `country` (SPEC section 4): two letters A-Z, upper case. Anything else isn't sent. */
    private val countryCode: String? = country?.let { value ->
        if (value.length == 2 && value.all { it in 'A'..'Z' || it in 'a'..'z' }) value.uppercase()
        else null.also { log("Ignoring options.country \"$value\": expected two letters, like DE") }
    }

    /** Values in use: the cached payload plus instant updates. Null while there are only the bundled defaults. */
    @Volatile private var active: Payload? = null

    /** ETag of the last download, which is also what the cache holds. */
    @Volatile private var etag: String? = null

    @Volatile private var languageOverride: String? = null
    private val busy = AtomicBoolean(false)
    private val warned = ConcurrentHashMap.newKeySet<String>()

    init {
        loadCache()
        languageOverride = readText(LANGUAGE_FILE)?.trim()?.ifEmpty { null }
    }

    // ---- Fetching (SPEC section 4) ----

    /** Downloads the config once. Blocking, never throws, and never runs twice at the same time. */
    fun fetch(): Fetch {
        val key = key ?: return Fetch.SKIPPED
        if (!busy.compareAndSet(false, true)) return Fetch.BUSY
        try {
            val headers = linkedMapOf("Authorization" to "Bearer ${key.token}", "X-SU-SDK" to "android/$SDK_VERSION")
            etag?.let { headers["If-None-Match"] = it }
            val response = http.get(configUrl(key), headers)
            return when (response.status) {
                200 -> received(key, response)
                304 -> Fetch.NOT_MODIFIED
                else -> {
                    log("Config request failed with HTTP ${response.status}; keeping the current values")
                    Fetch.FAILED
                }
            }
        } catch (e: Exception) {
            log("Config request failed (${e.javaClass.simpleName}); keeping the current values")
            return Fetch.FAILED
        } finally {
            busy.set(false)
        }
    }

    internal fun configUrl(key: ClientKey): String =
        "${key.baseUrl}/v1/config?platform=android&version=${encode(version)}&build=${encode(build)}&id=${encode(installId)}" +
            countryCode?.let { "&country=$it" }.orEmpty()

    private fun received(key: ClientKey, response: HttpResponse): Fetch {
        val text = response.body.toString(Charsets.UTF_8)
        val payload = Payload.parse(text)
        if (payload == null) {
            log("Ignoring a response that isn't a SkipUpdate payload")
            return Fetch.FAILED
        }
        // Save first: the cache is what the next launch starts with (that's how next_launch keys arrive).
        val newEtag = response.etag?.trim()?.takeIf { it.isNotEmpty() && '\n' !in it && '\r' !in it }
        try {
            storage.write(cacheFile(key), "${newEtag.orEmpty()}\n$text".toByteArray(Charsets.UTF_8))
        } catch (e: Exception) {
            log("Couldn't save the payload (${e.javaClass.simpleName})")
        }
        etag = newEtag
        val before = active
        val after = applyDownload(before, defaults, payload)
        active = after
        log("Downloaded release ${payload.release}")
        return if (after != before) Fetch.CHANGED else Fetch.UNCHANGED
    }

    /** The cache file is the ETag on the first line, then the payload exactly as downloaded. */
    private fun loadCache() {
        val key = key ?: return
        val text = readText(cacheFile(key)) ?: return
        val newline = text.indexOf('\n')
        val payload = if (newline >= 0) Payload.parse(text.substring(newline + 1)) else null
        if (payload == null) {
            log("Ignoring an unreadable cache")
            return
        }
        active = payload
        etag = text.substring(0, newline).ifEmpty { null }
    }

    private fun readText(name: String): String? = try {
        storage.read(name)?.toString(Charsets.UTF_8)
    } catch (e: Exception) {
        null
    }

    // ---- App fields and language (SPEC section 7) ----

    val release: Int get() = active?.release ?: 0

    val environment: String
        get() = active?.environment?.ifEmpty { null } ?: key?.environment ?: defaults?.environment.orEmpty()

    val languages: List<String> get() = (active ?: defaults)?.languages.orEmpty()

    /** The app's choice when it made one, else the best match for the device's languages. */
    val language: String
        get() {
            languageOverride?.let { return it }
            val payload = active ?: defaults ?: return ""
            return Text.chooseLanguage(deviceLanguages(), payload.languages, payload.defaultLanguage)
        }

    /** Sets the app's language ("" = follow the device again). Returns true when the language in use changed. */
    fun setLanguage(value: String): Boolean {
        val before = language
        val tag = value.trim().replace('_', '-')
        languageOverride = if (tag.isEmpty()) null else languages.firstOrNull { Text.normalize(it) == Text.normalize(tag) } ?: tag
        return language != before
    }

    /** Saves the language choice for the next launches (a separate step, so callers can do it off the main thread). */
    fun saveLanguage() {
        try {
            val value = languageOverride
            if (value == null) storage.delete(LANGUAGE_FILE) else storage.write(LANGUAGE_FILE, value.toByteArray(Charsets.UTF_8))
        } catch (e: Exception) {
            log("Couldn't save the language (${e.javaClass.simpleName})")
        }
    }

    // ---- Reading values (SPEC section 8) ----

    fun text(name: String, args: Map<String, String>): String = read(name, "text", "") { entry, payload ->
        val template = when (val value = translation(entry, payload)?.second) {
            is String -> value
            is Map<*, *> -> value["other"] as? String // a plural text read without a count
            else -> null
        }
        template?.let { Text.format(it, args) }
    }

    fun plural(name: String, count: Int, args: Map<String, String>): String = read(name, "text", "") { entry, payload ->
        val (language, value) = translation(entry, payload) ?: return@read null
        val template = when (value) {
            is String -> value
            // The category follows the language of the text actually used, which may be a fallback language.
            is Map<*, *> -> value[pluralCategory(language, count)] as? String ?: value["other"] as? String
            else -> null
        }
        template?.let { Text.format(it, mapOf("count" to count.toString()) + args) }
    }

    fun constant(name: String): String = read(name, "string", "") { entry, _ -> entry.value as? String }

    fun url(name: String): String = read(name, "url", "") { entry, _ -> entry.value as? String }

    fun bool(name: String): Boolean = read(name, "bool", false) { entry, _ -> entry.value as? Boolean }

    fun int(name: String): Int = read(name, "int", 0) { entry, _ ->
        when (val v = entry.value) {
            is Long -> if (v in Int.MIN_VALUE..Int.MAX_VALUE) v.toInt() else null
            is Double -> if (v % 1.0 == 0.0 && v >= Int.MIN_VALUE && v <= Int.MAX_VALUE) v.toInt() else null
            else -> null
        }
    }

    fun float(name: String): Double = read(name, "float", 0.0) { entry, _ ->
        (entry.value as? Number)?.toDouble()?.takeIf { it.isFinite() }
    }

    /** ARGB; 0 (transparent) when there's no usable value. */
    fun color(name: String, dark: Boolean): Int = read(name, "color", 0) { entry, _ -> Colors.pick(entry.value, dark) }

    fun size(name: String): SUSizeValue = read(name, "size", SUSizeValue.Wrap) { entry, _ -> SUSizeValue.parse(entry.value) }

    fun scale(name: String): SUScaleValue = read(name, "scale", SUScaleValue.FIT) { entry, _ -> SUScaleValue.parse(entry.value) }

    fun enumValue(name: String): String = read(name, "enum", "") { entry, _ ->
        (entry.value as? String)?.takeIf { entry.options.isNullOrEmpty() || it in entry.options }
    }

    fun image(name: String): SUImageValue = read(name, "image", SUImageValue.NONE) { entry, _ ->
        SUImageValue.parse(entry.value, key?.baseUrl)
    }

    private fun translation(entry: KeyEntry, payload: Payload) = Text.translation(entry.value, language, payload.defaultLanguage)

    /**
     * The lookup chain: active payload → bundled defaults → [fallback]. An entry of another type, or with a
     * value that can't be used, counts as missing. Falling back logs one warning per key.
     */
    private inline fun <T : Any> read(name: String, type: String, fallback: T, resolve: (KeyEntry, Payload) -> T?): T {
        for (payload in arrayOf(active, defaults)) {
            val entry = payload?.keys?.get(name) ?: continue
            if (entry.type == type) resolve(entry, payload)?.let { return it }
        }
        if (warned.add(name)) log("No usable $type value for $name; using the fallback")
        return fallback
    }

    private companion object {
        const val LANGUAGE_FILE = "language"

        /** Per token, so Test and Live values never mix. Tokens are `su_(test|live)_[A-Za-z0-9]+`: safe file names. */
        fun cacheFile(key: ClientKey) = "cache-${key.token}"

        fun encode(value: String): String = URLEncoder.encode(value, "UTF-8")
    }
}
