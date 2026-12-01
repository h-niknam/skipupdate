import XCTest
@testable import SkipUpdate

/// Generated/SU.swift is an unchanged copy of spec/generated/SU.swift; it compiles as part of this target
/// and reads through SU.shared, like it does in an app.
final class GeneratedCodeTests: SUTestCase {
    /// Points SU.shared at this test's folder and settings, with `data` as the cached payload (offline).
    func startShared(cached data: Data) {
        SU.shared.deps = deps()
        seedCache(data)
        SU.start(testKey, options: SUOptions(defaultsURL: Fixture.url("defaults")))
    }

    func testGeneratedConstants() {
        startShared(cached: Fixture.data("payload-v1"))
        XCTAssertEqual(SUString.HOME_TITLE, "Welcome")
        XCTAssertEqual(SUString.WELCOME(name: "Sam"), "Hi Sam!")
        XCTAssertEqual(SUString.CART_COUNT(count: 1), "1 item")
        XCTAssertEqual(SUString.CART_COUNT(count: 3), "3 items")
        XCTAssertEqual(SUString.CHECKOUT_BUTTON, "Checkout")
        XCTAssertEqual(SUString.PROMO_TEXT, "Free shipping today")
        XCTAssertEqual(SUConst.SUPPORT_EMAIL, "help@example.com")
        XCTAssertEqual(SUURL.TERMS_URL?.absoluteString, "https://example.com/terms")
        XCTAssertFalse(SUBool.NEW_CHECKOUT)
        XCTAssertEqual(SUInt.MAX_ITEMS, 5)
        XCTAssertEqual(SUFloat.PRICE_FACTOR, 1)
        XCTAssertEqual(SUColor.PRIMARY.light, "#0A66FF")
        XCTAssertEqual(SUColor.CARD_BACKGROUND.dark, "#1C1F26")
        XCTAssertEqual(SUSize.CARD_PADDING, .points(16))
        XCTAssertEqual(SUSize.BANNER_WIDTH, .fill)
        XCTAssertEqual(SUScale.BANNER_SCALE, .fill)
        XCTAssertEqual(SUEnum.CHECKOUT_STYLE, .classic)
        XCTAssertEqual(SUImage.HOME_BANNER.lightURL?.absoluteString, "http://localhost:8791/v1/assets/\(Fixture.lightBanner)")

        SU.language = "ru"
        XCTAssertEqual(SU.shared.language, "ru")
        XCTAssertEqual(SUString.CART_COUNT(count: 5), "5 товаров")
        XCTAssertEqual(SUString.WELCOME(name: "Сэм"), "Привет, Сэм!")
    }

    func testEnumFallsBackToTheGenerationTimeValue() {
        startShared(cached: Fixture.payload(keys: ["CHECKOUT_STYLE": ["type": "enum", "options": ["classic", "compact", "bold", "fancy"], "value": "fancy"]]))
        XCTAssertEqual(SU.shared.enumValue("CHECKOUT_STYLE"), "fancy")
        XCTAssertEqual(SUEnum.CHECKOUT_STYLE, .classic, "an option this build doesn't know")

        startShared(cached: Fixture.payload(keys: ["CHECKOUT_STYLE": ["type": "enum", "options": ["classic", "compact", "bold"], "value": "bold"]]))
        XCTAssertEqual(SUEnum.CHECKOUT_STYLE, .bold)

        startShared(cached: Fixture.payload(keys: ["CHECKOUT_STYLE": ["type": "string", "value": "compact"]]))
        XCTAssertEqual(SUEnum.CHECKOUT_STYLE, .classic, "wrong type in the payload: the defaults' value")
    }

    /// The copies in this package must match the contract in spec/ (when this package sits in the repo).
    func testCopiesMatchTheSpec() throws {
        let tests = URL(fileURLWithPath: #filePath).deletingLastPathComponent()
        let spec = tests.appendingPathComponent("../../../spec").standardizedFileURL
        guard FileManager.default.fileExists(atPath: spec.path) else { throw XCTSkip("spec/ not found next to sdk-ios") }
        let pairs = [
            ("generated/SU.swift", "Generated/SU.swift"),
            ("fixtures/defaults.json", "Fixtures/defaults.json"),
            ("fixtures/payload-v1.json", "Fixtures/payload-v1.json"),
            ("fixtures/payload-v2.json", "Fixtures/payload-v2.json"),
        ]
        for (original, copy) in pairs {
            XCTAssertEqual(try Data(contentsOf: spec.appendingPathComponent(original)),
                           try Data(contentsOf: tests.appendingPathComponent(copy)), copy)
        }
    }
}
