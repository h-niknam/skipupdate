import UIKit
import SkipUpdate

/// Machine-readable lines on stdout for tests (`xcrun simctl launch --console-pty …`): `SUSAMPLE KEY=value`,
/// one per key, printed at launch and after every change. A block starts with `event=` and ends with `end=`.
enum SampleOutput {
    static var price: String { String(format: "%.2f", 10 * SUFloat.PRICE_FACTOR) }

    static func print(event: String, items: Int, dark: Bool) {
        let traits = UITraitCollection(userInterfaceStyle: dark ? .dark : .light)
        let banner = SUImage.HOME_BANNER
        let lines = [
            "event=\(event)",
            "release=\(SU.shared.release)",
            "installId=\(SU.shared.installID)",
            // The -suCountry launch argument as passed; the SDK sends it upper-cased when it is two letters.
            "country=\(UserDefaults.standard.string(forKey: "suCountry") ?? "-")",
            "environment=\(SU.shared.environment)",
            "language=\(SU.shared.language)",
            "appearance=\(dark ? "dark" : "light")",
            "HOME_TITLE=\(SUString.HOME_TITLE)",
            "WELCOME=\(SUString.WELCOME(name: "Sam"))",
            "CART_COUNT=\(SUString.CART_COUNT(count: items))",
            "CART_COUNT_1=\(SUString.CART_COUNT(count: 1))",
            "CART_COUNT_3=\(SUString.CART_COUNT(count: 3))",
            "CART_COUNT_5=\(SUString.CART_COUNT(count: 5))",
            "CHECKOUT_BUTTON=\(SUString.CHECKOUT_BUTTON)",
            "CHECKOUT_STYLE=\(SUEnum.CHECKOUT_STYLE.rawValue)",
            "NEW_CHECKOUT=\(SUBool.NEW_CHECKOUT)",
            "MAX_ITEMS=\(SUInt.MAX_ITEMS)",
            "PRICE_FACTOR=\(SUFloat.PRICE_FACTOR)",
            "PRICE=\(price)",
            "PROMO_TEXT=\(SUString.PROMO_TEXT)",
            "SUPPORT_EMAIL=\(SUConst.SUPPORT_EMAIL)",
            "TERMS_URL=\(SUURL.TERMS_URL?.absoluteString ?? "")",
            "OLD_PROMO=\(SU.shared.constant("OLD_PROMO"))",
            "PRIMARY=\(SUColor.PRIMARY.light)/\(SUColor.PRIMARY.dark)",
            "PRIMARY_NOW=\(hex(SUColor.PRIMARY.uiColor.resolvedColor(with: traits)))",
            "CARD_BACKGROUND=\(SUColor.CARD_BACKGROUND.light)/\(SUColor.CARD_BACKGROUND.dark)",
            "CARD_BACKGROUND_NOW=\(hex(SUColor.CARD_BACKGROUND.uiColor.resolvedColor(with: traits)))",
            "CARD_PADDING=\(describe(SUSize.CARD_PADDING))",
            "BANNER_WIDTH=\(describe(SUSize.BANNER_WIDTH))",
            "BANNER_SCALE=\(SUScale.BANNER_SCALE.rawValue)",
            "HOME_BANNER=\(banner.lightID ?? "-")/\(banner.darkID ?? "-")",
            "HOME_BANNER_NOW=\((dark ? banner.darkID ?? banner.lightID : banner.lightID) ?? "-")",
            "HOME_BANNER_URL=\(banner.url(for: traits)?.absoluteString ?? "-")",
            "end=\(event)",
        ]
        Swift.print(lines.map { "SUSAMPLE \($0)" }.joined(separator: "\n"))
        fflush(stdout)
    }

    /// `#RRGGBB`, plus `AA` when not opaque.
    static func hex(_ color: UIColor) -> String {
        var red: CGFloat = 0, green: CGFloat = 0, blue: CGFloat = 0, alpha: CGFloat = 0
        color.getRed(&red, green: &green, blue: &blue, alpha: &alpha)
        let byte = { (value: CGFloat) in Int((value * 255).rounded()) }
        let rgb = String(format: "#%02X%02X%02X", byte(red), byte(green), byte(blue))
        return alpha < 1 ? rgb + String(format: "%02X", byte(alpha)) : rgb
    }

    static func describe(_ size: SUSizeValue) -> String {
        switch size {
        case .points(let points): return points == points.rounded() ? String(Int(points)) : "\(points)"
        case .fill: return "fill"
        case .wrap: return "wrap"
        }
    }
}
