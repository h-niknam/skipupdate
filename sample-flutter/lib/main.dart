// SkipUpdate Flutter example: the "Shop" screen, one example of each kind of value. Every value comes from the
// generated constants in lib/su.dart (spec/generated/su.dart, copied unchanged), which read them through the SDK.
//
//   flutter run --dart-define=SU_KEY="http://su_test_…@localhost:8788"
//
// More --dart-define values: SU_VERSION and SU_BUILD (sent instead of pubspec.yaml's 1.0.0+1), SU_COUNTRY=DE (the
// user's country; without it the server uses the IP address). Without SU_KEY the app shows its built-in values.
import 'package:flutter/material.dart';
import 'package:skipupdate/skipupdate.dart';

import 'su.dart';

const _key = String.fromEnvironment('SU_KEY');
const _version = String.fromEnvironment('SU_VERSION');
const _build = String.fromEnvironment('SU_BUILD');
const _country = String.fromEnvironment('SU_COUNTRY');

String? _option(String value) => value.isEmpty ? null : value;

Future<void> main() async {
  WidgetsFlutterBinding.ensureInitialized();
  // Loads what's saved on the device (quick), then downloads in the background.
  await SU.start(
    _key,
    defaults: suDefaults,
    version: _option(_version),
    build: _option(_build),
    country: _option(_country),
    debugLogs: true,
  );
  // SkipUpdateScope rebuilds the app when values change: a new release, the language, light/dark.
  runApp(const SkipUpdateScope(child: ShopApp()));
}

class ShopApp extends StatelessWidget {
  const ShopApp({super.key});

  @override
  Widget build(BuildContext context) {
    return MaterialApp(
      title: 'Shop',
      debugShowCheckedModeBanner: false,
      // The app follows the same light/dark as the SkipUpdate colors and images.
      themeMode: switch (SU.appearance) {
        SUAppearance.light => ThemeMode.light,
        SUAppearance.dark => ThemeMode.dark,
        SUAppearance.auto => ThemeMode.system,
      },
      theme: _theme(_Palette.light, Brightness.light),
      darkTheme: _theme(_Palette.dark, Brightness.dark),
      home: const ShopPage(),
    );
  }

  static ThemeData _theme(_Palette palette, Brightness brightness) => ThemeData(
    brightness: brightness,
    scaffoldBackgroundColor: palette.background,
    colorScheme: ColorScheme.fromSeed(seedColor: SUColor.PRIMARY.resolve(brightness), brightness: brightness),
    extensions: [palette],
  );
}

class ShopPage extends StatefulWidget {
  const ShopPage({super.key});

  @override
  State<ShopPage> createState() => _ShopPageState();
}

class _ShopPageState extends State<ShopPage> {
  static const _price = 10.0; // one item, before PRICE_FACTOR
  final _name = TextEditingController(text: 'Sam');
  int _count = 3;

  @override
  void initState() {
    super.initState();
    _name.addListener(() => setState(() {}));
  }

  @override
  void dispose() {
    _name.dispose();
    super.dispose();
  }

  /// US dollars, written the English or the German/Russian way.
  String _money(double amount) {
    final fixed = amount.toStringAsFixed(2);
    return SU.language == 'en' || SU.language.isEmpty ? '\$$fixed' : '${fixed.replaceAll('.', ',')} \$';
  }

  @override
  Widget build(BuildContext context) {
    final palette = Theme.of(context).extension<_Palette>()!;
    final primary = SUColor.PRIMARY.of(context);
    final max = SUInt.MAX_ITEMS < 0 ? 0 : SUInt.MAX_ITEMS;
    final count = _count.clamp(0, max);
    final factor = SUFloat.PRICE_FACTOR;
    final name = _name.text.trim();
    return Scaffold(
      body: SafeArea(
        child: DefaultTextStyle.merge(
          style: TextStyle(color: palette.text),
          child: RefreshIndicator(
            onRefresh: SU.refresh, // pull to refresh; SkipUpdate also checks when the app comes back to the front
            child: ListView(
              physics: const AlwaysScrollableScrollPhysics(),
              padding: const EdgeInsets.fromLTRB(20, 0, 20, 28),
              children: [
                // The app's name and the languages it has, from the panel.
                SizedBox(
                  height: 52,
                  child: Row(
                    children: [
                      Container(
                        width: 26,
                        height: 26,
                        decoration: BoxDecoration(color: primary, borderRadius: BorderRadius.circular(8)),
                      ),
                      const SizedBox(width: 10),
                      const Text('Shop', style: TextStyle(fontSize: 18, fontWeight: FontWeight.w700)),
                      const Spacer(),
                      _Languages(palette: palette),
                    ],
                  ),
                ),
                const SizedBox(height: 8),
                // An image, with its scale.
                ClipRRect(
                  borderRadius: BorderRadius.circular(18),
                  child: ColoredBox(
                    color: SUColor.CARD_BACKGROUND.of(context),
                    child: AspectRatio(
                      aspectRatio: 3,
                      child: SUImageView(
                        SUImage.HOME_BANNER,
                        fit: SUScale.BANNER_SCALE.boxFit,
                        semanticLabel: 'Banner',
                      ),
                    ),
                  ),
                ),
                const SizedBox(height: 18),
                // Texts: one plain, one with a value from the app.
                Text(
                  SUString.HOME_TITLE,
                  style: const TextStyle(fontSize: 32, fontWeight: FontWeight.w700, letterSpacing: -0.8, height: 1.15),
                ),
                const SizedBox(height: 16),
                _Card(
                  children: [
                    TextField(
                      controller: _name,
                      autocorrect: false,
                      style: const TextStyle(fontSize: 16),
                      decoration: InputDecoration(
                        prefixIcon: Icon(Icons.person_outline, color: palette.muted, size: 20),
                        filled: true,
                        fillColor: palette.field,
                        isDense: true,
                        contentPadding: const EdgeInsets.symmetric(vertical: 13),
                        enabledBorder: _border(palette.line),
                        focusedBorder: _border(primary),
                      ),
                    ),
                    Text(
                      SUString.WELCOME(name: name.isEmpty ? '…' : name),
                      style: const TextStyle(fontSize: 22, fontWeight: FontWeight.w600, letterSpacing: -0.3),
                    ),
                  ],
                ),
                const SizedBox(height: 16),
                // Plural text, a whole number (the cart's limit) and a decimal one (the price factor).
                _Card(
                  children: [
                    Row(
                      children: [
                        Expanded(
                          child: Text(
                            SUString.CART_COUNT(count: count),
                            style: const TextStyle(fontSize: 22, fontWeight: FontWeight.w600, letterSpacing: -0.3),
                          ),
                        ),
                        _Round(
                          icon: Icons.remove,
                          tooltip: 'Remove one',
                          palette: palette,
                          onTap: count > 0 ? () => setState(() => _count = count - 1) : null,
                        ),
                        const SizedBox(width: 8),
                        _Round(
                          icon: Icons.add,
                          tooltip: 'Add one',
                          palette: palette,
                          onTap: count < max ? () => setState(() => _count = count + 1) : null,
                        ),
                      ],
                    ),
                    Row(
                      children: [
                        for (var i = 0; i < max; i++)
                          Container(
                            width: 8,
                            height: 8,
                            margin: const EdgeInsets.only(right: 6),
                            decoration: BoxDecoration(
                              shape: BoxShape.circle,
                              color: i < count ? primary : palette.line,
                            ),
                          ),
                      ],
                    ),
                    Row(
                      children: [
                        if (factor < 1) ...[
                          Text(
                            _money(count * _price),
                            style: TextStyle(
                              fontSize: 15,
                              color: palette.muted,
                              decoration: TextDecoration.lineThrough,
                            ),
                          ),
                          const SizedBox(width: 8),
                        ],
                        Text(
                          _money(count * _price * factor),
                          style: const TextStyle(fontSize: 17, fontWeight: FontWeight.w600),
                        ),
                      ],
                    ),
                    _Checkout(color: primary),
                  ],
                ),
                const SizedBox(height: 18),
                // A constant text and a link.
                DefaultTextStyle.merge(
                  style: TextStyle(fontSize: 14, color: palette.muted),
                  child: Wrap(
                    alignment: WrapAlignment.center,
                    spacing: 18,
                    children: [
                      Text(SUConst.SUPPORT_EMAIL),
                      if (SUURL.TERMS_URL case final terms?) Text('${terms.host}${terms.path}'),
                    ],
                  ),
                ),
              ],
            ),
          ),
        ),
      ),
    );
  }

  static OutlineInputBorder _border(Color color) => OutlineInputBorder(
    borderRadius: BorderRadius.circular(12),
    borderSide: BorderSide(color: color),
  );
}

/// The languages from the panel, as a segmented switch.
class _Languages extends StatelessWidget {
  const _Languages({required this.palette});

  final _Palette palette;

  @override
  Widget build(BuildContext context) {
    return Container(
      padding: const EdgeInsets.all(3),
      decoration: BoxDecoration(color: SUColor.CARD_BACKGROUND.of(context), borderRadius: BorderRadius.circular(18)),
      child: Row(
        mainAxisSize: MainAxisSize.min,
        children: [
          for (final tag in SU.languages)
            GestureDetector(
              onTap: () => SU.language = tag, // saved; notifies, which rebuilds
              child: Container(
                width: 42,
                height: 30,
                alignment: Alignment.center,
                decoration: tag == SU.language
                    ? BoxDecoration(
                        color: palette.background,
                        borderRadius: BorderRadius.circular(15),
                        boxShadow: const [BoxShadow(color: Color(0x1F0F172A), blurRadius: 3, offset: Offset(0, 1))],
                      )
                    : null,
                child: Text(
                  tag.toUpperCase(),
                  style: TextStyle(
                    fontSize: 13,
                    fontWeight: FontWeight.w600,
                    letterSpacing: 0.4,
                    color: tag == SU.language ? palette.text : palette.muted,
                  ),
                ),
              ),
            ),
        ],
      ),
    );
  }
}

/// A size and a color: the cards' padding and background.
class _Card extends StatelessWidget {
  const _Card({required this.children});

  final List<Widget> children;

  @override
  Widget build(BuildContext context) {
    return Container(
      padding: EdgeInsets.all(SUSize.CARD_PADDING.points ?? 16),
      decoration: BoxDecoration(color: SUColor.CARD_BACKGROUND.of(context), borderRadius: BorderRadius.circular(20)),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          for (final (i, child) in children.indexed) ...[if (i > 0) const SizedBox(height: 14), child],
        ],
      ),
    );
  }
}

/// A color, a choice of three styles and a flag.
class _Checkout extends StatelessWidget {
  const _Checkout({required this.color});

  final Color color;

  @override
  Widget build(BuildContext context) {
    final style = SUEnum.CHECKOUT_STYLE;
    final compact = style == CheckoutStyle.compact;
    final (height, radius, size, weight) = switch (style) {
      CheckoutStyle.classic => (52.0, 14.0, 17.0, FontWeight.w600),
      CheckoutStyle.compact => (42.0, 21.0, 15.0, FontWeight.w600),
      CheckoutStyle.bold => (60.0, 18.0, 19.0, FontWeight.w800),
    };
    final button = Material(
      color: color,
      borderRadius: BorderRadius.circular(radius),
      child: InkWell(
        borderRadius: BorderRadius.circular(radius),
        onTap: () {},
        child: Container(
          height: height,
          padding: EdgeInsets.symmetric(horizontal: compact ? 22 : 0),
          alignment: Alignment.center,
          child: Row(
            mainAxisSize: MainAxisSize.min,
            children: [
              if (SUBool.NEW_CHECKOUT) ...[
                const Icon(Icons.bolt, color: Color(0xFFFDE047), size: 20),
                const SizedBox(width: 6),
              ],
              Text(
                SUString.CHECKOUT_BUTTON,
                style: TextStyle(fontSize: size, fontWeight: weight, color: Colors.white),
              ),
            ],
          ),
        ),
      ),
    );
    return compact
        ? Align(alignment: Alignment.centerLeft, child: button)
        : SizedBox(width: double.infinity, child: button);
  }
}

class _Round extends StatelessWidget {
  const _Round({required this.icon, required this.tooltip, required this.palette, this.onTap});

  final IconData icon;
  final String tooltip;
  final _Palette palette;
  final VoidCallback? onTap;

  @override
  Widget build(BuildContext context) {
    return Tooltip(
      message: tooltip,
      child: Opacity(
        opacity: onTap == null ? 0.35 : 1,
        child: Material(
          color: palette.field,
          shape: CircleBorder(side: BorderSide(color: palette.line)),
          child: InkWell(
            customBorder: const CircleBorder(),
            onTap: onTap,
            child: SizedBox(width: 40, height: 40, child: Icon(icon, size: 20, color: palette.text)),
          ),
        ),
      ),
    );
  }
}

/// The page's own colors, light and dark.
class _Palette extends ThemeExtension<_Palette> {
  const _Palette({
    required this.background,
    required this.text,
    required this.muted,
    required this.line,
    required this.field,
  });

  final Color background, text, muted, line, field;

  static const light = _Palette(
    background: Colors.white,
    text: Color(0xFF0F172A),
    muted: Color(0xFF64748B),
    line: Color(0xFFE2E8F0),
    field: Colors.white,
  );
  static const dark = _Palette(
    background: Color(0xFF0B1220),
    text: Color(0xFFF1F5F9),
    muted: Color(0xFF94A3B8),
    line: Color(0xFF273449),
    field: Color(0xFF0F172A),
  );

  @override
  _Palette copyWith() => this;

  @override
  _Palette lerp(_Palette? other, double t) => t < 0.5 || other == null ? this : other;
}
