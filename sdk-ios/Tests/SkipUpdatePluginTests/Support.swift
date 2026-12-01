import Foundation
import XCTest
@testable import SkipUpdatePluginCore

/// Paths in this repository, from this file.
enum Repo {
    static let tests = URL(fileURLWithPath: #filePath).deletingLastPathComponent()
    static let root = tests.appendingPathComponent("../../..").standardizedFileURL
    static let spec = root.appendingPathComponent("spec")

    static func fixture(_ name: String) throws -> Data {
        try Data(contentsOf: spec.appendingPathComponent("fixtures/build/\(name)"))
    }

    /// The payload in spec/fixtures/build/<name>, as JSON.parse reads it.
    static func payload(_ name: String) throws -> JSValue {
        try XCTUnwrap(jsonParse(decodeUTF8(fixture(name))), name)
    }

    /// Skips the test outside the repository (spec/ isn't next to sdk-ios).
    static func needSpec() throws {
        guard FileManager.default.fileExists(atPath: spec.path) else { throw XCTSkip("spec/ not found next to sdk-ios") }
    }
}

/// The keys spec/generated/build/SU.swift is made with.
let goldenTestKey = "https://su_test_abcdefgh12345678@api.example.com"
let goldenLiveKey = "https://su_live_abcdefgh12345678@api.example.com"

/// A new empty folder, deleted after the test.
func temporaryFolder(_ test: XCTestCase) throws -> URL {
    let folder = FileManager.default.temporaryDirectory.appendingPathComponent("SkipUpdatePluginTests-\(UUID().uuidString)", isDirectory: true)
    try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
    test.addTeardownBlock { try? FileManager.default.removeItem(at: folder) }
    return folder.standardizedFileURL
}

func write(_ text: String, to file: URL) throws {
    try FileManager.default.createDirectory(at: file.deletingLastPathComponent(), withIntermediateDirectories: true)
    try Data(text.utf8).write(to: file)
}

func key(_ text: String) -> ClientKeyInfo {
    var key = readKey(.string(JSString(text)))!
    key.text = JSString(text)
    return key
}

/// A small HTTP server on 127.0.0.1 for the download tests. `handler` answers each request; nil drops the connection
/// without an answer, like a server that's down.
final class TestServer: @unchecked Sendable {
    struct Request {
        var path: String
        /// The query as sent, and read.
        var rawQuery: String
        var query: [String: String]
        /// Lower-cased names.
        var headers: [String: String]
    }

    struct Reply {
        var status: Int
        var headers: [String: String] = [:]
        var body = Data()
        /// Seconds to wait before answering.
        var delay: TimeInterval = 0
    }

    let port: Int
    private let socket: Int32
    private let lock = NSLock()
    private var handler: (Request) -> Reply?
    private var seen: [Request] = []
    private var stopped = false

    var base: String { "http://127.0.0.1:\(port)" }
    var requests: [Request] { lock.lock(); defer { lock.unlock() }; return seen }

    init(_ handler: @escaping (Request) -> Reply?) throws {
        self.handler = handler
        let fd = Darwin.socket(AF_INET, SOCK_STREAM, 0)
        guard fd >= 0 else { throw URLError(.cannotCreateFile) }
        var yes: Int32 = 1
        setsockopt(fd, SOL_SOCKET, SO_REUSEADDR, &yes, socklen_t(MemoryLayout<Int32>.size))
        var address = sockaddr_in()
        address.sin_family = sa_family_t(AF_INET)
        address.sin_addr.s_addr = inet_addr("127.0.0.1")
        address.sin_port = 0
        let bound = withUnsafePointer(to: &address) {
            $0.withMemoryRebound(to: sockaddr.self, capacity: 1) { bind(fd, $0, socklen_t(MemoryLayout<sockaddr_in>.size)) }
        }
        guard bound == 0, listen(fd, 16) == 0 else {
            close(fd)
            throw URLError(.cannotConnectToHost)
        }
        var length = socklen_t(MemoryLayout<sockaddr_in>.size)
        _ = withUnsafeMutablePointer(to: &address) {
            $0.withMemoryRebound(to: sockaddr.self, capacity: 1) { getsockname(fd, $0, &length) }
        }
        socket = fd
        port = Int(UInt16(bigEndian: address.sin_port))
        let thread = Thread { [weak self] in
            while true {
                let client = accept(fd, nil, nil)
                guard client >= 0 else { return }
                guard let self else {
                    close(client)
                    return
                }
                DispatchQueue.global().async { self.serve(client) }
            }
        }
        thread.start()
    }

    deinit { stop() }

    func setHandler(_ handler: @escaping (Request) -> Reply?) {
        lock.lock()
        self.handler = handler
        lock.unlock()
    }

    /// Closes the socket once: closing its number again could close a file the system opened since, and macOS stops
    /// the process for that (EXC_GUARD).
    func stop() {
        guard lock.locked({ () -> Bool in
            defer { stopped = true }
            return !stopped
        }) else { return }
        shutdown(socket, SHUT_RDWR)
        close(socket)
    }

    private func serve(_ client: Int32) {
        defer { close(client) }
        var yes: Int32 = 1
        setsockopt(client, SOL_SOCKET, SO_NOSIGPIPE, &yes, socklen_t(MemoryLayout<Int32>.size))
        var data = Data()
        var buffer = [UInt8](repeating: 0, count: 4096)
        while data.range(of: Data("\r\n\r\n".utf8)) == nil && data.count < 65536 {
            let count = recv(client, &buffer, buffer.count, 0)
            guard count > 0 else { return }
            data.append(contentsOf: buffer[0..<count])
        }
        let head = String(decoding: data, as: UTF8.self).components(separatedBy: "\r\n\r\n")[0]
        var lines = head.components(separatedBy: "\r\n")
        let target = lines.removeFirst().split(separator: " ").dropFirst().first.map(String.init) ?? "/"
        var headers: [String: String] = [:]
        for line in lines {
            guard let colon = line.firstIndex(of: ":") else { continue }
            headers[line[..<colon].lowercased()] = line[line.index(after: colon)...].trimmingCharacters(in: .whitespaces)
        }
        let parts = target.split(separator: "?", maxSplits: 1).map(String.init)
        let rawQuery = parts.count > 1 ? parts[1] : ""
        var query: [String: String] = [:]
        for pair in rawQuery.split(separator: "&") {
            let item = pair.split(separator: "=", maxSplits: 1).map { $0.replacingOccurrences(of: "+", with: " ").removingPercentEncoding ?? String($0) }
            query[item[0]] = item.count > 1 ? item[1] : ""
        }
        let request = Request(path: parts[0], rawQuery: rawQuery, query: query, headers: headers)
        lock.lock()
        seen.append(request)
        let handler = self.handler
        lock.unlock()
        guard let reply = handler(request) else { return }
        if reply.delay > 0 { Thread.sleep(forTimeInterval: reply.delay) }
        var text = "HTTP/1.1 \(reply.status) Answer\r\nContent-Length: \(reply.body.count)\r\nConnection: close\r\n"
        for (name, value) in reply.headers { text += "\(name): \(value)\r\n" }
        let bytes = [UInt8]((text + "\r\n").utf8) + [UInt8](reply.body)
        var sent = 0
        while sent < bytes.count {
            let count = bytes[sent...].withUnsafeBytes { send(client, $0.baseAddress, $0.count, 0) }
            guard count > 0 else { return }
            sent += count
        }
    }
}

/// A port nothing listens on.
func closedPort() throws -> Int {
    let server = try TestServer { _ in nil }
    let port = server.port
    server.stop()
    return port
}

extension NSLock {
    /// Like `withLock`, which needs macOS 13.
    func locked<T>(_ body: () throws -> T) rethrows -> T {
        lock()
        defer { unlock() }
        return try body()
    }
}
