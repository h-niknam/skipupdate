// swift-tools-version:5.9
import PackageDescription

let package = Package(
    name: "SkipUpdate",
    // macOS is listed so `swift test` runs on a Mac; the UIKit and SwiftUI parts are iOS-first.
    platforms: [.iOS(.v15), .macOS(.v12)],
    products: [
        .library(name: "SkipUpdate", targets: ["SkipUpdate"]),
    ],
    targets: [
        .target(name: "SkipUpdate"),
        // The tests also compile Generated/SU.swift, an unchanged copy of the CLI output in spec/generated.
        .testTarget(name: "SkipUpdateTests", dependencies: ["SkipUpdate"], resources: [.copy("Fixtures")]),
    ]
)
