package com.skipupdate

import com.skipupdate.sample.SUBool
import com.skipupdate.sample.SUColor
import com.skipupdate.sample.SUInt
import com.skipupdate.sample.SUSize
import com.skipupdate.sample.SUString
import java.util.Locale
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Before
import org.junit.Test

/**
 * Before start(): Android Studio's Compose previews and JVM tests, where the app doesn't start. Debug builds have the
 * built-in values as code (the Gradle plugin's SUBuiltIn), and reads use them.
 */
class BuiltInTest {
    private val defaultLocale = Locale.getDefault()

    @Before
    fun setUp() {
        Locale.setDefault(Locale.US)
        SU.install(null)
    }

    @After
    fun tearDown() {
        SU.builtInJson = { null }
        SU.forgetBuiltIn()
        SU.install(null)
        Locale.setDefault(defaultLocale)
    }

    @Test
    fun readsTheBuiltInValuesBeforeStart() {
        builtIn(Fixtures.text("defaults"))
        assertEquals("Welcome (bundled)", SUString.HOME_TITLE)
        assertEquals("Hi Sam!", SUString.WELCOME("Sam"))
        assertEquals("3 items", SUString.CART_COUNT(3))
        assertEquals(5, SUInt.MAX_ITEMS)
        assertFalse(SUBool.NEW_CHECKOUT)
        assertEquals(0xFF666666.toInt(), SUColor.PRIMARY) // light: no Activity
        assertEquals(SUSizeValue.Points(16f), SUSize.CARD_PADDING)
        assertEquals(listOf("en", "de", "ru"), SU.languages)
        assertEquals("en", SU.language)
        assertEquals(0, SU.release) // only built-in values, nothing downloaded
    }

    @Test
    fun followsTheDefaultLocale() {
        Locale.setDefault(Locale.GERMANY)
        builtIn(Fixtures.text("defaults"))
        assertEquals("Willkommen (eingebaut)", SUString.HOME_TITLE)
    }

    @Test
    fun aStartedEngineWins() {
        builtIn(Fixtures.text("defaults"))
        assertEquals("Welcome (bundled)", SUString.HOME_TITLE)
        val http = FakeHttp()
        val e = engine(http = http)
        SU.install(e)
        http.ok(Fixtures.text("payload-v2"), "\"v2\"")
        e.fetch()
        assertEquals("Welcome back", SUString.HOME_TITLE)
    }

    @Test
    fun withoutBuiltInValuesReadsAreFallbacks() {
        builtIn(null) // release builds, and apps without the plugin
        assertEquals("", SUString.HOME_TITLE)
        builtIn("not json")
        assertEquals("", SUString.HOME_TITLE)
        assertEquals(0, SUInt.MAX_ITEMS)
    }

    @Test
    fun loadsTheBuiltInValuesOnce() {
        var calls = 0
        SU.builtInJson = { calls++; Fixtures.text("defaults") }
        SU.forgetBuiltIn()
        repeat(3) { SUString.HOME_TITLE }
        assertEquals(1, calls)
    }

    private fun builtIn(json: String?) {
        SU.builtInJson = { json }
        SU.forgetBuiltIn()
    }
}
