# SkipUpdate for Flutter

Change your Flutter app's texts, colors, sizes, images, flags and numbers from the SkipUpdate panel, without an app
update. iOS, Android and the web from one codebase. Flutter 3.27 or later. It works with skipupdate.com and with your own SkipUpdate server: the key carries the server's address.

```dart
Text(SUString.HOME_TITLE)
Text(SUString.CART_COUNT(count: 3))                 // "3 items", "3 Artikel", "3 товара"
FilledButton(style: FilledButton.styleFrom(backgroundColor: SUColor.PRIMARY), …)
if (SUBool.NEW_CHECKOUT) const NewCheckout()
```

## 1. Add the package

```bash
flutter pub add skipupdate
```

It uses `http`, `shared_preferences`, `path_provider` and `package_info_plus`, which most apps have already.

## 2. Generate the code

From what is published on Test, with the CLI (Node.js 18 or newer):

```bash
npx skipupdate pull --key "<Test key>" --dart lib/su.dart --assets assets/su-assets
```

`lib/su.dart` has a constant for every key (`SUString`, `SUColor`, …) and `suDefaults`, the values built into the
app, so it works offline and on the very first launch. The CLI reads both iOS and Android; when a platform rule
makes their values differ, `suDefaults` holds one set per platform and the SDK picks the right one.

`--assets` downloads the images too. Declare the folder in `pubspec.yaml`, so images show offline:

```yaml
flutter:
  assets:
    - assets/su-assets/
```

Run the command again after you publish new keys.

## 3. Start it

```dart
import 'package:flutter/material.dart';
import 'package:skipupdate/skipupdate.dart';
import 'su.dart';

Future<void> main() async {
  WidgetsFlutterBinding.ensureInitialized();
  await SU.start('https://su_live_…@your-server', defaults: suDefaults);
  runApp(const SkipUpdateScope(child: ShopApp()));
}
```

- `SU.start` loads what's saved on the device (the last download, the install id, the language choice). It doesn't
  wait for the network. Then it downloads in the background, again whenever the app comes back to the foreground,
  and every 5 minutes while the app is open.
- `SkipUpdateScope` rebuilds the app when values change (a new release, the language, light/dark) and keeps every
  widget's state. Widgets just read `SUString.HOME_TITLE` in `build()`.
- Use the Test key in debug builds and the Live key in release builds, for example with
  `--dart-define=SU_KEY=…` and `const String.fromEnvironment('SU_KEY')`.

Instead of `SkipUpdateScope` you can listen yourself: `ListenableBuilder(listenable: SU.changes, builder: …)`,
or `SU.addListener(…)`.

## Reading values

| Key type | Generated | Gives you |
|---|---|---|
| Text | `SUString.HOME_TITLE`, `SUString.WELCOME(name: 'Sam')`, `SUString.CART_COUNT(count: 3)` | `String` in the current language, placeholders filled, the right plural form |
| Constant text | `SUConst.SUPPORT_EMAIL` | `String` |
| URL | `SUURL.TERMS_URL` | `Uri?` |
| Flag | `SUBool.NEW_CHECKOUT` | `bool` |
| Whole number, Decimal | `SUInt.MAX_ITEMS`, `SUFloat.PRICE_FACTOR` | `int`, `double` |
| Color | `SUColor.PRIMARY` | `SUColorValue`: a `Color` for the current light/dark, with `.light`, `.dark` and `.of(context)` |
| Size | `SUSize.CARD_PADDING` | `SUSizeValue`: `.points` (null for fill/wrap) and `.dimension` (`double.infinity` for fill, null for wrap) |
| Scale type | `SUScale.BANNER_SCALE` | `SUScaleValue`, with `.boxFit` for `Image(fit:)` |
| Choice | `SUEnum.CHECKOUT_STYLE` | a Dart enum, like `CheckoutStyle.bold`. An option this app version doesn't know gives the one it was built with |
| Image | `SUImage.HOME_BANNER` | `SUImageValue`: `SUImageView(SUImage.HOME_BANNER)`, or `.provider` for `Image(image:)` |

```dart
Padding(
  padding: EdgeInsets.all(SUSize.CARD_PADDING.points ?? 16),
  child: SUImageView(SUImage.HOME_BANNER, width: SUSize.BANNER_WIDTH.dimension, fit: SUScale.BANNER_SCALE.boxFit),
)
```

Images come from the app's `su-assets` first, then from a disk cache, then from the server. Assets never change, so
a downloaded image is kept for good.

Without the generated code: `SU.string('HOME_TITLE')`, `SU.plural('CART_COUNT', 3)`, `SU.boolean('NEW_CHECKOUT')`,
`SU.integer('MAX_ITEMS')`, `SU.float(…)`, `SU.color(…)`, `SU.size(…)`, `SU.scale(…)`, `SU.enumValue(…)`, `SU.image(…)`,
`SU.constant(…)`, `SU.url(…)`. Nothing throws: a missing or broken value falls back to the built-in one, then to an
empty value.

## Language, light and dark

- `SU.language` is the language texts are shown in: the first of the device's languages the app has, else the
  main language. `SU.language = 'de'` picks one and remembers it; `null` follows the device again.
  `SU.languages` lists the app's languages.
- Colors and images follow the system's light or dark mode. Apps with their own switch set
  `SU.appearance = SUAppearance.dark` (or `.light`, `.auto`), or use `SUColor.PRIMARY.of(context)` and
  `SUImage.HOME_BANNER.of(context)`, which follow the app's theme.

## Options

```dart
await SU.start(
  key,
  defaults: suDefaults,
  version: '2.1.0',       // default: the app's version (pubspec.yaml), for version rules
  build: '45',            // default: the app's build number
  country: 'DE',          // pretend to be in Germany; default: the country of the IP address
  platform: 'ios',        // default: the device (macOS, Windows and Linux send "web")
  refreshInterval: const Duration(minutes: 10),
  debugLogs: true,        // what the SDK does, in the console
);
```

Also `SU.refresh()` (pull to refresh), `SU.release` (0 while only the built-in values are used), `SU.environment`
and `SU.installId` (a random id, only used for "10% of users" rules).

## Tests in your app

In widget tests, give the SDK what it would get from plugins, so nothing waits on a platform channel:

```dart
await SU.start('', defaults: suDefaults, storage: SUMemoryStorage(), version: '1.0.0', build: '1');
```

`httpClient:` takes a `MockClient` from `package:http/testing.dart` to fake the server.

## This package's tests

```bash
cd sdk-flutter && flutter test
```

They run on the spec's fixtures and on the CLI's generated `spec/generated/su.dart` (copied to `test/generated`).
