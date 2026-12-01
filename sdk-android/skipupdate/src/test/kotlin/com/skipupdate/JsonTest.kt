package com.skipupdate

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Assert.fail
import org.junit.Test

class JsonTest {
    @Test
    fun parsesValues() {
        assertEquals(
            mapOf("a" to 1L, "b" to listOf(true, false, null), "c" to mapOf("d" to "e"), "f" to emptyList<Any>(), "g" to emptyMap<String, Any>()),
            Json.parse(""" { "a" : 1, "b": [true, false, null], "c": {"d": "e"}, "f": [], "g": {} } """),
        )
        assertEquals("x", Json.parse("\"x\""))
        assertNull(Json.parse(" null "))
    }

    @Test
    fun keepsKeyOrder() {
        assertEquals(listOf("z", "a", "m"), (Json.parse("""{"z":1,"a":2,"m":3}""") as Map<*, *>).keys.toList())
    }

    @Test
    fun parsesNumbers() {
        assertEquals(0L, Json.parse("0"))
        assertEquals(-42L, Json.parse("-42"))
        assertEquals(1.0, Json.parse("1.0"))
        assertEquals(0.8, Json.parse("0.8"))
        assertEquals(-2.5e-3, Json.parse("-2.5e-3"))
        assertEquals(1e10, Json.parse("1E10"))
        assertEquals(Long.MAX_VALUE, Json.parse("9223372036854775807"))
        assertEquals(1e20, Json.parse("100000000000000000000")) // too big for a Long
    }

    @Test
    fun parsesStrings() {
        assertEquals("a\"b\\c/d\b\u000C\n\r\t", Json.parse(""""a\"b\\c\/d\b\f\n\r\t""""))
        assertEquals("Добро пожаловать", Json.parse("\"Добро пожаловать\""))
        assertEquals("é€", Json.parse(""""\u00e9\u20AC""""))
        assertEquals("😀", Json.parse(""""\ud83d\ude00"""")) // surrogate pair
        assertEquals("{{braces}}", Json.parse("\"{{braces}}\""))
    }

    @Test
    fun parsesTheFixtures() {
        for (name in listOf("defaults", "payload-v1", "payload-v2")) {
            val json = Json.parse(Fixtures.text(name)) as Map<*, *>
            assertEquals(1L, json["schema"])
            assertEquals(18, (json["keys"] as Map<*, *>).size)
        }
        val ru = ((((Json.parse(Fixtures.text("payload-v1")) as Map<*, *>)["keys"] as Map<*, *>)["CART_COUNT"] as Map<*, *>)["value"] as Map<*, *>)["ru"]
        assertEquals(mapOf("one" to "{count} товар", "few" to "{count} товара", "many" to "{count} товаров", "other" to "{count} товара"), ru)
    }

    @Test
    fun toleratesByteOrderMark() {
        assertEquals(mapOf("a" to 1L), Json.parse("\uFEFF{\"a\":1}"))
    }

    @Test
    fun rejectsInvalidJson() {
        val bad = listOf(
            "", " ", "{", "}", "[1,]", "{\"a\":1,}", "{a:1}", "{\"a\" 1}", "[1 2]", "'x'", "\"unterminated",
            "\"bad \\x escape\"", "\"\\u12\"", "\"\\u12G4\"", "\"line\nbreak\"", "01", "1.", ".5", "-", "1e", "+1",
            "tru", "nul", "NaN", "Infinity", "{} {}", "[1] x", "{\"a\":1}}",
            "[".repeat(100) + "]".repeat(100), // nested too deeply
        )
        for (text in bad) {
            try {
                Json.parse(text)
                fail("Expected an error for: $text")
            } catch (e: Json.Error) {
                assertTrue(e.message!!.isNotEmpty())
            }
        }
    }
}
