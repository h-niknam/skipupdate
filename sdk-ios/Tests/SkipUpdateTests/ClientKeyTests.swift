import XCTest
@testable import SkipUpdate

final class ClientKeyTests: SUTestCase {
    func testTestKeyWithPort() throws {
        let key = try XCTUnwrap(ClientKey("http://su_test_abcdefgh12345678@localhost:8791"))
        XCTAssertEqual(key.token, "su_test_abcdefgh12345678")
        XCTAssertEqual(key.base.absoluteString, "http://localhost:8791")
        XCTAssertEqual(key.environment, "test")
    }

    func testLiveKeyOverHTTPS() throws {
        let key = try XCTUnwrap(ClientKey("https://su_live_k2j4h5g6f7d8s9a0q1w2e3r4t5@api.example.com"))
        XCTAssertEqual(key.token, "su_live_k2j4h5g6f7d8s9a0q1w2e3r4t5")
        XCTAssertEqual(key.base.absoluteString, "https://api.example.com")
        XCTAssertEqual(key.environment, "live")
    }

    func testWhitespaceTrailingSlashAndSchemeCase() throws {
        let key = try XCTUnwrap(ClientKey("  HTTPS://su_live_abc123@api.example.com/ \n"))
        XCTAssertEqual(key.base.absoluteString, "https://api.example.com")
    }

    func testBadKeys() {
        let bad = [
            "", "   ", "not a key", "su_test_abc123",
            "http://localhost:8788",                     // no token
            "http://su_prod_abc123@localhost:8788",      // unknown environment
            "http://su_test_@localhost:8788",            // empty token body
            "http://su_test_ab-c1@localhost:8788",       // characters a folder name should not have
            "ftp://su_test_abc123@localhost:8788",       // not http(s)
            "http://su_test_abc123@localhost:8788/v1",   // a path
            "http://su_test_abc123@localhost:8788?x=1",  // a query
            "http://su_test_abc123:secret@localhost",    // a password
            "http://su_test_abc123@",                    // no host
        ]
        for text in bad { XCTAssertNil(ClientKey(text), text) }
    }

    func testBadKeyLogsOnceAndUsesDefaultsOnly() async {
        var options = SUOptions() // the warning shows even without debugLogs
        options.refreshInterval = 60
        let su = makeSU()
        su.start("https://example.com", options: options)
        await su.refresh().value
        XCTAssertTrue(StubProtocol.requests.isEmpty)
        XCTAssertEqual(su.string("HOME_TITLE"), "Welcome (bundled)")
        XCTAssertEqual(su.release, 0)
        XCTAssertEqual(logs.filter { $0.contains("bad client key") }.count, 1)
        XCTAssertFalse(logs.joined().contains("example.com"), "the key is not echoed")
    }
}
