package com.skipupdate

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

class ClientKeyTest {
    @Test
    fun parsesKeys() {
        val test = ClientKey.parse("http://su_test_k2j4h5g6f7d8s9a0q1w2e3r4t5@localhost:8788")!!
        assertEquals("su_test_k2j4h5g6f7d8s9a0q1w2e3r4t5", test.token)
        assertEquals("http://localhost:8788", test.baseUrl)
        assertEquals("test", test.environment)

        val live = ClientKey.parse("  https://su_live_k2j4h5g6f7d8s9a0q1w2e3r4t5@api.example.com/ ")!!
        assertEquals("https://api.example.com", live.baseUrl)
        assertEquals("live", live.environment)

        assertEquals("http://10.0.2.2:8792", ClientKey.parse("HTTP://su_test_abcdefgh12345678@10.0.2.2:8792")!!.baseUrl)
        assertEquals("http://[::1]:8788", ClientKey.parse("http://su_test_abcdefgh12345678@[::1]:8788")!!.baseUrl)
    }

    @Test
    fun rejectsBadKeys() {
        val bad = listOf(
            null,
            "",
            "nonsense",
            "su_test_abcdefgh12345678",
            "http://localhost:8788", // no token
            "ftp://su_test_abcdefgh12345678@localhost",
            "http://su_prod_abcdefgh12345678@localhost", // unknown environment
            "http://su_test_short@localhost", // token too short
            "http://su_test_abcd-efgh-1234@localhost",
            "http://su_test_abcdefgh12345678:secret@localhost", // password part
            "http://su_test_abcdefgh12345678@", // no host
            "http://su_test_abcdefgh12345678@localhost:8788/v1", // has a path
            "http://su_test_abcdefgh12345678@localhost?x=1",
            "http://su_test_abcdefgh12345678@localhost#x",
            "http://su_test_abcdefgh 12345678@localhost",
        )
        for (key in bad) assertNull(key, ClientKey.parse(key))
    }
}
