package com.skipupdate

import android.content.ContentProvider
import android.content.ContentValues
import android.content.Context
import android.content.pm.PackageManager
import android.database.Cursor
import android.net.Uri
import android.os.Build
import android.os.Bundle

/** What the SkipUpdate Gradle plugin (`id("com.skipupdate")`) writes in the app's manifest, as `<meta-data>`. */
internal object ManifestKeys {
    /** This build's client key: the Test key in debug builds, the Live key in release builds. */
    const val KEY = "com.skipupdate.key"

    /** false when the app starts SkipUpdate itself (`skipupdate { autoStart = false }`). */
    const val AUTO_START = "com.skipupdate.auto_start"
}

/** The app's `<meta-data>`, or null. */
internal fun manifestData(context: Context): Bundle? = try {
    val packages = context.packageManager
    val info = if (Build.VERSION.SDK_INT >= 33) {
        packages.getApplicationInfo(context.packageName, PackageManager.ApplicationInfoFlags.of(PackageManager.GET_META_DATA.toLong()))
    } else {
        @Suppress("DEPRECATION")
        packages.getApplicationInfo(context.packageName, PackageManager.GET_META_DATA)
    }
    info.metaData
} catch (e: Exception) {
    null
}

/**
 * Starts SkipUpdate when the app starts, before `Application.onCreate`, with the key the SkipUpdate Gradle plugin put
 * in the manifest. Without the plugin there's no key, so this does nothing and the app calls `SU.start` itself.
 *
 * Android creates it in the app's main process only. To leave it out: `skipupdate { autoStart = false }`.
 */
class SkipUpdateInitProvider : ContentProvider() {
    override fun onCreate(): Boolean {
        val context = context ?: return false
        try {
            val data = manifestData(context)
            val key = data?.getString(ManifestKeys.KEY)
            if (!key.isNullOrBlank() && data.getBoolean(ManifestKeys.AUTO_START, true)) SU.start(context, key)
        } catch (t: Throwable) {
            Logger.warn("Couldn't start by itself", t)
        }
        return true
    }

    override fun query(uri: Uri, projection: Array<out String>?, selection: String?, selectionArgs: Array<out String>?, sortOrder: String?): Cursor? = null

    override fun getType(uri: Uri): String? = null

    override fun insert(uri: Uri, values: ContentValues?): Uri? = null

    override fun delete(uri: Uri, selection: String?, selectionArgs: Array<out String>?): Int = 0

    override fun update(uri: Uri, values: ContentValues?, selection: String?, selectionArgs: Array<out String>?): Int = 0
}
