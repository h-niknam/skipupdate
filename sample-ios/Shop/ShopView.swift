import SwiftUI
import SkipUpdate

/// The Shop screen: one example of each kind of value. All of them come from the generated constants in SU.swift.
struct ShopView: View {
    /// Observing SU.shared re-renders the screen whenever values or the language change.
    @ObservedObject private var su = SU.shared
    @Environment(\.colorScheme) private var colorScheme
    @State private var count = 3
    @State private var name = "Sam"

    private var maxItems: Int { max(0, SUInt.MAX_ITEMS) }
    /// A lower MAX_ITEMS from the panel also limits a cart that already has more.
    private var items: Int { min(count, maxItems) }
    private var palette: Palette { colorScheme == .dark ? .dark : .light }

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 16) {
                bar
                banner
                Text(SUString.HOME_TITLE)
                    .font(.system(size: 32, weight: .bold))
                    .kerning(-0.8)
                    .padding(.top, 2)
                nameCard
                cartCard
                footer
            }
            .padding(.horizontal, 20)
            .padding(.bottom, 28)
        }
        .background(palette.background.ignoresSafeArea())
        .foregroundColor(palette.text)
        .onAppear { output("launch") }
        .onReceive(NotificationCenter.default.publisher(for: SU.didChangeNotification)) { _ in output("change") }
        .onChange(of: colorScheme) { scheme in output("appearance", dark: scheme == .dark) }
        .onChange(of: count) { _ in output("count") }
        // The same actions as the buttons, for automated runs (see TestHooks).
        .onReceive(NotificationCenter.default.publisher(for: TestHooks.command)) { note in
            let command = (note.object as? String ?? "").split(separator: "/").map(String.init)
            switch command.first {
            case "refresh": SU.refresh()
            case "language": su.language = command.last ?? ""
            case "count": count = min(max(Int(command.last ?? "") ?? count, 0), maxItems)
            default: break
            }
        }
    }

    private func output(_ event: String, dark: Bool? = nil) {
        SampleOutput.print(event: event, items: items, dark: dark ?? (colorScheme == .dark))
    }

    // MARK: Sections

    /// The app's name and the languages it has, from the panel.
    private var bar: some View {
        HStack {
            RoundedRectangle(cornerRadius: 8).fill(SUColor.PRIMARY.color).frame(width: 26, height: 26)
            Text("Shop").font(.system(size: 18, weight: .bold))
            Spacer()
            HStack(spacing: 0) {
                ForEach(su.languages, id: \.self) { tag in
                    let selected = tag == su.language
                    Button { su.language = tag } label: {
                        Text(tag.uppercased())
                            .font(.system(size: 13, weight: .semibold))
                            .kerning(0.4)
                            .foregroundColor(selected ? palette.text : palette.muted)
                            .frame(width: 42, height: 30)
                            .background(Capsule().fill(selected ? palette.background : .clear)
                                .shadow(color: .black.opacity(selected ? 0.12 : 0), radius: 1.5, y: 1))
                    }
                    .buttonStyle(.plain)
                }
            }
            .padding(3)
            .background(Capsule().fill(SUColor.CARD_BACKGROUND.color))
        }
        .frame(height: 44)
    }

    /// An image, with its scale.
    private var banner: some View {
        SUImageView(SUImage.HOME_BANNER, scale: SUScale.BANNER_SCALE)
            .aspectRatio(3, contentMode: .fit)
            .frame(maxWidth: .infinity)
            .background(SUColor.CARD_BACKGROUND.color)
            .clipShape(RoundedRectangle(cornerRadius: 18, style: .continuous))
    }

    /// A text with a value from the app: type a name.
    private var nameCard: some View {
        card {
            HStack(spacing: 10) {
                Image(systemName: "person").foregroundColor(palette.muted)
                TextField("Name", text: $name).font(.system(size: 16)).disableAutocorrection(true)
            }
            .padding(.horizontal, 14)
            .frame(height: 46)
            .background(RoundedRectangle(cornerRadius: 12).fill(palette.field))
            .overlay(RoundedRectangle(cornerRadius: 12).stroke(palette.line))
            Text(SUString.WELCOME(name: name.trimmingCharacters(in: .whitespaces).isEmpty ? "…" : name))
                .font(.system(size: 22, weight: .semibold))
                .kerning(-0.3)
        }
    }

    /// Plural text, a whole number (the cart's limit), a decimal one (the price factor), a color, a choice and a flag.
    private var cartCard: some View {
        card {
            HStack {
                Text(SUString.CART_COUNT(count: items)).font(.system(size: 22, weight: .semibold)).kerning(-0.3)
                Spacer()
                round("minus", label: "Remove one", enabled: items > 0) { count = max(items - 1, 0) }
                round("plus", label: "Add one", enabled: items < maxItems) { count = min(items + 1, maxItems) }
            }
            HStack(spacing: 6) {
                ForEach(0..<maxItems, id: \.self) { index in
                    Circle().fill(index < items ? SUColor.PRIMARY.color : palette.line).frame(width: 8, height: 8)
                }
            }
            HStack(spacing: 8) {
                if SUFloat.PRICE_FACTOR < 1 {
                    Text(money(Double(items) * Self.price)).strikethrough().foregroundColor(palette.muted)
                }
                Text(money(Double(items) * Self.price * SUFloat.PRICE_FACTOR)).font(.system(size: 17, weight: .semibold))
            }
            .font(.system(size: 15))
            checkout
        }
    }

    private var checkout: some View {
        let style = SUEnum.CHECKOUT_STYLE
        let compact = style == .compact
        return Button {} label: {
            HStack(spacing: 8) {
                if SUBool.NEW_CHECKOUT { Image(systemName: "bolt.fill").foregroundColor(Color(red: 0.99, green: 0.88, blue: 0.28)) }
                Text(SUString.CHECKOUT_BUTTON)
            }
            .font(.system(size: style == .bold ? 19 : compact ? 15 : 17, weight: style == .bold ? .heavy : .semibold))
            .foregroundColor(.white)
            .padding(.horizontal, compact ? 22 : 0)
            .frame(maxWidth: compact ? nil : .infinity)
            .frame(height: style == .bold ? 60 : compact ? 42 : 52)
            .background(RoundedRectangle(cornerRadius: style == .bold ? 18 : compact ? 21 : 14, style: .continuous)
                .fill(SUColor.PRIMARY.color))
        }
        .buttonStyle(.plain)
    }

    /// A constant text and a link.
    private var footer: some View {
        HStack(spacing: 18) {
            Text(SUConst.SUPPORT_EMAIL)
            if let terms = SUURL.TERMS_URL {
                Link(destination: terms) { Text((terms.host ?? "") + terms.path) }
            }
        }
        .font(.system(size: 14))
        .foregroundColor(palette.muted)
        .frame(maxWidth: .infinity)
    }

    // MARK: Parts

    /// A size and a color: the cards' padding and background.
    private func card<Content: View>(@ViewBuilder _ content: () -> Content) -> some View {
        VStack(alignment: .leading, spacing: 14, content: content)
            .frame(maxWidth: .infinity, alignment: .leading)
            .padding(SUSize.CARD_PADDING.points ?? 16)
            .background(SUColor.CARD_BACKGROUND.color)
            .clipShape(RoundedRectangle(cornerRadius: 20, style: .continuous))
    }

    private func round(_ symbol: String, label: String, enabled: Bool, action: @escaping () -> Void) -> some View {
        Button(action: action) {
            Image(systemName: symbol)
                .font(.system(size: 15, weight: .semibold))
                .frame(width: 40, height: 40)
                .background(Circle().fill(palette.field))
                .overlay(Circle().stroke(palette.line))
        }
        .buttonStyle(.plain)
        .disabled(!enabled)
        .opacity(enabled ? 1 : 0.35)
        .accessibilityLabel(label)
    }

    private func money(_ amount: Double) -> String {
        let formatter = NumberFormatter()
        formatter.numberStyle = .currency
        formatter.currencyCode = "USD"
        formatter.locale = Locale(identifier: su.language.isEmpty ? "en" : su.language)
        return formatter.string(from: NSNumber(value: amount)) ?? ""
    }

    private static let price = 10.0 // one item, before PRICE_FACTOR

    private struct Palette {
        let background, text, muted, line, field: Color

        static let light = Palette(background: .white, text: Color(hex: 0x0F172A), muted: Color(hex: 0x64748B),
                                   line: Color(hex: 0xE2E8F0), field: .white)
        static let dark = Palette(background: Color(hex: 0x0B1220), text: Color(hex: 0xF1F5F9), muted: Color(hex: 0x94A3B8),
                                  line: Color(hex: 0x273449), field: Color(hex: 0x0F172A))
    }
}

private extension Color {
    init(hex: UInt32) {
        self.init(red: Double(hex >> 16 & 0xFF) / 255, green: Double(hex >> 8 & 0xFF) / 255, blue: Double(hex & 0xFF) / 255)
    }
}
