// Downloads, with a copy kept for offline: a Swift copy of loadPayload() and loadBuild() in cli/build.mjs.
import CryptoKit
import Foundation

/// The SDK's version, sent as X-SU-SDK: xcode/<version>. The same as SU.sdkVersion (a test checks it).
let sdkVersion = "0.2.0"

/// Longer answers aren't SkipUpdate values.
private let maxLength = 20 * 1024 * 1024

/// A download that failed, with what to say about it.
private struct Failure: Error {
    let message: String
}

/// The payload a key gets, or nil (nothing published there yet) (loadPayload). When the server can't be reached, the
/// copy saved by the last download, with `offlineReason` saying why. `version` and `build` go to the server for its
/// version rules.
func loadPayload(_ key: ClientKeyInfo, platform: String, version: JSValue?, build: JSValue?, cacheDirectory: URL,
                 client: String, timeout: TimeInterval = 20) throws -> (payload: JSValue?, offlineReason: String?) {
    let file = cacheDirectory.appendingPathComponent("\(hashPrefix("\(key.base) \(key.token) \(platform)")).json")
    let saved = readSaved(file)
    let query = [("platform", platform), ("version", safe(version, "0.0.0")), ("build", safe(build, "0")), ("meta", "1")]
        .map { "\(formEncoded($0.0))=\(formEncoded($0.1))" }.joined(separator: "&")
    do {
        guard let url = URL(string: "\(key.base)/v1/config?\(query)") else { throw Failure(message: "the key's address isn't one") }
        var request = URLRequest(url: url)
        request.setValue("Bearer \(key.token)", forHTTPHeaderField: "Authorization")
        request.setValue("\(client)/\(sdkVersion)", forHTTPHeaderField: "X-SU-SDK")
        if let etag = saved?.etag, !etag.isEmpty { request.setValue(etag, forHTTPHeaderField: "If-None-Match") }
        let (data, response) = try fetch(request, timeout: timeout)
        if response.statusCode == 304, let saved { return (saved.payload, nil) }
        if response.statusCode == 404 { return (nil, nil) }
        if response.statusCode == 401 {
            throw BuildProblem("The server doesn't know your \(key.environment.lowercased())Key. Copy it again from the SkipUpdate panel: Settings → Keys for your apps.")
        }
        if response.statusCode != 200 { throw Failure(message: "the server answered \(response.statusCode)") }
        let body = decodeUTF8(data, dropBOM: true)
        if body.count > maxLength { throw Failure(message: "the answer is too large") }
        guard let payload = parsePayload(body) else { throw Failure(message: "the answer wasn't SkipUpdate values: is the key's address right?") }
        let etag = (response.value(forHTTPHeaderField: "ETag") ?? "").replacingOccurrences(of: "\n", with: "")
        try writeAtomically(file, Data("\(etag)\n\(body.string)".utf8))
        return (payload, nil)
    } catch let problem as BuildProblem {
        throw problem
    } catch {
        let reason = "couldn't reach \(key.base) (\(describe(error)))"
        guard let saved else {
            throw BuildProblem("\(capitalized(reason)), and there's no saved copy of your \(key.environment) keys yet. Check your internet connection, then try again.",
                               noCopy: true, reason: reason)
        }
        return (saved.payload, reason)
    }
}

/// Test's and Live's values (Live's only with a live key), put together for SU.swift (loadBuild). Offline, or when the
/// server can't be reached, the saved copies. The new keys are su-new-keys.json's in `newKeysFolder`.
func loadBuild(test: ClientKeyInfo, live: ClientKeyInfo?, version: JSValue?, build: JSValue?, cacheDirectory: URL,
               newKeysFolder: URL?, client: String, timeout: TimeInterval = 20) throws -> BuildValues {
    let download = { (key: ClientKeyInfo) in
        try loadPayload(key, platform: "ios", version: version, build: build, cacheDirectory: cacheDirectory, client: client, timeout: timeout)
    }
    let testAnswer = try download(test)
    let liveAnswer = try live.map(download)
    var warnings: [String] = []
    func offline(_ reason: String?, _ key: ClientKeyInfo) {
        if let reason { warnings.append("\(capitalized(reason)), so this uses your \(key.environment) keys from the last download.") }
    }
    offline(testAnswer.offlineReason, test)
    if let live { offline(liveAnswer?.offlineReason, live) }
    let (newKeys, warning) = newKeysFolder.map { readNewKeys(in: $0) } ?? (nil, nil)
    if let warning { warnings.append(warning) }
    var combined = combineBuild(test: testAnswer.payload, live: liveAnswer?.payload, hasLiveKey: live != nil, newKeys: newKeys)
    combined.warnings = warnings + combined.warnings
    return combined
}

/// The copy the last download saved: the ETag on the first line, then the payload.
private func readSaved(_ file: URL) -> (etag: String, payload: JSValue)? {
    guard let data = try? Data(contentsOf: file) else { return nil }
    let units = decodeUTF8(data).units
    guard let newline = units.firstIndex(of: 0x0A), let payload = parsePayload(JSString(units: Array(units[(newline + 1)...]))) else { return nil }
    return (JSString(units: Array(units[..<newline])).string, payload)
}

private func writeAtomically(_ file: URL, _ data: Data) throws {
    try FileManager.default.createDirectory(at: file.deletingLastPathComponent(), withIntermediateDirectories: true)
    try data.write(to: file, options: .atomic)
}

/// One GET, waited for: Xcode's entry point for command plugins isn't async. No URL cache: ETags are handled here.
private func fetch(_ request: URLRequest, timeout: TimeInterval) throws -> (Data, HTTPURLResponse) {
    let configuration = URLSessionConfiguration.ephemeral
    configuration.urlCache = nil
    configuration.requestCachePolicy = .reloadIgnoringLocalCacheData
    configuration.timeoutIntervalForRequest = timeout
    configuration.timeoutIntervalForResource = timeout
    let session = URLSession(configuration: configuration)
    defer { session.finishTasksAndInvalidate() }
    let answer = Answer()
    let done = DispatchSemaphore(value: 0)
    session.dataTask(with: request) { data, response, error in
        if let error {
            answer.result = .failure(error)
        } else if let response = response as? HTTPURLResponse {
            answer.result = .success((data ?? Data(), response))
        } else {
            answer.result = .failure(URLError(.badServerResponse))
        }
        done.signal()
    }.resume()
    done.wait()
    return try answer.result!.get()
}

private final class Answer: @unchecked Sendable {
    var result: Result<(Data, HTTPURLResponse), Error>?
}

/// What went wrong, the way build.mjs says it (describe): its words for the usual network errors.
private func describe(_ error: Error) -> String {
    if let error = error as? URLError {
        switch error.code {
        case .cannotFindHost, .dnsLookupFailed, .notConnectedToInternet: return "no internet, or an unknown host"
        case .cannotConnectToHost: return "nothing answers there"
        case .timedOut: return "timed out"
        default: break
        }
    }
    if let failure = error as? Failure { return failure.message }
    // Foundation's own words, as part of a sentence: "The network connection was lost." → "the network connection was lost".
    var text = error.localizedDescription.trimmingCharacters(in: .whitespacesAndNewlines)
    if text.hasSuffix(".") { text.removeLast() }
    return text.prefix(1).lowercased() + text.dropFirst()
}

/// Version and build must look like 1.2.3 for the server; anything else is sent as `fallback` (safe).
func safe(_ value: JSValue?, _ fallback: String) -> String {
    let text = value.map { $0.isNull ? "" : jsString($0) } ?? ""
    let allowed = text.units.allSatisfy { unit in
        (unit >= 0x30 && unit <= 0x39) || (unit >= 0x41 && unit <= 0x5A) || (unit >= 0x61 && unit <= 0x7A) || unit == 0x2E || unit == 0x2B || unit == 0x2D
    }
    return allowed && (1...40).contains(text.count) ? text.string : fallback
}

/// URLSearchParams' encoding of a value: letters, digits and *-._ stay, a space is +, the rest %XX.
private func formEncoded(_ text: String) -> String {
    var out = ""
    for byte in text.utf8 {
        switch byte {
        case 0x30...0x39, 0x41...0x5A, 0x61...0x7A, 0x2A, 0x2D, 0x2E, 0x5F: out.append(Character(Unicode.Scalar(byte)))
        case 0x20: out.append("+")
        default: out += String(format: "%%%02X", byte)
        }
    }
    return out
}

/// The saved copy's file name: the first 20 hex digits of the SHA-256 of `text`.
func hashPrefix(_ text: String) -> String {
    SHA256.hash(data: Data(text.utf8)).map { String(format: "%02x", $0) }.joined().prefix(20).description
}
