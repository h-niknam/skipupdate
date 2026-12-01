package com.skipupdate

import org.junit.Assert.assertEquals
import org.junit.Test

class PluralsTest {
    private fun check(language: String, expected: Map<Int, String>) {
        for ((n, category) in expected) assertEquals("$language $n", category, Plurals.category(language, n))
    }

    @Test
    fun english() = check("en", mapOf(0 to "other", 1 to "one", 2 to "other", 5 to "other", 21 to "other", -1 to "one"))

    @Test
    fun russianOneFewMany() {
        val expected = mapOf(
            0 to "many", 1 to "one", 2 to "few", 3 to "few", 4 to "few", 5 to "many", 10 to "many",
            11 to "many", 12 to "many", 14 to "many", 15 to "many", 21 to "one", 22 to "few", 25 to "many",
            101 to "one", 111 to "many", 112 to "many", 122 to "few", 1001 to "one",
        )
        check("ru", expected)
        check("uk", expected)
        check("be-BY", expected)
    }

    @Test
    fun arabic() = check(
        "ar",
        mapOf(
            0 to "zero", 1 to "one", 2 to "two", 3 to "few", 10 to "few", 11 to "many", 99 to "many",
            100 to "other", 101 to "other", 102 to "other", 103 to "few", 111 to "many", 1000 to "other",
        ),
    )

    @Test
    fun polish() = check("pl", mapOf(1 to "one", 2 to "few", 4 to "few", 5 to "many", 12 to "many", 21 to "many", 22 to "few", 0 to "many"))

    @Test
    fun czechAndSlovak() {
        check("cs", mapOf(0 to "other", 1 to "one", 2 to "few", 4 to "few", 5 to "other", 22 to "other"))
        check("sk", mapOf(1 to "one", 3 to "few", 5 to "other"))
    }

    @Test
    fun frenchFamily() {
        for (language in listOf("fr", "pt", "fa", "hi", "pt-BR")) {
            check(language, mapOf(0 to "one", 1 to "one", 2 to "other", 21 to "other"))
        }
    }

    @Test
    fun hebrew() = check("he", mapOf(1 to "one", 2 to "two", 3 to "other", 20 to "other"))

    @Test
    fun alwaysOther() {
        for (language in listOf("ja", "zh", "zh-Hant", "ko", "th", "vi", "id", "ms")) {
            check(language, mapOf(0 to "other", 1 to "other", 2 to "other"))
        }
    }

    @Test
    fun everythingElse() {
        check("de", mapOf(0 to "other", 1 to "one", 2 to "other"))
        check("xx", mapOf(1 to "one", 3 to "other"))
    }
}
