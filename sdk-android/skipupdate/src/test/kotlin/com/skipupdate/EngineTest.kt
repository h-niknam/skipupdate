package com.skipupdate

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.IOException
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit
import kotlin.concurrent.thread

class EngineTest {
    private val v1 = Fixtures.text("payload-v1")
    private val v2 = Fixtures.text("payload-v2")

    private fun payload(keys: String, release: Int = 1) =
        """{"schema":1,"release":$release,"environment":"test","languages":["en","de"],"defaultLanguage":"en","keys":{$keys}}"""

    // ---- Lookup chain (SPEC section 8) ----

    @Test
    fun bundledDefaultsBeforeTheFirstDownload() {
        val e = engine()
        assertEquals("Welcome (bundled)", e.text("HOME_TITLE", emptyMap()))
        assertEquals(0, e.release) // only defaults
        assertEquals("test", e.environment)
        assertEquals(listOf("en", "de", "ru"), e.languages)
        assertEquals(0xFF666666.toInt(), e.color("PRIMARY", dark = false))
        assertEquals(0xFF999999.toInt(), e.color("PRIMARY", dark = true))
    }

    @Test
    fun activeThenDefaultsThenFallback() {
        val http = FakeHttp()
        val logs = ArrayList<String>()
        val e = engine(http = http, log = { logs.add(it) })
        // The download lacks HOME_TITLE (bundled has it) and has an extra key.
        http.ok(payload(""""EXTRA":{"type":"string","value":"only remote"},"MAX_ITEMS":{"type":"int","value":7}"""), "\"e1\"")
        assertEquals(Fetch.CHANGED, e.fetch())
        assertEquals(7, e.int("MAX_ITEMS")) // active payload
        assertEquals("only remote", e.constant("EXTRA"))
        assertEquals("Welcome (bundled)", e.text("HOME_TITLE", emptyMap())) // defaults
        assertEquals("", e.text("MISSING", emptyMap())) // fallbacks
        assertEquals("", e.constant("MISSING"))
        assertEquals("", e.url("MISSING"))
        assertEquals(false, e.bool("MISSING"))
        assertEquals(0, e.int("MISSING"))
        assertEquals(0.0, e.float("MISSING"), 0.0)
        assertEquals(0, e.color("MISSING", dark = false))
        assertEquals(SUSizeValue.Wrap, e.size("MISSING"))
        assertEquals(SUScaleValue.FIT, e.scale("MISSING"))
        assertEquals("", e.enumValue("MISSING"))
        assertEquals(SUImageValue.NONE, e.image("MISSING"))
        assertEquals("", e.plural("MISSING", 3, emptyMap()))

        // One warning per key, however often it's read.
        repeat(3) { e.text("MISSING", emptyMap()) }
        assertEquals(1, logs.count { "MISSING" in it })
    }

    @Test
    fun typeMismatchCountsAsMissing() {
        val http = FakeHttp()
        val e = engine(http = http)
        http.ok(
            payload(""""MAX_ITEMS":{"type":"text","value":{"en":"nine"}},"PRIMARY":{"type":"string","value":"#FF0000"},"ONLY_REMOTE":{"type":"bool","value":"yes"}"""),
            null,
        )
        e.fetch()
        assertEquals(5, e.int("MAX_ITEMS")) // remote is text: the bundled int wins
        assertEquals(0xFF666666.toInt(), e.color("PRIMARY", dark = false))
        assertFalse(e.bool("ONLY_REMOTE")) // right type, unusable value: fallback
        assertEquals("", e.text("NEW_CHECKOUT", emptyMap())) // asked as text, is a bool everywhere
    }

    @Test
    fun readsEveryFixtureType() {
        val http = FakeHttp()
        val e = engine(http = http)
        http.ok(v2, "\"v2\"")
        e.fetch()
        assertEquals("Welcome back", e.text("HOME_TITLE", emptyMap()))
        assertEquals("Hi Sam!", e.text("WELCOME", mapOf("name" to "Sam")))
        assertEquals("3 items", e.plural("CART_COUNT", 3, emptyMap()))
        assertEquals("1 item", e.plural("CART_COUNT", 1, emptyMap()))
        assertEquals("help@example.com", e.constant("SUPPORT_EMAIL"))
        assertEquals("https://example.com/terms", e.url("TERMS_URL"))
        assertTrue(e.bool("NEW_CHECKOUT"))
        assertEquals(9, e.int("MAX_ITEMS"))
        assertEquals(0.8, e.float("PRICE_FACTOR"), 0.0)
        assertEquals(0xFFE4572E.toInt(), e.color("PRIMARY", dark = false))
        assertEquals(0xFFFF8A65.toInt(), e.color("PRIMARY", dark = true))
        assertEquals(SUSizeValue.Points(24f), e.size("CARD_PADDING"))
        assertEquals(SUSizeValue.Fill, e.size("BANNER_WIDTH"))
        assertEquals(SUScaleValue.FIT, e.scale("BANNER_SCALE"))
        assertEquals("bold", e.enumValue("CHECKOUT_STYLE"))
        val banner = e.image("HOME_BANNER")
        assertEquals("http://localhost:8792/v1/assets/c04965ceb96cfdb1ad54f6f2432d3a0ec79c7dc3ec077ed6db1178b1a9e2d0d0.png", banner.lightUrl)
        assertEquals(banner.lightUrl, banner.darkUrl) // v2 has no dark banner
        assertEquals("Free shipping today", e.text("PROMO_TEXT", emptyMap())) // next_launch: still the launch value
    }

    @Test
    fun numbersAreStrictAboutTheirType() {
        val http = FakeHttp()
        val e = engine(http = http, defaults = null)
        http.ok(
            payload(
                """"I1":{"type":"int","value":7.0},"I2":{"type":"int","value":7.5},"I3":{"type":"int","value":9999999999},""" +
                    """"F1":{"type":"float","value":2},"F2":{"type":"float","value":"2.0"}""",
            ),
            null,
        )
        e.fetch()
        assertEquals(7, e.int("I1"))
        assertEquals(0, e.int("I2"))
        assertEquals(0, e.int("I3"))
        assertEquals(2.0, e.float("F1"), 0.0)
        assertEquals(0.0, e.float("F2"), 0.0)
    }

    @Test
    fun enumValuesMustBeOptions() {
        val http = FakeHttp()
        val e = engine(http = http)
        http.ok(
            payload(
                """"CHECKOUT_STYLE":{"type":"enum","options":["classic","compact","bold"],"value":"fancy"},""" +
                    """"NEW_ENUM":{"type":"enum","options":["a","b"],"value":"b"},"NO_OPTIONS":{"type":"enum","value":"x"}""",
            ),
            null,
        )
        e.fetch()
        assertEquals("classic", e.enumValue("CHECKOUT_STYLE")) // not an option: bundled value
        assertEquals("b", e.enumValue("NEW_ENUM"))
        assertEquals("x", e.enumValue("NO_OPTIONS"))
    }

    // ---- Languages (SPEC section 7) ----

    @Test
    fun followsTheDeviceLanguage() {
        assertEquals("de", engine(deviceLanguages = listOf("de-AT", "en-US")).language)
        assertEquals("ru", engine(deviceLanguages = listOf("fr-FR", "ru-RU")).language)
        assertEquals("en", engine(deviceLanguages = listOf("fr-FR")).language) // defaultLanguage
        val e = engine(deviceLanguages = listOf("de-DE"))
        assertEquals("Willkommen (eingebaut)", e.text("HOME_TITLE", emptyMap()))
        assertEquals("Hallo Sam!", e.text("WELCOME", mapOf("name" to "Sam")))
    }

    @Test
    fun languageChoiceIsSavedForTheNextLaunch() {
        val storage = MemoryStorage()
        val e = engine(storage = storage, deviceLanguages = listOf("en-US"))
        assertEquals("en", e.language)
        assertTrue(e.setLanguage("RU")) // normalized to the payload's spelling
        assertEquals("ru", e.language)
        assertEquals("Добро пожаловать (встроено)", e.text("HOME_TITLE", emptyMap()))
        assertFalse(e.setLanguage("ru")) // no change
        e.saveLanguage()
        assertEquals("ru", engine(storage = storage).language) // next launch

        assertTrue(e.setLanguage("")) // follow the device again
        assertEquals("en", e.language)
        e.saveLanguage()
        assertNull(storage.text("language"))
    }

    @Test
    fun missingTranslationsUseBaseThenDefaultLanguage() {
        val http = FakeHttp()
        val e = engine(http = http, defaults = null)
        http.ok(payload(""""T":{"type":"text","value":{"en":"English","de":"Deutsch"}},"EMPTY":{"type":"text","value":{"ru":"Только"}}"""), null)
        e.fetch()
        e.setLanguage("de-CH")
        assertEquals("Deutsch", e.text("T", emptyMap())) // base language
        e.setLanguage("fr")
        assertEquals("English", e.text("T", emptyMap())) // defaultLanguage
        assertEquals("", e.text("EMPTY", emptyMap())) // nothing in the chain: ""
    }

    @Test
    fun pluralsUseTheLanguageOfTheTextShown() {
        val http = FakeHttp()
        val e = engine(http = http)
        http.ok(v1, null)
        e.fetch()
        e.setLanguage("ru")
        assertEquals("1 товар", e.plural("CART_COUNT", 1, emptyMap()))
        assertEquals("3 товара", e.plural("CART_COUNT", 3, emptyMap()))
        assertEquals("5 товаров", e.plural("CART_COUNT", 5, emptyMap()))
        assertEquals("21 товар", e.plural("CART_COUNT", 21, emptyMap()))
        e.setLanguage("de")
        assertEquals("1 Artikel", e.plural("CART_COUNT", 1, emptyMap()))

        // Russian device, but this key only has English: English rules (21 is "other", not "one").
        http.ok(payload(""""ITEMS":{"type":"text","plural":true,"value":{"en":{"one":"{count} item","other":"{count} items"}}}"""), null)
        e.fetch()
        e.setLanguage("ru")
        assertEquals("21 items", e.plural("ITEMS", 21, emptyMap()))
    }

    @Test
    fun pluralFallsBackToOther() {
        val http = FakeHttp()
        val e = engine(http = http, defaults = null)
        http.ok(
            payload(
                """"P":{"type":"text","plural":true,"value":{"en":{"other":"{count} things for {name}"}}},""" +
                    """"S":{"type":"text","value":{"en":"{count} plain"}}""",
            ),
            null,
        )
        e.fetch()
        assertEquals("1 things for Sam", e.plural("P", 1, mapOf("name" to "Sam"))) // no "one": use "other"
        assertEquals("{count} things for {name}", e.text("P", emptyMap())) // read without a count
        assertEquals("4 plain", e.plural("S", 4, emptyMap())) // not a plural key: still fills {count}
    }

    // ---- Applying downloads (SPEC section 5) ----

    @Test
    fun nextLaunchKeysWaitForTheNextStart() {
        val storage = MemoryStorage()
        val http = FakeHttp()
        val e = engine(storage = storage, http = http)
        http.ok(v1, "\"v1\"")
        assertEquals(Fetch.CHANGED, e.fetch())
        assertEquals("Welcome", e.text("HOME_TITLE", emptyMap()))
        assertEquals(1, e.release)

        http.ok(v2, "\"v2\"")
        assertEquals(Fetch.CHANGED, e.fetch())
        assertEquals("Welcome back", e.text("HOME_TITLE", emptyMap())) // instant
        assertEquals(9, e.int("MAX_ITEMS"))
        assertEquals(2, e.release) // app fields update right away
        assertEquals("Free shipping today", e.text("PROMO_TEXT", emptyMap())) // next_launch: unchanged

        // The next launch starts from the saved download.
        val next = engine(storage = storage, http = FakeHttp())
        assertEquals("Sale ends Sunday", next.text("PROMO_TEXT", emptyMap()))
        assertEquals("Welcome back", next.text("HOME_TITLE", emptyMap()))
        assertEquals(2, next.release)
    }

    @Test
    fun nextLaunchKeysThatAreNewApplyRightAway() {
        val http = FakeHttp()
        val e = engine(http = http)
        http.ok(payload(""""BRAND_NEW":{"type":"string","apply":"next_launch","value":"one"}"""), null)
        e.fetch()
        assertEquals("one", e.constant("BRAND_NEW")) // not in active or defaults: added now
        http.ok(payload(""""BRAND_NEW":{"type":"string","apply":"next_launch","value":"two"}""", release = 2), null)
        e.fetch()
        assertEquals("one", e.constant("BRAND_NEW")) // known now: waits for the next launch
    }

    @Test
    fun applyDownloadKeepsLaunchValuesAndDroppedKeys() {
        val current = Payload.parse(payload(""""A":{"type":"string","value":"a1"},"N":{"type":"string","apply":"next_launch","value":"n1"},"GONE":{"type":"bool","value":true}"""))!!
        val downloaded = Payload.parse(payload(""""A":{"type":"string","value":"a2"},"N":{"type":"string","apply":"next_launch","value":"n2"}""", release = 5))!!
        val result = applyDownload(current, null, downloaded)
        assertEquals("a2", result.keys["A"]!!.value)
        assertEquals("n1", result.keys["N"]!!.value)
        assertEquals(true, result.keys["GONE"]!!.value) // dropped by the server: kept until the next launch
        assertEquals(5, result.release)
    }

    // ---- Fetching, ETag, failures (SPEC sections 3-4) ----

    @Test
    fun sendsTheRightRequest() {
        val http = FakeHttp()
        val e = Engine(ClientKey.parse(TEST_KEY), null, MemoryStorage(), http, version = "1.2 beta", build = "45", installId = TEST_INSTALL_ID)
        http.ok(v1, "\"abc\"")
        e.fetch()
        val request = http.requests.single()
        assertEquals("http://localhost:8792/v1/config?platform=android&version=1.2+beta&build=45&id=$TEST_INSTALL_ID", request.url)
        assertEquals("Bearer su_test_abcdefgh12345678", request.headers["Authorization"])
        assertEquals("android/$SDK_VERSION", request.headers["X-SU-SDK"])
        assertNull(request.headers["If-None-Match"]) // nothing cached yet
    }

    @Test
    fun etagAnd304() {
        val storage = MemoryStorage()
        val http = FakeHttp()
        val e = engine(storage = storage, http = http)
        http.ok(v1, "\"etag-1\"")
        assertEquals(Fetch.CHANGED, e.fetch())
        assertTrue(storage.text("cache-su_test_abcdefgh12345678")!!.startsWith("\"etag-1\"\n{"))

        http.status(304)
        assertEquals(Fetch.NOT_MODIFIED, e.fetch())
        assertEquals("\"etag-1\"", http.requests.last().headers["If-None-Match"])
        assertEquals("Welcome", e.text("HOME_TITLE", emptyMap()))

        // A new launch sends the cached ETag too.
        val http2 = FakeHttp()
        val next = engine(storage = storage, http = http2)
        http2.status(304)
        assertEquals(Fetch.NOT_MODIFIED, next.fetch())
        assertEquals("\"etag-1\"", http2.requests.single().headers["If-None-Match"])
        assertEquals("Welcome", next.text("HOME_TITLE", emptyMap()))
    }

    @Test
    fun sameContentAgainChangesNothing() {
        val http = FakeHttp()
        val e = engine(http = http)
        http.ok(v1, "\"a\"")
        assertEquals(Fetch.CHANGED, e.fetch())
        http.ok(v1, "\"b\"") // new ETag, same payload
        assertEquals(Fetch.UNCHANGED, e.fetch())
        http.status(304)
        e.fetch()
        assertEquals("\"b\"", http.requests.last().headers["If-None-Match"])
    }

    @Test
    fun failuresKeepTheCurrentValues() {
        val storage = MemoryStorage()
        val http = FakeHttp()
        val e = engine(storage = storage, http = http)
        http.ok(v1, "\"etag-1\"")
        e.fetch()
        val cached = storage.text("cache-su_test_abcdefgh12345678")

        http.status(503)
        assertEquals(Fetch.FAILED, e.fetch())
        http.status(401)
        assertEquals(Fetch.FAILED, e.fetch())
        http.fail(IOException("connection refused"))
        assertEquals(Fetch.FAILED, e.fetch())
        http.ok("<html>not json</html>", "\"x\"")
        assertEquals(Fetch.FAILED, e.fetch())
        http.ok("""{"schema":1,"release":9}""", "\"y\"") // JSON, but not a payload
        assertEquals(Fetch.FAILED, e.fetch())

        assertEquals("Welcome", e.text("HOME_TITLE", emptyMap()))
        assertEquals(1, e.release)
        assertEquals(cached, storage.text("cache-su_test_abcdefgh12345678"))

        // And the next trigger works again, still with the last good ETag.
        http.ok(v2, "\"etag-2\"")
        assertEquals(Fetch.CHANGED, e.fetch())
        assertEquals("\"etag-1\"", http.requests.last().headers["If-None-Match"])
        assertEquals("Welcome back", e.text("HOME_TITLE", emptyMap()))
    }

    @Test
    fun aFailedSaveStillAppliesTheDownload() {
        val storage = MemoryStorage().apply { failWrites = true }
        val http = FakeHttp()
        val e = engine(storage = storage, http = http)
        http.ok(v1, "\"etag-1\"")
        assertEquals(Fetch.CHANGED, e.fetch())
        assertEquals("Welcome", e.text("HOME_TITLE", emptyMap()))
    }

    @Test
    fun cacheIsPerToken() {
        val storage = MemoryStorage()
        val http = FakeHttp()
        val test = engine(storage = storage, http = http)
        http.ok(v1, "\"t\"")
        test.fetch()

        val live = engine(storage = storage, http = FakeHttp(), key = "https://su_live_abcdefgh12345678@api.example.com")
        assertEquals("Welcome (bundled)", live.text("HOME_TITLE", emptyMap())) // Test's download isn't Live's
        assertEquals("live", live.environment)
        assertEquals("Welcome", engine(storage = storage).text("HOME_TITLE", emptyMap()))
    }

    @Test
    fun unreadableCacheIsIgnored() {
        val storage = MemoryStorage()
        storage.files["cache-su_test_abcdefgh12345678"] = "\"e\"\n{broken".toByteArray()
        val http = FakeHttp()
        val e = engine(storage = storage, http = http)
        assertEquals("Welcome (bundled)", e.text("HOME_TITLE", emptyMap()))
        http.status(304)
        e.fetch()
        assertNull(http.requests.single().headers["If-None-Match"]) // no usable cache: no ETag either
    }

    @Test
    fun badKeyMeansDefaultsOnly() {
        val http = FakeHttp()
        val e = Engine(ClientKey.parse("not a key"), Fixtures.payload("defaults"), MemoryStorage(), http, "1.0", "1", TEST_INSTALL_ID)
        assertEquals(Fetch.SKIPPED, e.fetch())
        assertTrue(http.requests.isEmpty())
        assertEquals("Welcome (bundled)", e.text("HOME_TITLE", emptyMap()))
        assertEquals("test", e.environment) // from the defaults
        assertNull(e.image("HOME_BANNER").lightUrl) // no server: bundled images only
        assertEquals("3cd135f2b55b2af7767b469ac1696d918bf92c80552c9fbe2097a66ab1fd2c90.png", e.image("HOME_BANNER").lightId)
    }

    @Test
    fun neverTwoRequestsAtOnce() {
        val entered = CountDownLatch(1)
        val release = CountDownLatch(1)
        var calls = 0
        val http = Http { _, _ ->
            calls++
            entered.countDown()
            release.await(5, TimeUnit.SECONDS)
            HttpResponse(304)
        }
        val e = engine(http = http)
        var first: Fetch? = null
        val t = thread { first = e.fetch() }
        assertTrue(entered.await(5, TimeUnit.SECONDS))
        assertEquals(Fetch.BUSY, e.fetch()) // while the first one runs
        release.countDown()
        t.join()
        assertEquals(Fetch.NOT_MODIFIED, first)
        assertEquals(1, calls)
    }
}
