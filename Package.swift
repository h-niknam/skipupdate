// swift-tools-version:5.9
// The iOS SDK for Swift Package Manager: in Xcode, File → Add Package Dependencies, paste
// https://github.com/h-niknam/skipupdate and add the SkipUpdate library. SPM reads this file at the repository
// root; the code lives in sdk-ios/, whose own Package.swift is the same package for working on the SDK and for the
// iOS sample (keep the two the same).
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
        .target(name: "SkipUpdate", path: "sdk-ios/Sources/SkipUpdate"),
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
            dependencies: ["SkipUpdatePluginTool"],
            path: "sdk-ios/Plugins/SkipUpdatePlugin"
        ),
        // What the plugin runs. SkipUpdatePluginCore is a Swift copy of cli/build.mjs: in a target, so `swift test`
        // tests it (plugins can't be tested).
        .executableTarget(name: "SkipUpdatePluginTool", dependencies: ["SkipUpdatePluginCore"], path: "sdk-ios/Sources/SkipUpdatePluginTool"),
        .target(name: "SkipUpdatePluginCore", path: "sdk-ios/Sources/SkipUpdatePluginCore"),
        .testTarget(
            name: "SkipUpdateTests",
            dependencies: ["SkipUpdate"],
            path: "sdk-ios/Tests/SkipUpdateTests",
            resources: [.copy("Fixtures")]
        ),
        .testTarget(name: "SkipUpdateBuildFileTests", dependencies: ["SkipUpdate"], path: "sdk-ios/Tests/SkipUpdateBuildFileTests"),
        .testTarget(
            name: "SkipUpdatePluginTests",
            dependencies: ["SkipUpdatePluginCore"],
            path: "sdk-ios/Tests/SkipUpdatePluginTests",
            exclude: ["reference.mjs"]
        ),
    ]
)
