import XCTest
@testable import SkipUpdate

final class LanguageTests: SUTestCase {
    func testDeviceLanguages() {
        XCTAssertEqual(makeSU(preferred: ["de-CH", "en-US"]).language, "de", "base language match")
        XCTAssertEqual(makeSU(preferred: ["fr-FR", "ru-RU"]).language, "ru", "the first one the app has")
        XCTAssertEqual(makeSU(preferred: ["fr-FR", "es"]).language, "en", "otherwise the default language")
        XCTAssertEqual(makeSU(preferred: ["de-CH"]).string("HOME_TITLE"), "Willkommen (eingebaut)")
    }

    func testChoiceIsSavedAndUsedOnTheNextLaunch() {
        let su = makeSU()
        su.start(testKey)
        XCTAssertEqual(su.language, "en")
        su.language = "ru"
        XCTAssertEqual(su.language, "ru")
        XCTAssertEqual(su.string("HOME_TITLE"), "Добро пожаловать (встроено)")
        XCTAssertEqual(settings.string(forKey: SU.languageSetting), "ru")

        let relaunched = makeSU()
        relaunched.start(testKey)
        XCTAssertEqual(relaunched.language, "ru")

        relaunched.language = ""
        XCTAssertEqual(relaunched.language, "en", "back to the device language")
        XCTAssertNil(settings.string(forKey: SU.languageSetting))
    }

    func testChoiceMatchesLikeDeviceLanguages() {
        let su = makeSU(preferred: ["de-DE"])
        su.language = "RU"
        XCTAssertEqual(su.language, "ru", "the payload's spelling")
        su.language = "ru-UA"
        XCTAssertEqual(su.language, "ru", "base language")
        su.language = "fr"
        XCTAssertEqual(su.language, "de", "not available: the device language")
    }

    @MainActor
    func testSettingTheLanguageNotifies() {
        let su = makeSU()
        let changes = countChanges(of: su)
        let willChange = expectation(description: "objectWillChange")
        let subscription = su.objectWillChange.sink { willChange.fulfill() }
        su.language = "de"
        XCTAssertEqual(changes(), 1)
        wait(for: [willChange], timeout: 1)
        su.language = "de"
        XCTAssertEqual(changes(), 1, "no change, no notification")
        subscription.cancel()
    }
}
