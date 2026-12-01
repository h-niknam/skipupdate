import XCTest
@testable import SkipUpdate
#if canImport(UIKit)
import UIKit
#elseif canImport(AppKit)
import AppKit
#endif

final class ValueTests: SUTestCase {
    // MARK: Colors

    func testHexParsing() throws {
        let opaque = try XCTUnwrap(RGBA(hex: "#0A66FF"))
        XCTAssertEqual(opaque, RGBA(red: 10 / 255, green: 102 / 255, blue: 1, alpha: 1))
        let half = try XCTUnwrap(RGBA(hex: "#0A66FF80"))
        XCTAssertEqual(half.alpha, 128 / 255, accuracy: 0.0001, "alpha last, like CSS")
        XCTAssertEqual(half.red, 10 / 255, accuracy: 0.0001)
        XCTAssertEqual(RGBA(hex: "#0a66ff"), opaque, "lower case")
        XCTAssertEqual(RGBA(hex: "0A66FF"), opaque, "no #")
        for bad in ["", "#", "#0A66F", "#0A66FF8", "#0A66FF800", "#GGGGGG", "#+A66FF", "#-A66FF", "red", "#0A 6FF"] {
            XCTAssertNil(RGBA(hex: bad), bad)
        }
    }

    func testColorValue() throws {
        let both = try XCTUnwrap(SUColorValue(.object(["light": .string("#0a66ff"), "dark": .string("#4C8DFF")])))
        XCTAssertEqual(both.light, "#0A66FF")
        XCTAssertEqual(both.dark, "#4C8DFF")
        let lightOnly = try XCTUnwrap(SUColorValue(.object(["light": .string("#E4572E")])))
        XCTAssertEqual(lightOnly.dark, "#E4572E", "missing dark: use light")
        let brokenDark = try XCTUnwrap(SUColorValue(.object(["light": .string("#E4572E"), "dark": .string("#XYZ")])))
        XCTAssertEqual(brokenDark.dark, "#E4572E")
        XCTAssertNil(SUColorValue(.object(["dark": .string("#E4572E")])))
        XCTAssertNil(SUColorValue(.string("#E4572E")))
        XCTAssertEqual(SUColorValue.transparent.light, "#00000000")
    }

    #if canImport(UIKit)
    func testUIColorFollowsTheAppearance() throws {
        let value = try XCTUnwrap(SUColorValue(.object(["light": .string("#0A66FF"), "dark": .string("#4C8DFF80")])))
        func components(_ style: UIUserInterfaceStyle) -> [CGFloat] {
            var r: CGFloat = 0, g: CGFloat = 0, b: CGFloat = 0, a: CGFloat = 0
            value.uiColor.resolvedColor(with: UITraitCollection(userInterfaceStyle: style)).getRed(&r, green: &g, blue: &b, alpha: &a)
            return [r, g, b, a].map { ($0 * 255).rounded() }
        }
        XCTAssertEqual(components(.light), [10, 102, 255, 255])
        XCTAssertEqual(components(.dark), [76, 141, 255, 128])
        let lightOnly = try XCTUnwrap(SUColorValue(.object(["light": .string("#E4572E")])))
        var r: CGFloat = 0, g: CGFloat = 0, b: CGFloat = 0, a: CGFloat = 0
        lightOnly.uiColor.resolvedColor(with: UITraitCollection(userInterfaceStyle: .dark)).getRed(&r, green: &g, blue: &b, alpha: &a)
        XCTAssertEqual([r, g, b].map { ($0 * 255).rounded() }, [228, 87, 46], "dark mode without a dark color: light")
        _ = value.color // the SwiftUI color exists
    }
    #elseif canImport(AppKit)
    func testNSColorFollowsTheAppearance() throws {
        let value = try XCTUnwrap(SUColorValue(.object(["light": .string("#0A66FF"), "dark": .string("#4C8DFF")])))
        func red(_ name: NSAppearance.Name) -> CGFloat {
            var red: CGFloat = 0
            NSAppearance(named: name)!.performAsCurrentDrawingAppearance {
                red = value.nsColor.usingColorSpace(.sRGB)!.redComponent
            }
            return (red * 255).rounded()
        }
        XCTAssertEqual(red(.aqua), 10)
        XCTAssertEqual(red(.darkAqua), 76)
        _ = value.color
    }
    #endif

    // MARK: Sizes and scales

    func testSizes() {
        XCTAssertEqual(SUSizeValue(.number(16)), .points(16))
        XCTAssertEqual(SUSizeValue(.number(12.5))?.points, 12.5)
        XCTAssertEqual(SUSizeValue(.number(16))?.maxLength, 16)
        XCTAssertEqual(SUSizeValue(.string("fill")), .fill)
        XCTAssertEqual(SUSizeValue.fill.maxLength, .infinity)
        XCTAssertNil(SUSizeValue.fill.points)
        XCTAssertEqual(SUSizeValue(.string("wrap")), .wrap)
        XCTAssertNil(SUSizeValue.wrap.maxLength)
        XCTAssertNil(SUSizeValue.wrap.points)
        XCTAssertNil(SUSizeValue(.string("16")))
        XCTAssertNil(SUSizeValue(.bool(true)))
    }

    func testScales() {
        XCTAssertEqual(SUScaleValue.allCases.map(\.rawValue), ["fit", "fill", "stretch", "center"])
        #if canImport(UIKit)
        XCTAssertEqual(SUScaleValue.fit.contentMode, .scaleAspectFit)
        XCTAssertEqual(SUScaleValue.fill.contentMode, .scaleAspectFill)
        XCTAssertEqual(SUScaleValue.stretch.contentMode, .scaleToFill)
        XCTAssertEqual(SUScaleValue.center.contentMode, .center)
        #endif
    }

    // MARK: Images

    func testImageURLs() throws {
        let base = try XCTUnwrap(ClientKey(testKey)).base
        let both = try XCTUnwrap(SUImageValue(.object(["light": .string(Fixture.lightBanner), "dark": .string(Fixture.darkBanner)]), base: base))
        XCTAssertEqual(both.lightURL?.absoluteString, "http://localhost:8791/v1/assets/\(Fixture.lightBanner)")
        XCTAssertEqual(both.darkURL?.absoluteString, "http://localhost:8791/v1/assets/\(Fixture.darkBanner)")

        let https = try XCTUnwrap(ClientKey("https://su_live_abc123@api.example.com")).base
        let lightOnly = try XCTUnwrap(SUImageValue(.object(["light": .string(Fixture.saleBanner)]), base: https))
        XCTAssertEqual(lightOnly.lightURL?.absoluteString, "https://api.example.com/v1/assets/\(Fixture.saleBanner)")
        XCTAssertEqual(lightOnly.darkURL, lightOnly.lightURL, "no dark image: light")
        XCTAssertNil(lightOnly.darkID)

        let noKey = try XCTUnwrap(SUImageValue(.object(["light": .string(Fixture.saleBanner)]), base: nil))
        XCTAssertNil(noKey.lightURL, "no server without a key; bundled images still load by id")
        XCTAssertNil(SUImageValue.none.lightURL)
        XCTAssertNil(SUImageValue.none.darkURL)

        #if canImport(UIKit)
        XCTAssertEqual(both.url(for: UITraitCollection(userInterfaceStyle: .dark)), both.darkURL)
        XCTAssertEqual(both.url(for: UITraitCollection(userInterfaceStyle: .light)), both.lightURL)
        #endif
    }

    func testAssetIDsCannotLeaveTheCacheFolder() {
        XCTAssertTrue(AssetStore.isValidID(Fixture.lightBanner))
        for bad in ["", "../secret.png", "a/../../b.png", ".hidden", "a/b.png", "ok..png"] {
            XCTAssertFalse(AssetStore.isValidID(bad), bad)
        }
        XCTAssertNil(SUImageValue(.object(["light": .string("../x.png")]), base: nil))
        let darkDropped = SUImageValue(.object(["light": .string(Fixture.lightBanner), "dark": .string("/etc/x")]), base: nil)
        XCTAssertNil(darkDropped?.darkID)
    }

    func testAssetStoreLoadsBundledThenDiskThenServer() async throws {
        let store = AssetStore()
        store.bundled = Fixture.assets
        store.directory = folder.appendingPathComponent("assets", isDirectory: true)
        store.session = StubProtocol.session()
        let png = try Data(contentsOf: Fixture.assets.appendingPathComponent(Fixture.saleBanner))
        let notBundled = String(repeating: "a", count: 64) + ".png"
        let remote = URL(string: "http://localhost:8791/v1/assets/\(notBundled)")!

        // Bundled: no request.
        let bundled = await store.data(id: Fixture.lightBanner, remote: nil)
        XCTAssertNotNil(bundled)
        XCTAssertTrue(StubProtocol.requests.isEmpty)

        // An error page is not kept.
        StubProtocol.reset { _ in .init(status: 200, body: Data("<html>oops</html>".utf8)) }
        let html = await store.data(id: notBundled, remote: remote)
        XCTAssertNil(html)
        XCTAssertFalse(FileManager.default.fileExists(atPath: store.directory.appendingPathComponent(notBundled).path))

        // Downloaded once (concurrent loads share it), then served from disk.
        StubProtocol.reset { _ in .init(status: 200, headers: ["Content-Type": "image/png"], body: png, delay: 0.1) }
        async let first = store.data(id: notBundled, remote: remote)
        async let second = store.data(id: notBundled, remote: remote)
        let (a, b) = await (first, second)
        XCTAssertEqual(a, png)
        XCTAssertEqual(b, png)
        XCTAssertEqual(StubProtocol.requests.count, 1)
        XCTAssertEqual(StubProtocol.requests.first?.url, remote)
        StubProtocol.reset()
        let fromDisk = await store.data(id: notBundled, remote: remote)
        XCTAssertEqual(fromDisk, png)
        XCTAssertTrue(StubProtocol.requests.isEmpty)

        // Offline and not cached: nothing, no crash.
        let missing = await store.data(id: String(repeating: "b", count: 64) + ".png", remote: remote)
        XCTAssertNil(missing)
    }

    #if canImport(UIKit)
    func testLoadedImageHoldsBothVariants() async throws {
        AssetStore.shared.bundled = Fixture.assets
        AssetStore.shared.directory = folder.appendingPathComponent("assets", isDirectory: true)
        AssetStore.shared.session = StubProtocol.session()
        let value = try XCTUnwrap(SUImageValue(.object(["light": .string(Fixture.lightBanner), "dark": .string(Fixture.darkBanner)]), base: nil))

        let loadedLight = await value.loadImage(scale: 2, dark: false)
        let image = try XCTUnwrap(loadedLight)
        XCTAssertEqual(image.size, CGSize(width: 450, height: 150))
        XCTAssertGreaterThan(cornerBrightness(image), 0.9, "the light banner is white")
        // What a UIImageView does when the appearance changes:
        let dark = try XCTUnwrap(image.imageAsset?.image(with: SUImageValue.traits(dark: true, scale: 2)))
        XCTAssertLessThan(cornerBrightness(dark), 0.2, "the dark variant is dark")
        XCTAssertEqual(dark.size, CGSize(width: 450, height: 150))
        let backToLight = try XCTUnwrap(dark.imageAsset?.image(with: SUImageValue.traits(dark: false, scale: 2)))
        XCTAssertGreaterThan(cornerBrightness(backToLight), 0.9)

        let loadedDark = await value.loadImage(scale: 3, dark: true)
        let startedDark = try XCTUnwrap(loadedDark)
        XCTAssertLessThan(cornerBrightness(startedDark), 0.2)
        XCTAssertEqual(startedDark.size, CGSize(width: 300, height: 100))

        let none = await SUImageValue.none.load()
        XCTAssertNil(none)
        let loaded = await value.load()
        XCTAssertNotNil(loaded)
    }

    @MainActor
    func testLoadIntoImageView() async throws {
        AssetStore.shared.bundled = Fixture.assets
        let view = UIImageView()
        let value = try XCTUnwrap(SUImageValue(.object(["light": .string(Fixture.saleBanner)]), base: nil))
        value.load(into: view)
        SUImageValue.none.load(into: view) // the latest request wins
        try await Task.sleep(nanoseconds: 300_000_000)
        XCTAssertNil(view.image)
        value.load(into: view)
        for _ in 0..<50 where view.image == nil { try await Task.sleep(nanoseconds: 20_000_000) }
        XCTAssertNotNil(view.image)
    }

    private func cornerBrightness(_ image: UIImage) -> CGFloat {
        guard let cgImage = image.cgImage else { return -1 }
        var pixel = [UInt8](repeating: 0, count: 4)
        let context = CGContext(data: &pixel, width: 1, height: 1, bitsPerComponent: 8, bytesPerRow: 4,
                                space: CGColorSpaceCreateDeviceRGB(), bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue)
        context?.draw(cgImage, in: CGRect(x: 0, y: 0, width: cgImage.width, height: cgImage.height))
        return CGFloat(pixel[0]) / 255
    }
    #endif
}
