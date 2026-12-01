import XCTest
@testable import SkipUpdate

/// Requests, the install id and country, ETag/304, the per-token cache and failures (SPEC.md sections 3 and 4).
final class NetworkTests: SUTestCase {
    func testRequestShape() async throws {
        serve(Fixture.data("payload-v1"))
        let su = makeSU()
        su.start(testKey, options: SUOptions(version: "2.3.4", build: "56"))
        await su.refresh().value
        let request = try XCTUnwrap(StubProtocol.configRequests.first)
        XCTAssertEqual(request.httpMethod, "GET")
        XCTAssertEqual(request.url?.absoluteString, "http://localhost:8791/v1/config?platform=ios&version=2.3.4&build=56&id=\(su.installID)")
        XCTAssertEqual(request.value(forHTTPHeaderField: "Authorization"), "Bearer \(testToken)")
        XCTAssertEqual(request.value(forHTTPHeaderField: "X-SU-SDK"), "ios/0.1.0")
        XCTAssertNil(request.value(forHTTPHeaderField: "If-None-Match"), "nothing cached yet")
    }

    func testVersionAndBuildComeFromTheBundle() async throws {
        let su = SU(deps: deps(version: ("1.0", "1")))
        su.start(testKey)
        await su.refresh().value
        XCTAssertEqual(StubProtocol.configRequests.first?.url?.query, "platform=ios&version=1.0&build=1&id=\(su.installID)")
    }

    func testPlusInVersionIsEncoded() async throws {
        let su = makeSU()
        su.start(testKey, options: SUOptions(version: "1.0+5", build: "7 beta"))
        await su.refresh().value
        XCTAssertEqual(StubProtocol.configRequests.first?.url?.query, "platform=ios&version=1.0%2B5&build=7%20beta&id=\(su.installID)")
    }

    // MARK: Install id and country

    func testInstallIDIsMadeOnceAndKept() {
        let su = makeSU()
        XCTAssertEqual(su.installID, "", "made by start()")
        XCTAssertNil(settings.string(forKey: SU.installIDSetting))
        su.start(testKey)
        let id = su.installID
        XCTAssertFalse(id.isEmpty)
        XCTAssertEqual(settings.string(forKey: SU.installIDSetting), id, "saved")
        su.start(testKey)
        XCTAssertEqual(su.installID, id, "start() again: the same id")

        // The next launch (same settings) reuses it, for Live too, and with a bad key.
        let relaunched = makeSU()
        relaunched.start("http://su_live_zzzzzzzz87654321@localhost:8791")
        XCTAssertEqual(relaunched.installID, id)
        let badKey = makeSU()
        badKey.start("nonsense")
        XCTAssertEqual(badKey.installID, id)
        XCTAssertEqual(settings.string(forKey: SU.installIDSetting), id, "never replaced")

        // A new install (nothing saved) gets a new one.
        settings.removeObject(forKey: SU.installIDSetting)
        let reinstalled = makeSU()
        reinstalled.start(testKey)
        XCTAssertNotEqual(reinstalled.installID, id)
        XCTAssertEqual(settings.string(forKey: SU.installIDSetting), reinstalled.installID)
    }

    func testInstallIDIsALowerCaseUUIDv4() {
        // Version 4 (the 13th digit) and the RFC 4122 variant (8, 9, a or b), lower case.
        let uuidV4 = "^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$"
        var ids = Set<String>()
        for _ in 0..<20 {
            settings.removeObject(forKey: SU.installIDSetting)
            let su = makeSU()
            su.start(testKey)
            XCTAssertNotNil(su.installID.range(of: uuidV4, options: .regularExpression), su.installID)
            ids.insert(su.installID)
        }
        XCTAssertEqual(ids.count, 20, "random")

        // A saved value that is not a UUID is replaced.
        settings.set("not an id", forKey: SU.installIDSetting)
        let su = makeSU()
        su.start(testKey)
        XCTAssertNotNil(su.installID.range(of: uuidV4, options: .regularExpression), su.installID)
        XCTAssertEqual(settings.string(forKey: SU.installIDSetting), su.installID)
    }

    func testInstallIDIsSentWithEveryRequest() async throws {
        serve(Fixture.data("payload-v1"))
        let su = makeSU()
        su.start(testKey)
        await su.refresh().value
        await su.refresh().value
        let relaunched = makeSU()
        relaunched.start(testKey)
        await relaunched.refresh().value
        let requests = StubProtocol.configRequests
        XCTAssertGreaterThanOrEqual(requests.count, 3)
        for request in requests {
            XCTAssertEqual(request.url?.query, "platform=ios&version=1.0&build=1&id=\(su.installID)")
        }
    }

    func testCountryIsSentInUpperCase() async throws {
        for country in ["de", "De", "dE", "DE"] {
            StubProtocol.reset()
            let su = makeSU()
            su.start(testKey, options: SUOptions(country: country, debugLogs: true))
            await su.refresh().value
            let requests = StubProtocol.configRequests
            XCTAssertFalse(requests.isEmpty)
            for request in requests {
                XCTAssertEqual(request.url?.query, "platform=ios&version=1.0&build=1&id=\(su.installID)&country=DE", country)
            }
        }
        XCTAssertFalse(logs.contains { $0.contains("SUOptions.country") }, "no warning")
    }

    func testBadCountryIsNotSent() async throws {
        let bad = ["", "D", "DEU", "Germany", "D1", "12", "D-", " DE", "DE ", "ÄÖ", "dé"]
        for country in bad {
            StubProtocol.reset()
            let su = makeSU()
            su.start(testKey, options: SUOptions(country: country, debugLogs: true))
            await su.refresh().value
            await su.refresh().value
            let requests = StubProtocol.configRequests
            XCTAssertFalse(requests.isEmpty)
            for request in requests {
                XCTAssertEqual(request.url?.query, "platform=ios&version=1.0&build=1&id=\(su.installID)", country)
            }
        }
        // One debug warning per start(), not per request…
        XCTAssertEqual(logs.filter { $0.contains("SUOptions.country") }.count, bad.count)
        // …and none without debugLogs.
        let quiet = makeSU()
        quiet.start(testKey, options: SUOptions(country: "Germany"))
        await quiet.refresh().value
        XCTAssertEqual(logs.filter { $0.contains("SUOptions.country") }.count, bad.count)
    }

    func testNoCountryWithoutTheOption() async throws {
        let su = makeSU()
        su.start(testKey, options: SUOptions(debugLogs: true))
        await su.refresh().value
        let requests = StubProtocol.configRequests
        XCTAssertFalse(requests.isEmpty)
        for request in requests {
            XCTAssertEqual(request.url?.query, "platform=ios&version=1.0&build=1&id=\(su.installID)")
        }
        XCTAssertFalse(logs.contains { $0.contains("SUOptions.country") }, "and no warning")
    }

    func testETagAnd304() async throws {
        serve(Fixture.data("payload-v1"), etag: "\"e1\"")
        let su = makeSU()
        su.start(testKey)
        await su.refresh().value
        XCTAssertEqual(su.release, 1)

        await su.refresh().value
        let requests = StubProtocol.configRequests
        XCTAssertGreaterThanOrEqual(requests.count, 2)
        XCTAssertNil(requests[0].value(forHTTPHeaderField: "If-None-Match"))
        XCTAssertEqual(requests.last?.value(forHTTPHeaderField: "If-None-Match"), "\"e1\"")
        XCTAssertEqual(su.release, 1, "304: nothing changes")
        XCTAssertEqual(su.string("HOME_TITLE"), "Welcome")

        // The cache has the payload and its ETag, so the next launch asks with If-None-Match right away.
        let cached = try XCTUnwrap(PayloadCache(root: storage, token: testToken).load())
        XCTAssertEqual(cached.payload.release, 1)
        XCTAssertEqual(cached.etag, "\"e1\"")
        StubProtocol.reset { request in
            .init(status: request.value(forHTTPHeaderField: "If-None-Match") == "\"e1\"" ? 304 : 500)
        }
        let relaunched = makeSU()
        relaunched.start(testKey)
        await relaunched.refresh().value
        XCTAssertTrue(StubProtocol.configRequests.allSatisfy { $0.value(forHTTPHeaderField: "If-None-Match") == "\"e1\"" })
        XCTAssertEqual(relaunched.release, 1)
        XCTAssertEqual(relaunched.string("HOME_TITLE"), "Welcome")
    }

    func testFailuresKeepTheCurrentValues() async throws {
        seedCache(Fixture.data("payload-v1"), etag: "\"v1\"")
        let su = makeSU()
        su.start(testKey)
        let failures: [StubProtocol.Reply] = [
            .init(status: 503, body: Data("{\"error\":\"down\"}".utf8)),
            .init(status: 401),
            .init(status: 200, body: Data("<html>not json</html>".utf8)),
            .init(status: 200, body: Data("{\"release\": 3}".utf8)),
            .init(error: .timedOut),
            .init(error: .notConnectedToInternet),
        ]
        for failure in failures {
            StubProtocol.reset { _ in failure }
            await su.refresh().value
            XCTAssertEqual(su.release, 1)
            XCTAssertEqual(su.string("HOME_TITLE"), "Welcome")
        }
        XCTAssertEqual(PayloadCache(root: storage, token: testToken).load()?.payload.release, 1, "the cache is untouched")

        // The next trigger tries again.
        serve(Fixture.data("payload-v2"), etag: "\"v2\"")
        await su.refresh().value
        XCTAssertEqual(su.release, 2)
    }

    func testCacheIsPerToken() async throws {
        serve(Fixture.data("payload-v1"))
        let test = makeSU()
        test.start(testKey)
        await test.refresh().value
        XCTAssertEqual(test.release, 1)
        XCTAssertTrue(FileManager.default.fileExists(atPath: storage.appendingPathComponent("\(testToken)/payload.json").path))

        StubProtocol.reset()
        let live = makeSU()
        live.start("http://su_live_zzzzzzzz87654321@localhost:8791")
        XCTAssertEqual(live.release, 0, "the Test download is not used for Live")
        XCTAssertEqual(live.string("HOME_TITLE"), "Welcome (bundled)")
        XCTAssertEqual(live.environment, "live")
        await live.refresh().value
        XCTAssertNil(StubProtocol.configRequests.last?.value(forHTTPHeaderField: "If-None-Match"))
    }

    func testBrokenCacheIsIgnoredAndNoETagIsSent() async throws {
        seedCache(Data("garbage".utf8), etag: "\"old\"")
        let su = makeSU()
        su.start(testKey)
        XCTAssertEqual(su.string("HOME_TITLE"), "Welcome (bundled)")
        await su.refresh().value
        XCTAssertNil(StubProtocol.configRequests.first?.value(forHTTPHeaderField: "If-None-Match"))
    }

    func testNeverMoreThanOneRequestAtATime() async throws {
        serve(Fixture.data("payload-v1"), delay: 0.2)
        let su = makeSU()
        su.start(testKey)
        while StubProtocol.configRequests.isEmpty { try await Task.sleep(nanoseconds: 10_000_000) }
        // The start fetch is now on its way; these all wait for it and share one more request.
        let tasks = (0..<5).map { _ in su.refresh() }
        for task in tasks { await task.value }
        XCTAssertEqual(StubProtocol.maxInFlight, 1)
        XCTAssertEqual(StubProtocol.configRequests.count, 2, "the start fetch, then one more for all the refresh() calls")
        XCTAssertEqual(su.release, 1)
    }

    func testRestartWithAnotherKeyIgnoresTheOldDownload() async throws {
        serve(Fixture.data("payload-v2"), delay: 0.3)
        let su = makeSU()
        su.start(testKey)
        let old = su.refresh()
        su.start("nonsense")
        await old.value
        try await Task.sleep(nanoseconds: 400_000_000)
        XCTAssertEqual(su.release, 0)
        XCTAssertEqual(su.string("HOME_TITLE"), "Welcome (bundled)")
    }

    #if canImport(UIKit)
    func testForegroundFetchesUnlessARequestWasJustSent() async throws {
        serve(Fixture.data("payload-v1"))
        let su = makeSU()
        su.start("http://su_test_foreground1@foreground.test:8791") // its own host, so other instances don't count
        await su.refresh().value
        let requests = { StubProtocol.configRequests.filter { $0.url?.host == "foreground.test" }.count }
        let before = requests()

        NotificationCenter.default.post(name: UIApplication.willEnterForegroundNotification, object: nil)
        try await Task.sleep(nanoseconds: 200_000_000)
        XCTAssertEqual(requests(), before, "right after launch: skipped")

        su.lastRequestDate = Date().addingTimeInterval(-60)
        NotificationCenter.default.post(name: UIApplication.willEnterForegroundNotification, object: nil)
        for _ in 0..<50 where requests() == before { try await Task.sleep(nanoseconds: 20_000_000) }
        XCTAssertEqual(requests(), before + 1, "back in the foreground later: fetched")
    }
    #endif

    func testRefreshInterval() {
        let su = makeSU()
        XCTAssertEqual(su.refreshInterval, 300, "default")
        su.start("nonsense", options: SUOptions(refreshInterval: 5))
        XCTAssertEqual(su.refreshInterval, 30, "minimum")
        su.start("nonsense", options: SUOptions(refreshInterval: 600))
        XCTAssertEqual(su.refreshInterval, 600)
    }
}
