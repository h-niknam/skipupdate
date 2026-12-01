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
    ],
    targets: [
        .target(name: "SkipUpdate", path: "sdk-ios/Sources/SkipUpdate"),
        .testTarget(
            name: "SkipUpdateTests",
            dependencies: ["SkipUpdate"],
            path: "sdk-ios/Tests/SkipUpdateTests",
            resources: [.copy("Fixtures")]
        ),
    ]
)
