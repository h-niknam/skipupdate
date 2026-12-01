import XCTest
@testable import SkipUpdatePluginCore

/// What the plugin does in a project: finds skipupdate.json, downloads, writes SU.swift (PluginRun).
final class ProjectTests: XCTestCase {
    var server: TestServer!
    var project: URL!
    var cache: URL!
    var testKey: String { "http://su_test_abcdefgh12345678@127.0.0.1:\(server.port)" }
    var liveKey: String { "http://su_live_abcdefgh12345678@127.0.0.1:\(server.port)" }

    /// Serves spec/fixtures/build's test.json for the test key and live.json for the live key, with ETags.
    override func setUpWithError() throws {
        try Repo.needSpec()
        let test = try Repo.fixture("test.json"), live = try Repo.fixture("live.json")
        server = try TestServer { request in
            let isLive = request.headers["authorization"] == "Bearer su_live_abcdefgh12345678"
            let etag = isLive ? "\"live\"" : "\"test\""
            if request.headers["if-none-match"] == etag { return .init(status: 304) }
            return .init(status: 200, headers: ["ETag": etag], body: isLive ? live : test)
        }
        project = try temporaryFolder(self)
        cache = try temporaryFolder(self)
        try write("""
            // !$*UTF8*$!
            {
            \t\tbuildSettings = {
            \t\t\t\tCURRENT_PROJECT_VERSION = 7;
            \t\t\t\tMARKETING_VERSION = "2.1";
            \t\t};
            }
            """, to: project.appendingPathComponent("Shop.xcodeproj/project.pbxproj"))
    }

    override func tearDown() {
        server?.stop()
        super.tearDown()
    }

    func runPlugin() -> PluginReport { PluginRun.run(in: project, cacheDirectory: cache) }

    func config(_ extra: String = "", folder: String = "Shop") throws {
        try write(#"{"app": "shop-app", "testKey": "\#(testKey)", "liveKey": "\#(liveKey)"\#(extra)}"#,
                  to: project.appendingPathComponent("\(folder)/skipupdate.json"))
    }

    func testWritesTheGoldenFileNextToSkipupdateJSON() throws {
        try config()
        try FileManager.default.copyItem(at: Repo.spec.appendingPathComponent("fixtures/build/su-new-keys.json"),
                                         to: project.appendingPathComponent("Shop/su-new-keys.json"))
        let report = runPlugin()
        XCTAssertEqual(report.problems, [])
        XCTAssertEqual(report.notes, ["SkipUpdate: wrote Shop/SU.swift (19 keys from Shop, Test release 1)"])
        XCTAssertEqual(report.warnings, [
            "SkipUpdate: NEW_CHECKOUT, PROMO_TEXT aren't on Live yet, so release builds have the Test value built in. Publish to Live before you ship.",
            "SkipUpdate: CHECKOUT_THANKS isn't published yet (from su-new-keys.json), so release builds have its current value built in. Publish it to Test and Live before you ship.",
        ])
        let golden = try String(contentsOf: Repo.spec.appendingPathComponent("generated/build/SU.swift"), encoding: .utf8)
        let file = try String(contentsOf: project.appendingPathComponent("Shop/SU.swift"), encoding: .utf8)
        XCTAssertEqual(file, golden.replacingOccurrences(of: goldenTestKey, with: testKey).replacingOccurrences(of: goldenLiveKey, with: liveKey))
        XCTAssertEqual(server.requests.map { $0.query["version"] }, ["2.1", "2.1"], "from MARKETING_VERSION")
        XCTAssertEqual(server.requests.map { $0.query["build"] }, ["7", "7"], "from CURRENT_PROJECT_VERSION")

        // Again: 304s, nothing written.
        let modified = try FileManager.default.attributesOfItem(atPath: project.appendingPathComponent("Shop/SU.swift").path)[.modificationDate] as? Date
        XCTAssertEqual(runPlugin().notes, ["SkipUpdate: Shop/SU.swift is up to date (19 keys from Shop, Test release 1)"])
        XCTAssertEqual(server.requests.suffix(2).map { $0.headers["if-none-match"] }, ["\"test\"", "\"live\""])
        XCTAssertEqual(try FileManager.default.attributesOfItem(atPath: project.appendingPathComponent("Shop/SU.swift").path)[.modificationDate] as? Date, modified)

        // Offline: the saved copies.
        server.setHandler { _ in nil }
        let offline = runPlugin()
        XCTAssertEqual(offline.problems, [])
        XCTAssertEqual(offline.notes, ["SkipUpdate: Shop/SU.swift is up to date (19 keys from Shop, Test release 1)"])
        XCTAssertTrue(offline.warnings[0].hasSuffix(", so this uses your Test keys from the last download."), offline.warnings[0])
    }

    func testOptions() throws {
        try config(#", "swift": "Generated/Values.swift", "autoStart": false, "version": "9.9", "build": 99"#)
        let report = runPlugin()
        XCTAssertEqual(report.problems, [])
        XCTAssertEqual(report.notes, ["SkipUpdate: wrote Shop/Generated/Values.swift (18 keys from Shop, Test release 1)"])
        let file = try String(contentsOf: project.appendingPathComponent("Shop/Generated/Values.swift"), encoding: .utf8)
        XCTAssertTrue(file.contains("\nprivate var su: SU { SU.shared }\n"))
        XCTAssertTrue(file.contains("Call it once when your app starts."))
        XCTAssertEqual(server.requests.first?.query["version"], "9.9")
        XCTAssertEqual(server.requests.first?.query["build"], "99")
    }

    func testWithoutALiveKey() throws {
        try write(#"{"testKey": "\#(testKey)"}"#, to: project.appendingPathComponent("skipupdate.json"))
        let report = runPlugin()
        XCTAssertEqual(report.problems, [])
        XCTAssertEqual(report.warnings.first, "SkipUpdate: There's no liveKey yet, so release builds can't get new values (they only have the ones built in). Add it before you ship.")
        let file = try String(contentsOf: project.appendingPathComponent("SU.swift"), encoding: .utf8)
        XCTAssertTrue(file.contains(#"    SU.start("", options: SUOptions(defaultsJSON: "#))
    }

    func testProblemsSayWhatToDo() throws {
        let missing = runPlugin().problems
        XCTAssertEqual(missing.count, 1)
        XCTAssertTrue(missing[0].hasPrefix("SkipUpdate: There's no skipupdate.json yet. Make one in your app's folder (the one with ContentView.swift)"), missing[0])

        try write(#"{"app": "shop-app", "platform": "ios", "swift": "Shop/SU.swift"}"#, to: project.appendingPathComponent("skipupdate.json"))
        XCTAssertEqual(runPlugin().problems, [#"SkipUpdate: skipupdate.json has no testKey. Copy them from the SkipUpdate panel (Settings → Keys for your apps) into skipupdate.json: {"testKey": "https://su_test_…", "liveKey": "https://su_live_…"}"#])

        try write(#"{"testKey": "\#(liveKey)", "liveKey": "\#(testKey)"}"#, to: project.appendingPathComponent("skipupdate.json"))
        XCTAssertEqual(runPlugin().problems, [#"SkipUpdate: testKey is your Live key. Put the Test key there (they're the other way round). Copy them from the SkipUpdate panel (Settings → Keys for your apps) into skipupdate.json: {"testKey": "https://su_test_…", "liveKey": "https://su_live_…"}"#])

        try write(#"{"testKey": "#, to: project.appendingPathComponent("skipupdate.json"))
        XCTAssertTrue(runPlugin().problems[0].hasPrefix("SkipUpdate: skipupdate.json isn't valid JSON."))

        try FileManager.default.removeItem(at: project.appendingPathComponent("skipupdate.json"))
        try config()
        try write("struct Mine {}\n", to: project.appendingPathComponent("Shop/SU.swift"))
        XCTAssertEqual(runPlugin().problems, [#"SkipUpdate: Shop/SU.swift is your own file, so SkipUpdate doesn't write over it. Delete it, or pick another file: {"swift": "SkipUpdate.swift", …} in skipupdate.json."#])
        XCTAssertEqual(try String(contentsOf: project.appendingPathComponent("Shop/SU.swift"), encoding: .utf8), "struct Mine {}\n")
    }

    func testAFileMadeEarlierStaysWhenTheServerCantBeReached() throws {
        try config()
        try write("// Generated by SkipUpdate. Do not edit: run the SkipUpdate CLI again to update.\n", to: project.appendingPathComponent("Shop/SU.swift"))
        server.stop()
        let report = runPlugin()
        XCTAssertEqual(report.problems, [])
        XCTAssertEqual(report.notes, [])
        XCTAssertEqual(report.warnings.count, 1)
        XCTAssertTrue(report.warnings[0].hasPrefix("SkipUpdate: Couldn't reach http://127.0.0.1:\(server.port) ("), report.warnings[0])
        XCTAssertTrue(report.warnings[0].hasSuffix("), so Shop/SU.swift stays as it is."), report.warnings[0])
    }

    func testFindsSkipupdateJSONUpToThreeFoldersDown() throws {
        for folder in ["A", "A/B/C", "A/B/C/D", "node_modules/x", ".hidden", "build", "Pods", "DerivedData", "Shop.xcodeproj", "App.xcworkspace"] {
            try write("{}", to: project.appendingPathComponent("\(folder)/skipupdate.json"))
        }
        XCTAssertEqual(configFiles(in: project).map { shownPath($0, in: project) }, ["A/skipupdate.json", "A/B/C/skipupdate.json"])
    }

    /// Like xcodeVersions and pbxSetting in build.mjs, which the SkipUpdate MCP server uses.
    func testProjectSettingsAreReadLikeBuildMjs() {
        let text: JSString = "// !$*UTF8*$!\r\n\t\tMARKETING_VERSION = \"1.2\";\rCURRENT_PROJECT_VERSION = 7 ;\n"
        XCTAssertEqual(setting("MARKETING_VERSION", in: text), "1.2")
        XCTAssertEqual(setting("CURRENT_PROJECT_VERSION", in: text), "7")
        XCTAssertNil(setting("MARKETING_VERSION", in: "\u{00A0}MARKETING_VERSION = 1;"), "only spaces and tabs are trimmed")
        XCTAssertNil(setting("MARKETING_VERSION", in: "MARKETING_VERSION = 1"), "no ;")
        XCTAssertEqual(byName(["b", "B", "é", "a", "_"]), ["B", "_", "a", "b", "é"], "by UTF-16 code unit")
    }
}
