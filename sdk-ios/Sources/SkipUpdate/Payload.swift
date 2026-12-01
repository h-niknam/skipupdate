import Foundation

/// A parsed JSON value. Payload values have a different shape per type, so they are kept as JSON
/// and converted when read.
enum JSONValue: Equatable, Sendable, Decodable {
    case null
    case bool(Bool)
    case number(Double)
    case string(String)
    case array([JSONValue])
    case object([String: JSONValue])

    init(from decoder: Decoder) throws {
        let container = try decoder.singleValueContainer()
        // Bool first: JSONDecoder does not turn 0/1 into Bool, nor true/false into numbers.
        if container.decodeNil() { self = .null }
        else if let value = try? container.decode(Bool.self) { self = .bool(value) }
        else if let value = try? container.decode(Double.self) { self = .number(value) }
        else if let value = try? container.decode(String.self) { self = .string(value) }
        else if let value = try? container.decode([JSONValue].self) { self = .array(value) }
        else { self = .object(try container.decode([String: JSONValue].self)) }
    }

    var bool: Bool? { if case .bool(let value) = self { return value }; return nil }
    var number: Double? { if case .number(let value) = self { return value }; return nil }
    var string: String? { if case .string(let value) = self { return value }; return nil }
    var array: [JSONValue]? { if case .array(let value) = self { return value }; return nil }
    var object: [String: JSONValue]? { if case .object(let value) = self { return value }; return nil }
}

/// One key of a payload (SPEC.md section 3). `plural` and `deprecated` are not needed at runtime: plural texts
/// are recognised by their shape.
struct Entry: Equatable, Sendable {
    var type: String
    var value: JSONValue
    /// `apply: "next_launch"`: a new value waits for the next start().
    var nextLaunch = false
    /// A choice key's options: its value must be one of them (SPEC.md section 8). Nil when the key lists none.
    var options: [String]? = nil
}

/// A downloaded payload, or the bundled defaults (same shape).
struct Payload: Equatable, Sendable {
    var release = 0
    var environment = ""
    var languages: [String] = []
    var defaultLanguage = ""
    var keys: [String: Entry] = [:]

    init() {}

    /// Lenient: unknown fields are ignored and broken keys skipped. Nil when the data is not a payload at all.
    init?(data: Data) {
        guard let root = (try? JSONDecoder().decode(JSONValue.self, from: data))?.object,
              let keys = root["keys"]?.object else { return nil }
        release = root["release"]?.number.flatMap { Int(exactly: $0) } ?? 0
        environment = root["environment"]?.string ?? ""
        languages = root["languages"]?.array?.compactMap(\.string) ?? []
        defaultLanguage = root["defaultLanguage"]?.string ?? ""
        for (name, raw) in keys {
            guard let key = raw.object, let type = key["type"]?.string, let value = key["value"] else { continue }
            self.keys[name] = Entry(type: type, value: value, nextLaunch: key["apply"]?.string == "next_launch",
                                    options: key["options"]?.array?.compactMap(\.string))
        }
    }
}

/// The last downloaded payload and its ETag, per token so Test and Live never mix (SPEC.md section 4).
/// The raw response is stored, so the next launch parses exactly what the server sent.
struct PayloadCache {
    let directory: URL

    init(root: URL, token: String) {
        directory = root.appendingPathComponent(token, isDirectory: true)
    }

    private var payloadFile: URL { directory.appendingPathComponent("payload.json") }
    private var etagFile: URL { directory.appendingPathComponent("etag") }

    func load() -> (payload: Payload, etag: String?)? {
        guard let data = try? Data(contentsOf: payloadFile), let payload = Payload(data: data) else { return nil }
        let etag = (try? String(contentsOf: etagFile, encoding: .utf8)).flatMap { $0.isEmpty ? nil : $0 }
        return (payload, etag)
    }

    func save(_ data: Data, etag: String?) {
        let files = FileManager.default
        do {
            try files.createDirectory(at: directory, withIntermediateDirectories: true)
            // Re-downloadable, so keep it out of device backups.
            var root = directory.deletingLastPathComponent()
            var values = URLResourceValues()
            values.isExcludedFromBackup = true
            try? root.setResourceValues(values)
            try data.write(to: payloadFile, options: .atomic)
            if let etag { try Data(etag.utf8).write(to: etagFile, options: .atomic) } else { try? files.removeItem(at: etagFile) }
        } catch {
            // Not fatal: the values are applied in memory, and the next download tries again.
        }
    }
}
