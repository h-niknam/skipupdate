import XCTest
@testable import SkipUpdatePluginCore

/// The cases of cli/test/build.test.mjs: the plugin must make what cli/build.mjs makes.
final class BuildTests: XCTestCase {
    func golden() throws -> BuildValues {
        let newKeys = newKeys(from: decodeUTF8(try Repo.fixture("su-new-keys.json"))).newKeys
        return combineBuild(test: try Repo.payload("test.json"), live: try Repo.payload("live.json"), hasLiveKey: true, newKeys: newKeys)
    }

    func testTheFileMatchesTheGoldenFileByteForByte() throws {
        try Repo.needSpec()
        let text = try swiftFile(golden(), testKey: JSString(goldenTestKey), liveKey: JSString(goldenLiveKey))
        let expected = try Data(contentsOf: Repo.spec.appendingPathComponent("generated/build/SU.swift"))
        XCTAssertEqual(Data(text.string.utf8), expected)
        if Data(text.string.utf8) != expected {
            // The first line that differs, to find it fast.
            let ours = text.string.components(separatedBy: "\n"), theirs = String(decoding: expected, as: UTF8.self).components(separatedBy: "\n")
            if let line = zip(ours, theirs).enumerated().first(where: { $0.element.0 != $0.element.1 }) {
                XCTFail("line \(line.offset + 1):\n  plugin: \(line.element.0)\n  golden: \(line.element.1)")
            }
        }
    }

    func testCombiningTestNewKeysAndLive() throws {
        try Repo.needSpec()
        let build = try golden()
        XCTAssertNotNil(build.code["keys"]?["CHECKOUT_THANKS"], "new key in the code")
        XCTAssertEqual(build.code["keys"]?["HOME_TITLE"]?["value"]?["en"]?.string, "Welcome", "Test's key wins over the new-keys file")
        XCTAssertEqual(build.test["keys"]?["HOME_TITLE"]?["value"]?["en"]?.string, "Welcome")
        XCTAssertEqual(build.live["keys"]?["HOME_TITLE"]?["value"]?["en"]?.string, "Welcome back")
        XCTAssertEqual(jsString(build.live["release"]), "4")
        XCTAssertNotNil(build.live["keys"]?["NEW_CHECKOUT"], "not on Live: Test's value")
        XCTAssertNil(build.test["keys"]?["HOME_TITLE"]?["description"], "no CLI-only metadata in built-in values")
        XCTAssertEqual(build.warnings, [])
        XCTAssertEqual(build.releaseWarnings, [
            "NEW_CHECKOUT, PROMO_TEXT aren't on Live yet, so release builds have the Test value built in. Publish to Live before you ship.",
            "CHECKOUT_THANKS isn't published yet (from su-new-keys.json), so release builds have its current value built in. Publish it to Test and Live before you ship.",
        ])
    }

    func testCombiningWithNothingOnLiveNothingOnTestOrNoLiveKey() throws {
        try Repo.needSpec()
        let test = try Repo.payload("test.json")
        let noLive = combineBuild(test: test, live: nil, hasLiveKey: true, newKeys: nil)
        XCTAssertEqual(noLive.live["environment"]?.string, "test")
        XCTAssertTrue(noLive.releaseWarnings[0].hasPrefix("Nothing is published to Live yet"))
        let noKey = combineBuild(test: test, live: nil, hasLiveKey: false, newKeys: nil)
        XCTAssertEqual(noKey.releaseWarnings, [])
        let empty = combineBuild(test: nil, live: nil, hasLiveKey: true, newKeys: nil)
        XCTAssertEqual(jsonStringify(empty.code), #"{"schema":1,"keys":{}}"#)
        XCTAssertTrue(empty.warnings[0].hasPrefix("Nothing is published to Test yet"))
        var added: [JSString] = []
        let onlyNew = withNewKeys(nil, newKeys(from: decodeUTF8(try Repo.fixture("su-new-keys.json"))).newKeys, added: &added)
        XCTAssertEqual(onlyNew?["keys"]?.object?.keys, ["CHECKOUT_THANKS", "HOME_TITLE"])
        XCTAssertEqual(onlyNew?["defaultLanguage"]?.string, "en")
    }

    func testKeysAreCheckedAndSwappedOnesExplained() throws {
        let read = readKey(.string(" https://su_live_abc@API.Example.com:8443/ "))
        XCTAssertEqual(read?.token, "su_live_abc")
        XCTAssertEqual(read?.base, "https://api.example.com:8443")
        XCTAssertEqual(read?.live, true)
        XCTAssertEqual(read?.environment, "Live")
        XCTAssertNil(readKey(.string("ftp://su_test_a@x")))
        XCTAssertNil(readKey(.string("https://nope@x")))
        let place = "Put them in vite.config.ts."
        var warnings: [String] = []
        XCTAssertThrowsError(try checkKeys(testKey: .string(JSString(goldenLiveKey)), liveKey: .string(JSString(goldenTestKey)), where: place, warnings: &warnings)) {
            XCTAssertTrue(($0 as? BuildProblem)?.message.contains("testKey is your Live key") == true, "\($0)")
        }
        XCTAssertThrowsError(try checkKeys(testKey: .string(""), liveKey: nil, where: place, warnings: &warnings)) {
            XCTAssertEqual(($0 as? BuildProblem)?.message, "Add your testKey. Put them in vite.config.ts.")
        }
        XCTAssertThrowsError(try checkKeys(testKey: .string(JSString(goldenTestKey)), liveKey: nil, where: place, needLive: true, warnings: &warnings)) {
            XCTAssertTrue(($0 as? BuildProblem)?.message.contains("Release builds need your liveKey") == true)
        }
        let keys = try checkKeys(testKey: .string(JSString(goldenTestKey)), liveKey: nil, where: place, warnings: &warnings)
        XCTAssertNil(keys.live)
        XCTAssertTrue(warnings[0].contains("no liveKey yet"))
    }

    func testKeysReadLikeTheURLStandard() {
        let cases: [(String, String?)] = [
            ("http://su_test_a1@localhost:8788", "http://localhost:8788"),
            ("HTTPS://su_test_a@Host.COM:443/path?x#y", "https://host.com"),
            ("http://su_test_a@host:80", "http://host"),
            ("http://su_test_a@host:0080", "http://host"),
            ("https:\\\\su_test_a@host\\x", "https://host"),
            ("https:su_test_a@host", "https://host"),
            ("http://su_test_a:secret@host", "http://host"),
            ("http://su_test_%61%62@host", "http://host"),
            ("http://su_te\nst_a@ho\tst", "http://host"),
            ("http://su_test_a@[::1]:8443", "http://[::1]:8443"),
            ("http://su_test_a@[0:0:0:0:0:FFFF:1.2.3.4]", "http://[::ffff:102:304]"),
            ("http://su_test_a@0x7f.1", "http://127.0.0.1"),
            ("http://su_test_a@%41pi.example.com", "http://api.example.com"),
            ("http://su_test_a@1.2.3.256", nil),
            ("http://su_test_a@host:65536", nil),
            ("http://su_test_a@host:8a", nil),
            ("http://su_test_a@", nil),
            ("http://su_test_a@bücher.de", nil),
            ("http://SU_TEST_A@host", nil),
            ("http://su_test_a%ZZ@host", nil),
            ("http://a@su_test_a@host", nil),
            ("mailto:su_test_a@host", nil),
        ]
        for (text, base) in cases {
            XCTAssertEqual(readKey(.string(JSString(text)))?.base, base, text)
        }
        XCTAssertEqual(readKey(.string("http://su_test_%61%62@host"))?.token, "su_test_ab")
    }

    func testSwiftRawStringsCantBeEndedOrEscapedByWhatsInside() {
        XCTAssertEqual(swiftRawString(##"{"a":"#2563EB"}"##), ###"##"{"a":"#2563EB"}"##"###)
        XCTAssertEqual(swiftRawString(##"{"a":"x\#(y)"}"##), ###"##"{"a":"x\#(y)"}"##"###, "no interpolation")
        XCTAssertEqual(swiftRawString(###"\##"##"###), ####"###"\##"##"###"####)
        XCTAssertEqual(swiftRawString("{}"), ##"#"{}"#"##)
    }

    func testNumbersStringsAndKeyOrderLikeJavaScript() {
        let numbers: [(String, String)] = [
            ("1.0", "1"), ("100", "100"), ("1e21", "1e+21"), ("1e20", "100000000000000000000"), ("123456789012345678901", "123456789012345680000"),
            ("0.000001", "0.000001"), ("0.0000001", "1e-7"), ("-0", "0"), ("5e-324", "5e-324"), ("1.7976931348623157e308", "1.7976931348623157e+308"),
            ("0.1", "0.1"), ("123.456e5", "12345600"), ("-1.25e-10", "-1.25e-10"), ("0.30000000000000004", "0.30000000000000004"),
        ]
        for (text, expected) in numbers {
            XCTAssertEqual(jsonParse(JSString(text)).map(jsonStringify), JSString(expected), text)
        }
        XCTAssertEqual(jsonParse("1e400").map(jsonStringify), "null")
        XCTAssertEqual(jsonQuote(JSString(units: Array("\u{0}\u{1F} ".utf16) + [0xD800] + Array("x".utf16) + [0xDC00] + Array("😀\u{8}\u{C}\n\r\t\"\\/".utf16))),
                       JSString(#""\u0000\u001f \ud800x\udc00😀\b\f\n\r\t\"\\/""#))
        let object = jsonParse(#"{"b":1,"2":2,"a":3,"1":4,"01":5,"4294967295":6,"4294967294":7,"b":8}"#)
        XCTAssertEqual(object.map(jsonStringify), #"{"1":4,"2":2,"4294967294":7,"b":8,"a":3,"01":5,"4294967295":6}"#)
        XCTAssertNil(jsonParse("[01]"))
        XCTAssertNil(jsonParse("{\"a\":1,}"))
        XCTAssertNil(jsonParse("\"\u{1}\""))
        XCTAssertEqual(JSString("ΑΣ Α").lowercased(), "ας α")
        XCTAssertEqual(JSString("AΣ'").lowercased(), "aς'")
        XCTAssertEqual(JSString("İ").lowercased().count, 2)
        XCTAssertEqual(pascalCase("CHECKOUT_STYLE"), "CheckoutStyle")
        XCTAssertEqual(camelCase("big_sale"), "bigSale")
        XCTAssertEqual(camelCase("a_ß"), "aSS")
        XCTAssertEqual(oneLine(.string(" a \n\t b\u{2028} ")), "a b")
        XCTAssertEqual(oneLine(.array([.number(1), .null, .array([.number(2), .object(JSObject())])])), "1,,2,[object Object]")
    }

    func testABrokenKeyIsAProblemNotACrash() throws {
        let payload = try XCTUnwrap(jsonParse(#"{"schema":1,"keys":{"STYLE":{"type":"enum","options":"classic","value":"classic"}}}"#))
        let build = combineBuild(test: payload, live: nil, hasLiveKey: false, newKeys: nil)
        XCTAssertThrowsError(try swiftFile(build, testKey: JSString(goldenTestKey), liveKey: nil)) {
            XCTAssertTrue(($0 as? BuildProblem)?.message.hasPrefix("The values for STYLE are broken") == true, "\($0)")
        }
    }

    func testTheSDKVersionIsTheSDKs() throws {
        let source = try String(contentsOf: Repo.tests.appendingPathComponent("../../Sources/SkipUpdate/SU.swift").standardizedFileURL, encoding: .utf8)
        XCTAssertTrue(source.contains("public static let sdkVersion = \"\(sdkVersion)\""), "Server.swift's sdkVersion must be SU.sdkVersion")
    }
}
