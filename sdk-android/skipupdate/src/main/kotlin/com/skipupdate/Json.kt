package com.skipupdate

/**
 * A small, strict JSON parser. The SDK has no dependencies, and org.json is only a stub in plain JVM
 * unit tests, so the core parses JSON itself.
 *
 * Objects become `Map<String, Any?>` (insertion ordered), arrays `List<Any?>`, integers `Long`
 * (`Double` when they have a fraction or exponent, or don't fit), plus `String`, `Boolean` and `null`.
 */
internal object Json {
    class Error(message: String) : Exception(message)

    /** Parses one JSON document. Throws [Error] when the text isn't valid JSON. */
    fun parse(text: String): Any? = Parser(text).document()

    private const val MAX_DEPTH = 64 // deep enough for any payload, shallow enough to never overflow the stack

    private class Parser(private val s: String) {
        private var i = 0
        private var depth = 0

        fun document(): Any? {
            if (s.startsWith('﻿')) i = 1 // tolerate a byte order mark
            val result = value()
            skipSpace()
            if (i < s.length) fail("Unexpected text after the document")
            return result
        }

        private fun value(): Any? {
            skipSpace()
            if (i >= s.length) fail("Unexpected end")
            return when (val c = s[i]) {
                '{' -> obj()
                '[' -> array()
                '"' -> string()
                't' -> literal("true", true)
                'f' -> literal("false", false)
                'n' -> literal("null", null)
                else -> if (c == '-' || c in '0'..'9') number() else fail("Unexpected '$c'")
            }
        }

        private fun obj(): Map<String, Any?> {
            enter()
            i++ // {
            val map = LinkedHashMap<String, Any?>()
            skipSpace()
            if (peek() == '}') {
                i++
            } else {
                while (true) {
                    skipSpace()
                    if (peek() != '"') fail("Expected a string key")
                    val key = string()
                    skipSpace()
                    if (peek() != ':') fail("Expected ':'")
                    i++
                    map[key] = value()
                    skipSpace()
                    when (take()) {
                        ',' -> continue
                        '}' -> break
                        else -> fail("Expected ',' or '}'")
                    }
                }
            }
            depth--
            return map
        }

        private fun array(): List<Any?> {
            enter()
            i++ // [
            val list = ArrayList<Any?>()
            skipSpace()
            if (peek() == ']') {
                i++
            } else {
                while (true) {
                    list.add(value())
                    skipSpace()
                    when (take()) {
                        ',' -> continue
                        ']' -> break
                        else -> fail("Expected ',' or ']'")
                    }
                }
            }
            depth--
            return list
        }

        private fun string(): String {
            i++ // opening quote
            val out = StringBuilder()
            while (true) {
                if (i >= s.length) fail("Unterminated string")
                val c = s[i++]
                when {
                    c == '"' -> return out.toString()
                    c == '\\' -> {
                        if (i >= s.length) fail("Unterminated escape")
                        when (val e = s[i++]) {
                            '"', '\\', '/' -> out.append(e)
                            'b' -> out.append('\b')
                            'f' -> out.append('\u000C')
                            'n' -> out.append('\n')
                            'r' -> out.append('\r')
                            't' -> out.append('\t')
                            // Surrogate pairs arrive as two \u escapes; appending both code units rebuilds them.
                            'u' -> out.append(hex4())
                            else -> fail("Bad escape '\\$e'")
                        }
                    }
                    c < ' ' -> fail("Control character in string")
                    else -> out.append(c)
                }
            }
        }

        private fun hex4(): Char {
            if (i + 4 > s.length) fail("Bad \\u escape")
            var code = 0
            repeat(4) {
                val digit = Character.digit(s[i++], 16)
                if (digit < 0) fail("Bad \\u escape")
                code = code * 16 + digit
            }
            return code.toChar()
        }

        private fun number(): Any {
            val start = i
            if (peek() == '-') i++
            when {
                peek() == '0' -> i++
                peek() in '1'..'9' -> while (peek() in '0'..'9') i++
                else -> fail("Bad number")
            }
            var integer = true
            if (peek() == '.') {
                integer = false
                i++
                if (peek() !in '0'..'9') fail("Bad number")
                while (peek() in '0'..'9') i++
            }
            if (peek() == 'e' || peek() == 'E') {
                integer = false
                i++
                if (peek() == '+' || peek() == '-') i++
                if (peek() !in '0'..'9') fail("Bad number")
                while (peek() in '0'..'9') i++
            }
            val text = s.substring(start, i)
            return (if (integer) text.toLongOrNull() else null) ?: text.toDouble()
        }

        private fun literal(word: String, result: Any?): Any? {
            if (!s.startsWith(word, i)) fail("Unexpected text")
            i += word.length
            return result
        }

        private fun enter() {
            if (++depth > MAX_DEPTH) fail("Nested too deeply")
        }

        private fun skipSpace() {
            while (i < s.length && (s[i] == ' ' || s[i] == '\n' || s[i] == '\r' || s[i] == '\t')) i++
        }

        private fun peek(): Char = if (i < s.length) s[i] else '\u0000'

        private fun take(): Char = if (i < s.length) s[i++] else '\u0000'

        private fun fail(message: String): Nothing = throw Error("$message at $i")
    }
}
