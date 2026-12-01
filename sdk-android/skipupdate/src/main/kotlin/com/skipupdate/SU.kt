package com.skipupdate

import android.app.Activity
import android.app.Application
import android.content.Context
import android.os.Build
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.os.SystemClock
import java.io.File
import java.io.IOException
import java.lang.ref.WeakReference
import java.util.Locale
import java.util.concurrent.CopyOnWriteArrayList
import java.util.concurrent.ExecutorService
import java.util.concurrent.Executors

/**
 * SkipUpdate: texts, colors, sizes, images, flags and numbers that a team changes in the SkipUpdate
 * panel, without an app update.
 *
 * ```
 * SU.start(this, "https://su_live_…@api.example.com") // once: Application.onCreate or Activity.onCreate
 * title.text = SUString.HOME_TITLE                    // generated constants read through SU
 * SU.addListener { render() }                         // values changed (main thread)
 * ```
 *
 * With the SkipUpdate Gradle plugin (`id("com.skipupdate")`) it starts by itself, with the build's key from the
 * manifest. Jetpack Compose redraws by itself when values change ([Redraw]); views use [addListener].
 *
 * Values come from the last download (cached per token), then the bundled `assets/su-defaults.json`,
 * then the type's fallback. Nothing here throws.
 */
object SU {
    /** SDK version, sent as `X-SU-SDK: android/<version>`. */
    const val VERSION = SDK_VERSION

    /** Options for [start]. */
    data class Options @JvmOverloads constructor(
        /** App version sent to the server. Default: the app's versionName. */
        val version: String? = null,
        /** App build sent to the server. Default: the app's longVersionCode. */
        val build: String? = null,
        /** Seconds between fetches while the app is in the foreground (at least 30). */
        val refreshIntervalSeconds: Long = 300,
        /** The bundled defaults in the app's assets. */
        val defaultsAsset: String = "su-defaults.json",
        /** Logs what the SDK does, with the tag "SkipUpdate". */
        val debugLogs: Boolean = false,
        /**
         * The user's country as a two-letter code ("DE"), for country rules. Sent upper case; anything else is
         * ignored. Default: the server uses the country of the IP address.
         */
        val country: String? = null,
    )

    /** Told when values change. Always called on the main thread. */
    fun interface Listener {
        fun onChange()
    }

    // start() fetches and so does coming to the foreground; when both happen at launch, one request is enough.
    private const val FOREGROUND_DEBOUNCE_MS = 5_000L

    @Volatile private var engine: Engine? = null
    @Volatile private var startedWith: Pair<String, Options>? = null
    @Volatile private var appContext: Context? = null
    @Volatile private var currentActivity: WeakReference<Activity>? = null
    @Volatile private var lastFetchAt = 0L
    private val listeners = CopyOnWriteArrayList<Listener>()
    private val main by lazy { Handler(Looper.getMainLooper()) }
    private val worker: ExecutorService by lazy { Executors.newSingleThreadExecutor(daemonThreads("SkipUpdate")) }

    @Volatile private var intervalMs = 300_000L
    private var lifecycleRegistered = false // guarded by @Synchronized registerLifecycle
    private var runInstallId: String? = null // guarded by @Synchronized installIdForThisRun

    // Main thread only (activity callbacks).
    private var startedActivities = 0
    private var changingConfiguration = false

    // At most one request runs and one waits; callers that arrive meanwhile share the waiting one.
    private val fetchLock = Any()
    private var fetchQueued = false
    private val fetchCallbacks = ArrayList<(Boolean) -> Unit>()

    /**
     * Starts SkipUpdate with the client key from the panel (`https://su_live_…@api.example.com`).
     * Loads the bundled defaults and the cached download, then fetches in the background. Calling it
     * again with the same key and options does nothing; another key switches to it.
     */
    @JvmStatic
    @JvmOverloads
    fun start(context: Context, clientKey: String, options: Options = Options()) = guard(Unit) {
        if (startedWith == clientKey to options) return@guard
        val app = context.applicationContext ?: context
        Logger.enabled = options.debugLogs
        val key = ClientKey.parse(clientKey)
        if (key == null) Logger.warn("Invalid client key: using the bundled defaults only. Expected https://su_live_…@host[:port]")
        val (version, build) = appVersion(app, options)
        val restarting = engine != null
        appContext = app
        if (context is Activity) currentActivity = WeakReference(context)
        engine = Engine(
            key = key,
            defaults = loadDefaults(app, options.defaultsAsset),
            storage = FileStorage(File(app.noBackupFilesDir, "skipupdate")),
            http = UrlHttp,
            version = version,
            build = build,
            installId = installIdForThisRun(app),
            country = options.country,
            deviceLanguages = ::deviceLanguages,
            pluralCategory = ::icuPluralCategory,
            log = Logger::debug,
        )
        startedWith = clientKey to options
        intervalMs = options.refreshIntervalSeconds.coerceAtLeast(30) * 1000
        // Right away (not posted): when start() runs in Activity.onCreate, that Activity's onStart must be counted.
        registerLifecycle(app)
        Logger.debug("Started: ${key?.environment ?: "no key"}, version $version, build $build")
        fetch(null)
        if (restarting) notifyListeners() else main.post { guard(Unit) { Redraw.changed() } }
    }

    /**
     * Starts SkipUpdate with the key the SkipUpdate Gradle plugin put in the app's manifest: the Test key in debug
     * builds, the Live key in release builds. The plugin already does this when the app starts. Call it yourself for
     * other [options] (in Application.onCreate), or when you turned that off with `skipupdate { autoStart = false }`.
     */
    @JvmStatic
    @JvmOverloads
    fun start(context: Context, options: Options = Options()) = guard(Unit) {
        val key = manifestData(context)?.getString(ManifestKeys.KEY)
        if (key.isNullOrBlank()) {
            Logger.warn("No key in the app's manifest. Add the SkipUpdate Gradle plugin, id(\"com.skipupdate\"), or call SU.start(context, key).")
            return@guard
        }
        start(context, key, options)
    }

    /** Fetches now (pull-to-refresh, tests). [onDone] runs on the main thread, with true when values changed. */
    @JvmStatic
    @JvmOverloads
    fun refresh(onDone: ((changed: Boolean) -> Unit)? = null) = guard(Unit) { fetch(onDone) }

    @JvmStatic
    fun addListener(listener: Listener) {
        listeners.addIfAbsent(listener)
    }

    @JvmStatic
    fun removeListener(listener: Listener) {
        listeners.remove(listener)
    }

    /**
     * The language texts are shown in: the first device language the app has, else its default language.
     * Set it to choose one (saved for the next launches, notifies listeners), or set "" to follow the device again.
     */
    @JvmStatic
    var language: String
        get() = read("") { current()?.language ?: "" }
        set(value) = guard(Unit) {
            val e = engine ?: return@guard
            val changed = e.setLanguage(value)
            worker.execute { guard(Unit) { e.saveLanguage() } }
            if (changed) notifyListeners()
        }

    /** The languages the app has, from the panel. */
    @JvmStatic
    val languages: List<String> get() = read(emptyList()) { current()?.languages.orEmpty() }

    /** The release in use; 0 while there are only the bundled defaults. */
    @JvmStatic
    val release: Int get() = read(0) { engine?.release ?: 0 }

    /** "test" or "live". */
    @JvmStatic
    val environment: String get() = guard("") { engine?.environment ?: "" }

    /**
     * This app install's random id (a lower-case UUID), sent with every request so a rollout ("10% of users")
     * keeps the same users. Made on the first start and kept until the app is uninstalled. "" before [start].
     */
    @JvmStatic
    val installId: String get() = guard("") { engine?.installId ?: "" }

    // ---- Values. Used by the generated SUString, SUColor, ... objects. ----

    /** A text in the current language, with `{name}` placeholders filled from [args]. */
    @JvmStatic
    fun string(key: String, vararg args: Pair<String, Any?>): String = read("") { current()?.text(key, args.toMap()) ?: "" }

    /** A plural text for [count] (also filled into `{count}`). */
    @JvmStatic
    fun plural(key: String, count: Int, vararg args: Pair<String, Any?>): String =
        read("") { current()?.plural(key, count, args.toMap()) ?: "" }

    @JvmStatic
    fun constant(key: String): String = read("") { current()?.constant(key) ?: "" }

    @JvmStatic
    fun url(key: String): String = read("") { current()?.url(key) ?: "" }

    @JvmStatic
    fun bool(key: String): Boolean = read(false) { current()?.bool(key) ?: false }

    @JvmStatic
    fun int(key: String): Int = read(0) { current()?.int(key) ?: 0 }

    @JvmStatic
    fun float(key: String): Double = read(0.0) { current()?.float(key) ?: 0.0 }

    /** ARGB for the current light/dark mode (of the visible Activity, else the app); 0 = transparent when missing. */
    @JvmStatic
    fun color(key: String): Int = read(0) { current()?.color(key, isDark(currentActivity?.get() ?: appContext)) ?: 0 }

    /** ARGB for [context]'s light/dark mode. */
    @JvmStatic
    fun color(key: String, context: Context): Int = read(0) { current()?.color(key, isDark(context)) ?: 0 }

    @JvmStatic
    fun size(key: String): SUSizeValue = read(SUSizeValue.Wrap) { current()?.size(key) ?: SUSizeValue.Wrap }

    @JvmStatic
    fun scale(key: String): SUScaleValue = read(SUScaleValue.FIT) { current()?.scale(key) ?: SUScaleValue.FIT }

    @JvmStatic
    fun enumValue(key: String): String = read("") { current()?.enumValue(key) ?: "" }

    @JvmStatic
    fun image(key: String): SUImageValue = read(SUImageValue.NONE) { current()?.image(key) ?: SUImageValue.NONE }

    // ---- Internals ----

    /** JVM tests: read through [engine] without Android. */
    internal fun install(engine: Engine?) {
        this.engine = engine
        startedWith = null
    }

    /**
     * Where reads come from: the started engine, else the built-in values. The app hasn't started in Android Studio's
     * Compose previews and in JVM tests, so nothing called [start] there; debug builds still have the values built in.
     */
    private fun current(): Engine? = engine ?: notStarted()

    /** The built-in values of debug builds, read once (null in release builds and without the plugin). */
    @Volatile private var builtIn: Engine? = null
    @Volatile private var builtInLoaded = false

    /** JVM tests replace it, then call [forgetBuiltIn]. */
    internal var builtInJson: () -> String? = ::pluginBuiltInJson

    internal fun forgetBuiltIn() {
        builtIn = null
        builtInLoaded = false
    }

    private fun notStarted(): Engine? {
        if (!builtInLoaded) {
            synchronized(this) {
                if (!builtInLoaded) {
                    builtIn = builtInEngine(builtInJson())
                    builtInLoaded = true
                }
            }
        }
        return builtIn
    }

    /** Only the built-in values: no key, no downloads, nothing saved. */
    internal fun builtInEngine(json: String?): Engine? {
        val payload = json?.let(Payload::parse) ?: return null
        return Engine(
            key = null,
            defaults = payload,
            storage = NoStorage,
            http = { _, _ -> throw IOException("not started") },
            version = "0.0.0",
            build = "0",
            installId = "",
            deviceLanguages = { previewLanguages() },
            pluralCategory = ::icuPluralCategory,
            log = Logger::debug,
        )
    }

    /** The device languages; on a plain JVM (tests), Android's classes aren't there, so Java's default locale. */
    private fun previewLanguages(): List<String> = try {
        deviceLanguages()
    } catch (t: Throwable) {
        listOf(Locale.getDefault().toLanguageTag())
    }

    /**
     * The SkipUpdate Gradle plugin puts the built-in values in debug builds' code too, as SUBuiltIn, since previews
     * and JVM tests have no Context to read assets/su-defaults.json with. Looked up by name: release builds and apps
     * without the plugin don't have it.
     */
    private fun pluginBuiltInJson(): String? =
        // The SDK's class loader, else the thread's: previews may load the app's classes with another one.
        listOfNotNull(SU::class.java.classLoader, Thread.currentThread().contextClassLoader).firstNotNullOfOrNull { loader ->
            try {
                Class.forName(BUILT_IN_CLASS, true, loader).getMethod("json").invoke(null) as? String
            } catch (t: Throwable) {
                null
            }
        }

    private const val BUILT_IN_CLASS = "com.skipupdate.builtin.SUBuiltIn"

    // Also runs from activity callbacks and the timer, so it guards itself.
    private fun fetch(onDone: ((Boolean) -> Unit)?) = guard(Unit) {
        if (engine?.key == null) {
            onDone?.let { main.post { runAppCode { it(false) } } }
            return@guard
        }
        lastFetchAt = SystemClock.elapsedRealtime()
        synchronized(fetchLock) {
            onDone?.let(fetchCallbacks::add)
            if (fetchQueued) return@guard
            fetchQueued = true
        }
        worker.execute {
            val callbacks = synchronized(fetchLock) {
                fetchQueued = false
                fetchCallbacks.toList().also { fetchCallbacks.clear() }
            }
            val e = engine
            val changed = guard(false) { e != null && e.fetch() == Fetch.CHANGED }
            if (changed && e === engine) notifyListeners() // not for an engine replaced by start() meanwhile
            if (callbacks.isNotEmpty()) main.post { callbacks.forEach { runAppCode { it(changed) } } }
        }
    }

    /**
     * SPEC section 4: SharedPreferences file "skipupdate", key "id". Loaded once per process, so Test and Live share
     * it and it stays the same for this run even when it couldn't be saved.
     */
    @Synchronized
    private fun installIdForThisRun(app: Context): String =
        runInstallId ?: loadInstallId(SharedPrefs(app, "skipupdate"), Logger::debug).also { runInstallId = it }

    @Synchronized
    private fun registerLifecycle(app: Context) {
        if (lifecycleRegistered) return
        lifecycleRegistered = true
        (app as? Application)?.registerActivityLifecycleCallbacks(Lifecycle)
    }

    private fun notifyListeners() {
        main.post {
            guard(Unit) { Redraw.changed() }
            listeners.forEach { runAppCode { it.onChange() } }
        }
    }

    private fun loadDefaults(context: Context, asset: String): Payload? {
        val text = try {
            context.assets.open(asset).use { it.readBytes().toString(Charsets.UTF_8) }
        } catch (e: IOException) {
            Logger.debug("No bundled defaults at assets/$asset")
            return null
        }
        return Payload.parse(text) ?: null.also { Logger.debug("assets/$asset isn't a SkipUpdate payload") }
    }

    /** SPEC section 4: versionName and longVersionCode, unless the options override them. */
    private fun appVersion(context: Context, options: Options): Pair<String, String> {
        var version = options.version
        var build = options.build
        if (version == null || build == null) {
            try {
                @Suppress("DEPRECATION")
                val info = context.packageManager.getPackageInfo(context.packageName, 0)
                @Suppress("DEPRECATION")
                val code = if (Build.VERSION.SDK_INT >= 28) info.longVersionCode else info.versionCode.toLong()
                version = version ?: info.versionName
                build = build ?: code.toString()
            } catch (e: Exception) {
                Logger.debug("Couldn't read the app version")
            }
        }
        return (version ?: "0.0.0") to (build ?: "0")
    }

    private val tick = Runnable {
        fetch(null)
        scheduleTick()
    }

    private fun scheduleTick() {
        main.removeCallbacks(tick)
        main.postDelayed(tick, intervalMs)
    }

    /** Foreground = at least one started Activity. A configuration change (rotation, dark mode) isn't a new visit. */
    private object Lifecycle : Application.ActivityLifecycleCallbacks {
        override fun onActivityCreated(activity: Activity, savedInstanceState: Bundle?) {
            currentActivity = WeakReference(activity)
        }

        override fun onActivityStarted(activity: Activity) {
            currentActivity = WeakReference(activity)
            if (++startedActivities != 1) return
            if (changingConfiguration) {
                changingConfiguration = false
                return
            }
            if (SystemClock.elapsedRealtime() - lastFetchAt > FOREGROUND_DEBOUNCE_MS) fetch(null)
            scheduleTick()
        }

        override fun onActivityResumed(activity: Activity) {
            currentActivity = WeakReference(activity)
        }

        override fun onActivityPaused(activity: Activity) {}

        override fun onActivityStopped(activity: Activity) {
            if (startedActivities == 0 || --startedActivities != 0) return
            if (activity.isChangingConfigurations) changingConfiguration = true else main.removeCallbacks(tick)
        }

        override fun onActivitySaveInstanceState(activity: Activity, outState: Bundle) {}

        override fun onActivityDestroyed(activity: Activity) {
            if (currentActivity?.get() === activity) currentActivity = null
        }
    }

    private fun Array<out Pair<String, Any?>>.toMap(): Map<String, String> =
        if (isEmpty()) emptyMap() else associate { (name, value) -> name to value.toString() }

    /** Reading a value: Compose then redraws what used it when values change. */
    private inline fun <T> read(fallback: T, block: () -> T): T = guard(fallback) {
        Redraw.read()
        block()
    }

    private inline fun <T> guard(fallback: T, block: () -> T): T = try {
        block()
    } catch (t: Throwable) {
        Logger.debug("Unexpected error: $t")
        fallback
    }
}
