package com.skipupdate

import android.content.Context
import android.icu.text.PluralRules
import android.os.LocaleList
import android.util.Log
import java.io.ByteArrayOutputStream
import java.io.File
import java.io.IOException
import java.io.InputStream
import java.net.HttpURLConnection
import java.net.URL
import java.util.Locale
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.ThreadFactory

/** Logging. Debug lines only with `Options.debugLogs`; warnings (bad key, a listener that threw) always. */
internal object Logger {
    private const val TAG = "SkipUpdate"

    @Volatile var enabled = false

    fun debug(message: String) {
        if (enabled) safely { Log.d(TAG, message) }
    }

    fun warn(message: String, error: Throwable? = null) = safely { Log.w(TAG, message, error) }

    // android.util.Log is a stub in JVM unit tests; logging must never be the thing that throws.
    private inline fun safely(block: () -> Unit) {
        try {
            block()
        } catch (_: Throwable) {
        }
    }
}

/** Runs app code (listeners, callbacks). If it throws, that's logged instead of crashing the app from our code. */
internal inline fun runAppCode(block: () -> Unit) {
    try {
        block()
    } catch (t: Throwable) {
        Logger.warn("App code called by SkipUpdate threw", t)
    }
}

/** [Http] on HttpURLConnection. */
internal object UrlHttp : Http {
    private const val MAX_BYTES = 20 * 1024 * 1024

    override fun get(url: String, headers: Map<String, String>): HttpResponse {
        val connection = URL(url).openConnection() as HttpURLConnection
        try {
            connection.connectTimeout = 10_000
            connection.readTimeout = 15_000
            // Our own ETag handling must see the real 200/304, not an app-installed HttpResponseCache.
            connection.useCaches = false
            headers.forEach { (name, value) -> connection.setRequestProperty(name, value) }
            val status = connection.responseCode
            val body = if (status == 200) connection.inputStream.use { readAll(it) } else ByteArray(0)
            return HttpResponse(status, body, connection.getHeaderField("ETag"))
        } finally {
            connection.disconnect()
        }
    }

    private fun readAll(input: InputStream): ByteArray {
        val out = ByteArrayOutputStream()
        val buffer = ByteArray(16 * 1024)
        while (true) {
            val n = input.read(buffer)
            if (n < 0) return out.toByteArray()
            out.write(buffer, 0, n)
            if (out.size() > MAX_BYTES) throw IOException("Response too large")
        }
    }
}

/** [Storage] in a folder; writes go to a temp file first, so a crash never leaves half a file. */
internal class FileStorage(private val dir: File) : Storage {
    override fun read(name: String): ByteArray? = File(dir, name).takeIf { it.isFile }?.readBytes()

    override fun write(name: String, data: ByteArray) = writeAtomically(File(dir, name), data)

    override fun delete(name: String) {
        File(dir, name).delete()
    }
}

/** Keeps nothing: reads before start() (previews, tests) have only the built-in values. */
internal object NoStorage : Storage {
    override fun read(name: String): ByteArray? = null

    override fun write(name: String, data: ByteArray) {}

    override fun delete(name: String) {}
}

/**
 * [Prefs] in a SharedPreferences file. write() uses apply(): the value is in memory at once (so this run keeps it
 * even if the disk write fails) and goes to disk off the calling thread.
 */
internal class SharedPrefs(private val context: Context, private val file: String) : Prefs {
    override fun read(name: String): String? = prefs().getString(name, null)

    override fun write(name: String, value: String) = prefs().edit().putString(name, value).apply()

    // Looked up on each call (Android caches it), so a file that can't be opened throws here, where callers catch it.
    private fun prefs() = context.getSharedPreferences(file, Context.MODE_PRIVATE)
}

internal fun writeAtomically(file: File, data: ByteArray) {
    file.parentFile?.mkdirs()
    val temp = File(file.path + ".tmp")
    temp.writeBytes(data)
    if (!temp.renameTo(file)) {
        file.delete()
        if (!temp.renameTo(file)) throw IOException("Couldn't write ${file.name}")
    }
}

/** The device's preferred languages, most preferred first (`en-US`, `de-DE`, …). */
internal fun deviceLanguages(): List<String> {
    val locales = LocaleList.getDefault()
    return (0 until locales.size()).map { locales[it].toLanguageTag() }
}

private val pluralRules = ConcurrentHashMap<String, PluralRules>()

/** CLDR plural category from ICU (API 24+), with the SPEC table as a safety net. */
internal fun icuPluralCategory(language: String, count: Int): String = try {
    pluralRules.getOrPut(language) { PluralRules.forLocale(Locale.forLanguageTag(language)) }.select(count.toDouble())
} catch (e: Exception) {
    Plurals.category(language, count)
}

/** Daemon threads with a name, so they never keep a process alive and are easy to spot in traces. */
internal fun daemonThreads(name: String) = ThreadFactory { runnable ->
    Thread(runnable, name).apply { isDaemon = true }
}
