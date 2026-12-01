#if os(macOS)
import XCTest
@testable import SkipUpdatePluginCore

/// Random cases from reference.mjs, which runs cli/build.mjs on them with Node.js (skipped without Node.js): the Swift
/// copy must make the same files, warnings, key checks and texts.
final class ReferenceTests: XCTestCase {
    func testTheSwiftCopyMakesWhatBuildMjsMakes() throws {
        try Repo.needSpec()
        let cases = try referenceCases(seed: 20261204, count: 300)
        var failures = 0
        func check(_ same: Bool, _ what: @autoclosure () -> String) {
            guard !same else { return }
            failures += 1
            if failures <= 15 { XCTFail(what()) }
        }
        func text(_ value: JSValue?) -> JSString? { value?.string }
        func parsed(_ value: JSValue?) -> JSValue? { value?.string.flatMap(jsonParse) }

        for item in cases["files"]?.array ?? [] {
            let newKeysText = text(item["newKeys"])
            let read: (newKeys: JSValue?, warning: String?) = newKeysText.map { newKeys(from: $0) } ?? (nil, nil)
            let live = text(item["liveText"]).flatMap(parsePayload)
            let combined = combineBuild(test: text(item["testText"]).flatMap(parsePayload), live: live,
                                        hasLiveKey: item["hasLiveKey"]?.truthy == true, newKeys: read.newKeys)
            let expected = item["expected"]!
            let made = Result { try swiftFile(combined, testKey: text(item["keys"]?["test"]) ?? "", liveKey: text(item["keys"]?["live"]),
                                              autoStart: item["autoStart"]?.truthy == true) }
            let input = "test: \(text(item["testText"])?.string ?? "-")\nlive: \(text(item["liveText"])?.string ?? "-")\nnew keys: \(newKeysText?.string ?? "-")"
            if let crash = text(expected["crash"]) {
                check((try? made.get()) == nil, "JavaScript stops (\(crash)) but Swift made a file:\n\(input)")
                continue
            }
            switch made {
            case .failure(let error):
                check(false, "Swift stopped (\(error)) but JavaScript made a file:\n\(input)")
            case .success(let file):
                let theirs = text(expected["text"]) ?? ""
                check(file == theirs, "SU.swift differs\(firstDifference(file, theirs)):\n\(input)")
                let warnings = (read.warning.map { [$0] } ?? []) + combined.warnings
                check(warnings == strings(expected["warnings"]), "warnings: \(warnings) vs \(strings(expected["warnings"]))\n\(input)")
                check(combined.releaseWarnings == strings(expected["releaseWarnings"]), "release warnings: \(combined.releaseWarnings) vs \(strings(expected["releaseWarnings"]))\n\(input)")
            }
        }

        for item in cases["keys"]?.array ?? [] {
            let input = item["input"]
            let ours = readKey(input).map { "\($0.token) \($0.base) \($0.live)" }
            let theirs = item["expected"].flatMap { $0.isNull ? nil : "\(jsString($0["token"])) \(jsString($0["base"])) \(jsString($0["live"]))" }
            check(ours == theirs, "readKey(\(jsonStringify(input!))): \(ours ?? "null") vs \(theirs ?? "null")")
        }

        for item in cases["checks"]?.array ?? [] {
            var warnings: [String] = []
            let ours: String
            do {
                let keys = try checkKeys(testKey: parsed(item["testKey"]), liveKey: parsed(item["liveKey"]), where: "Put them somewhere.", warnings: &warnings)
                ours = "\(keys.test.text) \(keys.live?.text.string ?? "null") \(warnings)"
            } catch {
                ours = "problem: \(error)"
            }
            let expected = item["expected"]!
            let theirs = expected["problem"].map { "problem: \(jsString($0))" }
                ?? "\(jsString(expected["test"])) \(expected["live"]?.string?.string ?? "null") \(strings(expected["warnings"]))"
            check(ours == theirs, "checkKeys(\(jsString(item["testKey"])), \(jsString(item["liveKey"]))): \(ours) vs \(theirs)")
        }

        for item in cases["numbers"]?.array ?? [] {
            let value = text(item["input"]).flatMap(jsonParse)
            if case .number(let number) = value ?? .null {
                check(JSString(jsNumber(number)) == text(item["string"]), "String(\(jsString(item["input"]))): \(jsNumber(number)) vs \(jsString(item["string"]))")
                check(jsonStringify(.number(number)) == text(item["json"]), "JSON.stringify(\(jsString(item["input"])))")
            } else {
                check(false, "not a number: \(jsString(item["input"]))")
            }
        }

        for item in cases["lower"]?.array ?? [] {
            let input = text(item["input"]) ?? ""
            check(input.lowercased() == text(item["lower"]), "toLowerCase(\(jsonQuote(input))): \(jsonQuote(input.lowercased())) vs \(jsonQuote(text(item["lower"]) ?? ""))")
            check(pascalCase(input) == text(item["pascal"]), "pascalCase(\(jsonQuote(input))): \(jsonQuote(pascalCase(input))) vs \(jsonQuote(text(item["pascal"]) ?? ""))")
        }

        for item in cases["oneLine"]?.array ?? [] {
            let ours = oneLine(parsed(item["input"]))
            check(ours == text(item["expected"]), "oneLine(\(jsString(item["input"]))): \(jsonQuote(ours)) vs \(jsonQuote(text(item["expected"]) ?? ""))")
        }

        for item in cases["placeholders"]?.array ?? [] {
            let ours = placeholders(parsed(item["key"]) ?? .null, parsed(item["defaultLanguage"]))
            let theirs = item["expected"]?.array?.compactMap(\.string) ?? []
            check(ours == theirs, "placeholders(\(jsString(item["key"])), \(jsString(item["defaultLanguage"]))): \(ours) vs \(theirs)")
        }

        for item in cases["raw"]?.array ?? [] {
            let input = text(item["input"]) ?? ""
            check(swiftRawString(input) == text(item["expected"]), "swiftRawString(\(input))")
        }
        XCTAssertEqual(failures, 0, "cases that differ from cli/build.mjs")
    }

    /// reference.mjs's cases, made with Node.js.
    private func referenceCases(seed: Int, count: Int) throws -> JSValue {
        let process = Process()
        process.executableURL = URL(fileURLWithPath: "/usr/bin/env")
        process.arguments = ["node", Repo.tests.appendingPathComponent("reference.mjs").path, String(seed), String(count)]
        let output = Pipe()
        process.standardOutput = output
        process.standardError = Pipe()
        try process.run()
        let data = output.fileHandleForReading.readDataToEndOfFile()
        process.waitUntilExit()
        // env answers 127 when there's no node.
        if process.terminationStatus == 127 { throw XCTSkip("Node.js isn't installed") }
        XCTAssertEqual(process.terminationStatus, 0, "node reference.mjs")
        return try XCTUnwrap(jsonParse(decodeUTF8(data)), "reference.mjs's output")
    }

    private func strings(_ value: JSValue?) -> [String] {
        value?.array?.compactMap { $0.string?.string } ?? []
    }

    private func firstDifference(_ ours: JSString, _ theirs: JSString) -> String {
        let a = ours.string.components(separatedBy: "\n"), b = theirs.string.components(separatedBy: "\n")
        guard let line = zip(a, b).enumerated().first(where: { $0.element.0 != $0.element.1 }) else { return " (\(a.count) vs \(b.count) lines)" }
        return " at line \(line.offset + 1):\n  Swift: \(line.element.0)\n  JS:    \(line.element.1)"
    }
}

extension JSValue {
    var array: [JSValue]? { if case .array(let items) = self { return items }; return nil }
}
#endif
