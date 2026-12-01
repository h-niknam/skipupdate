package com.skipupdate

import android.content.Context
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.os.Handler
import android.os.Looper
import android.util.LruCache
import android.widget.ImageView
import java.io.File
import java.io.IOException
import java.util.WeakHashMap
import java.util.concurrent.Executors

/** Loads SkipUpdate images: memory → bundled `assets/su-assets/<id>` → disk cache → network. */
internal object ImageLoader {
    private val main by lazy { Handler(Looper.getMainLooper()) }
    private val pool by lazy { Executors.newFixedThreadPool(2, daemonThreads("SkipUpdate images")) }

    private val memory by lazy {
        object : LruCache<String, Bitmap>((Runtime.getRuntime().maxMemory() / 16).toInt()) {
            override fun sizeOf(key: String, value: Bitmap) = value.byteCount // the budget is in bytes
        }
    }

    /** The image each view should end up with, so a slow load never overwrites a newer one. Main thread only. */
    private val wanted = WeakHashMap<ImageView, String>()

    fun load(image: SUImageValue, view: ImageView) = quietly {
        if (Looper.myLooper() == Looper.getMainLooper()) show(image, view) else main.post { quietly { show(image, view) } }
    }

    private fun show(image: SUImageValue, view: ImageView) {
        val id = image.id(isDark(view.context)) ?: return
        val cached = memory.get(id)
        if (cached != null) {
            wanted.remove(view)
            view.setImageBitmap(cached)
            return
        }
        wanted[view] = id
        fetch(view.context.applicationContext, image, id) { bitmap ->
            if (wanted[view] == id) {
                wanted.remove(view)
                if (bitmap != null) view.setImageBitmap(bitmap)
            }
        }
    }

    fun load(image: SUImageValue, context: Context, onResult: (Bitmap?) -> Unit) = quietly {
        val id = image.id(isDark(context))
        if (id == null) main.post { runAppCode { onResult(null) } } else fetch(context.applicationContext, image, id, onResult)
    }

    private fun fetch(context: Context, image: SUImageValue, id: String, done: (Bitmap?) -> Unit) {
        pool.execute {
            val bitmap = try {
                memory.get(id) ?: bytes(context, image, id)?.let { decode(it, context) }?.also { memory.put(id, it) }
            } catch (t: Throwable) {
                Logger.debug("Couldn't load image $id (${t.javaClass.simpleName})")
                null
            }
            main.post { runAppCode { done(bitmap) } }
        }
    }

    private fun bytes(context: Context, image: SUImageValue, id: String): ByteArray? {
        try {
            return context.assets.open("su-assets/$id").use { it.readBytes() }
        } catch (_: IOException) {
            // Not bundled with the app.
        }
        val file = File(context.cacheDir, "skipupdate/assets/$id")
        if (file.isFile) return file.readBytes() // assets never change, so a cached file is always current
        val url = image.assetUrl(id) ?: return null
        val response = UrlHttp.get(url, emptyMap())
        if (response.status != 200) {
            Logger.debug("Image $id: HTTP ${response.status}")
            return null
        }
        try {
            writeAtomically(file, response.body)
        } catch (e: IOException) {
            Logger.debug("Couldn't cache image $id")
        }
        return response.body
    }

    /** Decodes, halving big images until they're about the screen's size. */
    private fun decode(bytes: ByteArray, context: Context): Bitmap? {
        val bounds = BitmapFactory.Options().apply { inJustDecodeBounds = true }
        BitmapFactory.decodeByteArray(bytes, 0, bytes.size, bounds)
        val metrics = context.resources.displayMetrics
        val maxSide = maxOf(metrics.widthPixels, metrics.heightPixels, 1)
        var sample = 1
        while (bounds.outWidth / (sample * 2) >= maxSide || bounds.outHeight / (sample * 2) >= maxSide) sample *= 2
        return BitmapFactory.decodeByteArray(bytes, 0, bytes.size, BitmapFactory.Options().apply { inSampleSize = sample })
    }

    // Public entry points never throw (they're reached through SUImageValue.load).
    private inline fun quietly(block: () -> Unit) {
        try {
            block()
        } catch (t: Throwable) {
            Logger.debug("Image loading failed (${t.javaClass.simpleName})")
        }
    }
}
