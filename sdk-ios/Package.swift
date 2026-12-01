// swift-tools-version:5.9
import PackageDescription

let package = Package(
    name: "SkipUpdate",
    // macOS is listed so `swift test` runs on a Mac; the UIKit and SwiftUI parts are iOS-first.
    platforms: [.iOS(.v15), .macOS(.v12)],
    products: [
        .library(name: "SkipUpdate", targets: ["SkipUpdate"]),
        // In Xcode, right-click your project and pick SkipUpdatePlugin: it writes SU.swift next to skipupdate.json.
        .plugin(name: "SkipUpdatePlugin", targets: ["SkipUpdatePlugin"]),
    ],
    targets: [
        .target(name: "SkipUpdate"),
        .plugin(
            name: "SkipUpdatePlugin",
            capability: .command(
                intent: .custom(verb: "skipupdate", description: "Writes SU.swift next to each skipupdate.json, with the values published in SkipUpdate."),
                permissions: [
                    // Self-hosted servers can be on any host and port.
                    .allowNetworkConnections(scope: .all(), reason: "SkipUpdate downloads the values you published from the server in your keys."),
                    .writeToPackageDirectory(reason: "SkipUpdate writes SU.swift next to skipupdate.json."),
                ]
            ),
            dependencies: ["SkipUpdatePluginTool"]
        ),
        // What the plugin runs. SkipUpdatePluginCore is a Swift copy of cli/build.mjs: in a target, so `swift test`
        // tests it (plugins can't be tested).
        .executableTarget(name: "SkipUpdatePluginTool", dependencies: ["SkipUpdatePluginCore"]),
        .target(name: "SkipUpdatePluginCore"),
        // The tests also compile Generated/SU.swift, an unchanged copy of the CLI output in spec/generated.
        .testTarget(name: "SkipUpdateTests", dependencies: ["SkipUpdate"], resources: [.copy("Fixtures")]),
        // Generated/SU.swift here is the plugin's file, spec/generated/build/SU.swift: it compiles and starts SkipUpdate.
        .testTarget(name: "SkipUpdateBuildFileTests", dependencies: ["SkipUpdate"]),
        .testTarget(name: "SkipUpdatePluginTests", dependencies: ["SkipUpdatePluginCore"], exclude: ["reference.mjs"]),
    ]
)
