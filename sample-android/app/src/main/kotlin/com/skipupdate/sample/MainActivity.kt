package com.skipupdate.sample

import android.app.Activity
import android.content.Intent
import android.content.res.Configuration
import android.graphics.Color
import android.graphics.Typeface
import android.graphics.drawable.GradientDrawable
import android.os.Bundle
import android.util.Log
import android.view.Gravity
import android.view.View
import android.view.ViewGroup.LayoutParams.MATCH_PARENT
import android.view.ViewGroup.LayoutParams.WRAP_CONTENT
import android.widget.Button
import android.widget.ImageView
import android.widget.LinearLayout
import android.widget.RadioButton
import android.widget.RadioGroup
import android.widget.ScrollView
import android.widget.TextView
import com.skipupdate.SU
import com.skipupdate.SUSizeValue
import java.util.Locale
import kotlin.math.roundToInt

/**
 * The "Shop" screen: every fixture key, read through the generated SUString, SUColor, … objects.
 *
 * ```
 * adb shell am start -n com.skipupdate.sample/.MainActivity --es suKey "http://su_test_…@localhost:8788"
 * ```
 * Optional extras `suVersion` / `suBuild` replace versionName / versionCode in requests, and `suCountry` (like `DE`)
 * is sent as the user's country. All of them are remembered, so a relaunch without extras keeps them (an empty
 * value clears one). Every render logs one `KEY=value` line per key with the tag SUSAMPLE, for machine checks.
 */
class MainActivity : Activity() {
    private var count = 1
    private var rendering = false // set while render() updates the language picker
    private var country: String? = null // the remembered suCountry, as passed to SU.Options
    private val languageIds = LinkedHashMap<Int, String>()

    private lateinit var title: TextView
    private lateinit var welcome: TextView
    private lateinit var banner: ImageView
    private lateinit var cartCard: LinearLayout
    private lateinit var countText: TextView
    private lateinit var minus: Button
    private lateinit var plus: Button
    private lateinit var maxText: TextView
    private lateinit var priceText: TextView
    private lateinit var badge: TextView
    private lateinit var checkout: Button
    private lateinit var styleText: TextView
    private lateinit var infoCard: LinearLayout
    private lateinit var promo: TextView
    private lateinit var email: TextView
    private lateinit var terms: TextView
    private lateinit var languagePicker: RadioGroup
    private lateinit var status: TextView
    private lateinit var releaseText: TextView
    private lateinit var colorsText: TextView

    private val listener = SU.Listener { render("change") }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        count = savedInstanceState?.getInt(KEY_COUNT, 1) ?: 1
        startSkipUpdate(intent)
        setContentView(buildViews())
        SU.addListener(listener)
        render("start")
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        setIntent(intent)
        startSkipUpdate(intent) // a new key switches over and notifies the listener
        render("intent")
    }

    override fun onSaveInstanceState(outState: Bundle) {
        super.onSaveInstanceState(outState)
        outState.putInt(KEY_COUNT, count)
    }

    override fun onDestroy() {
        SU.removeListener(listener)
        super.onDestroy()
    }

    /** The client key, version/build overrides and country come from intent extras and are remembered. */
    private fun startSkipUpdate(intent: Intent) {
        val prefs = getSharedPreferences("sample", MODE_PRIVATE)
        val editor = prefs.edit()
        for (name in listOf(EXTRA_KEY, EXTRA_VERSION, EXTRA_BUILD, EXTRA_COUNTRY)) {
            intent.getStringExtra(name)?.let { editor.putString(name, it.trim()) }
        }
        editor.apply()
        country = prefs.getString(EXTRA_COUNTRY, null)?.ifEmpty { null }
        SU.start(
            this,
            prefs.getString(EXTRA_KEY, null).orEmpty(), // no key yet: bundled defaults only
            SU.Options(
                version = prefs.getString(EXTRA_VERSION, null)?.ifEmpty { null },
                build = prefs.getString(EXTRA_BUILD, null)?.ifEmpty { null },
                debugLogs = true,
                country = country, // the SDK upper-cases it and ignores anything that isn't two letters
            ),
        )
    }

    private fun render(reason: String) {
        val maxItems = SUInt.MAX_ITEMS
        count = count.coerceIn(0, maxOf(maxItems, 0))
        val dark = (resources.configuration.uiMode and Configuration.UI_MODE_NIGHT_MASK) == Configuration.UI_MODE_NIGHT_YES

        title.text = SUString.HOME_TITLE
        welcome.text = SUString.WELCOME("Sam")

        val image = SUImage.HOME_BANNER
        val bannerId = (if (dark) image.darkId ?: image.lightId else image.lightId).orEmpty()
        banner.layoutParams = LinearLayout.LayoutParams(SUSize.BANNER_WIDTH.layoutParam(this), dp(120)).apply { topMargin = dp(12) }
        banner.scaleType = SUScale.BANNER_SCALE.scaleType
        banner.contentDescription = "Banner ${bannerId.take(8)}"
        image.load(banner)

        val padding = SUSize.CARD_PADDING.toPx(this)
        for (card in listOf(cartCard, infoCard)) {
            card.background = rounded(SUColor.CARD_BACKGROUND, dp(12))
            card.setPadding(padding, padding, padding, padding)
        }

        countText.text = SUString.CART_COUNT(count)
        minus.isEnabled = count > 0
        plus.isEnabled = count < maxItems
        maxText.text = "Max $maxItems items"
        val factor = SUFloat.PRICE_FACTOR
        priceText.text = String.format(Locale.US, "Price: %.2f (10.00 × %s)", 10.0 * factor, factor)
        badge.visibility = if (SUBool.NEW_CHECKOUT) View.VISIBLE else View.GONE
        styleCheckout(SUEnum.CHECKOUT_STYLE)

        promo.text = SUString.PROMO_TEXT
        email.text = "Support: ${SUConst.SUPPORT_EMAIL}"
        terms.text = "Terms: ${SUURL.TERMS_URL}"

        rendering = true
        languageIds.entries.firstOrNull { it.value == SU.language }?.let { languagePicker.check(it.key) }
        rendering = false
        releaseText.text = "Release ${SU.release} · ${SU.environment} · ${SU.language}"
        colorsText.text = "Primary ${hex(SUColor.PRIMARY)} · Card ${hex(SUColor.CARD_BACKGROUND)}"

        @Suppress("DEPRECATION")
        val oldPromo = SUConst.OLD_PROMO
        val lines = linkedMapOf<String, Any>(
            "render" to reason,
            "release" to SU.release,
            "installId" to SU.installId,
            "country" to (country ?: "-"),
            "environment" to SU.environment,
            "language" to SU.language,
            "HOME_TITLE" to SUString.HOME_TITLE,
            "WELCOME" to SUString.WELCOME("Sam"),
            "CART_COUNT" to SUString.CART_COUNT(count),
            "CHECKOUT_BUTTON" to SUString.CHECKOUT_BUTTON,
            "PROMO_TEXT" to SUString.PROMO_TEXT,
            "SUPPORT_EMAIL" to SUConst.SUPPORT_EMAIL,
            "OLD_PROMO" to oldPromo,
            "TERMS_URL" to SUURL.TERMS_URL,
            "NEW_CHECKOUT" to SUBool.NEW_CHECKOUT,
            "MAX_ITEMS" to maxItems,
            "PRICE_FACTOR" to factor,
            "PRIMARY" to hex(SUColor.PRIMARY),
            "CARD_BACKGROUND" to hex(SUColor.CARD_BACKGROUND),
            "CARD_PADDING" to label(SUSize.CARD_PADDING),
            "BANNER_WIDTH" to label(SUSize.BANNER_WIDTH),
            "BANNER_SCALE" to SUScale.BANNER_SCALE.raw,
            "CHECKOUT_STYLE" to SUEnum.CHECKOUT_STYLE.raw,
            "HOME_BANNER" to bannerId,
        )
        for ((key, value) in lines) Log.i(TAG, "$key=$value")
    }

    private fun styleCheckout(style: SUEnum.CheckoutStyle) {
        checkout.text = SUString.CHECKOUT_BUTTON
        val (radius, height, size) = when (style) {
            SUEnum.CheckoutStyle.CLASSIC -> Triple(8, 48, 16f)
            SUEnum.CheckoutStyle.COMPACT -> Triple(4, 36, 14f)
            SUEnum.CheckoutStyle.BOLD -> Triple(28, 56, 20f)
        }
        checkout.background = rounded(SUColor.PRIMARY, dp(radius))
        checkout.textSize = size
        checkout.setTypeface(null, if (style == SUEnum.CheckoutStyle.BOLD) Typeface.BOLD else Typeface.NORMAL)
        val width = if (style == SUEnum.CheckoutStyle.COMPACT) WRAP_CONTENT else MATCH_PARENT
        checkout.layoutParams = LinearLayout.LayoutParams(width, dp(height)).apply { topMargin = dp(10) }
        styleText.text = "Checkout style: ${style.raw}"
    }

    private fun buildViews(): View {
        val column = vertical().apply { setPadding(dp(16), dp(12), dp(16), dp(16)) }

        title = text(26f, bold = true)
        welcome = text(16f)
        banner = ImageView(this)
        column.addAll(title, welcome, banner)

        cartCard = vertical()
        countText = text(18f, bold = true)
        minus = Button(this).apply { text = "−"; setOnClickListener { count--; render("tap") } }
        plus = Button(this).apply { text = "+"; setOnClickListener { count++; render("tap") } }
        val countRow = LinearLayout(this).apply {
            gravity = Gravity.CENTER_VERTICAL
            addView(countText, LinearLayout.LayoutParams(0, WRAP_CONTENT, 1f))
            addView(minus, LinearLayout.LayoutParams(dp(56), WRAP_CONTENT))
            addView(plus, LinearLayout.LayoutParams(dp(56), WRAP_CONTENT))
        }
        maxText = text(13f)
        priceText = text(15f)
        badge = text(12f, bold = true).apply {
            text = "New checkout"
            setTextColor(Color.WHITE)
            background = rounded(Color.parseColor("#2E7D32"), dp(10))
            setPadding(dp(8), dp(2), dp(8), dp(2))
        }
        checkout = Button(this).apply {
            isAllCaps = false
            setTextColor(Color.WHITE)
            stateListAnimator = null
        }
        styleText = text(12f)
        cartCard.addAll(countRow, maxText, priceText)
        cartCard.addView(badge, LinearLayout.LayoutParams(WRAP_CONTENT, WRAP_CONTENT).apply { topMargin = dp(6) })
        cartCard.addAll(checkout, styleText)
        column.addView(cartCard, LinearLayout.LayoutParams(MATCH_PARENT, WRAP_CONTENT).apply { topMargin = dp(12) })

        infoCard = vertical()
        promo = text(15f, bold = true)
        email = text(14f)
        terms = text(14f)
        infoCard.addAll(promo, email, terms)
        column.addView(infoCard, LinearLayout.LayoutParams(MATCH_PARENT, WRAP_CONTENT).apply { topMargin = dp(12) })

        languagePicker = RadioGroup(this).apply { orientation = RadioGroup.HORIZONTAL }
        for (language in listOf("en", "de", "ru")) {
            val id = View.generateViewId()
            languageIds[id] = language
            languagePicker.addView(RadioButton(this).apply { this.id = id; text = language })
        }
        languagePicker.setOnCheckedChangeListener { _, id ->
            if (!rendering) languageIds[id]?.let { SU.language = it } // notifies the listener → render
        }
        val refresh = Button(this).apply {
            text = "Refresh"
            setOnClickListener {
                status.text = "Refreshing…"
                SU.refresh { changed -> status.text = if (changed) "Updated" else "No changes" }
            }
        }
        val controls = LinearLayout(this).apply {
            gravity = Gravity.CENTER_VERTICAL
            addView(languagePicker, LinearLayout.LayoutParams(0, WRAP_CONTENT, 1f))
            addView(refresh)
        }
        status = text(12f)
        releaseText = text(13f, bold = true)
        colorsText = text(12f)
        column.addView(controls, LinearLayout.LayoutParams(MATCH_PARENT, WRAP_CONTENT).apply { topMargin = dp(8) })
        column.addAll(status, releaseText, colorsText)

        return ScrollView(this).apply {
            fitsSystemWindows = true // stay clear of the status and navigation bars (edge-to-edge on Android 15+)
            addView(column)
        }
    }

    private fun vertical() = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL }

    private fun text(sizeSp: Float, bold: Boolean = false) = TextView(this).apply {
        textSize = sizeSp
        if (bold) setTypeface(typeface, Typeface.BOLD)
    }

    private fun LinearLayout.addAll(vararg views: View) = views.forEach { addView(it) }

    private fun rounded(color: Int, radius: Int) = GradientDrawable().apply {
        setColor(color)
        cornerRadius = radius.toFloat()
    }

    private fun dp(value: Int): Int = (value * resources.displayMetrics.density).roundToInt()

    private fun hex(color: Int) = String.format("#%08X", color)

    private fun label(size: SUSizeValue) = when (size) {
        is SUSizeValue.Points -> "${size.dp.roundToInt()}dp"
        SUSizeValue.Fill -> "fill"
        SUSizeValue.Wrap -> "wrap"
    }

    private companion object {
        const val TAG = "SUSAMPLE"
        const val KEY_COUNT = "count"
        const val EXTRA_KEY = "suKey"
        const val EXTRA_VERSION = "suVersion"
        const val EXTRA_BUILD = "suBuild"
        const val EXTRA_COUNTRY = "suCountry"
    }
}
