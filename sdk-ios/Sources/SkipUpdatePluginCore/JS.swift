// What cli/build.mjs works with, the way JavaScript has it: strings of UTF-16 code units, JSON.parse's objects (in
// JavaScript's key order), JSON.stringify and String(number). This target is a Swift copy of build.mjs for the Xcode
// plugin, and with these it writes the very same SU.swift, byte for byte.
import Foundation

// MARK: - Strings

/// A JavaScript string: UTF-16 code units. Lone surrogates stay, as they do in JavaScript, and two strings are equal
/// only when their code units are (Swift's String also calls "é" and "e" + U+0301 equal).
struct JSString: Hashable, Comparable, ExpressibleByStringInterpolation, CustomStringConvertible {
    var units: [UInt16]

    init(units: [UInt16]) { self.units = units }
    init(_ text: String) { units = Array(text.utf16) }
    init(stringLiteral value: String) { units = Array(value.utf16) }
    init(stringInterpolation: StringInterpolation) { units = stringInterpolation.units }

    struct StringInterpolation: StringInterpolationProtocol {
        var units: [UInt16] = []
        init(literalCapacity: Int, interpolationCount: Int) { units.reserveCapacity(literalCapacity) }
        mutating func appendLiteral(_ literal: String) { units += literal.utf16 }
        mutating func appendInterpolation(_ value: JSString) { units += value.units }
        mutating func appendInterpolation(_ value: String) { units += value.utf16 }
    }

    /// As Swift text: each lone surrogate becomes U+FFFD, as when Node.js writes the file.
    var string: String { String(decoding: units, as: UTF16.self) }
    var description: String { string }
    var isEmpty: Bool { units.isEmpty }
    var count: Int { units.count }

    /// JavaScript's `<` and sort(): code unit by code unit.
    static func < (a: JSString, b: JSString) -> Bool { a.units.lexicographicallyPrecedes(b.units) }
    static func + (a: JSString, b: JSString) -> JSString { JSString(units: a.units + b.units) }

    /// split(separator): `separator` is one code unit here.
    func split(_ separator: UInt16) -> [JSString] {
        units.split(separator: separator, omittingEmptySubsequences: false).map { JSString(units: Array($0)) }
    }

    /// trim(): JavaScript's white space and line ends.
    func trimmed() -> JSString {
        guard let first = units.firstIndex(where: { !isJSSpace($0) }), let last = units.lastIndex(where: { !isJSSpace($0) }) else {
            return ""
        }
        return JSString(units: Array(units[first...last]))
    }

    /// toLowerCase(): Unicode's full mappings, and Σ as ς at the end of a word (Final_Sigma), like V8.
    func lowercased() -> JSString {
        let points = codePoints(units)
        var out: [UInt16] = []
        out.reserveCapacity(units.count)
        for (i, point) in points.enumerated() {
            guard case .scalar(let scalar) = point else {
                if case .lone(let unit) = point { out.append(unit) }
                continue
            }
            if scalar.value == 0x3A3 {
                out.append(finalSigma(points, at: i) ? 0x3C2 : 0x3C3)
            } else {
                out += scalar.properties.lowercaseMapping.utf16
            }
        }
        return JSString(units: out)
    }

    /// `text[0].toUpperCase() + text.slice(1)`: the first code unit in upper case (a surrogate half stays as it is).
    func upperFirst() -> JSString {
        guard let first = units.first else { return self }
        let rest = units.dropFirst()
        guard let scalar = Unicode.Scalar(first) else { return self }
        return JSString(units: Array(scalar.properties.uppercaseMapping.utf16) + rest)
    }
}

func joined(_ parts: [JSString], _ separator: JSString) -> JSString {
    var out: [UInt16] = []
    for (i, part) in parts.enumerated() {
        if i > 0 { out += separator.units }
        out += part.units
    }
    return JSString(units: out)
}

/// JavaScript's `\s` and trim(): WhiteSpace and LineTerminator.
func isJSSpace(_ unit: UInt16) -> Bool {
    switch unit {
    case 0x09...0x0D, 0x20, 0xA0, 0x1680, 0x2000...0x200A, 0x2028, 0x2029, 0x202F, 0x205F, 0x3000, 0xFEFF: return true
    default: return false
    }
}

private enum CodePoint {
    case scalar(Unicode.Scalar)
    case lone(UInt16)
}

private func codePoints(_ units: [UInt16]) -> [CodePoint] {
    var points: [CodePoint] = []
    var i = 0
    while i < units.count {
        let unit = units[i]
        if UTF16.isLeadSurrogate(unit), i + 1 < units.count, UTF16.isTrailSurrogate(units[i + 1]) {
            let value = 0x10000 + ((UInt32(unit) - 0xD800) << 10) + (UInt32(units[i + 1]) - 0xDC00)
            points.append(.scalar(Unicode.Scalar(value)!))
            i += 2
        } else {
            points.append(Unicode.Scalar(unit).map(CodePoint.scalar) ?? .lone(unit))
            i += 1
        }
    }
    return points
}

/// Σ is ς when a cased letter comes before it and none after it (skipping case-ignorable ones), as ICU does.
private func finalSigma(_ points: [CodePoint], at index: Int) -> Bool {
    func cased(_ range: [Int]) -> Bool {
        for i in range {
            guard case .scalar(let scalar) = points[i] else { return false }
            if scalar.properties.isCaseIgnorable { continue }
            return scalar.properties.isCased
        }
        return false
    }
    return cased(Array((0..<index).reversed())) && !cased(Array((index + 1)..<points.count))
}

/// Bytes read as UTF-8 the way Node.js does: bad bytes become U+FFFD. `dropBOM` like fetch's text() (readFileSync
/// keeps it).
func decodeUTF8(_ data: Data, dropBOM: Bool = false) -> JSString {
    var units = Array(String(decoding: data, as: UTF8.self).utf16)
    if dropBOM, units.first == 0xFEFF { units.removeFirst() }
    return JSString(units: units)
}

// MARK: - Values

/// A value from JSON.parse. Missing (undefined) is nil.
enum JSValue {
    case null
    case bool(Bool)
    case number(Double)
    case string(JSString)
    case array([JSValue])
    case object(JSObject)

    /// `value[key]`: own properties only. Inherited ones (methods) count as missing, which is all build.mjs needs.
    subscript(key: JSString) -> JSValue? {
        switch self {
        case .object(let object):
            return object[key]
        case .array(let items):
            if let index = arrayIndex(key), Int(index) < items.count { return items[Int(index)] }
            return key == "length" ? .number(Double(items.count)) : nil
        case .string(let text):
            if let index = arrayIndex(key), Int(index) < text.count { return .string(JSString(units: [text.units[Int(index)]])) }
            return key == "length" ? .number(Double(text.count)) : nil
        default:
            return nil
        }
    }

    /// `if (value)`.
    var truthy: Bool {
        switch self {
        case .null: return false
        case .bool(let value): return value
        case .number(let value): return value != 0 && !value.isNaN
        case .string(let text): return !text.isEmpty
        case .array, .object: return true
        }
    }

    /// `value && typeof value === "object"`: an object or an array.
    var isObjectOrArray: Bool {
        switch self {
        case .object, .array: return true
        default: return false
        }
    }

    var isArray: Bool { if case .array = self { return true }; return false }
    var isNull: Bool { if case .null = self { return true }; return false }
    var string: JSString? { if case .string(let text) = self { return text }; return nil }
    var object: JSObject? { if case .object(let object) = self { return object }; return nil }

    /// Object.entries(value): an object's properties, an array's items, a string's code units.
    var entries: [(key: JSString, value: JSValue)] {
        switch self {
        case .object(let object): return object.entries
        case .array(let items): return items.enumerated().map { (JSString(String($0.offset)), $0.element) }
        case .string(let text): return text.units.enumerated().map { (JSString(String($0.offset)), .string(JSString(units: [$0.element]))) }
        default: return []
        }
    }
}

/// An object from JSON.parse or `{ … }`, with JavaScript's key order: keys that are array indexes ("0" to
/// "4294967294") first, ascending, then the others in the order they were added. Setting a key again keeps its place.
struct JSObject {
    private var added: [JSString] = []
    private var values: [JSString: JSValue] = [:]

    init() {}

    subscript(key: JSString) -> JSValue? { values[key] }

    mutating func set(_ key: JSString, _ value: JSValue) {
        if values.updateValue(value, forKey: key) == nil { added.append(key) }
    }

    /// Object.hasOwn(object, key).
    func has(_ key: JSString) -> Bool { values[key] != nil }

    var count: Int { added.count }

    /// Object.keys(object).
    var keys: [JSString] {
        var indexes: [(UInt32, JSString)] = []
        var others: [JSString] = []
        for key in added {
            if let index = arrayIndex(key) { indexes.append((index, key)) } else { others.append(key) }
        }
        return indexes.sorted { $0.0 < $1.0 }.map(\.1) + others
    }

    var entries: [(key: JSString, value: JSValue)] { keys.map { ($0, values[$0]!) } }
}

/// The index a key is when JavaScript treats it as an array index: "0", "7", "42"; not "07", "-1" or "4294967295".
func arrayIndex(_ key: JSString) -> UInt32? {
    let units = key.units
    guard !units.isEmpty, units.count <= 10, units.allSatisfy({ $0 >= 0x30 && $0 <= 0x39 }), units.count == 1 || units[0] != 0x30 else {
        return nil
    }
    let number = units.reduce(UInt64(0)) { $0 * 10 + UInt64($1 - 0x30) }
    return number <= 4_294_967_294 ? UInt32(number) : nil
}

/// `{ ...value }` into `object`: an object's properties, an array's items or a string's code units; nothing else.
func spread(_ value: JSValue?, into object: inout JSObject) {
    guard let value else { return }
    for (key, item) in value.entries { object.set(key, item) }
}

/// String(value), and what a template literal or a property key makes of it. Missing is "undefined".
func jsString(_ value: JSValue?) -> JSString {
    guard let value else { return "undefined" }
    switch value {
    case .null: return "null"
    case .bool(let flag): return flag ? "true" : "false"
    case .number(let number): return JSString(jsNumber(number))
    case .string(let text): return text
    case .array(let items): return joined(items.map { $0.isNull ? "" : jsString($0) }, ",")
    case .object: return "[object Object]"
    }
}

/// String(number), JavaScript's Number::toString: the shortest digits that read back as the same number (Swift's
/// description has them), laid out the way JavaScript does: 100, 0.000001, 1e-7, 1e+21, 1.5e+300.
func jsNumber(_ value: Double) -> String {
    if value.isNaN { return "NaN" }
    if value == 0 { return "0" }
    if value.isInfinite { return value < 0 ? "-Infinity" : "Infinity" }
    let text = abs(value).description // "100.0", "1e-07", "1.2345678901234569e+23"
    var mantissa = Substring(text)
    var exponent = 0
    if let e = text.firstIndex(where: { $0 == "e" || $0 == "E" }) {
        mantissa = text[..<e]
        exponent = Int(text[text.index(after: e)...]) ?? 0
    }
    var digits: [Character]
    var point: Int
    if let dot = mantissa.firstIndex(of: ".") {
        digits = Array(mantissa[..<dot]) + Array(mantissa[mantissa.index(after: dot)...])
        point = mantissa.distance(from: mantissa.startIndex, to: dot)
    } else {
        digits = Array(mantissa)
        point = digits.count
    }
    point += exponent
    while digits.first == "0" {
        digits.removeFirst()
        point -= 1
    }
    while digits.last == "0" { digits.removeLast() }
    let sign = value < 0 ? "-" : ""
    let k = digits.count
    let n = point
    let all = String(digits)
    if k <= n && n <= 21 { return sign + all + String(repeating: "0", count: n - k) }
    if 0 < n && n <= 21 { return sign + all.prefix(n) + "." + all.dropFirst(n) }
    if -6 < n && n <= 0 { return sign + "0." + String(repeating: "0", count: -n) + all }
    let power = n - 1
    let shown = (power < 0 ? "-" : "+") + String(abs(power))
    if k == 1 { return sign + all + "e" + shown }
    return sign + all.prefix(1) + "." + all.dropFirst() + "e" + shown
}

// MARK: - JSON

/// JSON.stringify(value), without spaces.
func jsonStringify(_ value: JSValue) -> JSString {
    var out: [UInt16] = []
    writeJSON(value, into: &out)
    return JSString(units: out)
}

/// JSON.stringify(text) for a string.
func jsonQuote(_ text: JSString) -> JSString {
    var out: [UInt16] = []
    quote(text, into: &out)
    return JSString(units: out)
}

private func writeJSON(_ value: JSValue, into out: inout [UInt16]) {
    switch value {
    case .null:
        out += "null".utf16
    case .bool(let flag):
        out += (flag ? "true" : "false").utf16
    case .number(let number):
        out += (number.isFinite ? jsNumber(number) : "null").utf16
    case .string(let text):
        quote(text, into: &out)
    case .array(let items):
        out.append(0x5B)
        for (i, item) in items.enumerated() {
            if i > 0 { out.append(0x2C) }
            writeJSON(item, into: &out)
        }
        out.append(0x5D)
    case .object(let object):
        out.append(0x7B)
        for (i, (key, item)) in object.entries.enumerated() {
            if i > 0 { out.append(0x2C) }
            quote(key, into: &out)
            out.append(0x3A)
            writeJSON(item, into: &out)
        }
        out.append(0x7D)
    }
}

private let hexDigits = Array("0123456789abcdef".utf16)

/// JSON.stringify's quoting: \" \\ \b \f \n \r \t, \u00xx for other control characters and for lone surrogates.
private func quote(_ text: JSString, into out: inout [UInt16]) {
    let units = text.units
    out.append(0x22)
    for (i, unit) in units.enumerated() {
        switch unit {
        case 0x22: out += [0x5C, 0x22]
        case 0x5C: out += [0x5C, 0x5C]
        case 0x08: out += [0x5C, 0x62]
        case 0x0C: out += [0x5C, 0x66]
        case 0x0A: out += [0x5C, 0x6E]
        case 0x0D: out += [0x5C, 0x72]
        case 0x09: out += [0x5C, 0x74]
        default:
            let lone = (UTF16.isLeadSurrogate(unit) && !(i + 1 < units.count && UTF16.isTrailSurrogate(units[i + 1])))
                || (UTF16.isTrailSurrogate(unit) && !(i > 0 && UTF16.isLeadSurrogate(units[i - 1])))
            if unit < 0x20 || lone {
                out += [0x5C, 0x75]
                for shift in [12, 8, 4, 0] { out.append(hexDigits[Int(unit >> UInt16(shift)) & 0xF]) }
            } else {
                out.append(unit)
            }
        }
    }
    out.append(0x22)
}

/// JSON.parse(text), or nil where it throws. Later duplicates of a key win, in the first one's place.
func jsonParse(_ text: JSString) -> JSValue? {
    var parser = JSONParser(units: text.units)
    return parser.document()
}

private struct JSONParser {
    let units: [UInt16]
    var at = 0
    var depth = 0

    init(units: [UInt16]) { self.units = units }

    mutating func document() -> JSValue? {
        guard let value = value() else { return nil }
        skipSpace()
        return at == units.count ? value : nil
    }

    private var current: UInt16? { at < units.count ? units[at] : nil }

    private mutating func skipSpace() {
        while let unit = current, unit == 0x20 || unit == 0x09 || unit == 0x0A || unit == 0x0D { at += 1 }
    }

    private mutating func literal(_ word: String, _ value: JSValue) -> JSValue? {
        let word = Array(word.utf16)
        guard at + word.count <= units.count, Array(units[at..<at + word.count]) == word else { return nil }
        at += word.count
        return value
    }

    private mutating func value() -> JSValue? {
        skipSpace()
        guard let unit = current else { return nil }
        switch unit {
        case 0x7B: return nested { $0.object() }
        case 0x5B: return nested { $0.array() }
        case 0x22: return string().map(JSValue.string)
        case 0x74: return literal("true", .bool(true))
        case 0x66: return literal("false", .bool(false))
        case 0x6E: return literal("null", .null)
        default: return number()
        }
    }

    /// Deeper than any real payload; past it, the JSON counts as broken instead of the plugin running out of stack.
    private mutating func nested(_ parse: (inout JSONParser) -> JSValue?) -> JSValue? {
        guard depth < 1000 else { return nil }
        depth += 1
        defer { depth -= 1 }
        return parse(&self)
    }

    private mutating func object() -> JSValue? {
        at += 1
        var object = JSObject()
        skipSpace()
        if current == 0x7D {
            at += 1
            return .object(object)
        }
        while true {
            skipSpace()
            guard current == 0x22, let key = string() else { return nil }
            skipSpace()
            guard current == 0x3A else { return nil }
            at += 1
            guard let item = value() else { return nil }
            object.set(key, item)
            skipSpace()
            if current == 0x2C {
                at += 1
            } else if current == 0x7D {
                at += 1
                return .object(object)
            } else {
                return nil
            }
        }
    }

    private mutating func array() -> JSValue? {
        at += 1
        var items: [JSValue] = []
        skipSpace()
        if current == 0x5D {
            at += 1
            return .array(items)
        }
        while true {
            guard let item = value() else { return nil }
            items.append(item)
            skipSpace()
            if current == 0x2C {
                at += 1
            } else if current == 0x5D {
                at += 1
                return .array(items)
            } else {
                return nil
            }
        }
    }

    private mutating func string() -> JSString? {
        at += 1
        var out: [UInt16] = []
        while let unit = current {
            at += 1
            switch unit {
            case 0x22:
                return JSString(units: out)
            case 0x5C:
                guard let escape = current else { return nil }
                at += 1
                switch escape {
                case 0x22, 0x5C, 0x2F: out.append(escape)
                case 0x62: out.append(0x08)
                case 0x66: out.append(0x0C)
                case 0x6E: out.append(0x0A)
                case 0x72: out.append(0x0D)
                case 0x74: out.append(0x09)
                case 0x75:
                    guard at + 4 <= units.count else { return nil }
                    var code: UInt16 = 0
                    for digit in units[at..<at + 4] {
                        guard let value = hexValue(digit) else { return nil }
                        code = code << 4 | UInt16(value)
                    }
                    at += 4
                    out.append(code)
                default:
                    return nil
                }
            default:
                if unit < 0x20 { return nil }
                out.append(unit)
            }
        }
        return nil
    }

    /// -?(0|[1-9][0-9]*)(.[0-9]+)?([eE][+-]?[0-9]+)?, read the way JavaScript reads it (correctly rounded).
    private mutating func number() -> JSValue? {
        let start = at
        func digits(_ parser: inout JSONParser) -> Int {
            let first = parser.at
            while let unit = parser.current, unit >= 0x30 && unit <= 0x39 { parser.at += 1 }
            return parser.at - first
        }
        if current == 0x2D { at += 1 }
        if current == 0x30 {
            at += 1
        } else if digits(&self) == 0 {
            return nil
        }
        if current == 0x2E {
            at += 1
            guard digits(&self) > 0 else { return nil }
        }
        if current == 0x65 || current == 0x45 {
            at += 1
            if current == 0x2B || current == 0x2D { at += 1 }
            guard digits(&self) > 0 else { return nil }
        }
        let text = String(decoding: units[start..<at], as: UTF16.self)
        return Double(text).map(JSValue.number)
    }
}

func hexValue(_ unit: UInt16) -> Int? {
    switch unit {
    case 0x30...0x39: return Int(unit - 0x30)
    case 0x41...0x46: return Int(unit - 0x41 + 10)
    case 0x61...0x66: return Int(unit - 0x61 + 10)
    default: return nil
    }
}
