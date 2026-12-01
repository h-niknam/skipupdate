import Foundation

/// Language choice, translations, placeholders and plurals (SPEC.md sections 1 and 7).
enum Text {
    // MARK: Languages

    /// "pt-BR" → "pt".
    static func baseLanguage(_ tag: String) -> String {
        String(tag.lowercased().split(whereSeparator: { $0 == "-" || $0 == "_" }).first ?? "")
    }

    /// The first preferred language the payload has, by full tag (`pt-BR`) and then by base language (`pt`).
    /// Returns the payload's spelling.
    static func pickLanguage(preferred: [String], available: [String]) -> String? {
        for tag in preferred {
            let full = tag.replacingOccurrences(of: "_", with: "-").lowercased()
            if let hit = available.first(where: { $0.lowercased() == full }) { return hit }
            let base = baseLanguage(tag)
            if let hit = available.first(where: { $0.lowercased() == base }) { return hit }
        }
        return nil
    }

    /// Where a translation is looked up: the language, its base language, then the default language(s).
    static func chain(_ languages: [String]) -> [String] {
        var chain: [String] = []
        for language in languages where !language.isEmpty {
            for candidate in [language, baseLanguage(language)]
            where !chain.contains(where: { $0.caseInsensitiveCompare(candidate) == .orderedSame }) {
                chain.append(candidate)
            }
        }
        return chain
    }

    /// The translation for the first language of the chain that a text value has, and that language.
    static func translation(_ value: JSONValue, chain: [String]) -> (value: JSONValue, language: String)? {
        guard let translations = value.object else { return nil }
        for language in chain {
            if let hit = translations[language] { return (hit, language) }
            if let hit = translations.first(where: { $0.key.caseInsensitiveCompare(language) == .orderedSame }) {
                return (hit.value, hit.key)
            }
        }
        return nil
    }

    /// The text of one translation: a plain string, or the plural form for `count` (`other` when that
    /// form is missing, or when a plural text is read without a count).
    static func template(_ translation: JSONValue, count: Int?, language: String) -> String? {
        switch translation {
        case .string(let text):
            return text
        case .object(let forms):
            let category = count.map { pluralCategory(language, $0) } ?? "other"
            return forms[category]?.string ?? forms["other"]?.string
        default:
            return nil
        }
    }

    // MARK: Placeholders

    /// Replaces `{name}` with `args[name]`. `{{` and `}}` are literal braces. Placeholders without an
    /// argument stay as written, so a missing argument is visible instead of silently empty.
    static func format(_ template: String, _ args: [String: String]) -> String {
        guard template.contains("{") || template.contains("}") else { return template }
        let chars = Array(template.unicodeScalars)
        var out = String.UnicodeScalarView()
        var i = 0
        while i < chars.count {
            let char = chars[i]
            if char == "{" || char == "}", i + 1 < chars.count, chars[i + 1] == char {
                out.append(char)
                i += 2
            } else if char == "{", let end = placeholderEnd(chars, from: i + 1) {
                let name = String(String.UnicodeScalarView(chars[(i + 1)..<end]))
                if let value = args[name] { out.append(contentsOf: value.unicodeScalars) } else { out.append(contentsOf: chars[i...end]) }
                i = end + 1
            } else {
                out.append(char)
                i += 1
            }
        }
        return String(out)
    }

    /// The index of the `}` that closes a placeholder name (`[A-Za-z_][A-Za-z0-9_]*`) starting at `start`.
    private static func placeholderEnd(_ chars: [Unicode.Scalar], from start: Int) -> Int? {
        var i = start
        while i < chars.count, isNameChar(chars[i], first: i == start) { i += 1 }
        return i > start && i < chars.count && chars[i] == "}" ? i : nil
    }

    private static func isNameChar(_ char: Unicode.Scalar, first: Bool) -> Bool {
        char == "_" || ("a"..."z").contains(char) || ("A"..."Z").contains(char) || (!first && ("0"..."9").contains(char))
    }

    // MARK: Plurals

    /// The CLDR plural category for a whole number, from the iOS table in SPEC.md section 7.
    static func pluralCategory(_ language: String, _ count: Int) -> String {
        let n = count.magnitude // UInt, so Int.min cannot overflow
        let n10 = n % 10, n100 = n % 100
        switch baseLanguage(language) {
        case "ja", "zh", "ko", "th", "vi", "id", "ms":
            return "other"
        case "fr", "pt", "fa", "hi":
            return n <= 1 ? "one" : "other"
        case "ru", "uk", "be":
            if n10 == 1 && n100 != 11 { return "one" }
            if (2...4).contains(n10) && !(12...14).contains(n100) { return "few" }
            return "many"
        case "pl":
            if n == 1 { return "one" }
            if (2...4).contains(n10) && !(12...14).contains(n100) { return "few" }
            return "many"
        case "cs", "sk":
            return n == 1 ? "one" : (2...4).contains(n) ? "few" : "other"
        case "ar":
            switch n {
            case 0: return "zero"
            case 1: return "one"
            case 2: return "two"
            default: return (3...10).contains(n100) ? "few" : (11...99).contains(n100) ? "many" : "other"
            }
        case "he":
            return n == 1 ? "one" : n == 2 ? "two" : "other"
        default:
            return n == 1 ? "one" : "other"
        }
    }
}
