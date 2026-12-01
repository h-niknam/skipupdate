import Foundation
import ImageIO
#if canImport(UIKit)
import UIKit
#endif
#if canImport(SwiftUI)
import SwiftUI
#endif

/// An image with a light and an optional dark variant, by asset id (SPEC.md section 1).
/// Loaded from the app bundle (`su-assets/<id>`), the disk cache, or `{base}/v1/assets/<id>`.
public struct SUImageValue: Equatable, Sendable {
    public let lightID: String?
    /// Nil when there is no dark variant: the light image is used in dark mode too.
    public let darkID: String?
    /// The server from the client key; nil without a valid key (bundled images still load).
    let base: URL?

    /// The fallback for a missing image: loads nothing.
    public static let none = SUImageValue(lightID: nil, darkID: nil, base: nil)

    init(lightID: String?, darkID: String?, base: URL?) {
        self.lightID = lightID
        self.darkID = darkID
        self.base = base
    }

    /// Reads `{ "light": "<asset id>", "dark": "<asset id>" }`. Nil without a valid light id.
    init?(_ value: JSONValue, base: URL?) {
        guard let light = value.object?["light"]?.string, AssetStore.isValidID(light) else { return nil }
        let dark = value.object?["dark"]?.string
        self.init(lightID: light, darkID: dark.flatMap { AssetStore.isValidID($0) ? $0 : nil }, base: base)
    }

    /// `{base}/v1/assets/<light id>`.
    public var lightURL: URL? { url(of: lightID) }
    /// The URL to use in dark mode: the dark image, or the light one when there is no dark image.
    public var darkURL: URL? { url(of: darkID ?? lightID) }

    func id(dark: Bool) -> String? { dark ? darkID ?? lightID : lightID }

    func url(of id: String?) -> URL? {
        guard let id, let base else { return nil }
        return base.appendingPathComponent("v1/assets").appendingPathComponent(id)
    }
}

/// Asset files from the app bundle, the disk cache or the server. Assets never change, so downloaded
/// files are kept forever, and loads of the same id at the same time share one download.
final class AssetStore: @unchecked Sendable {
    static let shared = AssetStore()

    // Replaced in tests.
    var bundled: URL? = Bundle.main.resourceURL?.appendingPathComponent("su-assets", isDirectory: true)
    var directory: URL = (FileManager.default.urls(for: .cachesDirectory, in: .userDomainMask).first
        ?? FileManager.default.temporaryDirectory).appendingPathComponent("SkipUpdate/assets", isDirectory: true)
    var session: URLSession = SU.makeSession()

    private let lock = NSLock()
    private var loading: [String: Task<Data?, Never>] = [:]

    /// Asset ids are `<sha256 hex>.<png|jpg|webp>`; anything that could leave the cache folder is refused.
    static func isValidID(_ id: String) -> Bool {
        !id.isEmpty && !id.hasPrefix(".") && !id.contains("..")
            && id.allSatisfy { $0.isASCII && ($0.isLetter || $0.isNumber || $0 == "." || $0 == "_" || $0 == "-") }
    }

    func data(id: String, remote: URL?) async -> Data? {
        guard Self.isValidID(id) else { return nil }
        let task: Task<Data?, Never> = lock.locked {
            if let running = loading[id] { return running }
            let task = Task { await self.fetch(id: id, remote: remote) }
            loading[id] = task
            return task
        }
        let data = await task.value
        lock.locked { if loading[id] == task { loading[id] = nil } }
        return data
    }

    private func fetch(id: String, remote: URL?) async -> Data? {
        if let file = bundled?.appendingPathComponent(id), let data = try? Data(contentsOf: file) { return data }
        let file = directory.appendingPathComponent(id)
        if let data = try? Data(contentsOf: file) { return data }
        guard let remote, let (data, response) = try? await session.data(from: remote),
              (response as? HTTPURLResponse)?.statusCode == 200, Self.isImage(data) else { return nil }
        try? FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)
        try? data.write(to: file, options: .atomic)
        return data
    }

    /// Only real images go to the disk cache, so an error page is never kept forever.
    static func isImage(_ data: Data) -> Bool {
        guard let source = CGImageSourceCreateWithData(data as CFData, nil) else { return false }
        return CGImageSourceGetCount(source) > 0
    }
}

#if canImport(UIKit)
/// Decoded images in memory, by asset id and scale.
private final class ImageMemory: @unchecked Sendable {
    static let shared = ImageMemory()
    let cache = NSCache<NSString, UIImage>()
}

extension SUImageValue {
    /// The URL for a trait collection: dark or light.
    public func url(for traits: UITraitCollection) -> URL? {
        url(of: id(dark: traits.userInterfaceStyle == .dark))
    }

    /// Loads the image for the current appearance. When there is a dark variant, the returned image holds
    /// both, so a `UIImageView` showing it follows light/dark changes by itself.
    public func load() async -> UIImage? {
        let (scale, dark) = await MainActor.run { () -> (CGFloat, Bool) in
            let traits = UITraitCollection.current
            return (traits.displayScale > 0 ? traits.displayScale : 1, traits.userInterfaceStyle == .dark)
        }
        return await loadImage(scale: scale, dark: dark)
    }

    /// Loads the image into the view (see `load()`). If the view is given another image to load before this
    /// one arrives (a reused cell), only the latest one is shown.
    @MainActor
    public func load(into imageView: UIImageView) {
        let traits = imageView.traitCollection
        let scale = traits.displayScale > 0 ? traits.displayScale : max(UITraitCollection.current.displayScale, 1)
        let request = NSUUID()
        ImageViewRequests.latest.setObject(request, forKey: imageView)
        Task { @MainActor in
            let image = await loadImage(scale: scale, dark: traits.userInterfaceStyle == .dark)
            guard ImageViewRequests.latest.object(forKey: imageView) === request else { return }
            imageView.image = image
        }
    }

    /// The light image, plus the dark one in a `UIImageAsset` when there is one.
    func loadImage(scale: CGFloat, dark: Bool) async -> UIImage? {
        guard let lightID else { return nil }
        guard let darkID, darkID != lightID else { return await Self.image(id: lightID, remote: lightURL, scale: scale) }
        async let lightImage = Self.image(id: lightID, remote: lightURL, scale: scale)
        async let darkImage = Self.image(id: darkID, remote: url(of: darkID), scale: scale)
        guard let light = await lightImage else { return await darkImage }
        guard let darkImage = await darkImage else { return light }
        // Copies: registering an image links it to the asset, and the cached ones are shared. The scale is part
        // of the traits, or the asset hands out the images at scale 1.
        let asset = UIImageAsset()
        asset.register(light.copy(), with: Self.traits(dark: false, scale: scale))
        asset.register(darkImage.copy(), with: Self.traits(dark: true, scale: scale))
        return asset.image(with: Self.traits(dark: dark, scale: scale))
    }

    static func traits(dark: Bool, scale: CGFloat) -> UITraitCollection {
        UITraitCollection(traitsFrom: [UITraitCollection(userInterfaceStyle: dark ? .dark : .light), UITraitCollection(displayScale: scale)])
    }

    /// One decoded image, from memory or from the asset store.
    static func image(id: String, remote: URL?, scale: CGFloat) async -> UIImage? {
        let key = "\(id)@\(scale)" as NSString
        if let image = ImageMemory.shared.cache.object(forKey: key) { return image }
        guard let data = await AssetStore.shared.data(id: id, remote: remote),
              let image = UIImage(data: data, scale: scale) else { return nil }
        ImageMemory.shared.cache.setObject(image, forKey: key)
        return image
    }

    static func cachedImage(id: String, scale: CGFloat) -> UIImage? {
        ImageMemory.shared.cache.object(forKey: "\(id)@\(scale)" as NSString)
    }
}

@MainActor
private enum ImageViewRequests {
    /// The latest load request per image view (weak keys, so views are not kept alive).
    static let latest = NSMapTable<UIImageView, NSUUID>.weakToStrongObjects()
}

private extension UIImage {
    func copy() -> UIImage {
        guard let cgImage else { return self }
        return UIImage(cgImage: cgImage, scale: scale, orientation: imageOrientation)
    }
}
#endif

#if canImport(UIKit) && canImport(SwiftUI)
/// Shows an `SUImageValue` the way a `UIImageView` does: give it a frame, and the image is drawn inside it
/// with the scale mode and clipped. Follows light/dark mode and reloads when the value changes.
public struct SUImageView: View {
    private let value: SUImageValue
    private let scale: SUScaleValue
    @Environment(\.colorScheme) private var colorScheme
    @Environment(\.displayScale) private var displayScale
    @State private var loaded: UIImage?

    public init(_ value: SUImageValue, scale: SUScaleValue = .fit) {
        self.value = value
        self.scale = scale
    }

    public var body: some View {
        let id = value.id(dark: colorScheme == .dark)
        // A cached image shows on the first frame; otherwise the previous one stays until the new one is loaded.
        let image = id.flatMap { SUImageValue.cachedImage(id: $0, scale: displayScale) } ?? loaded
        Color.clear
            .overlay(content(id == nil ? nil : image))
            .clipped()
            .task(id: "\(id ?? "")@\(displayScale)") {
                guard let id else { loaded = nil; return }
                if let image = await SUImageValue.image(id: id, remote: value.url(of: id), scale: displayScale) {
                    loaded = image
                }
            }
    }

    @ViewBuilder
    private func content(_ image: UIImage?) -> some View {
        if let image {
            switch scale {
            case .fit: Image(uiImage: image).resizable().aspectRatio(contentMode: .fit)
            case .fill: Image(uiImage: image).resizable().aspectRatio(contentMode: .fill)
            case .stretch: Image(uiImage: image).resizable()
            case .center: Image(uiImage: image)
            }
        }
    }
}
#endif
