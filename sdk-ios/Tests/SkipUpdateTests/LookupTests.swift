import XCTest
@testable import SkipUpdate

/// Reads: active payload → bundled defaults → the type's fallback (SPEC.md section 8).
final class LookupTests: SUTestCase {
    /// Starts offline with `data` as the cached payload of an earlier launch.
    func startWithCache(_ data: Data, preferred: [String] = ["en-US"], debugLogs: Bool = false) -> SU {
        seedCache(data)
        let su = makeSU(preferred: preferred)
        su.start(testKey, options: SUOptions(debugLogs: debugLogs))
        return su
    }

    func testEveryTypeFromTheActivePayload() {
        let su = startWithCache(Fixture.data("payload-v1"))
        XCTAssertEqual(su.release, 1)
        XCTAssertEqual(su.environment, "test")
        XCTAssertEqual(su.languages, ["en", "de", "ru"])
        XCTAssertEqual(su.string("HOME_TITLE"), "Welcome")
        XCTAssertEqual(su.string("WELCOME", args: ["name": "Sam"]), "Hi Sam!")
        XCTAssertEqual(su.plural("CART_COUNT", count: 1), "1 item")
        XCTAssertEqual(su.plural("CART_COUNT", count: 2), "2 items")
        XCTAssertEqual(su.constant("SUPPORT_EMAIL"), "help@example.com")
        XCTAssertEqual(su.url("TERMS_URL"), URL(string: "https://example.com/terms"))
        XCTAssertEqual(su.bool("NEW_CHECKOUT"), false)
        XCTAssertEqual(su.int("MAX_ITEMS"), 5)
        XCTAssertEqual(su.float("PRICE_FACTOR"), 1.0)
        XCTAssertEqual(su.color("PRIMARY"), SUColorValue(light: "#0A66FF", dark: "#4C8DFF"))
        XCTAssertEqual(su.size("CARD_PADDING"), .points(16))
        XCTAssertEqual(su.size("BANNER_WIDTH"), .fill)
        XCTAssertEqual(su.scale("BANNER_SCALE"), .fill)
        XCTAssertEqual(su.enumValue("CHECKOUT_STYLE"), "classic")
        XCTAssertEqual(su.image("HOME_BANNER").lightID, Fixture.lightBanner)
        XCTAssertEqual(su.image("HOME_BANNER").darkID, Fixture.darkBanner)
        XCTAssertEqual(su.constant("OLD_PROMO"), "Old promo", "deprecated keys are still delivered")
    }

    func testMissingInActiveComesFromDefaults() {
        let su = startWithCache(Fixture.payload(keys: ["HOME_TITLE": nil, "MAX_ITEMS": nil, "PRIMARY": nil]))
        XCTAssertEqual(su.string("HOME_TITLE"), "Welcome (bundled)")
        XCTAssertEqual(su.int("MAX_ITEMS"), 5)
        XCTAssertEqual(su.color("PRIMARY").light, "#666666")
    }

    func testMissingEverywhereGivesTheTypeFallback() {
        let su = startWithCache(Fixture.data("payload-v1"))
        XCTAssertEqual(su.string("NOPE"), "")
        XCTAssertEqual(su.string("NOPE", args: ["a": "b"]), "")
        XCTAssertEqual(su.plural("NOPE", count: 2), "")
        XCTAssertEqual(su.constant("NOPE"), "")
        XCTAssertNil(su.url("NOPE"))
        XCTAssertEqual(su.bool("NOPE"), false)
        XCTAssertEqual(su.int("NOPE"), 0)
        XCTAssertEqual(su.float("NOPE"), 0)
        XCTAssertEqual(su.color("NOPE"), .transparent)
        XCTAssertEqual(su.color("NOPE").light, "#00000000")
        XCTAssertEqual(su.size("NOPE"), .wrap)
        XCTAssertEqual(su.scale("NOPE"), .fit)
        XCTAssertEqual(su.enumValue("NOPE"), "")
        XCTAssertEqual(su.image("NOPE"), .none)
        XCTAssertNil(su.image("NOPE").lightURL)
    }

    func testTypeMismatchFallsBackToDefaultsThenToTheTypeFallback() {
        let su = startWithCache(Fixture.payload(keys: [
            "HOME_TITLE": ["type": "string", "value": "not text"],
            "MAX_ITEMS": ["type": "text", "value": ["en": "nine"]],
            "PRIMARY": ["type": "size", "value": 3],
        ]))
        XCTAssertEqual(su.string("HOME_TITLE"), "Welcome (bundled)", "active has another type: defaults")
        XCTAssertEqual(su.int("MAX_ITEMS"), 5)
        XCTAssertEqual(su.color("PRIMARY").light, "#666666")
        // Asked as the wrong type everywhere: the type's fallback.
        XCTAssertEqual(su.int("PRICE_FACTOR"), 0)
        XCTAssertEqual(su.bool("MAX_ITEMS"), false)
        XCTAssertEqual(su.string("SUPPORT_EMAIL"), "")
        XCTAssertEqual(su.constant("HOME_TITLE"), "not text", "a string key read as a constant")
    }

    func testBrokenValuesAreSkippedLikeMissingOnes() {
        let su = startWithCache(Fixture.payload(keys: [
            "PRIMARY": ["type": "color", "value": ["light": "#12345", "dark": "#000000"]],
            "CARD_PADDING": ["type": "size", "value": "huge"],
            "MAX_ITEMS": ["type": "int", "value": 5.5],
            "TERMS_URL": ["type": "url", "value": ""],
            "BANNER_SCALE": ["type": "scale", "value": "zoom"],
            "HOME_BANNER": ["type": "image", "value": ["light": "../../secret.png"]],
            "NEW_CHECKOUT": ["type": "bool", "value": "true"],
        ]))
        XCTAssertEqual(su.color("PRIMARY").light, "#666666")
        XCTAssertEqual(su.size("CARD_PADDING"), .points(16))
        XCTAssertEqual(su.int("MAX_ITEMS"), 5)
        XCTAssertEqual(su.url("TERMS_URL"), URL(string: "https://example.com/terms"))
        XCTAssertEqual(su.scale("BANNER_SCALE"), .fill)
        XCTAssertEqual(su.image("HOME_BANNER").lightID, Fixture.lightBanner)
        XCTAssertEqual(su.bool("NEW_CHECKOUT"), false)
    }

    func testNegativeSizesAndUnlistedOptionsAreSkippedLikeMissingOnes() {
        let su = startWithCache(Fixture.payload(keys: [
            "CARD_PADDING": ["type": "size", "value": -4],
            "NO_DEFAULT_SIZE": ["type": "size", "value": -1],
            "CHECKOUT_STYLE": ["type": "enum", "options": ["classic", "bold"], "value": "neon"],
            "OPEN_CHOICE": ["type": "enum", "value": "anything"],
            "EMPTY_CHOICE": ["type": "enum", "options": [String](), "value": "anything"],
        ]))
        XCTAssertEqual(su.size("CARD_PADDING"), .points(16), "a negative size can't be used: the bundled default")
        XCTAssertEqual(su.size("NO_DEFAULT_SIZE"), .wrap, "not in the defaults: the type's fallback")
        XCTAssertEqual(su.enumValue("CHECKOUT_STYLE"), "classic", "an option the key doesn't list: the bundled default")
        XCTAssertEqual(su.enumValue("OPEN_CHOICE"), "anything", "no options listed: nothing to check against")
        XCTAssertEqual(su.enumValue("EMPTY_CHOICE"), "anything")
    }

    func testReadsBeforeStartUseTheBundledDefaults() {
        let su = makeSU()
        XCTAssertEqual(su.string("HOME_TITLE"), "Welcome (bundled)")
        XCTAssertEqual(su.release, 0)
        XCTAssertEqual(su.language, "en")
    }

    func testNoDefaultsAtAll() {
        let su = makeSU(defaults: nil)
        su.start(testKey)
        XCTAssertEqual(su.string("HOME_TITLE"), "")
        XCTAssertEqual(su.languages, [])
        XCTAssertEqual(su.language, "")
        XCTAssertEqual(su.environment, "test", "from the token")
    }

    func testFallbackIsLoggedOncePerKeyOnlyWithDebugLogs() {
        let quiet = startWithCache(Fixture.data("payload-v1"))
        _ = quiet.string("NOPE")
        XCTAssertTrue(logs.isEmpty)

        let su = startWithCache(Fixture.data("payload-v1"), debugLogs: true)
        for _ in 0..<3 { _ = su.string("NOPE"); _ = su.int("NOPE") }
        _ = su.bool("ALSO_NOPE")
        let warnings = logs.filter { $0.contains("fallback") }
        XCTAssertEqual(warnings.count, 2, warnings.joined(separator: "\n"))
        XCTAssertTrue(warnings[0].hasPrefix("NOPE:"))
    }

    func testPlurals() {
        let su = startWithCache(Fixture.data("payload-v1"), preferred: ["ru-RU"])
        XCTAssertEqual(su.language, "ru")
        XCTAssertEqual(su.plural("CART_COUNT", count: 1), "1 товар")
        XCTAssertEqual(su.plural("CART_COUNT", count: 3), "3 товара")
        XCTAssertEqual(su.plural("CART_COUNT", count: 5), "5 товаров")
        XCTAssertEqual(su.plural("CART_COUNT", count: 21), "21 товар")
        XCTAssertEqual(su.plural("CART_COUNT", count: 12), "12 товаров")
        su.language = "de"
        XCTAssertEqual(su.plural("CART_COUNT", count: 1), "1 Artikel")
        XCTAssertEqual(su.plural("CART_COUNT", count: 7), "7 Artikel")
        XCTAssertEqual(su.plural("HOME_TITLE", count: 2), "Willkommen", "a plain text read as a plural")
        XCTAssertEqual(su.string("CART_COUNT"), "{count} Artikel", "a plural read as a plain text: other")
        XCTAssertEqual(su.plural("CART_COUNT", count: 2, args: ["count": "zwei"]), "zwei Artikel", "explicit args win")
    }

    func testArabicPluralsAndMissingFormsUseOther() {
        let su = startWithCache(Fixture.payload(keys: [
            "LANGS": ["type": "text", "plural": true, "value": [
                "ar": ["zero": "z{count}", "one": "o{count}", "two": "t{count}", "few": "f{count}", "many": "m{count}", "other": "x{count}"],
                "en": ["other": "{count} things"],
            ]],
        ]))
        su.language = "ar"
        // The payload's languages don't include ar, so the device language (en) is used: other.
        XCTAssertEqual(su.plural("LANGS", count: 1), "1 things")

        let arabic = startWithCache(Fixture.payload(keys: [
            "LANGS": ["type": "text", "plural": true, "value": [
                "ar": ["zero": "z{count}", "one": "o{count}", "two": "t{count}", "few": "f{count}", "many": "m{count}", "other": "x{count}"],
            ]],
        ]).replacingLanguages(["en", "ar"]), preferred: ["ar-EG"])
        XCTAssertEqual(arabic.language, "ar")
        XCTAssertEqual([0, 1, 2, 3, 11, 100].map { arabic.plural("LANGS", count: $0) }, ["z0", "o1", "t2", "f3", "m11", "x100"])
    }

    func testTextLookupChain() {
        let su = startWithCache(Fixture.payload(keys: [
            "T": ["type": "text", "value": ["en": "E", "pt": "P"]],
            "ONLY_FR": ["type": "text", "value": ["fr": "F"]],
        ]).replacingLanguages(["en", "pt-BR", "pt"]), preferred: ["pt-BR"])
        XCTAssertEqual(su.language, "pt-BR")
        XCTAssertEqual(su.string("T"), "P", "current language → its base language")
        su.language = "en"
        XCTAssertEqual(su.string("T"), "E")
        XCTAssertEqual(su.string("ONLY_FR"), "", "no text for the language chain: empty")
    }
}

extension Data {
    /// The same payload with another `languages` list.
    func replacingLanguages(_ languages: [String]) -> Data {
        var root = try! JSONSerialization.jsonObject(with: self) as! [String: Any]
        root["languages"] = languages
        return try! JSONSerialization.data(withJSONObject: root)
    }
}
