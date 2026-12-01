// SkipUpdate Flutter example: the "Shop" screen. Every value comes from the generated constants in lib/su.dart
// (spec/generated/su.dart, copied unchanged), which read them through the SDK.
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
      theme: ThemeData(colorSchemeSeed: SUColor.PRIMARY.light, brightness: Brightness.light),
      darkTheme: ThemeData(colorSchemeSeed: SUColor.PRIMARY.dark, brightness: Brightness.dark),
      home: const ShopPage(),
    );
  }
}

class ShopPage extends StatefulWidget {
  const ShopPage({super.key});

  @override
  State<ShopPage> createState() => _ShopPageState();
}

class _ShopPageState extends State<ShopPage> {
  static const _basePrice = 10.0;
  int _count = 1;
  String _status = '';

  Future<void> _refresh() async {
    setState(() => _status = 'Refreshing…');
    await SU.refresh(); // never throws: a failed request keeps the current values
    if (!mounted) return;
    setState(() => _status = 'Checked at ${TimeOfDay.now().format(context)}');
  }

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    final max = SUInt.MAX_ITEMS;
    final count = _count.clamp(0, max < 0 ? 0 : max);
    return Scaffold(
      appBar: AppBar(
        title: const Text('Shop'),
        actions: [
          Padding(
            padding: const EdgeInsets.only(right: 16),
            child: Text(
              'Release ${SU.release} · ${SU.environment.isEmpty ? '–' : SU.environment}',
              style: theme.textTheme.labelMedium?.copyWith(color: theme.colorScheme.onSurfaceVariant),
            ),
          ),
        ],
      ),
      body: SafeArea(
        child: RefreshIndicator(
          onRefresh: _refresh,
          child: ListView(
            padding: const EdgeInsets.fromLTRB(16, 8, 16, 32),
            children: [
              if (_key.isEmpty) const _Notice(),
              Text(SUString.HOME_TITLE, style: theme.textTheme.headlineMedium?.copyWith(fontWeight: FontWeight.w700)),
              const SizedBox(height: 4),
              Text(SUString.WELCOME(name: 'Sam'), style: theme.textTheme.titleMedium),
              const SizedBox(height: 16),
              ClipRRect(
                borderRadius: BorderRadius.circular(16),
                child: SUImageView(
                  SUImage.HOME_BANNER,
                  width: SUSize.BANNER_WIDTH.dimension,
                  height: 150,
                  fit: SUScale.BANNER_SCALE.boxFit,
                  semanticLabel: 'Banner',
                ),
              ),
              const SizedBox(height: 12),
              Text(SUString.PROMO_TEXT, style: theme.textTheme.bodyLarge?.copyWith(color: theme.colorScheme.primary)),
              const SizedBox(height: 16),
              _Card(
                children: [
                  Row(
                    children: [
                      Text('Cart', style: theme.textTheme.titleLarge),
                      const Spacer(),
                      if (SUBool.NEW_CHECKOUT) const _Badge('New checkout'),
                    ],
                  ),
                  const SizedBox(height: 12),
                  Row(
                    mainAxisAlignment: MainAxisAlignment.center,
                    children: [
                      IconButton.filledTonal(
                        tooltip: 'Remove one item',
                        onPressed: count <= 0 ? null : () => setState(() => _count = count - 1),
                        icon: const Icon(Icons.remove),
                      ),
                      SizedBox(
                        width: 150,
                        child: Text(SUString.CART_COUNT(count: count), textAlign: TextAlign.center, style: theme.textTheme.titleMedium),
                      ),
                      IconButton.filledTonal(
                        tooltip: 'Add one item',
                        onPressed: count >= max ? null : () => setState(() => _count = count + 1),
                        icon: const Icon(Icons.add),
                      ),
                    ],
                  ),
                  const SizedBox(height: 8),
                  Text('At most $max items', textAlign: TextAlign.center, style: theme.textTheme.bodySmall),
                  const SizedBox(height: 12),
                  Text.rich(
                    TextSpan(children: [
                      const TextSpan(text: 'Total '),
                      TextSpan(text: (_basePrice * SUFloat.PRICE_FACTOR).toStringAsFixed(2), style: const TextStyle(fontWeight: FontWeight.w700)),
                      TextSpan(text: '  (10.00 × ${SUFloat.PRICE_FACTOR})', style: theme.textTheme.bodySmall),
                    ]),
                  ),
                  const SizedBox(height: 16),
                  const _CheckoutButton(),
                ],
              ),
              _Card(
                children: [
                  Text('Help', style: theme.textTheme.titleLarge),
                  const SizedBox(height: 8),
                  _Row('Write to', SUConst.SUPPORT_EMAIL),
                  _Row('Terms of service', SUURL.TERMS_URL?.toString() ?? '–'),
                ],
              ),
              _Card(
                children: [
                  Text('Try it', style: theme.textTheme.titleLarge),
                  const SizedBox(height: 12),
                  Text('Language', style: theme.textTheme.labelLarge),
                  const SizedBox(height: 6),
                  if (SU.languages.isNotEmpty)
                    SegmentedButton<String>(
                      segments: [for (final tag in SU.languages) ButtonSegment(value: tag, label: Text(_languageName(tag)))],
                      selected: {SU.language},
                      showSelectedIcon: false,
                      onSelectionChanged: (picked) => SU.language = picked.first, // saved; notifies, which rebuilds
                    ),
                  const SizedBox(height: 12),
                  Text('Appearance', style: theme.textTheme.labelLarge),
                  const SizedBox(height: 6),
                  SegmentedButton<SUAppearance>(
                    segments: const [
                      ButtonSegment(value: SUAppearance.auto, label: Text('Auto')),
                      ButtonSegment(value: SUAppearance.light, label: Text('Light')),
                      ButtonSegment(value: SUAppearance.dark, label: Text('Dark')),
                    ],
                    selected: {SU.appearance},
                    showSelectedIcon: false,
                    onSelectionChanged: (picked) => SU.appearance = picked.first,
                  ),
                  const SizedBox(height: 12),
                  Row(
                    children: [
                      OutlinedButton.icon(onPressed: _refresh, icon: const Icon(Icons.refresh), label: const Text('Refresh')),
                      const SizedBox(width: 12),
                      Expanded(child: Text(_status, style: theme.textTheme.bodySmall)),
                    ],
                  ),
                  const SizedBox(height: 8),
                  _Row('Values', SU.release > 0 ? 'published (release ${SU.release})' : 'built in'),
                  _Row('Server', SUClientKey.parse(_key)?.base ?? 'none (built-in values only)'),
                  _Row('Country', _country.isEmpty ? 'from the IP address' : _country.toUpperCase()),
                  _Row('Install id', SU.installId),
                ],
              ),
              _Card(
                children: [
                  Text('Theme values', style: theme.textTheme.titleLarge),
                  const SizedBox(height: 8),
                  _Row('PRIMARY', _hex(SUColor.PRIMARY), swatch: SUColor.PRIMARY),
                  _Row('CARD_BACKGROUND', _hex(SUColor.CARD_BACKGROUND), swatch: SUColor.CARD_BACKGROUND),
                  _Row('CARD_PADDING', _size(SUSize.CARD_PADDING)),
                  _Row('BANNER_WIDTH', _size(SUSize.BANNER_WIDTH)),
                  _Row('BANNER_SCALE', SUScale.BANNER_SCALE.name),
                  _Row('CHECKOUT_STYLE', SUEnum.CHECKOUT_STYLE.raw),
                  // ignore: deprecated_member_use
                  _Row('OLD_PROMO (deprecated)', SUConst.OLD_PROMO),
                ],
              ),
            ],
          ),
        ),
      ),
    );
  }
}

/// The checkout button: text, color and look all come from SkipUpdate.
class _CheckoutButton extends StatelessWidget {
  const _CheckoutButton();

  @override
  Widget build(BuildContext context) {
    final color = SUColor.PRIMARY;
    final text = ThemeData.estimateBrightnessForColor(color) == Brightness.dark ? Colors.white : Colors.black;
    final (height, radius, size, weight, upper) = switch (SUEnum.CHECKOUT_STYLE) {
      CheckoutStyle.classic => (50.0, 12.0, 16.0, FontWeight.w600, false),
      CheckoutStyle.compact => (40.0, 20.0, 14.0, FontWeight.w600, false),
      CheckoutStyle.bold => (58.0, 8.0, 18.0, FontWeight.w900, true),
    };
    final label = SUString.CHECKOUT_BUTTON;
    return SizedBox(
      height: height,
      child: FilledButton(
        style: FilledButton.styleFrom(
          backgroundColor: color,
          foregroundColor: text,
          shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(radius)),
          textStyle: TextStyle(fontSize: size, fontWeight: weight, letterSpacing: upper ? 1 : 0),
        ),
        onPressed: () {},
        child: Text(upper ? label.toUpperCase() : label),
      ),
    );
  }
}

class _Card extends StatelessWidget {
  const _Card({required this.children});

  final List<Widget> children;

  @override
  Widget build(BuildContext context) {
    return Container(
      margin: const EdgeInsets.only(bottom: 16),
      padding: EdgeInsets.all(SUSize.CARD_PADDING.points ?? 16),
      decoration: BoxDecoration(color: SUColor.CARD_BACKGROUND, borderRadius: BorderRadius.circular(16)),
      child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: children),
    );
  }
}

class _Row extends StatelessWidget {
  const _Row(this.label, this.value, {this.swatch});

  final String label;
  final String value;
  final Color? swatch;

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    return Padding(
      padding: const EdgeInsets.symmetric(vertical: 4),
      child: Row(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Expanded(child: Text(label, style: theme.textTheme.bodySmall?.copyWith(color: theme.colorScheme.onSurfaceVariant))),
          if (swatch != null) ...[
            Container(
              width: 16,
              height: 16,
              margin: const EdgeInsets.only(right: 6, top: 1),
              decoration: BoxDecoration(color: swatch, borderRadius: BorderRadius.circular(4), border: Border.all(color: theme.dividerColor)),
            ),
          ],
          Expanded(child: Text(value, style: theme.textTheme.bodyMedium)),
        ],
      ),
    );
  }
}

class _Badge extends StatelessWidget {
  const _Badge(this.text);

  final String text;

  @override
  Widget build(BuildContext context) {
    final scheme = Theme.of(context).colorScheme;
    return Container(
      padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 4),
      decoration: BoxDecoration(color: scheme.primaryContainer, borderRadius: BorderRadius.circular(999)),
      child: Text(text, style: TextStyle(color: scheme.onPrimaryContainer, fontWeight: FontWeight.w600, fontSize: 12)),
    );
  }
}

class _Notice extends StatelessWidget {
  const _Notice();

  @override
  Widget build(BuildContext context) {
    final scheme = Theme.of(context).colorScheme;
    return Container(
      margin: const EdgeInsets.only(bottom: 16),
      padding: const EdgeInsets.all(12),
      decoration: BoxDecoration(color: scheme.secondaryContainer, borderRadius: BorderRadius.circular(12)),
      child: Text(
        'No SU_KEY, so this shows the built-in values. Run with --dart-define=SU_KEY="http://su_test_…@localhost:8788" '
        'to load the published ones.',
        style: TextStyle(color: scheme.onSecondaryContainer),
      ),
    );
  }
}

String _languageName(String tag) => const {'en': 'English', 'de': 'Deutsch', 'ru': 'Русский'}[tag] ?? tag;

String _hex(Color color) {
  final argb = color.toARGB32();
  final rgb = (argb & 0xFFFFFF).toRadixString(16).padLeft(6, '0').toUpperCase();
  final alpha = argb >>> 24;
  return alpha == 0xFF ? '#$rgb' : '#$rgb${alpha.toRadixString(16).padLeft(2, '0').toUpperCase()}';
}

String _size(SUSizeValue size) => switch (size) {
      SUPoints(:final value) => '${value % 1 == 0 ? value.toInt() : value} pt',
      SUFill() => 'fill',
      SUWrap() => 'wrap',
    };
