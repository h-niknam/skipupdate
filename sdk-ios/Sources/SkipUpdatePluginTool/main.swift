// SkipUpdatePluginTool <folder> <cache folder>: what the SkipUpdate plugin runs (Plugins/SkipUpdatePlugin). It writes
// SU.swift next to every skipupdate.json in <folder>. A program and not the plugin itself, so `swift test` can test
// what it does (Tests/SkipUpdatePluginTests). Each line it prints is a note, or "warning: " or "error: " and a message.
import Foundation
import SkipUpdatePluginCore

let arguments = Array(CommandLine.arguments.dropFirst())
guard arguments.count == 2 else {
    print("error: SkipUpdate: usage: SkipUpdatePluginTool <folder> <cache folder>")
    exit(2)
}
let report = PluginRun.run(in: URL(fileURLWithPath: arguments[0], isDirectory: true),
                           cacheDirectory: URL(fileURLWithPath: arguments[1], isDirectory: true))
// One line each: the plugin reads them line by line.
let line = { (text: String) in text.split(whereSeparator: \.isNewline).joined(separator: " ") }
for note in report.notes { print(line(note)) }
for warning in report.warnings { print("warning: \(line(warning))") }
for problem in report.problems { print("error: \(line(problem))") }
exit(report.problems.isEmpty ? 0 : 1)
