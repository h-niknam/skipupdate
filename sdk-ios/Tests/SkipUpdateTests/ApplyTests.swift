import XCTest
@testable import SkipUpdate

/// Applying a download: instant keys now, next_launch keys at the next start() (SPEC.md section 5).
final class ApplyTests: SUTestCase {
    func testNextLaunchKeysWaitForTheNextStart() async {
        seedCache(Fixture.data("payload-v1"))
        serve(Fixture.data("payload-v2"), etag: "\"v2\"")
        let su = makeSU()
        su.start(testKey)
        XCTAssertEqual(su.string("HOME_TITLE"), "Welcome")
        await su.refresh().value

        // Instant keys and app fields changed right away…
        XCTAssertEqual(su.release, 2)
        XCTAssertEqual(su.string("HOME_TITLE"), "Welcome back")
        XCTAssertEqual(su.color("PRIMARY"), SUColorValue(light: "#E4572E", dark: "#FF8A65"))
        XCTAssertEqual(su.bool("NEW_CHECKOUT"), true)
        XCTAssertEqual(su.enumValue("CHECKOUT_STYLE"), "bold")
        XCTAssertEqual(su.int("MAX_ITEMS"), 9)
        XCTAssertEqual(su.float("PRICE_FACTOR"), 0.8)
        XCTAssertEqual(su.size("CARD_PADDING"), .points(24))
        XCTAssertEqual(su.scale("BANNER_SCALE"), .fit)
        XCTAssertEqual(su.image("HOME_BANNER").lightID, Fixture.saleBanner)
        XCTAssertNil(su.image("HOME_BANNER").darkID)
        // …but the next_launch key keeps the value it had at start.
        XCTAssertEqual(su.string("PROMO_TEXT"), "Free shipping today")

        // The next launch (offline) uses the saved download.
        StubProtocol.reset()
        let relaunched = makeSU()
        relaunched.start(testKey)
        XCTAssertEqual(relaunched.release, 2)
        XCTAssertEqual(relaunched.string("PROMO_TEXT"), "Sale ends Sunday")
        XCTAssertEqual(relaunched.string("HOME_TITLE"), "Welcome back")
    }

    func testNextLaunchKeyKnownOnlyFromDefaultsKeepsTheDefault() async {
        serve(Fixture.data("payload-v2"))
        let su = makeSU()
        su.start(testKey)
        await su.refresh().value
        XCTAssertEqual(su.string("HOME_TITLE"), "Welcome back")
        XCTAssertEqual(su.string("PROMO_TEXT"), "Free shipping today", "the value at start came from the defaults")
    }

    func testNewKeysAreAddedRightAwayEvenWithNextLaunch() async {
        seedCache(Fixture.data("payload-v1"))
        serve(Fixture.payload(release: 3, keys: [
            "NEW_PROMO": ["type": "text", "apply": "next_launch", "value": ["en": "Brand new"]],
            "NEW_FLAG": ["type": "bool", "value": true],
        ]))
        let su = makeSU()
        su.start(testKey)
        XCTAssertEqual(su.string("NEW_PROMO"), "")
        await su.refresh().value
        XCTAssertEqual(su.string("NEW_PROMO"), "Brand new")
        XCTAssertEqual(su.bool("NEW_FLAG"), true)
    }

    func testObserversHearOnlyRealChanges() async {
        serve(Fixture.data("payload-v1"))
        let su = makeSU()
        let changes = countChanges(of: su)
        su.start(testKey)
        await su.refresh().value
        await drainMainQueue()
        let afterFirst = changes()
        XCTAssertGreaterThanOrEqual(afterFirst, 1)
        XCTAssertEqual(su.release, 1)

        // The same payload again, served as a fresh 200: nothing changed, so nobody is told.
        StubProtocol.reset { _ in .init(status: 200, body: Fixture.data("payload-v1")) }
        await su.refresh().value
        await drainMainQueue()
        XCTAssertEqual(changes(), afterFirst)

        // Only the release changed: that is a change.
        StubProtocol.reset { _ in .init(status: 200, body: Fixture.payload(release: 5)) }
        await su.refresh().value
        await drainMainQueue()
        XCTAssertEqual(changes(), afterFirst + 1)
        XCTAssertEqual(su.release, 5)
    }

    func testAppFieldsUpdateRightAway() async {
        let languages = Fixture.payload(release: 9).replacingLanguages(["en", "fr"])
        serve(languages)
        let su = makeSU(preferred: ["fr-CA"])
        su.start(testKey)
        XCTAssertEqual(su.language, "en", "the defaults have no fr")
        await su.refresh().value
        XCTAssertEqual(su.release, 9)
        XCTAssertEqual(su.languages, ["en", "fr"])
        XCTAssertEqual(su.language, "fr", "re-chosen with the new list")
    }
}
