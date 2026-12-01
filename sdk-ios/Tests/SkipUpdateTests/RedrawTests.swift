import Combine
import XCTest
#if canImport(Observation)
import Observation
#endif
@testable import SkipUpdate

/// SwiftUI on iOS 17 and later redraws views that read values by itself (Redraw.swift): reads are recorded with the
/// Observation framework and changes announced to it. And SU.swift's built-in values (`SUOptions.defaultsJSON`).
final class RedrawTests: SUTestCase {
    #if canImport(Observation)
    func testObservationHearsAboutNewValues() async throws {
        guard #available(iOS 17.0, macOS 14.0, tvOS 17.0, watchOS 10.0, *) else { throw XCTSkip("Observation needs iOS 17 or macOS 14") }
        let su = makeSU()
        su.start(testKey)
        await drainMainQueue()
        XCTAssertEqual(su.string("HOME_TITLE"), "Welcome (bundled)")

        let changed = expectation(description: "onChange")
        withObservationTracking { _ = su.string("HOME_TITLE") } onChange: { changed.fulfill() }
        serve(Fixture.data("payload-v2"))
        await su.refresh().value
        await fulfillment(of: [changed], timeout: 2)
        XCTAssertEqual(su.string("HOME_TITLE"), "Welcome back")
    }

    @MainActor
    func testObservationHearsAboutTheLanguageAndOnlyRealChanges() throws {
        guard #available(iOS 17.0, macOS 14.0, tvOS 17.0, watchOS 10.0, *) else { throw XCTSkip("Observation needs iOS 17 or macOS 14") }
        let su = makeSU()
        su.language = "de"
        let heard = Counter()
        withObservationTracking { _ = su.int("MAX_ITEMS") } onChange: { heard.add() }
        su.language = "de"
        XCTAssertEqual(heard.value, 0, "no change, nothing to redraw")
        su.language = "en"
        XCTAssertEqual(heard.value, 1, "on the main thread, at once")
        XCTAssertEqual(su.string("HOME_TITLE"), "Welcome (bundled)")
        su.language = "ru"
        XCTAssertEqual(heard.value, 1, "once per tracking, like in SwiftUI (it tracks again when it redraws)")
    }

    func testReadsFromManyThreadsWhileValuesChange() async throws {
        guard #available(iOS 17.0, macOS 14.0, tvOS 17.0, watchOS 10.0, *) else { throw XCTSkip("Observation needs iOS 17 or macOS 14") }
        let su = makeSU()
        su.start(testKey)
        let changes = Task { @MainActor in
            for i in 0..<200 { su.language = i.isMultiple(of: 2) ? "de" : "en" }
        }
        DispatchQueue.concurrentPerform(iterations: 8) { _ in
            for _ in 0..<500 {
                withObservationTracking {
                    _ = su.string("HOME_TITLE")
                    _ = su.color("PRIMARY")
                } onChange: {}
            }
        }
        await changes.value
    }
    #endif

    @MainActor
    func testStartTellsObserversAMomentLater() {
        let su = makeSU()
        var heard = 0
        let subscription = su.objectWillChange.sink { heard += 1 }
        su.start(testKey)
        XCTAssertEqual(heard, 0, "not during start(): SU.swift calls it on the first read, maybe while SwiftUI draws a view")
        XCTAssertEqual(su.environment, "test", "but values read now are the new ones")
        let later = expectation(description: "main queue")
        DispatchQueue.main.async { later.fulfill() }
        wait(for: [later], timeout: 1)
        XCTAssertEqual(heard, 1)
        subscription.cancel()
    }

    func testDefaultsJSONIsUsedInsteadOfTheBundledFile() {
        let su = makeSU()
        XCTAssertEqual(su.string("HOME_TITLE"), "Welcome (bundled)", "before start(): su-defaults.json")
        let json = #"{"schema":1,"environment":"test","defaultLanguage":"en","languages":["en"],"keys":{"HOME_TITLE":{"type":"text","value":{"en":"Built in"}}}}"#
        su.start(testKey, options: SUOptions(defaultsJSON: json))
        XCTAssertEqual(su.string("HOME_TITLE"), "Built in")
        XCTAssertEqual(su.int("MAX_ITEMS"), 0, "nothing from su-defaults.json")
    }

    func testBrokenDefaultsJSONIsSaid() {
        let su = makeSU()
        su.start(testKey, options: SUOptions(debugLogs: true, defaultsJSON: "not JSON"))
        XCTAssertEqual(su.string("HOME_TITLE"), "")
        XCTAssertTrue(logs.contains("SUOptions.defaultsJSON isn't SkipUpdate values; missing keys use the type fallbacks"), "\(logs)")
    }
}

/// Counts calls from any thread.
final class Counter: @unchecked Sendable {
    private let lock = NSLock()
    private var count = 0

    var value: Int { lock.locked { count } }

    func add() { lock.locked { count += 1 } }
}
