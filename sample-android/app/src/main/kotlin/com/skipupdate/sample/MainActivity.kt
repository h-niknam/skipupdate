package com.skipupdate.sample

import android.app.Activity
import android.content.Intent
import android.content.res.Configuration
import android.graphics.Color
import android.graphics.Paint
import android.graphics.Typeface
import android.graphics.drawable.GradientDrawable
import android.os.Build
import android.os.Bundle
import android.text.Editable
import android.text.TextWatcher
import android.util.Log
import android.util.TypedValue
import android.view.Gravity
import android.view.View
import android.view.ViewGroup.LayoutParams.MATCH_PARENT
import android.view.ViewGroup.LayoutParams.WRAP_CONTENT
import android.view.WindowInsetsController
import android.widget.EditText
import android.widget.ImageView
import android.widget.LinearLayout
import android.widget.ScrollView
import android.widget.TextView
import com.skipupdate.SU
import com.skipupdate.SUSizeValue
import java.text.NumberFormat
import java.util.Currency
import java.util.Locale
import kotlin.math.roundToInt

/**
 * The "Shop" screen: one example of each kind of value, read through the generated SUString, SUColor, … objects.
 *
 * ```
 * adb shell am start -n com.skipupdate.sample/.MainActivity --es suKey "http://su_test_…@localhost:8788"
 * ```
 * Optional extras `suVersion` / `suBuild` replace versionName / versionCode in requests, and `suCountry` (like `DE`)
 * is sent as the user's country. All of them are remembered, so a relaunch without extras keeps them (an empty
 * value clears one). For automated runs, `--es suAction refresh`, `language:de` or `count:3`. Every render logs one
 * `KEY=value` line per key with the tag SUSAMPLE, for machine checks.
 */
class MainActivity : Activity() {
    private var count = 3
    private var country: String? = null // the remembered suCountry, as passed to SU.Options
    private var palette = Palette.LIGHT

    private lateinit var languages: LinearLayout
    private lateinit var logo: View
    private lateinit var banner: ImageView
    private lateinit var title: TextView
    private lateinit var nameCard: LinearLayout
    private lateinit var name: EditText
    private lateinit var welcome: TextView
    private lateinit var cartCard: LinearLayout
    private lateinit var countText: TextView
    private lateinit var minus: TextView
    private lateinit var plus: TextView
    private lateinit var dots: LinearLayout
    private lateinit var was: TextView
    private lateinit var total: TextView
    private lateinit var checkout: TextView
    private lateinit var email: TextView
    private lateinit var terms: TextView

    private val listener = SU.Listener { render("change") }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        count = savedInstanceState?.getInt(KEY_COUNT, count) ?: count
        startSkipUpdate(intent)
        palette = if (isDark()) Palette.DARK else Palette.LIGHT
        setContentView(buildViews())
        styleSystemBars()
        SU.addListener(listener)
        render("start")
        runAction(intent)
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        setIntent(intent)
        startSkipUpdate(intent) // a new key switches over and notifies the listener
        render("intent")
        runAction(intent)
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

    /** `refresh`, `language:de` or `count:3`, from the `suAction` extra. */
    private fun runAction(intent: Intent) {
        val action = intent.getStringExtra(EXTRA_ACTION) ?: return
        intent.removeExtra(EXTRA_ACTION) // not again after a rotation
        when {
            action == "refresh" -> SU.refresh { changed -> Log.i(TAG, "refresh=$changed") }
            action.startsWith("language:") -> SU.language = action.substringAfter(':') // notifies the listener
            action.startsWith("count:") -> action.substringAfter(':').toIntOrNull()?.let { count = it; render("action") }
        }
    }

    private fun render(reason: String) {
        val primary = SUColor.PRIMARY
        val cardColor = SUColor.CARD_BACKGROUND
        val padding = SUSize.CARD_PADDING.toPx(this)

        // The languages the app has, from the panel.
        if (languages.childCount != SU.languages.size) {
            languages.removeAllViews()
            for (tag in SU.languages) {
                languages.addView(text(13f, Weight.SEMIBOLD).apply {
                    text = tag.uppercase(Locale.ROOT)
                    this.tag = tag
                    gravity = Gravity.CENTER
                    letterSpacing = 0.04f
                    setOnClickListener { SU.language = tag } // notifies the listener → render
                }, LinearLayout.LayoutParams(dp(42), dp(30)))
            }
        }
        for (i in 0 until languages.childCount) {
            val button = languages.getChildAt(i) as TextView
            val selected = button.tag == SU.language
            button.setTextColor(if (selected) palette.text else palette.muted)
            button.background = if (selected) rounded(palette.background, dp(15)) else null
            button.elevation = if (selected) dp(1).toFloat() else 0f
        }
        languages.background = rounded(cardColor, dp(18))
        logo.background = rounded(primary, dp(8))

        // An image, with its scale.
        val image = SUImage.HOME_BANNER
        banner.scaleType = SUScale.BANNER_SCALE.scaleType
        banner.background = rounded(cardColor, dp(18))
        image.load(banner)

        // Texts: one plain, one with a value from the app.
        title.text = SUString.HOME_TITLE
        welcome.text = SUString.WELCOME(name.text.toString().trim().ifEmpty { "…" })

        // A size and a color: the cards' padding and background.
        for (card in listOf(nameCard, cartCard)) {
            card.background = rounded(cardColor, dp(20))
            card.setPadding(padding, padding, padding, padding)
        }

        // Plural text, a whole number (the cart's limit) and a decimal one (the price factor).
        val max = SUInt.MAX_ITEMS
        count = count.coerceIn(0, maxOf(max, 0))
        countText.text = SUString.CART_COUNT(count)
        minus.isEnabled = count > 0
        minus.alpha = if (minus.isEnabled) 1f else 0.35f
        plus.isEnabled = count < max
        plus.alpha = if (plus.isEnabled) 1f else 0.35f
        dots.removeAllViews()
        repeat(max) { i ->
            dots.addView(View(this).apply { background = circle(if (i < count) primary else palette.line) },
                LinearLayout.LayoutParams(dp(8), dp(8)).apply { marginEnd = dp(6) })
        }
        val factor = SUFloat.PRICE_FACTOR
        was.visibility = if (factor < 1) View.VISIBLE else View.GONE
        was.text = money(count * PRICE)
        total.text = money(count * PRICE * factor)

        // A color, a choice of three styles and a flag.
        styleCheckout(SUEnum.CHECKOUT_STYLE, primary)

        // A constant text and a link.
        email.text = SUConst.SUPPORT_EMAIL
        terms.text = SUURL.TERMS_URL.removePrefix("https://").removePrefix("http://")

        log(reason)
    }

    private fun styleCheckout(style: SUEnum.CheckoutStyle, primary: Int) {
        val bolt = if (SUBool.NEW_CHECKOUT) "⚡ " else ""
        checkout.text = bolt + SUString.CHECKOUT_BUTTON
        val (radius, height, size) = when (style) {
            SUEnum.CheckoutStyle.CLASSIC -> Triple(14, 52, 17f)
            SUEnum.CheckoutStyle.COMPACT -> Triple(21, 42, 15f)
            SUEnum.CheckoutStyle.BOLD -> Triple(18, 60, 19f)
        }
        checkout.background = rounded(primary, dp(radius))
        checkout.setTextSize(TypedValue.COMPLEX_UNIT_SP, size)
        checkout.typeface = if (style == SUEnum.CheckoutStyle.BOLD) Typeface.DEFAULT_BOLD else Weight.SEMIBOLD.typeface
        val compact = style == SUEnum.CheckoutStyle.COMPACT
        checkout.setPadding(if (compact) dp(22) else 0, 0, if (compact) dp(22) else 0, 0)
        checkout.layoutParams = LinearLayout.LayoutParams(if (compact) WRAP_CONTENT else MATCH_PARENT, dp(height))
            .apply { topMargin = dp(14) }
    }

    private fun buildViews(): View {
        val column = vertical().apply { setPadding(dp(20), dp(8), dp(20), dp(28)) }

        // Top bar: the app's name and the language switch.
        logo = View(this)
        val brand = LinearLayout(this).apply {
            gravity = Gravity.CENTER_VERTICAL
            addView(logo, LinearLayout.LayoutParams(dp(26), dp(26)).apply { marginEnd = dp(10) })
            addView(text(18f, Weight.BOLD).apply { text = "Shop" })
        }
        languages = LinearLayout(this).apply { setPadding(dp(3), dp(3), dp(3), dp(3)) }
        column.addView(LinearLayout(this).apply {
            gravity = Gravity.CENTER_VERTICAL
            addView(brand, LinearLayout.LayoutParams(0, WRAP_CONTENT, 1f))
            addView(languages)
        }, LinearLayout.LayoutParams(MATCH_PARENT, dp(52)))

        banner = object : ImageView(this) { // 3:1
            override fun onMeasure(widthSpec: Int, heightSpec: Int) {
                val width = MeasureSpec.getSize(widthSpec)
                setMeasuredDimension(width, width / 3)
            }
        }.apply { clipToOutline = true }
        column.addView(banner, LinearLayout.LayoutParams(MATCH_PARENT, WRAP_CONTENT).apply { topMargin = dp(8) })

        title = text(30f, Weight.BOLD).apply { letterSpacing = -0.02f }
        column.addView(title, LinearLayout.LayoutParams(MATCH_PARENT, WRAP_CONTENT).apply { topMargin = dp(18) })

        // A text with a value from the app: type a name.
        nameCard = vertical()
        name = EditText(this).apply {
            setText("Sam")
            setSingleLine()
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 16f)
            setTextColor(palette.text)
            background = rounded(palette.field, dp(12)).apply { setStroke(dp(1), palette.line) }
            setPadding(dp(14), 0, dp(14), 0)
            addTextChangedListener(object : TextWatcher {
                override fun beforeTextChanged(s: CharSequence?, start: Int, count: Int, after: Int) = Unit
                override fun onTextChanged(s: CharSequence?, start: Int, before: Int, count: Int) = Unit
                override fun afterTextChanged(s: Editable?) = render("name")
            })
        }
        welcome = text(22f, Weight.SEMIBOLD)
        nameCard.addView(name, LinearLayout.LayoutParams(MATCH_PARENT, dp(46)))
        nameCard.addView(welcome, LinearLayout.LayoutParams(MATCH_PARENT, WRAP_CONTENT).apply { topMargin = dp(14) })
        column.addView(nameCard, LinearLayout.LayoutParams(MATCH_PARENT, WRAP_CONTENT).apply { topMargin = dp(14) })

        // The cart.
        cartCard = vertical()
        countText = text(22f, Weight.SEMIBOLD)
        minus = roundButton("−") { count--; render("tap") }
        plus = roundButton("+") { count++; render("tap") }
        cartCard.addView(LinearLayout(this).apply {
            gravity = Gravity.CENTER_VERTICAL
            addView(countText, LinearLayout.LayoutParams(0, WRAP_CONTENT, 1f))
            addView(minus, LinearLayout.LayoutParams(dp(40), dp(40)).apply { marginEnd = dp(8) })
            addView(plus, LinearLayout.LayoutParams(dp(40), dp(40)))
        })
        dots = LinearLayout(this)
        cartCard.addView(dots, LinearLayout.LayoutParams(WRAP_CONTENT, WRAP_CONTENT).apply { topMargin = dp(12) })
        was = text(15f).apply { paintFlags = paintFlags or Paint.STRIKE_THRU_TEXT_FLAG; setTextColor(palette.muted) }
        total = text(17f, Weight.SEMIBOLD)
        cartCard.addView(LinearLayout(this).apply {
            gravity = Gravity.CENTER_VERTICAL
            addView(was, LinearLayout.LayoutParams(WRAP_CONTENT, WRAP_CONTENT).apply { marginEnd = dp(8) })
            addView(total)
        }, LinearLayout.LayoutParams(WRAP_CONTENT, WRAP_CONTENT).apply { topMargin = dp(12) })
        checkout = text(17f, Weight.SEMIBOLD).apply {
            gravity = Gravity.CENTER
            setTextColor(Color.WHITE)
        }
        cartCard.addView(checkout)
        column.addView(cartCard, LinearLayout.LayoutParams(MATCH_PARENT, WRAP_CONTENT).apply { topMargin = dp(16) })

        // Footer.
        email = text(14f).apply { setTextColor(palette.muted) }
        terms = text(14f).apply { setTextColor(palette.muted) }
        column.addView(LinearLayout(this).apply {
            gravity = Gravity.CENTER
            addView(email, LinearLayout.LayoutParams(WRAP_CONTENT, WRAP_CONTENT).apply { marginEnd = dp(18) })
            addView(terms)
        }, LinearLayout.LayoutParams(MATCH_PARENT, WRAP_CONTENT).apply { topMargin = dp(18) })

        return ScrollView(this).apply {
            setBackgroundColor(palette.background)
            isFillViewport = true
            addView(column)
            setOnApplyWindowInsetsListener { view, insets -> // edge to edge (Android 15+): stay clear of the bars
                @Suppress("DEPRECATION")
                view.setPadding(0, insets.systemWindowInsetTop, 0, insets.systemWindowInsetBottom)
                insets
            }
        }
    }

    private fun styleSystemBars() {
        @Suppress("DEPRECATION")
        window.statusBarColor = Color.TRANSPARENT
        if (palette == Palette.DARK) return
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
            val light = WindowInsetsController.APPEARANCE_LIGHT_STATUS_BARS or WindowInsetsController.APPEARANCE_LIGHT_NAVIGATION_BARS
            window.insetsController?.setSystemBarsAppearance(light, light)
        } else {
            @Suppress("DEPRECATION")
            window.decorView.systemUiVisibility = View.SYSTEM_UI_FLAG_LIGHT_STATUS_BAR
        }
    }

    private fun log(reason: String) {
        val image = SUImage.HOME_BANNER
        val bannerId = (if (palette == Palette.DARK) image.darkId ?: image.lightId else image.lightId).orEmpty()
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
            "MAX_ITEMS" to SUInt.MAX_ITEMS,
            "PRICE_FACTOR" to SUFloat.PRICE_FACTOR,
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

    private fun isDark() =
        (resources.configuration.uiMode and Configuration.UI_MODE_NIGHT_MASK) == Configuration.UI_MODE_NIGHT_YES

    private fun money(amount: Double): String {
        val locale = Locale.forLanguageTag(SU.language.ifEmpty { "en" })
        return NumberFormat.getCurrencyInstance(locale).apply { currency = Currency.getInstance("USD") }.format(amount)
    }

    private fun roundButton(label: String, onClick: () -> Unit) = text(20f).apply {
        text = label
        gravity = Gravity.CENTER
        background = circle(palette.field).apply { setStroke(dp(1), palette.line) }
        setOnClickListener { onClick() }
    }

    private fun vertical() = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL }

    private fun text(sizeSp: Float, weight: Weight = Weight.REGULAR) = TextView(this).apply {
        setTextSize(TypedValue.COMPLEX_UNIT_SP, sizeSp)
        setTextColor(palette.text)
        typeface = weight.typeface
    }

    private fun rounded(color: Int, radius: Int) = GradientDrawable().apply {
        setColor(color)
        cornerRadius = radius.toFloat()
    }

    private fun circle(color: Int) = GradientDrawable().apply {
        shape = GradientDrawable.OVAL
        setColor(color)
    }

    private fun dp(value: Int): Int = (value * resources.displayMetrics.density).roundToInt()

    private fun hex(color: Int) = String.format("#%08X", color)

    private fun label(size: SUSizeValue) = when (size) {
        is SUSizeValue.Points -> "${size.dp.roundToInt()}dp"
        SUSizeValue.Fill -> "fill"
        SUSizeValue.Wrap -> "wrap"
    }

    private enum class Weight(val typeface: Typeface) {
        REGULAR(Typeface.DEFAULT),
        SEMIBOLD(Typeface.create("sans-serif-medium", Typeface.NORMAL)),
        BOLD(Typeface.DEFAULT_BOLD),
    }

    private enum class Palette(val background: Int, val text: Int, val muted: Int, val line: Int, val field: Int) {
        LIGHT(0xFFFFFFFF.toInt(), 0xFF0F172A.toInt(), 0xFF64748B.toInt(), 0xFFE2E8F0.toInt(), 0xFFFFFFFF.toInt()),
        DARK(0xFF0B1220.toInt(), 0xFFF1F5F9.toInt(), 0xFF94A3B8.toInt(), 0xFF273449.toInt(), 0xFF0F172A.toInt()),
    }

    private companion object {
        const val TAG = "SUSAMPLE"
        const val KEY_COUNT = "count"
        const val PRICE = 10.0 // one item, before PRICE_FACTOR
        const val EXTRA_KEY = "suKey"
        const val EXTRA_VERSION = "suVersion"
        const val EXTRA_BUILD = "suBuild"
        const val EXTRA_COUNTRY = "suCountry"
        const val EXTRA_ACTION = "suAction"
    }
}
