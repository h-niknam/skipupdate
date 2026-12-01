// The SkipUpdate command plugin. In Xcode: right-click your project, pick SkipUpdatePlugin. In a Swift package:
// `swift package --allow-network-connections all --allow-writing-to-package-directory skipupdate`.
// It writes SU.swift next to every skipupdate.json. The work is done by SkipUpdatePluginTool; this only runs it and
// shows what it says, as Xcode notes, warnings and errors.
import Foundation
import PackagePlugin

@main
struct SkipUpdatePlugin: CommandPlugin {
    func performCommand(context: PluginContext, arguments: [String]) async throws {
        try run(context.tool(named: "SkipUpdatePluginTool").path, folder: context.package.directory, cache: context.pluginWorkDirectory)
    }

    private func run(_ tool: Path, folder: Path, cache: Path) throws {
        let process = Process()
        process.executableURL = URL(fileURLWithPath: tool.string)
        process.arguments = [folder.string, cache.string]
        let output = Pipe()
        process.standardOutput = output
        try process.run()
        let data = output.fileHandleForReading.readDataToEndOfFile()
        process.waitUntilExit()
        var failed = false
        for line in String(decoding: data, as: UTF8.self).split(whereSeparator: \.isNewline) {
            if line.hasPrefix("warning: ") {
                Diagnostics.warning(String(line.dropFirst(9)), file: nil, line: nil)
            } else if line.hasPrefix("error: ") {
                Diagnostics.error(String(line.dropFirst(7)), file: nil, line: nil)
                failed = true
            } else {
                print(line)
            }
        }
        if process.terminationStatus != 0 && !failed {
            Diagnostics.error("SkipUpdate: SkipUpdatePluginTool stopped (exit status \(process.terminationStatus)).", file: nil, line: nil)
        }
    }
}

#if canImport(XcodeProjectPlugin)
import XcodeProjectPlugin

extension SkipUpdatePlugin: XcodeCommandPlugin {
    /// From Xcode's project menu: the skipupdate.json files in the project's folder.
    func performCommand(context: XcodePluginContext, arguments: [String]) throws {
        try run(context.tool(named: "SkipUpdatePluginTool").path, folder: context.xcodeProject.directory, cache: context.pluginWorkDirectory)
    }
}
#endif
