package com.skipupdate

import com.skipupdate.sample.SUBool
import com.skipupdate.sample.SUColor
import com.skipupdate.sample.SUConst
import com.skipupdate.sample.SUEnum
import com.skipupdate.sample.SUFloat
import com.skipupdate.sample.SUImage
import com.skipupdate.sample.SUInt
import com.skipupdate.sample.SUScale
import com.skipupdate.sample.SUSize
import com.skipupdate.sample.SUString
import com.skipupdate.sample.SUURL
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/** spec/generated/SU.kt (copied unchanged into the test sources) reading through SU. */
class GeneratedCodeTest {
    @After
    fun tearDown() = SU.install(null)

    @Test
    fun generatedConstantsReadThroughRL() {
        val http = FakeHttp()
        val e = engine(http = http)
        SU.install(e)
        assertEquals("Welcome (bundled)", SUString.HOME_TITLE)
        assertEquals(0, SU.release)

        http.ok(Fixtures.text("payload-v2"), "\"v2\"")
        e.fetch()
        assertEquals("Welcome back", SUString.HOME_TITLE)
        assertEquals("Hi Sam!", SUString.WELCOME("Sam"))
        assertEquals("1 item", SUString.CART_COUNT(1))
        assertEquals("2 items", SUString.CART_COUNT(2))
        assertEquals("Checkout", SUString.CHECKOUT_BUTTON)
        assertEquals("Free shipping today", SUString.PROMO_TEXT) // next_launch
        assertEquals("help@example.com", SUConst.SUPPORT_EMAIL)
        @Suppress("DEPRECATION")
        assertEquals("Old promo", SUConst.OLD_PROMO)
        assertEquals("https://example.com/terms", SUURL.TERMS_URL)
        assertTrue(SUBool.NEW_CHECKOUT)
        assertEquals(9, SUInt.MAX_ITEMS)
        assertEquals(0.8, SUFloat.PRICE_FACTOR, 0.0)
        assertEquals(0xFFE4572E.toInt(), SUColor.PRIMARY) // no Activity in a JVM test: light
        assertEquals(0xFFF2F4F8.toInt(), SUColor.CARD_BACKGROUND)
        assertEquals(SUSizeValue.Points(24f), SUSize.CARD_PADDING)
        assertEquals(SUSizeValue.Fill, SUSize.BANNER_WIDTH)
        assertEquals(SUScaleValue.FIT, SUScale.BANNER_SCALE)
        assertEquals(SUEnum.CheckoutStyle.BOLD, SUEnum.CHECKOUT_STYLE)
        assertEquals("c04965ceb96cfdb1ad54f6f2432d3a0ec79c7dc3ec077ed6db1178b1a9e2d0d0.png", SUImage.HOME_BANNER.lightId)
        assertEquals(2, SU.release)
        assertEquals("test", SU.environment)
        assertEquals(listOf("en", "de", "ru"), SU.languages)
    }

    @Test
    fun enumFallsBackToTheGenerationTimeValue() {
        val http = FakeHttp()
        val e = engine(http = http, defaults = null)
        SU.install(e)
        assertEquals(SUEnum.CheckoutStyle.CLASSIC, SUEnum.CHECKOUT_STYLE) // missing key: ""
        // The panel added an option this app version doesn't know.
        http.ok(
            """{"schema":1,"release":3,"languages":["en"],"defaultLanguage":"en","keys":{""" +
                """"CHECKOUT_STYLE":{"type":"enum","options":["classic","compact","bold","minimal"],"value":"minimal"}}}""",
            null,
        )
        e.fetch()
        assertEquals("minimal", SU.enumValue("CHECKOUT_STYLE"))
        assertEquals(SUEnum.CheckoutStyle.CLASSIC, SUEnum.CHECKOUT_STYLE)
    }

    @Test
    fun beforeStartEverythingIsAFallback() {
        SU.install(null)
        assertEquals("", SUString.HOME_TITLE)
        assertEquals("", SUString.WELCOME("Sam"))
        assertEquals("", SUString.CART_COUNT(3))
        assertFalse(SUBool.NEW_CHECKOUT)
        assertEquals(0, SUInt.MAX_ITEMS)
        assertEquals(0.0, SUFloat.PRICE_FACTOR, 0.0)
        assertEquals(0, SUColor.PRIMARY)
        assertEquals(SUSizeValue.Wrap, SUSize.CARD_PADDING)
        assertEquals(SUScaleValue.FIT, SUScale.BANNER_SCALE)
        assertEquals(SUEnum.CheckoutStyle.CLASSIC, SUEnum.CHECKOUT_STYLE)
        assertNull(SUImage.HOME_BANNER.lightId)
        assertEquals(0, SU.release)
        assertEquals("", SU.language)
    }
}
