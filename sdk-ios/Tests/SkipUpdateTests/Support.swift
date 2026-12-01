import Foundation
import XCTest
@testable import SkipUpdate

/// Answers URLSession requests in tests and records them.
final class StubProtocol: URLProtocol {
    struct Reply {
        var status = 200
        var headers: [String: String] = [:]
        var body = Data()
        var delay: TimeInterval = 0
        var error: URLError.Code?
    }

    private static let lock = NSLock()
    private static var handler: (URLRequest) -> Reply = { _ in Reply(error: .notConnectedToInternet) }
    private static var recorded: [URLRequest] = []
    private static var inFlight = 0
    private static var mostInFlight = 0

    static func reset(_ handler: @escaping (URLRequest) -> Reply = { _ in Reply(error: .notConnectedToInternet) }) {
        lock.locked {
            self.handler = handler
            recorded = []
            inFlight = 0
            mostInFlight = 0
        }
    }

    static var requests: [URLRequest] { lock.locked { recorded } }
    static var configRequests: [URLRequest] { requests.filter { $0.url?.path == "/v1/config" } }
    static var maxInFlight: Int { lock.locked { mostInFlight } }

    static func session() -> URLSession {
        let configuration = URLSessionConfiguration.ephemeral
        configuration.urlCache = nil
        configuration.protocolClasses = [StubProtocol.self]
        return URLSession(configuration: configuration)
    }

    override class func canInit(with request: URLRequest) -> Bool { true }
    override class func canonicalRequest(for request: URLRequest) -> URLRequest { request }

    override func startLoading() {
        let reply: Reply = Self.lock.locked {
            Self.recorded.append(request)
            Self.inFlight += 1
            Self.mostInFlight = max(Self.mostInFlight, Self.inFlight)
            return Self.handler(request)
        }
        DispatchQueue.global().asyncAfter(deadline: .now() + reply.delay) { [self] in
            Self.lock.locked { Self.inFlight -= 1 }
            if let code = reply.error {
                client?.urlProtocol(self, didFailWithError: URLError(code))
                return
            }
            let response = HTTPURLResponse(url: request.url!, statusCode: reply.status, httpVersion: "HTTP/1.1", headerFields: reply.headers)!
            client?.urlProtocol(self, didReceive: response, cacheStoragePolicy: .notAllowed)
            client?.urlProtocol(self, didLoad: reply.body)
            client?.urlProtocolDidFinishLoading(self)
        }
    }

    override func stopLoading() {}
}

enum Fixture {
    static func url(_ name: String, _ ext: String = "json") -> URL {
        Bundle.module.url(forResource: name, withExtension: ext, subdirectory: "Fixtures")!
    }

    static func data(_ name: String) -> Data { try! Data(contentsOf: url(name)) }

    static var assets: URL { Bundle.module.resourceURL!.appendingPathComponent("Fixtures/su-assets", isDirectory: true) }

    /// A fixture payload with some keys changed (nil removes a key).
    static func payload(_ name: String = "payload-v1", release: Int? = nil, keys: [String: Any?] = [:]) -> Data {
        var root = try! JSONSerialization.jsonObject(with: data(name)) as! [String: Any]
        var all = root["keys"] as! [String: Any]
        for (name, value) in keys { all[name] = value }
        root["keys"] = all
        if let release { root["release"] = release }
        return try! JSONSerialization.data(withJSONObject: root)
    }

    static let lightBanner = "3cd135f2b55b2af7767b469ac1696d918bf92c80552c9fbe2097a66ab1fd2c90.png"
    static let darkBanner = "6f4b645a41a1a099fb7f69ea15361b3999ffdfc0e02495c843f2760131a0a5c1.png"
    static let saleBanner = "c04965ceb96cfdb1ad54f6f2432d3a0ec79c7dc3ec077ed6db1178b1a9e2d0d0.png"
}

let testKey = "http://su_test_abcdefgh12345678@localhost:8791"
let testToken = "su_test_abcdefgh12345678"

/// UserDefaults kept in memory, so tests never touch the real defaults and leave no files behind
/// (a `UserDefaults(suiteName:)` suite leaves an empty plist in Library/Preferences, even after
/// `removePersistentDomain`). The SDK only uses `string(forKey:)` and `set(_:forKey:)`, which go through these.
final class MemoryDefaults: UserDefaults {
    private let lock = NSLock()
    private var values: [String: Any] = [:]

    override func object(forKey key: String) -> Any? { lock.locked { values[key] } }
    override func set(_ value: Any?, forKey key: String) { lock.locked { values[key] = value } }
    override func removeObject(forKey key: String) { lock.locked { values[key] = nil } }
}

/// Each test gets its own folder, settings and log, and a stubbed network that is offline unless told otherwise.
class SUTestCase: XCTestCase {
    var folder: URL!
    var settings: UserDefaults!
    private let logLock = NSLock()
    private var logLines: [String] = []

    var logs: [String] { logLock.locked { logLines } }
    var storage: URL { folder.appendingPathComponent("storage", isDirectory: true) }

    override func setUp() {
        super.setUp()
        folder = FileManager.default.temporaryDirectory.appendingPathComponent("SkipUpdateTests-\(UUID().uuidString)", isDirectory: true)
        try! FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
        settings = MemoryDefaults(suiteName: "SkipUpdateTests.memory") // never written: nothing is saved under it
        StubProtocol.reset()
    }

    override func tearDown() {
        try? FileManager.default.removeItem(at: folder)
        super.tearDown()
    }

    func deps(preferred: [String] = ["en-US"], defaults: URL? = Fixture.url("defaults"),
              version: (String, String) = ("1.0", "1")) -> SU.Dependencies {
        var deps = SU.Dependencies()
        deps.session = StubProtocol.session()
        deps.storage = storage
        deps.settings = settings
        deps.preferredLanguages = { preferred }
        deps.bundledDefaults = defaults
        deps.appVersion = { version }
        deps.log = { [weak self] line in self?.logLock.locked { self?.logLines.append(line) } }
        return deps
    }

    func makeSU(preferred: [String] = ["en-US"], defaults: URL? = Fixture.url("defaults")) -> SU {
        SU(deps: deps(preferred: preferred, defaults: defaults))
    }

    /// Puts a payload in the cache, as if it had been downloaded on an earlier launch.
    func seedCache(_ data: Data, etag: String? = "\"cached\"", token: String = testToken) {
        PayloadCache(root: storage, token: token).save(data, etag: etag)
    }

    /// Serves `data` with an ETag, and 304 when the app sends that ETag back.
    func serve(_ data: Data, etag: String = "\"e1\"", delay: TimeInterval = 0) {
        StubProtocol.reset { request in
            if request.value(forHTTPHeaderField: "If-None-Match") == etag { return .init(status: 304, headers: ["ETag": etag], delay: delay) }
            return .init(status: 200, headers: ["ETag": etag, "Content-Type": "application/json"], body: data, delay: delay)
        }
    }

    /// Counts SU.didChangeNotification posts from one instance.
    func countChanges(of su: SU) -> () -> Int {
        let lock = NSLock()
        var count = 0
        let token = NotificationCenter.default.addObserver(forName: SU.didChangeNotification, object: su, queue: nil) { _ in
            lock.locked { count += 1 }
        }
        addTeardownBlock { NotificationCenter.default.removeObserver(token) }
        return { lock.locked { count } }
    }

    /// Lets main-queue work queued by the SDK run.
    func drainMainQueue() async {
        await MainActor.run {}
    }
}
