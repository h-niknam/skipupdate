import XCTest
@testable import SkipUpdate

/// Generated/SU.swift is an unchanged copy of spec/generated/build/SU.swift, the file the Xcode plugin writes. It
/// compiles as part of this target and starts SkipUpdate by itself on the first read, like it does in an app.
final class BuildFileTests: XCTestCase {
    /// The copy must match the contract in spec/ (when this package sits in the repo).
    func testTheCopyMatchesTheSpec() throws {
        let tests = URL(fileURLWithPath: #filePath).deletingLastPathComponent()
        let spec = tests.appendingPathComponent("../../../spec").standardizedFileURL
        guard FileManager.default.fileExists(atPath: spec.path) else { throw XCTSkip("spec/ not found next to sdk-ios") }
        XCTAssertEqual(try Data(contentsOf: spec.appendingPathComponent("generated/build/SU.swift")),
                       try Data(contentsOf: tests.appendingPathComponent("Generated/SU.swift")))
    }

    /// The only test here that reads values: SU.swift starts SkipUpdate once per process.
    func testTheFirstReadStartsSkipUpdateWithTheBuiltInValues() throws {
        let folder = FileManager.default.temporaryDirectory.appendingPathComponent("SkipUpdateBuildFileTests-\(UUID().uuidString)", isDirectory: true)
        addTeardownBlock { try? FileManager.default.removeItem(at: folder) }
        // No network, no files outside the test, no real settings. The key in SU.swift points at api.example.com.
        var deps = SU.Dependencies()
        deps.session = OfflineProtocol.session()
        deps.storage = folder
        deps.settings = MemoryDefaults(suiteName: "SkipUpdateBuildFileTests.memory")!
        deps.preferredLanguages = { ["en-US"] }
        deps.bundledDefaults = nil
        deps.appVersion = { ("1.0", "1") }
        deps.log = { _ in }
        SU.shared.deps = deps

        let started = Date()
        #if DEBUG
        XCTAssertEqual(SUString.HOME_TITLE, "Welcome", "Test's value, built in")
        XCTAssertEqual(SU.shared.environment, "test")
        #else
        XCTAssertEqual(SUString.HOME_TITLE, "Welcome back", "Live's value, built in")
        XCTAssertEqual(SU.shared.environment, "live")
        #endif
        XCTAssertLessThan(Date().timeIntervalSince(started), 5, "reading doesn't wait for the network")
        XCTAssertEqual(SUString.CHECKOUT_THANKS(name: "Sam"), "Thanks, Sam!", "a key from su-new-keys.json")
        XCTAssertEqual(SUString.CART_COUNT(count: 3), "3 items")
        XCTAssertEqual(SUInt.MAX_ITEMS, 5)
        XCTAssertEqual(SUColor.PRIMARY.light, "#0A66FF")
        XCTAssertEqual(SUSize.CARD_PADDING, .points(16))
        XCTAssertEqual(SUEnum.CHECKOUT_STYLE, .classic)
        XCTAssertEqual(SUImage.HOME_BANNER.lightURL?.absoluteString,
                       "https://api.example.com/v1/assets/3cd135f2b55b2af7767b469ac1696d918bf92c80552c9fbe2097a66ab1fd2c90.png")

        // It started with SU.swift's key: the first request went to its server.
        let deadline = Date().addingTimeInterval(5)
        while OfflineProtocol.requests.isEmpty && Date() < deadline { RunLoop.current.run(until: Date().addingTimeInterval(0.05)) }
        let request = try XCTUnwrap(OfflineProtocol.requests.first)
        XCTAssertEqual(request.url?.host, "api.example.com")
        #if DEBUG
        XCTAssertEqual(request.value(forHTTPHeaderField: "Authorization"), "Bearer su_test_abcdefgh12345678")
        #endif
    }
}

/// Answers every request with "offline", and records it.
final class OfflineProtocol: URLProtocol {
    private static let lock = NSLock()
    private static var recorded: [URLRequest] = []

    static var requests: [URLRequest] {
        lock.lock()
        defer { lock.unlock() }
        return recorded
    }

    static func session() -> URLSession {
        let configuration = URLSessionConfiguration.ephemeral
        configuration.urlCache = nil
        configuration.protocolClasses = [OfflineProtocol.self]
        return URLSession(configuration: configuration)
    }

    override class func canInit(with request: URLRequest) -> Bool { true }
    override class func canonicalRequest(for request: URLRequest) -> URLRequest { request }

    override func startLoading() {
        Self.lock.lock()
        Self.recorded.append(request)
        Self.lock.unlock()
        client?.urlProtocol(self, didFailWithError: URLError(.notConnectedToInternet))
    }

    override func stopLoading() {}
}

/// UserDefaults kept in memory (see Support.swift in SkipUpdateTests).
final class MemoryDefaults: UserDefaults {
    private let lock = NSLock()
    private var values: [String: Any] = [:]

    override func object(forKey key: String) -> Any? {
        lock.lock()
        defer { lock.unlock() }
        return values[key]
    }

    override func set(_ value: Any?, forKey key: String) {
        lock.lock()
        values[key] = value
        lock.unlock()
    }

    override func removeObject(forKey key: String) { set(nil, forKey: key) }
}
