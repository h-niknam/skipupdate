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

## 2. Make lib/su.dart

In your app's folder (the one with `pubspec.yaml`), with your two keys from the panel (Settings → Keys for your
apps):

```bash
dart run skipupdate --test-key "https://su_test_…@your-server" --live-key "https://su_live_…@your-server"
```

It saves the keys in `skipupdate.json` and writes `lib/su.dart`, with:

- a constant for every key on Test (`SUString`, `SUColor`, …);
- the values built into the app, so it works offline and on the very first launch: Test's in debug builds, Live's in
  release builds (and Test's for keys that aren't on Live yet, with a warning). When a platform rule makes iOS and
  Android differ, it holds one set per platform and the SDK picks the right one;
- `startSkipUpdate()`, which starts SkipUpdate with the Test key in debug builds and the Live key in release builds.

To build the images in too, so they show offline and on the very first launch, list their folder in `pubspec.yaml`
(it never changes that file itself). `dart run skipupdate` then downloads them there:

```yaml
flutter:
  assets:
    - assets/su-assets/
```

No Node.js: it runs on the Dart that comes with Flutter. The keys only read, and they ship inside the app anyway, so
commit `skipupdate.json`, `lib/su.dart` and the images. After you publish new keys, run it again, now without the
keys:

```bash
dart run skipupdate
```

## 3. Start it

```dart
import 'package:flutter/material.dart';
import 'package:skipupdate/skipupdate.dart';
import 'su.dart';

void main() {
  runApp(const SkipUpdateScope(start: startSkipUpdate, child: ShopApp()));
}
```

- `SkipUpdateScope` calls `startSkipUpdate` once. It loads what's saved on the device (the last download, the install
  id, the language choice) and doesn't wait for the network; the first frame waits for that, 2 seconds at most. Then
  it downloads in the background, again whenever the app comes back to the foreground, and every 5 minutes while the
  app is open.
- `SkipUpdateScope` rebuilds the app when values change (a new release, the language, light/dark) and keeps every
  widget's state. Widgets just read `SUString.HOME_TITLE` in `build()`.

Instead of `SkipUpdateScope` you can listen yourself: `ListenableBuilder(listenable: SU.changes, builder: …)`,
or `SU.addListener(…)`. Then start it before `runApp`: `WidgetsFlutterBinding.ensureInitialized();
await startSkipUpdate();`.

### dart run skipupdate options

| Option | |
|---|---|
| `--test-key`, `--live-key` | Your keys. They're saved in `skipupdate.json`, so you give them once |
| `--offline` | Use the last download instead of asking the server |
| `--help` | What it does, and these options |

`skipupdate.json` can also say where the file and the images go, and what the server gets for version rules:

```json
{
  "testKey": "https://su_test_…@your-server",
  "liveKey": "https://su_live_…@your-server",
  "dart": "lib/config/su.dart",
  "assets": "assets/su-assets",
  "version": "2.1.0",
  "build": "45"
}
```

`dart` defaults to `lib/su.dart`, and `version` and `build` to the `version: 2.1.0+45` line of `pubspec.yaml`.
Without `assets`, images go to `assets/su-assets` when `pubspec.yaml` lists it. The app looks for built-in images in
`assets/su-assets`; for another folder, start it with `SU.start(…, assetsFolder: …)` (see Start options).

Without internet, it uses the last download (kept in `.dart_tool/skipupdate`) and says so. With no download yet, an
existing `lib/su.dart` stays as it is. It only writes over a `lib/su.dart` that SkipUpdate made, never one of yours,
and it never deletes a file in the images folder. An image it can't download is a warning: the app downloads it when
it first shows it. Without a `liveKey`, release builds can't get new values (they only have Test's, built in), and it
warns you.

### Keys made by AI tools

The SkipUpdate MCP server (`skipupdate mcp`) writes `su-new-keys.json` next to `skipupdate.json`: the keys an AI tool
made that aren't published yet, so the code can use them before they're on Test. Commit it. `dart run skipupdate` adds
them to `lib/su.dart` and warns about them until they're published; the file goes away once every key is.

## Without dart run skipupdate

The CLI (Node.js 18 or newer) still makes a `lib/su.dart` from what is published on one key, and you start SkipUpdate
yourself:

```bash
npx skipupdate pull --key "<Test key>" --dart lib/su.dart --assets assets/su-assets
```

That `lib/su.dart` has the constants and `suDefaults`, the values built into the app (the CLI reads both iOS and
Android). `--assets` downloads the images too. Declare the folder in `pubspec.yaml`, so images show offline:

```yaml
flutter:
  assets:
    - assets/su-assets/
```

Run the command again after you publish new keys. Then start it before `runApp`:

```dart
Future<void> main() async {
  WidgetsFlutterBinding.ensureInitialized();
  await SU.start('https://su_live_…@your-server', defaults: suDefaults);
  runApp(const SkipUpdateScope(child: ShopApp()));
}
```

Use the Test key in debug builds and the Live key in release builds, for example with `--dart-define=SU_KEY=…` and
`const String.fromEnvironment('SU_KEY')`.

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

Images come from the app's `su-assets` first (the ones `dart run skipupdate` builds in), then from a disk cache, then
from the server. Assets never change, so a downloaded image is kept for good.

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

## Start options

`startSkipUpdate()` starts it with the defaults. For more, give the scope your own start, with your keys from
`skipupdate.json` (`kDebugMode` is in `package:flutter/foundation.dart`):

```dart
runApp(SkipUpdateScope(
  start: () => SU.start(
    kDebugMode ? 'https://su_test_…@your-server' : 'https://su_live_…@your-server',
    defaults: suDefaults,   // from lib/su.dart
    version: '2.1.0',       // default: the app's version (pubspec.yaml), for version rules
    build: '45',            // default: the app's build number
    country: 'DE',          // pretend to be in Germany; default: the country of the IP address
    platform: 'ios',        // default: the device (macOS, Windows and Linux send "web")
    refreshInterval: const Duration(minutes: 10),
    assetsFolder: 'assets/images', // the built-in images; default: assets/su-assets
    debugLogs: true,        // what the SDK does, in the console
  ),
  child: const ShopApp(),
));
```

Also `SU.refresh()` (pull to refresh), `SU.release` (0 while only the built-in values are used), `SU.environment`
and `SU.installId` (a random id, only used for "10% of users" rules).

## Tests in your app

Widget tests and previews that show a widget without your app's `main()` already get the values built in: `SUString`
and the others read `suDefaults` until SkipUpdate starts. So `Text(SUString.HOME_TITLE)` shows "Welcome", not "".

To test the app with SkipUpdate running, start it yourself with the values built in, so nothing waits on a plugin or the network, and
leave `start` out of the scope:

```dart
setUp(() => SU.start('', defaults: suDefaults, storage: SUMemoryStorage(), version: '1.0.0', build: '1'));

testWidgets('home', (tester) async {
  await tester.pumpWidget(const SkipUpdateScope(child: ShopApp()));
  expect(find.text('Welcome'), findsOneWidget); // Test's values: tests run as debug builds
});
```

`httpClient:` takes a `MockClient` from `package:http/testing.dart` to fake the server. A test that runs
`startSkipUpdate()` itself can set `SU.testStorage = SUMemoryStorage()` and `SU.testHttpClient = MockClient(…)`, which
`SU.start` uses when it isn't given them, and `PackageInfo.setMockInitialValues(…)`; end it with `await SU.start('')`,
which stops SkipUpdate's timer.

## This package's tests

```bash
cd sdk-flutter && flutter test
```

They run on the spec's fixtures, on the CLI's `spec/generated/su.dart` (copied to `test/generated`), and on the
build file `spec/generated/build/su.dart` (copied to `test/generated_build`): `dart run skipupdate` must make it byte
for byte, like `cli/build.mjs`. Its downloads are tested against a local server.
