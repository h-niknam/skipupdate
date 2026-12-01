import SwiftUI
import SkipUpdate

/// One screen with every key. All values come from the generated constants in SU.swift.
struct ShopView: View {
    /// Observing SU.shared re-renders the screen whenever values or the language change.
    @ObservedObject private var su = SU.shared
    @Environment(\.colorScheme) private var colorScheme
    @State private var count = 1

    private var maxItems: Int { max(0, SUInt.MAX_ITEMS) }
    /// A lower MAX_ITEMS from the panel also limits a cart that already has more.
    private var items: Int { min(count, maxItems) }

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 12) {
                header
                banner
                cart
                checkout
                info
                controls
            }
            .padding(16)
        }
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

    private var header: some View {
        VStack(alignment: .leading, spacing: 4) {
            Text(SUString.HOME_TITLE).font(.largeTitle.bold())
            Text(SUString.WELCOME(name: "Sam")).font(.title3)
        }
    }

    private var banner: some View {
        SUImageView(SUImage.HOME_BANNER, scale: SUScale.BANNER_SCALE)
            .frame(maxWidth: SUSize.BANNER_WIDTH.maxLength)
            .frame(height: 110)
            .background(Color.secondary.opacity(0.15)) // shows the frame, so fit and fill look different
            .clipShape(RoundedRectangle(cornerRadius: 12))
    }

    private var cart: some View {
        card {
            HStack {
                Text(SUString.CART_COUNT(count: items)).font(.headline)
                Spacer()
                Button { count = max(items - 1, 0) } label: { Image(systemName: "minus.circle.fill").font(.title2) }
                    .disabled(items <= 0)
                    .accessibilityLabel("Remove item")
                Button { count = min(items + 1, maxItems) } label: { Image(systemName: "plus.circle.fill").font(.title2) }
                    .disabled(items >= maxItems)
                    .accessibilityLabel("Add item")
            }
            Text("At most \(maxItems) items · Price \(SampleOutput.price) (10.00 × \(String(SUFloat.PRICE_FACTOR)))")
                .font(.subheadline)
                .foregroundColor(.secondary)
        }
    }

    private var checkout: some View {
        card {
            HStack {
                Text("Style: \(SUEnum.CHECKOUT_STYLE.rawValue)").font(.subheadline).foregroundColor(.secondary)
                Spacer()
                if SUBool.NEW_CHECKOUT {
                    Text("New checkout")
                        .font(.caption.bold())
                        .padding(.horizontal, 8)
                        .padding(.vertical, 4)
                        .background(Capsule().fill(Color.green))
                        .foregroundColor(.white)
                }
            }
            checkoutButton.buttonStyle(.plain)
        }
    }

    @ViewBuilder
    private var checkoutButton: some View {
        let primary = SUColor.PRIMARY.color
        switch SUEnum.CHECKOUT_STYLE {
        case .classic:
            Button {} label: {
                Text(SUString.CHECKOUT_BUTTON)
                    .padding(.vertical, 10)
                    .padding(.horizontal, 24)
                    .background(primary)
                    .foregroundColor(.white)
                    .clipShape(RoundedRectangle(cornerRadius: 8))
            }
        case .compact:
            Button {} label: {
                Text(SUString.CHECKOUT_BUTTON)
                    .font(.footnote.weight(.medium))
                    .padding(.vertical, 6)
                    .padding(.horizontal, 12)
                    .foregroundColor(primary)
                    .overlay(Capsule().stroke(primary, lineWidth: 1.5))
            }
        case .bold:
            Button {} label: {
                Text(SUString.CHECKOUT_BUTTON.uppercased())
                    .font(.title3.weight(.heavy))
                    .frame(maxWidth: .infinity)
                    .padding(.vertical, 14)
                    .background(primary)
                    .foregroundColor(.white)
                    .clipShape(RoundedRectangle(cornerRadius: 14))
            }
        }
    }

    private var info: some View {
        card {
            Label(SUString.PROMO_TEXT, systemImage: "tag")
            Label(SUConst.SUPPORT_EMAIL, systemImage: "envelope")
            if let terms = SUURL.TERMS_URL {
                Link(destination: terms) { Label(terms.absoluteString, systemImage: "doc.text") }
            }
            // OLD_PROMO is deprecated in the generated code, so it is read through the runtime API here.
            Text("Deprecated OLD_PROMO: \(su.constant("OLD_PROMO"))").font(.caption).foregroundColor(.secondary)
        }
        .font(.subheadline)
    }

    private var controls: some View {
        VStack(alignment: .leading, spacing: 10) {
            Picker("Language", selection: Binding(get: { su.language }, set: { su.language = $0 })) {
                ForEach(su.languages, id: \.self) { Text($0.uppercased()).tag($0) }
            }
            .pickerStyle(.segmented)
            HStack {
                Button("Refresh") { SU.refresh() }.buttonStyle(.borderedProminent)
                Spacer()
                Text("Release \(su.release) · \(su.environment)").font(.subheadline.monospacedDigit())
            }
        }
    }

    private func card<Content: View>(@ViewBuilder _ content: () -> Content) -> some View {
        VStack(alignment: .leading, spacing: 8, content: content)
            .frame(maxWidth: .infinity, alignment: .leading)
            .padding(SUSize.CARD_PADDING.points ?? 16)
            .background(SUColor.CARD_BACKGROUND.color)
            .clipShape(RoundedRectangle(cornerRadius: 12))
    }
}
