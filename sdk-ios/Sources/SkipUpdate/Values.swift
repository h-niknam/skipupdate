import Foundation
import CoreGraphics
#if canImport(UIKit)
import UIKit
#elseif canImport(AppKit)
import AppKit
#endif
#if canImport(SwiftUI)
import SwiftUI
#endif

// MARK: - Color

/// A color with a light and a dark variant (SPEC.md section 1).
public struct SUColorValue: Equatable, Sendable {
    /// `#RRGGBB` or `#RRGGBBAA` (alpha last, like CSS).
    public let light: String
    /// The dark color; the same as `light` when the payload has no dark color.
    public let dark: String

    /// The fallback for a missing color.
    public static let transparent = SUColorValue(light: "#00000000", dark: "#00000000")

    init(light: String, dark: String) {
        self.light = light
        self.dark = dark
    }

    /// Reads `{ "light": "#…", "dark": "#…" }`. Nil without a valid light color; a broken dark color means "use light".
    init?(_ value: JSONValue) {
        guard let light = value.object?["light"]?.string.flatMap(RGBA.normalized) else { return nil }
        self.light = light
        self.dark = value.object?["dark"]?.string.flatMap(RGBA.normalized) ?? light
    }

    #if canImport(UIKit)
    /// A dynamic color: light or dark, following the appearance of wherever it is shown.
    public var uiColor: UIColor {
        let light = RGBA(hex: self.light) ?? .clear, dark = RGBA(hex: self.dark) ?? .clear
        return UIColor { traits in (traits.userInterfaceStyle == .dark ? dark : light).uiColor }
    }
    #elseif canImport(AppKit)
    /// A dynamic color: light or dark, following the appearance of wherever it is shown.
    public var nsColor: NSColor {
        let light = RGBA(hex: self.light) ?? .clear, dark = RGBA(hex: self.dark) ?? .clear
        return NSColor(name: nil) { appearance in
            let isDark = appearance.bestMatch(from: [.aqua, .darkAqua]) == .darkAqua
            return (isDark ? dark : light).nsColor
        }
    }
    #endif

    #if canImport(SwiftUI)
    /// The same dynamic color for SwiftUI.
    public var color: Color {
        #if canImport(UIKit)
        Color(uiColor: uiColor)
        #else
        Color(nsColor: nsColor)
        #endif
    }
    #endif
}

/// Red, green, blue and alpha in 0...1.
struct RGBA: Equatable {
    var red: Double, green: Double, blue: Double, alpha: Double

    static let clear = RGBA(red: 0, green: 0, blue: 0, alpha: 0)

    init(red: Double, green: Double, blue: Double, alpha: Double) {
        self.red = red; self.green = green; self.blue = blue; self.alpha = alpha
    }

    /// Parses `#RRGGBB` or `#RRGGBBAA` (the `#` is optional, any letter case).
    init?(hex: String) {
        var digits = Substring(hex.trimmingCharacters(in: .whitespaces))
        if digits.hasPrefix("#") { digits = digits.dropFirst() }
        guard digits.count == 6 || digits.count == 8, digits.allSatisfy({ $0.isASCII && $0.isHexDigit }),
              var value = UInt64(digits, radix: 16) else { return nil }
        if digits.count == 6 { value = value << 8 | 0xFF }
        red = Double(value >> 24 & 0xFF) / 255
        green = Double(value >> 16 & 0xFF) / 255
        blue = Double(value >> 8 & 0xFF) / 255
        alpha = Double(value & 0xFF) / 255
    }

    /// `"#0a66ff"` → `"#0A66FF"`; nil when it is not a color.
    static func normalized(_ hex: String) -> String? {
        guard RGBA(hex: hex) != nil else { return nil }
        let digits = hex.trimmingCharacters(in: .whitespaces).uppercased()
        return digits.hasPrefix("#") ? digits : "#" + digits
    }

    #if canImport(UIKit)
    var uiColor: UIColor { UIColor(red: red, green: green, blue: blue, alpha: alpha) }
    #elseif canImport(AppKit)
    var nsColor: NSColor { NSColor(srgbRed: red, green: green, blue: blue, alpha: alpha) }
    #endif
}

// MARK: - Size

/// A size in points, or "fill the parent", or "fit the content" (SPEC.md section 1).
public enum SUSizeValue: Equatable, Sendable {
    case points(CGFloat)
    case fill
    case wrap

    /// The number of points; nil for `fill` and `wrap`.
    public var points: CGFloat? {
        if case .points(let points) = self { return points }
        return nil
    }

    /// For SwiftUI `.frame(maxWidth:)`: the points, `.infinity` for `fill`, nil for `wrap`.
    public var maxLength: CGFloat? {
        switch self {
        case .points(let points): return points
        case .fill: return .infinity
        case .wrap: return nil
        }
    }

    /// Reads a number, `"fill"` or `"wrap"`. A negative size can't be used, so it counts as missing (SPEC.md section 8).
    init?(_ value: JSONValue) {
        switch value {
        case .number(let number) where number >= 0 && number.isFinite: self = .points(CGFloat(number))
        case .string("fill"): self = .fill
        case .string("wrap"): self = .wrap
        default: return nil
        }
    }
}

// MARK: - Scale

/// How an image fits its frame (SPEC.md section 1).
public enum SUScaleValue: String, CaseIterable, Sendable {
    case fit, fill, stretch, center

    #if canImport(UIKit)
    /// The matching `UIImageView` content mode.
    public var contentMode: UIView.ContentMode {
        switch self {
        case .fit: return .scaleAspectFit
        case .fill: return .scaleAspectFill
        case .stretch: return .scaleToFill
        case .center: return .center
        }
    }
    #endif
}
