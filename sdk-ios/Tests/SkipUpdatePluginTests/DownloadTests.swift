import XCTest
@testable import SkipUpdatePluginCore

/// Downloads against a local server: ETag and 304, a saved copy when the server is down, 404 is nothing published,
/// 401 explained (the "downloads" case of cli/test/build.test.mjs, and more).
final class DownloadTests: XCTestCase {
    func testETagsSavedCopiesAndAnswers() throws {
        try Repo.needSpec()
        let payload = try Repo.fixture("test.json")
        let lock = NSLock()
        var down = false
        let server = try TestServer { request in
            if lock.locked({ down }) { return nil }
            let token = String(request.headers["authorization"]?.dropFirst(7) ?? "")
            if token == "su_live_nope" { return .init(status: 401) }
            if token == "su_live_none" { return .init(status: 404) }
            if request.headers["if-none-match"] == "\"v1\"" { return .init(status: 304) }
            return .init(status: 200, headers: ["Content-Type": "application/json", "ETag": "\"v1\""], body: payload)
        }
        let host = "127.0.0.1:\(server.port)"
        let cache = try temporaryFolder(self)
        let test = key("http://su_test_abc@\(host)")
        let load = { (live: ClientKeyInfo?, cache: URL) in
            try loadBuild(test: test, live: live, version: nil, build: nil, cacheDirectory: cache, newKeysFolder: nil, client: "xcode")
        }

        let first = try load(key("http://su_live_none@\(host)"), cache)
        XCTAssertEqual(first.code["app"]?.string, "Shop")
        XCTAssertTrue(first.releaseWarnings[0].hasPrefix("Nothing is published to Live yet"), first.releaseWarnings[0])
        _ = try load(key("http://su_live_none@\(host)"), cache)
        let seen = server.requests.map { "\($0.headers["authorization"]!.dropFirst(7)) \($0.query["platform"]!) \($0.headers["if-none-match"] ?? "-")" }
        XCTAssertEqual(seen.sorted(), ["su_live_none ios -", "su_live_none ios -", "su_test_abc ios \"v1\"", "su_test_abc ios -"])

        lock.locked { down = true }
        let offline = try load(nil, cache)
        XCTAssertEqual(offline.code["app"]?.string, "Shop")
        XCTAssertTrue(offline.warnings[0].hasPrefix("Couldn't reach http://\(host) ("), offline.warnings[0])
        XCTAssertTrue(offline.warnings[0].hasSuffix("), so this uses your Test keys from the last download."), offline.warnings[0])
        XCTAssertThrowsError(try load(nil, try temporaryFolder(self))) {
            XCTAssertTrue(($0 as? BuildProblem)?.message.contains("no saved copy of your Test keys yet") == true, "\($0)")
            XCTAssertEqual(($0 as? BuildProblem)?.noCopy, true)
        }
        lock.locked { down = false }
        XCTAssertThrowsError(try load(key("http://su_live_nope@\(host)"), cache)) {
            XCTAssertEqual(($0 as? BuildProblem)?.message, "The server doesn't know your liveKey. Copy it again from the SkipUpdate panel: Settings → Keys for your apps.")
        }
    }

    func testTheRequestAndTheSavedCopy() throws {
        try Repo.needSpec()
        let payload = try Repo.fixture("test.json")
        let server = try TestServer { _ in .init(status: 200, headers: ["ETag": "W/\"7\""], body: payload) }
        let cache = try temporaryFolder(self)
        let test = key("http://su_test_abc@127.0.0.1:\(server.port)")
        _ = try loadPayload(test, platform: "ios", version: .string("1.0+beta"), build: .string("7 beta"), cacheDirectory: cache, client: "xcode")
        let request = try XCTUnwrap(server.requests.first)
        XCTAssertEqual(request.path, "/v1/config")
        XCTAssertEqual(request.rawQuery, "platform=ios&version=1.0%2Bbeta&build=0&meta=1", "a build that isn't like 1.2.3 is sent as 0")
        XCTAssertEqual(request.headers["authorization"], "Bearer su_test_abc")
        XCTAssertEqual(request.headers["x-su-sdk"], "xcode/\(sdkVersion)")
        XCTAssertNil(request.headers["if-none-match"])
        let file = cache.appendingPathComponent("\(hashPrefix("http://127.0.0.1:\(server.port) su_test_abc ios")).json")
        XCTAssertEqual(try Data(contentsOf: file), Data("W/\"7\"\n".utf8) + payload, "the ETag line, then the payload")
        XCTAssertEqual(hashPrefix("abc"), "ba7816bf8f01cfea4141", "SHA-256")
        XCTAssertEqual(safe(.number(2), "0.0.0"), "2")
        XCTAssertEqual(safe(.string(JSString(String(repeating: "1", count: 41))), "0.0.0"), "0.0.0")
        XCTAssertEqual(safe(nil, "0"), "0")
    }

    func testWhatGoesWrongIsSaid() throws {
        let cache = try temporaryFolder(self)
        let port = try closedPort()
        XCTAssertThrowsError(try loadPayload(key("http://su_test_abc@127.0.0.1:\(port)"), platform: "ios", version: nil, build: nil, cacheDirectory: cache, client: "xcode")) {
            XCTAssertEqual(($0 as? BuildProblem)?.message,
                           "Couldn't reach http://127.0.0.1:\(port) (nothing answers there), and there's no saved copy of your Test keys yet. Check your internet connection, then try again.")
        }
        let server = try TestServer { request in
            switch request.headers["authorization"] {
            case "Bearer su_test_slow": return .init(status: 200, delay: 3)
            case "Bearer su_test_html": return .init(status: 200, body: Data("<html>Sign in to the Wi-Fi</html>".utf8))
            default: return .init(status: 500)
            }
        }
        let cases = [("su_test_slow", "timed out"), ("su_test_html", "the answer wasn't SkipUpdate values: is the key's address right?"), ("su_test_down", "the server answered 500")]
        for (token, reason) in cases {
            XCTAssertThrowsError(try loadPayload(key("http://\(token)@127.0.0.1:\(server.port)"), platform: "ios", version: nil, build: nil,
                                                 cacheDirectory: cache, client: "xcode", timeout: 1)) {
                XCTAssertEqual(($0 as? BuildProblem)?.reason, "couldn't reach http://127.0.0.1:\(server.port) (\(reason))", token)
            }
        }
    }
}
