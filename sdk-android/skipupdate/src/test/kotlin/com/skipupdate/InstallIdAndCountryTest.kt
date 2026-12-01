package com.skipupdate

import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.IOException
import java.net.URLDecoder
import java.util.UUID

/** SPEC sections 3-4: the install id and the country sent with every config request. */
class InstallIdAndCountryTest {
    private val uuidV4 = Regex("[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}")

    @After
    fun tearDown() = SU.install(null)

    // ---- Install id ----

    @Test
    fun installIdIsMadeOnceAndKeptAfterARestart() {
        val prefs = MemoryPrefs()
        val id = loadInstallId(prefs)
        assertEquals(mapOf("id" to id), prefs.values) // saved under "id"
        assertEquals(id, loadInstallId(prefs)) // next launch, same storage
        assertEquals(id, loadInstallId(prefs))
        assertEquals(mapOf("id" to id), prefs.values)
        assertNotEquals(id, loadInstallId(MemoryPrefs())) // another install
    }

    @Test
    fun installIdIsALowerCaseUuidV4() {
        repeat(50) {
            val id = loadInstallId(MemoryPrefs())
            assertTrue(id, uuidV4.matches(id))
            val uuid = UUID.fromString(id)
            assertEquals(4, uuid.version())
            assertEquals(2, uuid.variant()) // RFC 4122
            assertEquals(id.lowercase(), id)
        }
    }

    @Test
    fun anUnusableSavedIdIsReplaced() {
        // The last one is a UUID, but v1.
        for (bad in listOf("", "not an id", TEST_INSTALL_ID.uppercase(), "6ba7b810-9dad-11d1-80b4-00c04fd430c8")) {
            val prefs = MemoryPrefs().apply { values["id"] = bad }
            val id = loadInstallId(prefs)
            assertTrue(id, uuidV4.matches(id))
            assertEquals(id, prefs.values["id"])
        }
    }

    @Test
    fun brokenStorageStillGivesAnId() {
        val logs = ArrayList<String>()
        assertTrue(uuidV4.matches(loadInstallId(MemoryPrefs().apply { failWrites = true }) { logs.add(it) }))
        assertTrue(uuidV4.matches(loadInstallId(MemoryPrefs().apply { failReads = true; failWrites = true }) { logs.add(it) }))
        assertTrue(logs.isNotEmpty())
    }

    @Test
    fun installIdIsSentWithEveryRequest() {
        val prefs = MemoryPrefs()
        val http = FakeHttp()
        val e = engine(http = http, installId = loadInstallId(prefs))
        http.ok(Fixtures.text("payload-v1"), "\"e1\"")
        http.status(304)
        http.status(503)
        http.fail(IOException("offline"))
        repeat(4) { e.fetch() }

        // The next launch reads the same id from the same storage.
        val http2 = FakeHttp().apply { status(304) }
        engine(http = http2, installId = loadInstallId(prefs)).fetch()

        val requests = http.requests + http2.requests
        assertEquals(5, requests.size)
        for (request in requests) assertEquals(prefs.values["id"], query(request.url)["id"])
    }

    @Test
    fun suInstallIdIsTheStartedOne() {
        SU.install(null)
        assertEquals("", SU.installId) // before start()
        SU.install(engine(installId = TEST_INSTALL_ID))
        assertEquals(TEST_INSTALL_ID, SU.installId)
    }

    // ---- Country ----

    @Test
    fun countryIsSentUpperCase() {
        for (value in listOf("de", "DE", "De", "dE")) {
            val http = FakeHttp().apply { status(304); status(304) }
            val logs = ArrayList<String>()
            val e = engine(http = http, country = value, log = { logs.add(it) })
            repeat(2) { e.fetch() }
            assertEquals(2, http.requests.size)
            for (request in http.requests) {
                assertEquals("http://localhost:8792/v1/config?platform=android&version=1.0&build=1&id=$TEST_INSTALL_ID&country=DE", request.url)
            }
            assertTrue(logs.none { "country" in it })
        }
    }

    @Test
    fun aBadCountryIsNotSent() {
        // Two letters A-Z only: no trimming, no other alphabets (the last one is full-width ＤＥ).
        for (value in listOf("", "D", "DEU", "D1", "D-", " de", "de ", "ÄÖ", "ＤＥ")) {
            val http = FakeHttp().apply { status(304); status(304) }
            val logs = ArrayList<String>()
            val e = engine(http = http, country = value, log = { logs.add(it) })
            repeat(2) { e.fetch() }
            assertEquals(2, http.requests.size)
            for (request in http.requests) {
                assertFalse(value, "country=" in request.url)
                assertEquals(TEST_INSTALL_ID, query(request.url)["id"]) // the rest of the request is as usual
            }
            assertEquals(value, 1, logs.count { "options.country" in it }) // one warning, not one per request
        }
    }

    @Test
    fun noCountryWithoutTheOption() {
        val http = FakeHttp().apply { status(304) }
        val logs = ArrayList<String>()
        engine(http = http, log = { logs.add(it) }).fetch()
        assertFalse("country=" in http.requests.single().url)
        assertTrue(logs.none { "country" in it })
    }

    /** A request URL's query parameters, decoded. */
    private fun query(url: String): Map<String, String> = url.substringAfter('?').split('&').associate {
        URLDecoder.decode(it.substringBefore('='), "UTF-8") to URLDecoder.decode(it.substringAfter('=', ""), "UTF-8")
    }
}
