package com.skipupdate

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

class TextTest {
    private fun format(template: String, vararg args: Pair<String, String>) = Text.format(template, mapOf(*args))

    @Test
    fun fillsPlaceholders() {
        assertEquals("Hi Sam!", format("Hi {name}!", "name" to "Sam"))
        assertEquals("Sam has 3 items, Sam", format("{name} has {count} items, {name}", "name" to "Sam", "count" to "3"))
        assertEquals("x_1=a Y=b", format("x_1={x_1} Y={Y}", "x_1" to "a", "Y" to "b"))
        assertEquals("_ok", format("{_x}", "_x" to "_ok"))
        assertEquals("No placeholders", format("No placeholders", "name" to "Sam"))
        assertEquals("", format(""))
    }

    @Test
    fun keepsPlaceholdersWithoutArguments() {
        assertEquals("Hi {name}!", format("Hi {name}!"))
        assertEquals("Hi Sam, {other}", format("Hi {name}, {other}", "name" to "Sam"))
    }

    @Test
    fun doubleBracesAreLiteral() {
        assertEquals("{name} is Sam", format("{{name}} is {name}", "name" to "Sam"))
        assertEquals("a { b } c", format("a {{ b }} c"))
        assertEquals("{Sam}", format("{{{name}}}", "name" to "Sam"))
        assertEquals("{}", format("{{}}"))
        assertEquals("JSON: {\"a\": 1}", format("JSON: {{\"a\": 1}}"))
    }

    @Test
    fun loneAndInvalidBracesAreText() {
        assertEquals("a { b", format("a { b", "b" to "x"))
        assertEquals("a } b", format("a } b"))
        assertEquals("{1abc} {a-b} {} {name", format("{1abc} {a-b} {} {name", "name" to "x", "1abc" to "x"))
        assertEquals("{ name }", format("{ name }", "name" to "x"))
        assertEquals("{ñ}", format("{ñ}", "ñ" to "x")) // names are ASCII only
        assertEquals("trailing {", format("trailing {"))
        assertEquals("x}", format("{a}}", "a" to "x"))
    }

    @Test
    fun choosesDeviceLanguage() {
        val available = listOf("en", "de", "ru", "pt-BR")
        assertEquals("de", Text.chooseLanguage(listOf("de-DE", "en-US"), available, "en"))
        assertEquals("ru", Text.chooseLanguage(listOf("fr-FR", "ru-RU"), available, "en")) // first one the app has
        assertEquals("pt-BR", Text.chooseLanguage(listOf("pt-BR"), available, "en")) // full tag first
        assertEquals("pt-BR", Text.chooseLanguage(listOf("pt_br"), available, "en")) // any case and separator
        assertEquals("en", Text.chooseLanguage(listOf("pt-PT"), available, "en")) // no pt, no pt-PT
        assertEquals("pt", Text.chooseLanguage(listOf("pt-PT"), listOf("en", "pt"), "en")) // base language
        assertEquals("pt-BR", Text.chooseLanguage(listOf("pt-BR"), listOf("pt", "pt-BR"), "en"))
        assertEquals("pt", Text.chooseLanguage(listOf("pt-PT"), listOf("pt-BR", "pt"), "en"))
        assertEquals("zh-Hans", Text.chooseLanguage(listOf("zh-Hans-CN"), listOf("en", "zh-Hans"), "en"))
        // Each preferred language is tried fully (tag, then base) before the next one.
        assertEquals("en", Text.chooseLanguage(listOf("en-US", "pt-BR"), listOf("en", "pt-BR"), "de"))
        assertEquals("de", Text.chooseLanguage(listOf("fr-FR", "ja-JP"), available, "de")) // default
        assertEquals("de", Text.chooseLanguage(emptyList(), available, "de"))
    }

    @Test
    fun textLookupChain() {
        val value = mapOf("en" to "Hello", "de" to "Hallo", "pt" to "Olá", "zh-Hant" to "你好")
        assertEquals("de" to "Hallo", Text.translation(value, "de", "en"))
        assertEquals("de" to "Hallo", Text.translation(value, "de-AT", "en")) // base language
        assertEquals("pt" to "Olá", Text.translation(value, "pt-BR", "en"))
        assertEquals("zh-Hant" to "你好", Text.translation(value, "zh-hant-TW", "en"))
        assertEquals("en" to "Hello", Text.translation(value, "ru", "en")) // default language
        assertEquals("de" to "Hallo", Text.translation(value, "ru", "de"))
        assertNull(Text.translation(value, "ru", "fr")) // nothing: the caller falls back further
        assertNull(Text.translation("not a map", "en", "en"))
        assertNull(Text.translation(null, "en", "en"))
        assertEquals(listOf("zh-hans-cn", "zh-hans", "zh"), Text.prefixes("zh_Hans_CN"))
    }
}
