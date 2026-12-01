// The Xcode plugin's work (SkipUpdatePluginTool does it): find each skipupdate.json, get its values and write SU.swift
// next to it, the way the Vite plugin makes su.ts (makeWebFile in cli/build.mjs).
import Foundation

let configFile = "skipupdate.json"
let keysWhere = #"Copy them from the SkipUpdate panel (Settings → Keys for your apps) into skipupdate.json: {"testKey": "https://su_test_…", "liveKey": "https://su_live_…"}"#

/// What a run did. Every line starts with "SkipUpdate: ".
public struct PluginReport: Equatable {
    /// What was written or is up to date.
    public var notes: [String] = []
    public var warnings: [String] = []
    /// What the user has to fix: the run failed.
    public var problems: [String] = []
}

public enum PluginRun {
    /// Writes SU.swift for every skipupdate.json in `folder` (the Xcode project's folder or the package's), up to 3
    /// folders down. Downloads are saved in `cacheDirectory` for builds without internet.
    public static func run(in folder: URL, cacheDirectory: URL, client: String = "xcode", timeout: TimeInterval = 20) -> PluginReport {
        let folder = plain(folder)
        var report = PluginReport()
        var withoutKey: [String] = []
        var made = 0
        for file in configFiles(in: folder) {
            let shown = shownPath(file, in: folder)
            guard let data = try? Data(contentsOf: file), let config = jsonParse(decodeUTF8(data, dropBOM: true)) else {
                report.problems.append("SkipUpdate: \(shown) isn't valid JSON. It needs your keys from the SkipUpdate panel (Settings → Keys for your apps), like this: {\"testKey\": \"https://su_test_…\", \"liveKey\": \"https://su_live_…\"}")
                continue
            }
            // The file can also be the SkipUpdate MCP server's: only those with keys are for this plugin.
            guard config.object?.has("testKey") == true else {
                withoutKey.append(shown)
                continue
            }
            made += 1
            var warnings: [String] = []
            do {
                if let note = try makeFile(config, at: file, in: folder, cacheDirectory: cacheDirectory, client: client, timeout: timeout, warnings: &warnings) {
                    report.notes.append("SkipUpdate: \(note)")
                }
            } catch let problem as BuildProblem {
                report.problems.append("SkipUpdate: \(problem.message)")
            } catch {
                report.problems.append("SkipUpdate: \(error.localizedDescription)")
            }
            report.warnings += warnings.map { "SkipUpdate: \($0)" }
        }
        if made == 0 && report.problems.isEmpty {
            if withoutKey.isEmpty {
                report.problems.append("SkipUpdate: There's no \(configFile) yet. Make one in your app's folder (the one with ContentView.swift), with your keys from the SkipUpdate panel (Settings → Keys for your apps): {\"testKey\": \"https://su_test_…\", \"liveKey\": \"https://su_live_…\"}. Then run the plugin again.")
            } else {
                let one = withoutKey.count == 1
                report.problems.append("SkipUpdate: \(withoutKey.joined(separator: ", ")) \(one ? "has" : "have") no testKey. \(keysWhere)")
            }
        }
        return report
    }

    /// Makes one SU.swift: what to print, or nil when the file made earlier stays (`warnings` says why).
    static func makeFile(_ config: JSValue, at file: URL, in folder: URL, cacheDirectory: URL, client: String,
                         timeout: TimeInterval, warnings: inout [String]) throws -> String? {
        let dir = file.deletingLastPathComponent()
        let keys = try checkKeys(testKey: config["testKey"], liveKey: config["liveKey"], where: keysWhere, warnings: &warnings)
        let path = config["swift"]?.string?.trimmed().string ?? ""
        let target = plain(URL(fileURLWithPath: path.isEmpty ? "SU.swift" : path, relativeTo: URL(fileURLWithPath: dir.path, isDirectory: true)))
        let shown = shownPath(target, in: folder)
        if FileManager.default.fileExists(atPath: target.path), !madeBySkipUpdate(target) {
            throw BuildProblem("\(shown) is your own file, so SkipUpdate doesn't write over it. Delete it, or pick another file: {\"swift\": \"SkipUpdate.swift\", …} in \(configFile).")
        }
        let project = projectVersions(from: dir, upTo: folder)
        let version = given(config["version"]) ?? project.version.map { .string(JSString($0)) }
        let build = given(config["build"]) ?? project.build.map { .string(JSString($0)) }
        let values: BuildValues
        do {
            values = try loadBuild(test: keys.test, live: keys.live, version: version, build: build, cacheDirectory: cacheDirectory,
                                   newKeysFolder: dir, client: client, timeout: timeout)
        } catch let problem as BuildProblem where problem.noCopy && FileManager.default.fileExists(atPath: target.path) {
            warnings.append("\(capitalized(problem.reason)), so \(shown) stays as it is.")
            return nil
        }
        warnings += values.warnings + values.releaseWarnings
        let autoStart: Bool
        if case .bool(false) = config["autoStart"] ?? .null { autoStart = false } else { autoStart = true }
        let text = try swiftFile(values, testKey: keys.test.text, liveKey: keys.live?.text, autoStart: autoStart)
        let written = try writeIfChanged(target, Data(text.string.utf8))
        return "\(written ? "wrote \(shown)" : "\(shown) is up to date") (\(summary(of: values)))"
    }
}

/// "19 keys from Shop, Test release 1".
private func summary(of values: BuildValues) -> String {
    let count = values.code["keys"]?.object?.count ?? 0
    var text = count == 0 ? "no keys" : count == 1 ? "1 key" : "\(count) keys"
    let app = oneLine(values.code["app"])
    if !app.isEmpty { text += " from \(app)" }
    if case .number(let release) = values.code["release"] ?? .null { text += ", Test release \(jsNumber(release))" }
    return text
}

/// A setting that's there (null counts as not there).
private func given(_ value: JSValue?) -> JSValue? {
    guard let value, !value.isNull else { return nil }
    return value
}

/// Only files SkipUpdate made are written over.
private func madeBySkipUpdate(_ file: URL) -> Bool {
    guard let data = try? Data(contentsOf: file) else { return false }
    return decodeUTF8(data).string.hasPrefix(generatedMark)
}

/// Writes `data` only when it changed, so Xcode doesn't build again for nothing. True if written.
func writeIfChanged(_ file: URL, _ data: Data) throws -> Bool {
    if let old = try? Data(contentsOf: file), old == data { return false }
    try FileManager.default.createDirectory(at: file.deletingLastPathComponent(), withIntermediateDirectories: true)
    try data.write(to: file, options: .atomic)
    return true
}

/// `file` from `folder`: "Shop/SU.swift".
func shownPath(_ file: URL, in folder: URL) -> String {
    let path = plain(file).path
    let base = plain(folder).path
    return path.hasPrefix(base + "/") ? String(path.dropFirst(base.count + 1)) : path
}

/// Without "." and "..", and without looking at the disk: `standardizedFileURL` drops "/private" from /private/var/…
/// only when the file is already there, so a path to a new file wouldn't start like its folder's.
func plain(_ url: URL) -> URL {
    url.absoluteURL.standardized
}

/// Folders where an app's code never is: they're skipped (with hidden folders and the insides of Xcode's).
private let skippedFolders: Set<String> = ["build", ".build", "DerivedData", "Pods", "Carthage", "node_modules"]

/// Every skipupdate.json in `folder` and up to 3 folders down: a folder's before its subfolders', by name.
func configFiles(in folder: URL) -> [URL] {
    var found: [URL] = []
    func visit(_ dir: URL, depth: Int) {
        let file = dir.appendingPathComponent(configFile)
        var isFolder: ObjCBool = false
        if FileManager.default.fileExists(atPath: file.path, isDirectory: &isFolder), !isFolder.boolValue { found.append(file) }
        guard depth < 3 else { return }
        // By name, so every path starts with `folder` (contentsOfDirectory(at:) can answer /private/var/… for /var/…).
        guard let names = try? FileManager.default.contentsOfDirectory(atPath: dir.path) else { return }
        for name in byName(names) {
            guard !name.hasPrefix("."), !skippedFolders.contains(name), !name.hasSuffix(".xcodeproj"), !name.hasSuffix(".xcworkspace") else { continue }
            let entry = dir.appendingPathComponent(name, isDirectory: true)
            guard let values = try? entry.resourceValues(forKeys: [.isDirectoryKey, .isSymbolicLinkKey]),
                  values.isDirectory == true, values.isSymbolicLink != true else { continue }
            visit(entry, depth: depth + 1)
        }
    }
    visit(folder, depth: 0)
    return found
}

/// The first MARKETING_VERSION and CURRENT_PROJECT_VERSION in the nearest Xcode project at or above `dir` (but not
/// above `top`): the version and build the server's version rules see.
func projectVersions(from dir: URL, upTo top: URL) -> (version: String?, build: String?) {
    let top = plain(top).path
    var folder = plain(dir)
    while true {
        let entries = (try? FileManager.default.contentsOfDirectory(atPath: folder.path)) ?? []
        for name in byName(entries) where name.hasSuffix(".xcodeproj") {
            let file = folder.appendingPathComponent(name).appendingPathComponent("project.pbxproj")
            if let data = try? Data(contentsOf: file) {
                let text = decodeUTF8(data)
                return (setting("MARKETING_VERSION", in: text), setting("CURRENT_PROJECT_VERSION", in: text))
            }
        }
        if folder.path == top || folder.path == "/" || !folder.path.hasPrefix(top) { return (nil, nil) }
        folder = plain(folder.deletingLastPathComponent())
    }
}

/// `NAME = value;` in a project.pbxproj, without quotes. Like pbxSetting in build.mjs: lines end at \r\n, \r or \n,
/// and only spaces and tabs are trimmed.
func setting(_ name: String, in text: JSString) -> String? {
    let prefix = Array("\(name) = ".utf16)
    for line in lines(text.units) {
        let line = trimmedSpacesAndTabs(line)
        guard line.starts(with: prefix), line.last == 0x3B else { continue }
        var value = trimmedSpacesAndTabs(line[(line.startIndex + prefix.count)..<(line.endIndex - 1)])
        if value.count >= 2, value.first == 0x22, value.last == 0x22 { value = value.dropFirst().dropLast() }
        return JSString(units: Array(value)).string
    }
    return nil
}

private func lines(_ units: [UInt16]) -> [ArraySlice<UInt16>] {
    var found: [ArraySlice<UInt16>] = []
    var start = 0, i = 0
    while i < units.count {
        if units[i] == 0x0A || units[i] == 0x0D {
            found.append(units[start..<i])
            i += units[i] == 0x0D && i + 1 < units.count && units[i + 1] == 0x0A ? 2 : 1
            start = i
        } else {
            i += 1
        }
    }
    found.append(units[start..<units.count])
    return found
}

private func trimmedSpacesAndTabs(_ units: ArraySlice<UInt16>) -> ArraySlice<UInt16> {
    var units = units
    while let first = units.first, first == 0x20 || first == 0x09 { units.removeFirst() }
    while let last = units.last, last == 0x20 || last == 0x09 { units.removeLast() }
    return units
}

/// File names in JavaScript's sort order (by UTF-16 code unit), like build.mjs and the MCP server.
func byName(_ names: [String]) -> [String] {
    names.sorted { $0.utf16.lexicographicallyPrecedes($1.utf16) }
}
