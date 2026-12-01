package com.skipupdate

import android.content.Context
import android.content.res.Configuration
import android.graphics.Bitmap
import android.view.ViewGroup
import android.widget.ImageView
import java.util.Objects
import kotlin.math.roundToInt

/** A size from SkipUpdate (SPEC section 1): dp, fill the parent, or fit the content. */
sealed class SUSizeValue {
    /** A fixed size in dp. */
    data class Points(val dp: Float) : SUSizeValue()

    /** Fill the parent (`MATCH_PARENT`). */
    data object Fill : SUSizeValue()

    /** Fit the content (`WRAP_CONTENT`). */
    data object Wrap : SUSizeValue()

    /** Pixels on [context]'s screen. [Fill] and [Wrap] have no fixed length, so they give 0. */
    fun toPx(context: Context): Int = toPx(context.resources.displayMetrics.density)

    /** A `LayoutParams` width or height: `MATCH_PARENT`, `WRAP_CONTENT` or pixels. */
    fun layoutParam(context: Context): Int = layoutParam(context.resources.displayMetrics.density)

    internal fun toPx(density: Float): Int = if (this is Points) (dp * density).roundToInt() else 0

    internal fun layoutParam(density: Float): Int = when (this) {
        is Points -> toPx(density)
        Fill -> ViewGroup.LayoutParams.MATCH_PARENT
        Wrap -> ViewGroup.LayoutParams.WRAP_CONTENT
    }

    internal companion object {
        /** A number (dp), "fill" or "wrap". Negative sizes are rejected: as pixels they'd read as MATCH_PARENT/WRAP_CONTENT. */
        fun parse(value: Any?): SUSizeValue? = when (value) {
            "fill" -> Fill
            "wrap" -> Wrap
            is Number -> value.toFloat().takeIf { it.isFinite() && it >= 0f }?.let { Points(it) }
            else -> null
        }
    }
}

/** How an image fits its frame (SPEC section 1). */
enum class SUScaleValue(val raw: String) {
    FIT("fit"),
    FILL("fill"),
    STRETCH("stretch"),
    CENTER("center");

    /** The matching `ImageView.ScaleType`. */
    val scaleType: ImageView.ScaleType
        get() = when (this) {
            FIT -> ImageView.ScaleType.FIT_CENTER
            FILL -> ImageView.ScaleType.CENTER_CROP
            STRETCH -> ImageView.ScaleType.FIT_XY
            CENTER -> ImageView.ScaleType.CENTER
        }

    internal companion object {
        fun parse(value: Any?): SUScaleValue? = entries.firstOrNull { it.raw == value }
    }
}

/**
 * An image from SkipUpdate: an asset for light mode and optionally one for dark mode.
 * Assets never change, so loaded images are cached in memory and on disk for good.
 */
class SUImageValue internal constructor(
    /** The light mode asset id, or null when there is no image (the key is missing). */
    val lightId: String?,
    /** The dark mode asset id, or null when the light image is used in dark mode too. */
    val darkId: String?,
    private val baseUrl: String?,
) {
    /** URL of the light image (null without an image, or without a valid client key). */
    val lightUrl: String? get() = assetUrl(lightId)

    /** URL of the dark image, or of the light one when there's no separate dark image. */
    val darkUrl: String? get() = assetUrl(darkId ?: lightId)

    /** The URL for [context]'s current light/dark mode. */
    fun url(context: Context): String? = if (isDark(context)) darkUrl else lightUrl

    /**
     * Shows the image for the view's light/dark mode in [imageView]: from memory, the app's bundled
     * `assets/su-assets/`, the disk cache or the network. The view keeps what it shows until the image
     * is ready, and when it can't be loaded. Call it again after a change notification.
     */
    fun load(imageView: ImageView) = ImageLoader.load(this, imageView)

    /** Loads the image for [context]'s light/dark mode; [onResult] runs on the main thread (null when it can't be loaded). */
    fun load(context: Context, onResult: (Bitmap?) -> Unit) = ImageLoader.load(this, context, onResult)

    internal fun id(dark: Boolean): String? = if (dark) darkId ?: lightId else lightId

    internal fun assetUrl(id: String?): String? = if (id == null || baseUrl == null) null else "$baseUrl/v1/assets/$id"

    override fun equals(other: Any?) =
        other is SUImageValue && other.lightId == lightId && other.darkId == darkId && other.baseUrl == baseUrl

    override fun hashCode() = Objects.hash(lightId, darkId, baseUrl)

    override fun toString() = "SUImageValue(light=$lightId, dark=$darkId)"

    internal companion object {
        val NONE = SUImageValue(null, null, null)

        // `<sha256 hex>.<png|jpg|webp>` in practice. Ids become file names, so nothing path-like gets through.
        private val ASSET_ID = Regex("[A-Za-z0-9_-]{1,128}\\.(png|jpg|webp)")

        fun parse(value: Any?, baseUrl: String?): SUImageValue? {
            val map = value as? Map<*, *> ?: return null
            val light = (map["light"] as? String)?.takeIf { ASSET_ID.matches(it) } ?: return null
            val dark = (map["dark"] as? String)?.takeIf { ASSET_ID.matches(it) }
            return SUImageValue(light, dark, baseUrl)
        }
    }
}

/** Colors are `#RRGGBB` or `#RRGGBBAA` (alpha last, like CSS); Android wants ARGB. */
internal object Colors {
    fun parse(text: Any?): Int? {
        val s = text as? String ?: return null
        if (!s.startsWith('#') || (s.length != 7 && s.length != 9)) return null
        val hex = s.substring(1)
        if (!hex.all { Character.digit(it, 16) >= 0 }) return null
        val v = hex.toLong(16)
        return if (hex.length == 6) (0xFF000000L or v).toInt() else (((v and 0xFF) shl 24) or (v ushr 8)).toInt()
    }

    /** The light or dark color of a color value. A missing dark color means: use light. */
    fun pick(value: Any?, dark: Boolean): Int? {
        val map = value as? Map<*, *> ?: return null
        return (if (dark) parse(map["dark"]) else null) ?: parse(map["light"])
    }
}

/** Dark when the context's configuration (system or app night mode) says so. */
internal fun isDark(context: Context?): Boolean =
    context != null &&
        (context.resources.configuration.uiMode and Configuration.UI_MODE_NIGHT_MASK) == Configuration.UI_MODE_NIGHT_YES
