package com.skipupdate

import kotlin.math.abs

/** Text rules from SPEC sections 1 and 7: placeholders, languages and the text lookup chain. */
internal object Text {
    /**
     * Replaces `{name}` placeholders with [args]; `{{` and `}}` are a literal `{` and `}`.
     * A placeholder without an argument stays as written, so a missing argument is easy to spot.
     */
    fun format(template: String, args: Map<String, String>): String {
        if (template.indexOf('{') < 0 && template.indexOf('}') < 0) return template
        val out = StringBuilder(template.length + 16)
        var i = 0
        while (i < template.length) {
            val c = template[i]
            if ((c == '{' || c == '}') && i + 1 < template.length && template[i + 1] == c) {
                out.append(c) // escaped brace
                i += 2
                continue
            }
            if (c == '{') {
                val end = placeholderEnd(template, i + 1)
                if (end > 0) {
                    out.append(args[template.substring(i + 1, end)] ?: template.substring(i, end + 1))
                    i = end + 1
                    continue
                }
            }
            out.append(c) // a lone brace is just text
            i++
        }
        return out.toString()
    }

    /** Index of the `}` that closes a placeholder name (`[A-Za-z_][A-Za-z0-9_]*`) starting at [start], or -1. */
    private fun placeholderEnd(s: String, start: Int): Int {
        if (start >= s.length || !(isAsciiLetter(s[start]) || s[start] == '_')) return -1
        var j = start + 1
        while (j < s.length && (isAsciiLetter(s[j]) || s[j] in '0'..'9' || s[j] == '_')) j++
        return if (j < s.length && s[j] == '}') j else -1
    }

    private fun isAsciiLetter(c: Char) = c in 'a'..'z' || c in 'A'..'Z'

    /** Language tags compare case-insensitively, with `_` and `-` treated alike. */
    fun normalize(tag: String): String = tag.trim().replace('_', '-').lowercase()

    /** The tag, then shorter prefixes down to the base language: `zh-hans-cn`, `zh-hans`, `zh`. */
    fun prefixes(tag: String): List<String> {
        val result = ArrayList<String>(3)
        var t = normalize(tag)
        while (t.isNotEmpty()) {
            result.add(t)
            val cut = t.lastIndexOf('-')
            if (cut < 0) break
            t = t.substring(0, cut)
        }
        return result
    }

    /**
     * SPEC section 7: the first of the device's [preferred] languages that [available] contains,
     * trying each full tag before its base language. Otherwise [defaultLanguage].
     */
    fun chooseLanguage(preferred: List<String>, available: List<String>, defaultLanguage: String): String {
        for (tag in preferred) {
            for (candidate in prefixes(tag)) {
                available.firstOrNull { normalize(it) == candidate }?.let { return it }
            }
        }
        return defaultLanguage
    }

    /**
     * The text lookup chain for a per-language value: [language] → its base language → [defaultLanguage].
     * Returns the language actually used (it picks the plural rules) and its value, or null.
     */
    fun translation(value: Any?, language: String, defaultLanguage: String): Pair<String, Any>? {
        val map = value as? Map<*, *> ?: return null
        for (candidate in prefixes(language) + normalize(defaultLanguage)) {
            map[candidate]?.let { return candidate to it } // the usual case: tags are already lower case
            for ((tag, text) in map) {
                if (tag is String && text != null && normalize(tag) == candidate) return tag to text
            }
        }
        return null
    }
}

/** CLDR plural categories for whole numbers: the table in SPEC section 7 (Android uses ICU at runtime). */
internal object Plurals {
    fun category(language: String, count: Int): String {
        val n = abs(count.toLong())
        val mod10 = n % 10
        val mod100 = n % 100
        val slavicFew = mod10 in 2L..4L && mod100 !in 12L..14L
        return when (Text.normalize(language).substringBefore('-')) {
            "ja", "zh", "ko", "th", "vi", "id", "in", "ms" -> "other"
            "fr", "pt", "fa", "hi" -> if (n <= 1L) "one" else "other"
            "ru", "uk", "be" -> when {
                mod10 == 1L && mod100 != 11L -> "one"
                slavicFew -> "few"
                else -> "many"
            }
            "pl" -> when {
                n == 1L -> "one"
                slavicFew -> "few"
                else -> "many"
            }
            "cs", "sk" -> when (n) {
                1L -> "one"
                in 2L..4L -> "few"
                else -> "other"
            }
            "ar" -> when {
                n == 0L -> "zero"
                n == 1L -> "one"
                n == 2L -> "two"
                mod100 in 3L..10L -> "few"
                mod100 in 11L..99L -> "many"
                else -> "other"
            }
            "he", "iw" -> when (n) {
                1L -> "one"
                2L -> "two"
                else -> "other"
            }
            else -> if (n == 1L) "one" else "other"
        }
    }
}
