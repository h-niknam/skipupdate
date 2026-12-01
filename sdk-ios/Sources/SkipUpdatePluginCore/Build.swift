// What goes into SU.swift: a Swift copy of readKey(), checkKeys(), parsePayload(), releaseValues(), withNewKeys(),
// readNewKeys() and combineBuild() in cli/build.mjs, with the same messages.
import Foundation

let newKeysFile = "su-new-keys.json"

/// A problem the user has to fix: the message says what to do. `noCopy`: the values can't be had and none were saved
/// yet; `reason` says why (a file made earlier then stays).
struct BuildProblem: Error, CustomStringConvertible {
    let message: String
    var noCopy = false
    var reason = ""

    init(_ message: String, noCopy: Bool = false, reason: String = "") {
        self.message = message
        self.noCopy = noCopy
        self.reason = reason
    }

    var description: String { message }
}

/// "couldn't reach …" → "Couldn't reach …".
func capitalized(_ text: String) -> String {
    text.prefix(1).uppercased() + text.dropFirst()
}

// MARK: - Keys

/// A client key (https://su_test_…@host): what readKey() gives, plus the key as written (checkKeys adds `text`).
struct ClientKeyInfo: Equatable {
    var token: String
    /// Scheme, host and port: https://api.example.com:8443.
    var base: String
    var live: Bool
    var environment: String { live ? "Live" : "Test" }
    var text: JSString = ""
}

/// The key in `text` (String(text ?? "").trim(), read as a URL), or nil when it isn't one (readKey).
func readKey(_ text: JSValue?) -> ClientKeyInfo? {
    let input = (text.map { $0.isNull ? "" : jsString($0) } ?? "").trimmed()
    guard let url = SpecialURL(input.units), let token = decodedToken(url.username) else { return nil }
    guard let environment = tokenEnvironment(token) else { return nil }
    return ClientKeyInfo(token: token, base: "\(url.scheme)://\(url.host)\(url.port.map { ":\($0)" } ?? "")", live: environment == "live")
}

/// "test" or "live" for /^su_(test|live)_[a-z0-9]+$/.
private func tokenEnvironment(_ token: String) -> String? {
    for environment in ["test", "live"] {
        let prefix = "su_\(environment)_"
        guard token.hasPrefix(prefix) else { continue }
        let rest = token.utf8.dropFirst(prefix.utf8.count)
        if !rest.isEmpty && rest.allSatisfy({ ($0 >= 0x61 && $0 <= 0x7A) || ($0 >= 0x30 && $0 <= 0x39) }) { return environment }
    }
    return nil
}

/// decodeURIComponent(url.username), as far as a token needs: anything but ASCII can't be one.
private func decodedToken(_ username: [UInt16]) -> String? {
    var bytes: [UInt8] = []
    var i = 0
    while i < username.count {
        let unit = username[i]
        if unit == 0x25 {
            guard i + 2 < username.count, let high = hexValue(username[i + 1]), let low = hexValue(username[i + 2]) else { return nil }
            let byte = UInt8(high * 16 + low)
            guard byte < 0x80 else { return nil }
            bytes.append(byte)
            i += 3
        } else {
            guard unit < 0x80 else { return nil }
            bytes.append(UInt8(unit))
            i += 1
        }
    }
    return String(decoding: bytes, as: UTF8.self)
}

/// The parts of an http: or https: URL that a key needs, read the way `new URL()` does (the WHATWG URL Standard):
/// tabs and newlines dropped, any number of slashes or backslashes after the scheme, the user before the last @, the
/// host lower-cased (IPv4 and IPv6 addresses written out the standard way), and the default port left out. Hosts
/// that need IDNA (non-ASCII) aren't read: such a key counts as not a key.
struct SpecialURL {
    var scheme: String
    var username: [UInt16]
    var host: String
    var port: Int?

    init?(_ text: [UInt16]) {
        var units = Array(text.drop(while: { $0 <= 0x20 }))
        while let last = units.last, last <= 0x20 { units.removeLast() }
        units.removeAll { $0 == 0x09 || $0 == 0x0A || $0 == 0x0D }
        guard let colon = units.firstIndex(of: 0x3A), colon > 0, isAlpha(units[0]),
              units[..<colon].allSatisfy({ isAlpha($0) || isDigit($0) || $0 == 0x2B || $0 == 0x2D || $0 == 0x2E }) else { return nil }
        scheme = String(decoding: units[..<colon].map { isAlpha($0) ? $0 | 0x20 : $0 }, as: UTF16.self)
        guard scheme == "http" || scheme == "https" else { return nil }
        var at = colon + 1
        while at < units.count && (units[at] == 0x2F || units[at] == 0x5C) { at += 1 }
        let end = units[at...].firstIndex { $0 == 0x2F || $0 == 0x5C || $0 == 0x3F || $0 == 0x23 } ?? units.count
        let authority = Array(units[at..<end])
        var hostAndPort = authority
        username = []
        if let lastAt = authority.lastIndex(of: 0x40) {
            hostAndPort = Array(authority[(lastAt + 1)...])
            guard !hostAndPort.isEmpty else { return nil }
            // Every @ but the last is part of the user (written %40); the user ends at the first ":".
            let userinfo = authority[..<lastAt]
            let user = userinfo.firstIndex(of: 0x3A).map { userinfo[..<$0] } ?? userinfo
            for unit in user { username += unit == 0x40 ? Array("%40".utf16) : [unit] }
        }
        // The host ends at a ":" outside [ ].
        var inBrackets = false
        var split: Int?
        for (i, unit) in hostAndPort.enumerated() {
            if unit == 0x5B { inBrackets = true } else if unit == 0x5D { inBrackets = false } else if unit == 0x3A && !inBrackets {
                split = i
                break
            }
        }
        let hostText = Array(hostAndPort[..<(split ?? hostAndPort.count)])
        guard !hostText.isEmpty, let host = Self.host(hostText) else { return nil }
        self.host = host
        port = nil
        if let split {
            let digits = hostAndPort[(split + 1)...]
            guard digits.allSatisfy(isDigit) else { return nil }
            if !digits.isEmpty {
                let significant = digits.drop { $0 == 0x30 }
                guard significant.count <= 5 else { return nil }
                let number = significant.reduce(0) { $0 * 10 + Int($1 - 0x30) }
                guard number <= 65535 else { return nil }
                port = number == (scheme == "https" ? 443 : 80) ? nil : number
            }
        }
    }

    private static func host(_ text: [UInt16]) -> String? {
        if text.first == 0x5B {
            guard text.count >= 2, text.last == 0x5D, let address = ipv6(Array(text[1..<(text.count - 1)])) else { return nil }
            return "[\(serializeIPv6(address))]"
        }
        // Percent-decoded, then (ASCII only here) lower-cased.
        var bytes: [UInt8] = []
        var i = 0
        while i < text.count {
            let unit = text[i]
            guard unit < 0x80 else { return nil }
            if unit == 0x25, i + 2 < text.count, let high = hexValue(text[i + 1]), let low = hexValue(text[i + 2]) {
                bytes.append(UInt8(high * 16 + low))
                i += 3
            } else {
                bytes.append(UInt8(unit))
                i += 1
            }
        }
        guard bytes.allSatisfy({ $0 < 0x80 }) else { return nil }
        let domain = bytes.map { $0 >= 0x41 && $0 <= 0x5A ? $0 | 0x20 : $0 }
        let forbidden: Set<UInt8> = [0x20, 0x23, 0x25, 0x2F, 0x3A, 0x3C, 0x3E, 0x3F, 0x40, 0x5B, 0x5C, 0x5D, 0x5E, 0x7C, 0x7F]
        guard !domain.contains(where: { $0 < 0x20 || forbidden.contains($0) }) else { return nil }
        if endsInNumber(domain) {
            guard let address = ipv4(domain) else { return nil }
            return [24, 16, 8, 0].map { String((address >> UInt32($0)) & 0xFF) }.joined(separator: ".")
        }
        return String(decoding: domain, as: UTF8.self)
    }

    private static func endsInNumber(_ domain: [UInt8]) -> Bool {
        var parts = domain.split(separator: 0x2E, omittingEmptySubsequences: false)
        if parts.last?.isEmpty == true {
            if parts.count == 1 { return false }
            parts.removeLast()
        }
        guard let last = parts.last else { return false }
        if !last.isEmpty && last.allSatisfy({ $0 >= 0x30 && $0 <= 0x39 }) { return true }
        return ipv4Number(Array(last)) != nil
    }

    private static func ipv4Number(_ text: [UInt8]) -> UInt64? {
        guard !text.isEmpty else { return nil }
        var digits = text[...]
        var radix: UInt64 = 10
        if digits.count >= 2 && digits.first == 0x30 && (digits.dropFirst().first == 0x78 || digits.dropFirst().first == 0x58) {
            digits = digits.dropFirst(2)
            radix = 16
        } else if digits.count >= 2 && digits.first == 0x30 {
            digits = digits.dropFirst()
            radix = 8
        }
        var number: UInt64 = 0
        for byte in digits {
            guard let value = hexValue(UInt16(byte)), UInt64(value) < radix else { return nil }
            number = min(number * radix + UInt64(value), 1 << 40) // big enough to fail the range checks
        }
        return number
    }

    private static func ipv4(_ domain: [UInt8]) -> UInt32? {
        var parts = domain.split(separator: 0x2E, omittingEmptySubsequences: false).map(Array.init)
        if parts.last?.isEmpty == true, parts.count > 1 { parts.removeLast() }
        guard parts.count <= 4 else { return nil }
        var numbers: [UInt64] = []
        for part in parts {
            guard let number = ipv4Number(part) else { return nil }
            numbers.append(number)
        }
        guard !numbers.dropLast().contains(where: { $0 > 255 }), let last = numbers.last,
              last < UInt64(1) << UInt64(8 * (5 - numbers.count)) else { return nil }
        var address = last
        for (i, number) in numbers.dropLast().enumerated() { address += number << UInt64(8 * (3 - i)) }
        return UInt32(address)
    }

    private static func ipv6(_ input: [UInt16]) -> [UInt16]? {
        var address = [UInt16](repeating: 0, count: 8)
        var piece = 0
        var compress: Int?
        var at = 0
        func c(_ offset: Int = 0) -> UInt16? { at + offset < input.count ? input[at + offset] : nil }
        if c() == 0x3A {
            guard c(1) == 0x3A else { return nil }
            at += 2
            piece += 1
            compress = piece
        }
        while c() != nil {
            guard piece < 8 else { return nil }
            if c() == 0x3A {
                guard compress == nil else { return nil }
                at += 1
                piece += 1
                compress = piece
                continue
            }
            var value = 0
            var length = 0
            while length < 4, let unit = c(), let digit = hexValue(unit) {
                value = value * 16 + digit
                at += 1
                length += 1
            }
            if c() == 0x2E {
                guard length > 0, piece <= 6 else { return nil }
                at -= length
                var seen = 0
                while c() != nil {
                    var part: Int?
                    if seen > 0 {
                        guard c() == 0x2E, seen < 4 else { return nil }
                        at += 1
                    }
                    guard let first = c(), isDigit(first) else { return nil }
                    while let unit = c(), isDigit(unit) {
                        let digit = Int(unit - 0x30)
                        if let current = part {
                            guard current != 0 else { return nil }
                            part = current * 10 + digit
                        } else {
                            part = digit
                        }
                        guard part! <= 255 else { return nil }
                        at += 1
                    }
                    address[piece] = address[piece] &* 0x100 &+ UInt16(part!)
                    seen += 1
                    if seen == 2 || seen == 4 { piece += 1 }
                }
                guard seen == 4 else { return nil }
                break
            } else if c() == 0x3A {
                at += 1
                guard c() != nil else { return nil }
            } else if c() != nil {
                return nil
            }
            address[piece] = UInt16(value)
            piece += 1
        }
        if let compress {
            var swaps = piece - compress
            piece = 7
            while piece != 0 && swaps > 0 {
                address.swapAt(piece, compress + swaps - 1)
                piece -= 1
                swaps -= 1
            }
        } else if piece != 8 {
            return nil
        }
        return address
    }

    private static func serializeIPv6(_ address: [UInt16]) -> String {
        // The first longest run of two or more zero pieces becomes "::".
        var best: (start: Int, length: Int)?
        var i = 0
        while i < 8 {
            guard address[i] == 0 else {
                i += 1
                continue
            }
            var end = i
            while end < 8 && address[end] == 0 { end += 1 }
            if end - i > 1 && end - i > (best?.length ?? 0) { best = (i, end - i) }
            i = end
        }
        var out = ""
        var skipping = false
        for index in 0..<8 {
            if skipping && address[index] == 0 { continue }
            skipping = false
            if best?.start == index {
                out += index == 0 ? "::" : ":"
                skipping = true
                continue
            }
            out += String(address[index], radix: 16)
            if index != 7 { out += ":" }
        }
        return out
    }
}

private func isAlpha(_ unit: UInt16) -> Bool { (unit >= 0x41 && unit <= 0x5A) || (unit >= 0x61 && unit <= 0x7A) }
private func isDigit(_ unit: UInt16) -> Bool { unit >= 0x30 && unit <= 0x39 }

/// The test and live keys, checked (checkKeys). `where` says where they go (in every problem). A missing live key is
/// a warning unless `needLive`.
func checkKeys(testKey: JSValue?, liveKey: JSValue?, where place: String, needLive: Bool = false, warnings: inout [String]) throws -> (test: ClientKeyInfo, live: ClientKeyInfo?) {
    func check(_ text: JSValue?, _ name: String, live: Bool) throws -> ClientKeyInfo? {
        let written = (text.map { $0.isNull ? "" : jsString($0) } ?? "").trimmed()
        if written.isEmpty { return nil }
        guard var key = readKey(text) else {
            throw BuildProblem("\(name) isn't a SkipUpdate key: they look like https://su_test_…@skipupdate.com. \(place)")
        }
        guard key.live == live else {
            throw BuildProblem("\(name) is your \(key.environment) key. Put the \(live ? "Live" : "Test") key there (they're the other way round). \(place)")
        }
        key.text = written
        return key
    }
    guard let test = try check(testKey, "testKey", live: false) else { throw BuildProblem("Add your testKey. \(place)") }
    let live = try check(liveKey, "liveKey", live: true)
    if live == nil && needLive { throw BuildProblem("Release builds need your liveKey. \(place)") }
    if live == nil {
        warnings.append("There's no liveKey yet, so release builds can't get new values (they only have the ones built in). Add it before you ship.")
    }
    return (test, live)
}

// MARK: - Payloads

/// The payload in `text`, or nil when it isn't one (like a Wi-Fi sign-in page instead of the server's answer).
func parsePayload(_ text: JSString) -> JSValue? {
    guard let payload = jsonParse(text), payload.truthy, case .number(1) = payload["schema"] ?? .null,
          let keys = payload["keys"], keys.truthy, keys.isObjectOrArray, !keys.isArray else { return nil }
    return payload
}

/// What a release build has built in (releaseValues): Live's values, and Test's for keys that aren't on Live yet
/// (their names go into `notOnLive`, sorted). Test's alone when nothing is on Live.
func releaseValues(_ live: JSValue?, _ test: JSValue?, notOnLive: inout [JSString]) -> JSValue? {
    guard let live else { return test }
    guard let test else { return live }
    var keys = JSObject()
    spread(live["keys"], into: &keys)
    for (name, key) in (test["keys"]?.entries ?? []) where !keys.has(name) {
        keys.set(name, key)
        notOnLive.append(name)
    }
    notOnLive.sort()
    var release = JSObject()
    spread(live, into: &release)
    release.set("keys", .object(keys))
    return .object(release)
}

/// `payload` plus the keys from su-new-keys.json it doesn't have (withNewKeys; their names, sorted, go into `added`).
/// Just those keys when `payload` is nil.
func withNewKeys(_ payload: JSValue?, _ newKeys: JSValue?, added: inout [JSString]) -> JSValue? {
    guard let extra = newKeys?["keys"], extra.truthy, extra.isObjectOrArray else { return payload }
    var keys = JSObject()
    spread(payload?["keys"].flatMap { $0.isNull ? nil : $0 }, into: &keys)
    var here: [JSString] = []
    for (name, key) in extra.entries {
        if keys.has(name) || !key.truthy || !key.isObjectOrArray || key.isArray { continue }
        keys.set(name, key)
        here.append(name)
    }
    if here.isEmpty { return payload }
    added += here.sorted()
    var result = JSObject()
    if let payload {
        spread(payload, into: &result)
    } else {
        result.set("schema", .number(1))
        if let language = newKeys?["defaultLanguage"], language.string != nil { result.set("defaultLanguage", language) }
    }
    result.set("keys", .object(keys))
    return .object(result)
}

/// su-new-keys.json in `folder` (readNewKeys): the new keys, or a warning when it isn't one the MCP server wrote.
func readNewKeys(in folder: URL) -> (newKeys: JSValue?, warning: String?) {
    let file = folder.appendingPathComponent(newKeysFile)
    guard FileManager.default.fileExists(atPath: file.path) else { return (nil, nil) }
    return newKeys(from: (try? Data(contentsOf: file)).map { decodeUTF8($0) })
}

/// The new keys in su-new-keys.json's text (nil: it can't be read), or the warning.
func newKeys(from text: JSString?) -> (newKeys: JSValue?, warning: String?) {
    if let text, let parsed = jsonParse(text), parsed.truthy, let keys = parsed["keys"], keys.truthy, keys.isObjectOrArray, !keys.isArray {
        return (parsed, nil)
    }
    return (nil, "\(newKeysFile) isn't what the SkipUpdate MCP server writes, so it's skipped. Ask your AI tool to call generate_code, or delete the file.")
}

private let emptyPayload: JSValue = {
    var payload = JSObject()
    payload.set("schema", .number(1))
    payload.set("keys", .object(JSObject()))
    return .object(payload)
}()

/// What a build file is made from (combineBuild, for one platform): `test` and `live` are the downloaded payloads
/// (nil: nothing published there), `hasLiveKey` false when there's no live key.
func combineBuild(test testPayload: JSValue?, live livePayload: JSValue?, hasLiveKey: Bool, newKeys: JSValue?) -> BuildValues {
    var warnings: [String] = []
    var releaseWarnings: [String] = []
    if testPayload == nil {
        warnings.append("Nothing is published to Test yet, so SUString and the others have no keys. In the SkipUpdate panel, add a key, press Publish and pick Test, then try again.")
    }
    var ignored: [JSString] = []
    let code = withNewKeys(testPayload, newKeys, added: &ignored) ?? emptyPayload
    let testValues = withNewKeys(testPayload, newKeys, added: &ignored) ?? emptyPayload
    var missing: [JSString] = []
    var added: [JSString] = []
    let live = hasLiveKey ? livePayload : nil
    let release = withNewKeys(releaseValues(live, testPayload, notOnLive: &missing), newKeys, added: &added) ?? emptyPayload
    let notOnLive = live != nil ? Set(missing) : []
    let unpublished = Set(added)
    if hasLiveKey && live == nil && testPayload != nil {
        releaseWarnings.append("Nothing is published to Live yet, so release builds have Test's values built in. Publish to Live before you ship.")
    } else if !notOnLive.isEmpty {
        let names = notOnLive.sorted()
        releaseWarnings.append("\(joined(names, ", ")) \(names.count == 1 ? "isn't" : "aren't") on Live yet, so release builds have the Test value built in. Publish to Live before you ship.")
    }
    if !unpublished.isEmpty {
        let names = unpublished.sorted()
        let one = names.count == 1
        releaseWarnings.append("\(joined(names, ", ")) \(one ? "isn't" : "aren't") published yet (from \(newKeysFile)), so release builds have \(one ? "its" : "their") current value built in. Publish \(one ? "it" : "them") to Test and Live before you ship.")
    }
    return BuildValues(code: code, test: defaultsFile(testValues), live: defaultsFile(release), warnings: warnings, releaseWarnings: releaseWarnings)
}
