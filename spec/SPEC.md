# SkipUpdate spec (v1)

SkipUpdate lets a team change an app's texts, colors, sizes, images, flags and values from a web panel,
without shipping an app update. Apps fetch the published values at launch and in the background, and
developers read them through generated, typed constants:

```swift
titleLabel.text = SUString.HOME_TITLE
button.backgroundColor = SUColor.PRIMARY.uiColor
if SUBool.NEW_CHECKOUT { … }
```

This file is the contract between the backend, the code generator (CLI) and the SDKs.
Everything an SDK needs is in sections 1–9. Section 10 describes the backend's resolution rules, section 11
the server API for your own backends, section 12 the access for AI coding tools (`skipupdate mcp`), and section 14
the build files SkipUpdate's plugins make.

Names used below:

- **Key**: one configurable thing, named in `UPPER_SNAKE_CASE`, for example `HOME_TITLE`.
- **Payload**: the JSON an app downloads (section 3). The bundled defaults file has the same shape.
- **Client key**: the one string an app is configured with (section 2).

---

## 1. Value types

| `type`   | Panel name        | Generated object | Payload `value`                                             |
|----------|-------------------|------------------|-------------------------------------------------------------|
| `text`   | Text (translated) | `SUString`       | `{ "<lang>": "…" }`, or with plurals `{ "<lang>": { "one": "…", "other": "…" } }` |
| `string` | Constant text     | `SUConst`        | `"…"`                                                        |
| `url`    | URL               | `SUURL`          | `"https://…"`                                                |
| `bool`   | Feature flag      | `SUBool`         | `true` / `false`                                             |
| `int`    | Whole number      | `SUInt`          | integer                                                      |
| `float`  | Decimal number    | `SUFloat`        | number                                                       |
| `color`  | Color             | `SUColor`        | `{ "light": "#RRGGBB[AA]", "dark": "#RRGGBB[AA]" }` (`dark` optional) |
| `size`   | Size              | `SUSize`         | a number (points / dp / CSS px), or `"fill"`, or `"wrap"`    |
| `scale`  | Scale type        | `SUScale`        | `"fit"`, `"fill"`, `"stretch"` or `"center"`                 |
| `enum`   | Choice            | `SUEnum`         | one of the key's `options`                                  |
| `image`  | Image or icon     | `SUImage`        | `{ "light": "<asset id>", "dark": "<asset id>" }` (`dark` optional) |

Details:

- **text**: placeholders are written `{name}` (`[A-Za-z_][A-Za-z0-9_]*`). `{{` and `}}` are a literal `{` and `}`.
  Plural keys (`"plural": true`) have one object per language with CLDR categories
  (`zero`, `one`, `two`, `few`, `many`, `other`; `other` is always present). `{count}` is the number.
- **color**: `#RRGGBB` or `#RRGGBBAA` (alpha last, like CSS), upper case. Missing `dark` means: use `light`.
- **size**: platform-independent units: points on iOS, dp on Android, CSS px on the web.
  `"fill"` = fill the parent (`match_parent`, `.infinity`, `100%`). `"wrap"` = fit the content (`wrap_content`, `nil`, `auto`).
- **scale**: how an image fits its frame.

  | value     | iOS UIKit             | SwiftUI                         | Android `ImageView.ScaleType` | CSS `object-fit` |
  |-----------|-----------------------|---------------------------------|-------------------------------|------------------|
  | `fit`     | `.scaleAspectFit`     | `.aspectRatio(contentMode: .fit)`  | `FIT_CENTER`               | `contain`        |
  | `fill`    | `.scaleAspectFill`    | `.aspectRatio(contentMode: .fill)` | `CENTER_CROP`              | `cover`          |
  | `stretch` | `.scaleToFill`        | resizable, no aspect ratio      | `FIT_XY`                      | `fill`           |
  | `center`  | `.center`             | not resized                     | `CENTER`                      | `none`           |

- **enum**: `options` is the ordered list of allowed values, each `[a-z][a-z0-9_]*`.
- **image**: an asset id is `<sha256 hex>.<png|jpg|webp>`. Assets never change, so they can be cached forever.

## 2. Client key

Apps are configured with one string that contains the server and the token:

```
https://su_live_k2j4h5g6f7d8s9a0q1w2e3r4t5@api.example.com
http://su_test_k2j4h5g6f7d8s9a0q1w2e3r4t5@localhost:8788
```

- The user part is the token: `su_test_…` or `su_live_…` (a Test or Live environment).
- The **base URL** is the rest: scheme, host and port, with no path (`http://localhost:8788`).
- Tokens are public (they ship inside apps) and read-only.

## 3. Endpoints used by apps

### `GET {base}/v1/config?platform=ios|android|web&version=1.2.3&build=45&id=<install id>[&country=DE]`

Headers:

- `Authorization: Bearer <token>`
- `If-None-Match: "<etag>"` when the app has a cached payload
- `X-SU-SDK: ios/0.1.0` (or `android/…`, `web/…`, `flutter/…`, `react-native/…`)

Query:

- `platform`, `version`, `build`: section 4. Flutter and React Native apps send the system they run on (`ios`,
  `android` or `web`), so platform rules work the same for them.
- `id`: the install id (section 4). The server only uses it to decide whether this install is inside a
  rollout ("10% of users", section 10). It isn't stored. Without it, the install is in no rollout.
- `country` (optional): a two-letter ISO 3166-1 code, upper case. Only sent when the app sets
  `options.country`. Without it, the server uses the country of the request's IP address.
- `meta=1` (CLI only): adds `description` and `tags` to each key, and ignores country and rollout rules,
  because the CLI builds the defaults that every user gets.

Responses:

- `200` with the payload below and an `ETag` header.
- `304` when `If-None-Match` matches. No body.
- `401` bad token, `400` bad parameters, `404` nothing published to this environment yet.

CORS: `Access-Control-Allow-Origin: *`, `ETag` is exposed, and `If-None-Match`, `Authorization`, `X-SU-SDK` are allowed.

Payload:

```json
{
  "schema": 1,
  "app": "Shop",
  "environment": "test",
  "release": 7,
  "publishedAt": "2026-11-28T10:00:00Z",
  "languages": ["en", "de", "ru"],
  "defaultLanguage": "en",
  "keys": {
    "HOME_TITLE":    { "type": "text", "value": { "en": "Welcome", "de": "Willkommen", "ru": "Добро пожаловать" } },
    "CART_COUNT":    { "type": "text", "plural": true, "value": { "en": { "one": "{count} item", "other": "{count} items" } } },
    "PROMO_TEXT":    { "type": "text", "apply": "next_launch", "value": { "en": "Free shipping today" } },
    "NEW_CHECKOUT":  { "type": "bool", "value": false },
    "PRIMARY":       { "type": "color", "value": { "light": "#0A66FF", "dark": "#4C8DFF" } },
    "CARD_PADDING":  { "type": "size", "value": 16 },
    "CHECKOUT_STYLE":{ "type": "enum", "options": ["classic", "compact", "bold"], "value": "classic" },
    "HOME_BANNER":   { "type": "image", "value": { "light": "3f2a….png", "dark": "9c1d….png" } },
    "OLD_PROMO":     { "type": "string", "deprecated": true, "value": "…" }
  }
}
```

Per key:

| field        | meaning                                                                 |
|--------------|-------------------------------------------------------------------------|
| `type`       | section 1                                                               |
| `value`      | already resolved for this platform, version and build (section 10)      |
| `apply`      | `"instant"` (default when missing) or `"next_launch"` (section 5)       |
| `plural`     | `true` for plural text keys                                             |
| `options`    | enum keys only                                                          |
| `deprecated` | `true` when the key should not be used in new code. Still delivered.    |

SDKs must ignore fields they don't know.

### `GET {base}/v1/assets/<asset id>`

Public, no token. `Cache-Control: public, max-age=31536000, immutable`. The asset URL is always
`{base}/v1/assets/<asset id>`.

## 4. SDK start and refresh

```
start(clientKey, options)
```

1. Parse the client key. A bad key logs one warning and the SDK keeps working with defaults only.
2. Load the **bundled defaults** (section 6) and the **cached payload** from the last successful download
   (stored per token, so Test and Live never mix).
3. The active values are the cached payload when there is one, otherwise the defaults.
   Reading a key looks in the active payload first, then in the defaults (section 8).
4. Fetch `/v1/config` in the background right away.
5. Fetch again whenever the app comes to the foreground, and every `refreshInterval` while it is in
   the foreground (default 300 s, minimum 30 s). Never more than one request at a time.
6. `refresh()` fetches now (for pull-to-refresh and tests).

Version and build sent to the server:

- iOS: `CFBundleShortVersionString` and `CFBundleVersion`.
- Android: `versionName` and `longVersionCode`.
- Web: `options.version` and `options.build` (defaults `"0.0.0"` and `"0"`).
- Flutter: the app's version and build number (pubspec.yaml's `version: 1.2.3+45`, read with `package_info_plus`).
- React Native: `options.version` and `options.build` (defaults `"0.0.0"` and `"0"`): React Native can't read them
  itself, so apps pass them (expo-constants, expo-application or react-native-device-info).
- Every SDK accepts `options.version` / `options.build` overrides, for testing.

Install id, sent as `id` with every config request:

- On the very first start, generate a random UUID v4 in lower case and store it; reuse it from then on.
  iOS: `UserDefaults.standard` key `skipupdate.id`. Android: SharedPreferences file `skipupdate`, key `id`.
  Web: `localStorage` key `skipupdate:id`. Flutter: `shared_preferences` key `skipupdate.id`. React Native: key
  `skipupdate:id` in `options.storage` (AsyncStorage, or anything with `getItem`/`setItem`/`removeItem`); without a
  storage everything is kept in memory for the run, and development builds warn once.
- One id per app install, shared by Test and Live. Never derived from device ids, accounts or anything personal.
  Uninstalling the app (or clearing site data) gives a new id, unless the system restores the app's data from a
  backup (Android Auto Backup can), which keeps the install in the same rollout groups.
- If storage fails (for example a browser in private mode that throws), use an id kept in memory for this run.

Country: `options.country` (optional) is a two-letter ISO 3166-1 code, sent upper case as `country`.
Ignore anything else. It's for testing ("pretend to be in Germany") and for apps that know their user's country.
The samples pass it as `-suCountry DE` (iOS), the intent extra `suCountry` (Android), `?country=DE` (web),
`--dart-define=SU_COUNTRY=DE` (Flutter) and `EXPO_PUBLIC_SU_COUNTRY=DE` (React Native).

Flutter and React Native read their storage asynchronously. Their `start()` makes the built-in values usable at
once, then loads the saved ones (step 2) and resolves; it doesn't wait for the network (step 4). A restart with the
same key and storage keeps the current values until the saved ones are loaded, so nothing flashes.

On `200`: parse it, save it and its ETag, then apply it (section 5) and notify listeners if any value changed.
On `304`: nothing changes. On any error: keep the current values and try again at the next trigger.
**SDKs never crash the app and never throw from public APIs.**

## 5. Applying a new payload

- Keys with `apply: "instant"` (or no `apply`) take the new value right away.
- Keys with `apply: "next_launch"` keep the value they had when the app started. The new value is saved and
  used the next time `start()` runs (the next app launch).
- Keys that are new (not in the active payload or defaults) are added right away.
- App fields (`release`, `languages`, `defaultLanguage`, `environment`) update right away.

The simplest correct implementation: at start, the active payload is the cached one. When a download
arrives, save it as the cache, then copy into the active payload only the keys that are not `next_launch`
(and the keys that are new).

## 6. Bundled defaults

The CLI writes a defaults file with exactly the payload shape (section 3), taken from the server at build
time. It makes the app work offline and on the very first launch.

- iOS: `su-defaults.json` in the main bundle (or `options.defaultsURL`).
- Android: `assets/su-defaults.json` (or `options.defaultsAsset`).
- Web: passed in code: `SU.start({ key, defaults: SU_DEFAULTS })` (the CLI generates `SU_DEFAULTS`).
- Flutter and React Native: in code too, `SU.start(key, defaults: suDefaults)` and
  `SU.start({ key, defaults: SU_DEFAULTS })`. One codebase ships to iOS and Android, so the CLI downloads the
  payload for each (`--platform ios,android`, the default for `--dart` and `--react-native`). When they are equal it
  builds in one payload; when a platform rule makes them differ it builds in `{ "ios": payload, "android": payload }`,
  and the SDK picks its platform's (else any).

Images can also be bundled. The CLI can download them into a folder named `su-assets`, one file per asset id:
iOS main bundle `su-assets/<id>`, Android `assets/su-assets/<id>`, web: not bundled. Flutter: a Flutter asset
folder, `assets/su-assets/<id>` by default (`SU.start(…, assetsFolder:)`), declared under `flutter: assets:` in
pubspec.yaml. React Native: Metro only bundles files required by a fixed path, so the generated code lists them,
`SU_ASSETS = { "<id>": require("../assets/su-assets/<id>") }`, and the app passes `assets: SU_ASSETS` to `start()`.

## 7. Language and appearance

- **Language**: the first of the device's preferred languages that the payload's `languages` contains (match the
  full tag first, like `pt-BR`, then the base language, like `pt`). Otherwise `defaultLanguage`.
  Apps can set it: `SU.language = "de"`. The choice is saved and used on the next launch.
  Setting it notifies listeners.
- **Text lookup**: current language → its base language → `defaultLanguage` → `""`.
- **Plural category** for a count:
  - Web: `Intl.PluralRules(language).select(count)`.
  - Android: `android.icu.text.PluralRules.forLocale(locale).select(count)` (the table below in JVM unit tests).
  - Flutter: this table.
  - React Native: `Intl.PluralRules` when the JavaScript engine has it, else this table (Hermes has no `Intl.PluralRules`).
  - iOS: this table (integers only):

    | languages | rule |
    |-----------|------|
    | ja, zh, ko, th, vi, id, ms | always `other` |
    | fr, pt, fa, hi | `one` if n is 0 or 1 |
    | ru, uk, be | `one` if n%10=1 and n%100≠11; `few` if n%10 in 2…4 and n%100 not in 12…14; else `many` |
    | pl | `one` if n=1; `few` if n%10 in 2…4 and n%100 not in 12…14; else `many` |
    | cs, sk | `one` if n=1; `few` if n in 2…4; else `other` |
    | ar | `zero` 0, `one` 1, `two` 2, `few` n%100 in 3…10, `many` n%100 in 11…99, else `other` |
    | he | `one` 1, `two` 2, else `other` |
    | everything else | `one` if n=1, else `other` |

  If the translation has no text for the category, use `other`.
- **Appearance** (colors and images): dark when the system or app is in dark mode, else light.
  iOS colors are dynamic (`UIColor(dynamicProvider:)`). Android reads the current `uiMode`.
  Web follows `prefers-color-scheme`, and `SU.appearance = "light" | "dark" | "auto"` overrides it.
  Flutter follows the platform's brightness and React Native follows `Appearance`; both have the same `SU.appearance`
  override. Flutter colors and images also have `.of(context)`, which follows the app's theme.

## 8. Reading values (runtime API used by generated code)

Lookup for every read: active payload → bundled defaults → the type's fallback below (and log one warning
per key). A layer whose key has a different type than the one requested, or a value the SDK can't use (a bad
color, an enum value not in its own options, a negative size), counts as missing there: go on to the next layer.
An enum key that lists no options (or an empty list) has nothing to check its value against, so any option counts.

| type     | iOS (`SU.shared.…`)                         | Android (`SU.…`)                        | Web (`SU.…`)                       | fallback |
|----------|---------------------------------------------|-----------------------------------------|------------------------------------|----------|
| text     | `string(_:)`, `string(_:args:)`, `plural(_:count:args:)` → `String` | `string(key, vararg args)`, `plural(key, count, vararg args)` → `String` | `string(key, args?)`, `plural(key, count, args?)` → `string` | `""` |
| string   | `constant(_:)` → `String`                   | `constant(key)` → `String`              | `constant(key)` → `string`         | `""` |
| url      | `url(_:)` → `URL?`                          | `url(key)` → `String`                   | `url(key)` → `string`              | `nil` / `""` |
| bool     | `bool(_:)` → `Bool`                         | `bool(key)` → `Boolean`                 | `bool(key)` → `boolean`            | `false` |
| int      | `int(_:)` → `Int`                           | `int(key)` → `Int`                      | `int(key)` → `number`              | `0` |
| float    | `float(_:)` → `Double`                      | `float(key)` → `Double`                 | `float(key)` → `number`            | `0` |
| color    | `color(_:)` → `SUColorValue`                | `color(key)` → `Int` (ARGB for the current mode) | `color(key)` → CSS color string | transparent |
| size     | `size(_:)` → `SUSizeValue`                  | `size(key)` → `SUSizeValue`             | `size(key)` → CSS string (`"16px"`, `"100%"`, `"auto"`); `sizeValue(key)` → raw | `wrap` |
| scale    | `scale(_:)` → `SUScaleValue`                | `scale(key)` → `SUScaleValue`           | `scale(key)` → `object-fit` string | `fit` |
| enum     | `enumValue(_:)` → `String`                  | `enumValue(key)` → `String`             | `enumValue(key)` → `string`        | `""` |
| image    | `image(_:)` → `SUImageValue`                | `image(key)` → `SUImageValue`           | `image(key)` → URL string for the current appearance | none |

**Flutter** (`SU.…`, Dart can't name methods `bool`, `int` or `double`): `string(key, [args])`, `plural(key, count, [args])`,
`constant`, `url` → `Uri?`, `boolean` → `bool`, `integer` → `int`, `float` → `double`, `color` → `SUColorValue`,
`size` → `SUSizeValue`, `scale` → `SUScaleValue`, `enumValue` → `String`, `image` → `SUImageValue`.
**React Native** (`SU.…`): like the web, except `size` → `number | "100%" | "auto"` (`sizeValue` → raw),
`scale` → an `<Image resizeMode>` (`contain`, `cover`, `stretch`, `center`), `image` → an `<Image source>`
(the bundled file from `SU_ASSETS`, else `{ uri }`, else `{}`), and `imageURL` → `string`. The fallbacks are the
table's.

Platform value types:

- **iOS** `SUColorValue`: `uiColor: UIColor` (dynamic light/dark), `color: SwiftUI.Color`, `light: String`, `dark: String`.
  `SUSizeValue`: `enum { case points(CGFloat), fill, wrap }` plus `points: CGFloat?` and `maxLength: CGFloat?`
  (`fill` → `.infinity`). `SUScaleValue`: `enum { fit, fill, stretch, center }` plus `contentMode: UIView.ContentMode`.
  `SUImageValue`: `lightURL: URL?`, `darkURL: URL?`, `url(for: UITraitCollection)`, a loader with memory and disk
  cache (`load() async -> UIImage?`, `load(into: UIImageView)`), and a SwiftUI view `SUImageView(_:scale:)`.
- **Android** `SUSizeValue`: sealed `Points(dp: Float)`, `Fill`, `Wrap`, with `toPx(context): Int` and
  `layoutParam(context): Int` (`MATCH_PARENT` / `WRAP_CONTENT` / px). `SUScaleValue`: enum `FIT, FILL, STRETCH, CENTER`
  with `scaleType`. `SUImageValue`: `lightUrl`, `darkUrl`, `url(context)`, `load(imageView)` with memory and disk cache.
- **Web**: plain strings as in the table. `SU.applyCSSVariables(element = document.documentElement)` sets
  `--su-<key in kebab case>` for every color and size key (for example `--su-primary`, `--su-card-padding`).
  The package exports `SU` and the TypeScript type `SUPayload` (the payload shape; values typed loosely
  enough that the CLI's `SU_DEFAULTS` object literal is assignable to it).
- **Flutter** `SUColorValue` is a `Color` (the variant for the current appearance) with `light`, `dark`,
  `resolve(Brightness)` and `of(context)`. `SUSizeValue`: sealed `SUPoints(value)`, `fill`, `wrap`, with `points`
  (null for fill/wrap) and `dimension` (`double.infinity` for fill, null for wrap). `SUScaleValue`: enum
  `fit, fill, stretch, center` with `boxFit`. `SUImageValue`: `lightId`, `darkId`, `url`, `provider` (an
  `ImageProvider`: bundled asset, then a disk cache, then the server), `of(context)`, and the widget `SUImageView`.
- **React Native**: plain values as above, and the types `SUPayload`, `SUDefaults`, `SUDimension`, `SUResizeMode`,
  `SUImageSource`, `SUStorage`, `SUState`.

Other SDK API (all platforms):

- `start(clientKey, options)`; `refresh()`.
- `language` (get/set), `languages` (available), `release` (number, `0` when only defaults), `environment`.
- `installId` (read only, section 4): iOS `SU.shared.installID`, Android `SU.installId`, Web `SU.installId`.
  Available right after `start()`.
- Change notifications: iOS `SU.shared` is an `ObservableObject` and posts `SU.didChangeNotification`;
  Android `addListener(listener)` / `removeListener(listener)` (called on the main thread);
  Web `onChange(callback)` returns an unsubscribe function.
  Flutter: `SU.changes` (a `Listenable`), `SU.addListener` / `removeListener`, and the widget `SkipUpdateScope`, which
  rebuilds every widget below it (keeping their state) after a change. React Native: `onChange(callback)` like the
  web, and the hook `useSkipUpdate()` (re-renders; returns `{ ready, release, environment, language, languages,
  appearance, isDark }`, a new object after each change).
- `options.debugLogs` turns on logging (off by default).

## 9. Generated code (CLI output)

The CLI turns a payload into constants. Naming:

- Objects: `SUString`, `SUConst`, `SUURL`, `SUBool`, `SUInt`, `SUFloat`, `SUColor`, `SUSize`, `SUScale`, `SUEnum`, `SUImage`.
- Members keep the key name: `SUString.HOME_TITLE`.
- Text with placeholders becomes a function with one `String` parameter per placeholder, in order of first
  appearance: `SUString.WELCOME(name:)`. Plural text takes `count` first: `SUString.CART_COUNT(count:)`.
  Dart uses named, required parameters, like Swift's labels: `SUString.WELCOME(name: 'Sam')`,
  `SUString.CART_COUNT(count: 3)`; a placeholder that is a Dart keyword gets a trailing `_` (`{class}` → `class_`).
- Enums get a type named in PascalCase from the key (`CHECKOUT_STYLE` → `CheckoutStyle`); the generation-time
  value is the fallback when the app gets an option it doesn't know. In Dart it is a top-level `enum` with a `raw`
  field (`CheckoutStyle.bold.raw == "bold"`), options in camelCase.
- Deprecated keys are marked deprecated in the language.

Exact output for the fixtures is in `spec/generated/` (`SU.swift`, `SU.kt`, `su.ts`, `su.js`, `su.dart`,
`su.react-native.ts`, and the defaults file `su-defaults.json`). The Android Gradle plugin makes the same `SU.kt`
and defaults file on every build, with its own first line: `SU.kt` from what's published on Test; the defaults from
Test in debug builds, and from Live in release builds (Test's for keys not on Live yet). It adds the keys in
`su-new-keys.json` next to the module's `build.gradle.kts` that Test doesn't have (section 12), with their values.

## 10. Resolution (backend)

Each key has a **default value** and optional **overrides**. An override has conditions and a value:

- `platforms`: subset of `ios`, `android`, `web` (empty = all)
- `minVersion` / `maxVersion`: inclusive app version range (either side optional)
- `minBuild` / `maxBuild`: inclusive build range (either side optional)
- `countries`: ISO 3166-1 codes, upper case (empty = all). An unknown country matches no list.
- `rollout`: a share of installs in percent, 0.01 to 99.99 (`null` = everyone).

Versions compare numerically by dot-separated parts (`2.10` > `2.9`, missing parts are 0, anything after `-` or `+` is ignored).

**Country** of a request: the `country` query parameter when present (an empty value means unknown), otherwise
the country Cloudflare reports for the IP address (`request.cf.country`; `XX` and `T1` mean unknown). On a Linux
server (`backend/node`) that is the `CF-IPCountry` header of a Cloudflare proxy in front, read only with `TRUST_PROXY`
on; without one the country is unknown.

**Rollout**: an install is inside a rule's rollout when `bucket(key name, id) < rollout`. The bucket is a number
from 0.00 to 99.99: FNV-1a (32-bit) over the UTF-16 code units of `"<KEY_NAME>:<id>"`, then murmur3's 32-bit
finalizer, as an unsigned integer `% 10000 / 100`. The salt is the key name, so each key splits users
differently, and raising a rule's percentage keeps everyone who was already in. A request without `id` is in
no rollout.

For a request, the overrides whose conditions all match are candidates. The most specific one wins:
score = 1 each for platforms, a version range, a build range, countries and a rollout. Ties: the newest
override wins. The panel lists overrides in this order, so the first matching row is the winner.

Requests with `meta=1` (the CLI) use no country and no install id, so country and rollout rules never apply to
the bundled defaults.

For `text`, `color` and `image`, the winning override is merged over the default value
(per language, or per `light`/`dark`), so an override can change one language or only the dark color.
Every other type takes the override's value as is.

## 11. Server API (for your own backends)

Read-only access with a **secret key** (`su_sk_` + 32 lower-case letters and digits), made per app in the panel
(Settings → Server API keys). The key is shown once; the backend stores only its SHA-256. Send it as
`Authorization: Bearer su_sk_…`. Client keys (`su_test_…`, `su_live_…`) are refused here, and there is no CORS:
secret keys belong on servers.

Every endpoint is `GET`, answers JSON with an `ETag` (`If-None-Match` gives `304`), and most take
`environment=live|test|draft` (default `live`; `draft` is the panel's unpublished state). Errors are
`{ "error": { "type", "message" } }` with types `invalid_request` (400), `authentication_error` (401),
`not_found` (404), `method_not_allowed` (405) and `api_error` (500).

| Endpoint | Returns |
|---|---|
| `/v1/app` | name, languages, main language, key count, the release Test and Live have |
| `/v1/keys?type=&tag=&q=` | every key: type, description, tags, value, plural, options, apply, deprecated, rules |
| `/v1/keys/{name}` | one key |
| `/v1/values?platform=&version=&build=&country=&id=&language=` | values for one user with every rule applied (section 10); with `language`, texts as plain strings |
| `/v1/texts?language=&tag=` | every text in one language (falling back to the main language; `fallbacks` lists those) |
| `/v1/texts/{name}?language=&count=&<placeholder>=` | one text, placeholders filled and the plural form picked (`Intl.PluralRules`) |
| `/v1/translations?tag=` | per language: total, translated, missing, percent, missing keys, words left |
| `/v1/translations/export?format=&language=&tag=&missing=` | a file in one of the import/export formats |
| `/v1/releases?limit=` | releases, newest first, and which environments use them |

The panel's API docs page documents each endpoint with examples, and can run them ("Try it") for the signed-in user.

## 12. AI access (for AI coding tools)

AI coding tools (Claude Code, Cursor, VS Code, Claude Desktop, Windsurf…) use SkipUpdate through `skipupdate mcp`, an MCP
server in the CLI (`cli/mcp.mjs`) that runs on the developer's computer. It finds, reuses and adds keys while the
AI writes code, and keeps the generated code up to date. Nothing here can publish.

**AI keys.** Made by a person in the panel (their name → AI access): `su_ai_` + 32 lower-case letters and digits,
shown once as a URL like a client key (`https://su_ai_…@your-server`). The backend stores only its SHA-256. A person
can have 10. Each key is either `read` (look only) or `draft` (look and make unpublished changes).

**Rules.** A request with an AI key acts as the key's person, with their role ("Roles" under "How it works" in DETAILS.md):
an editor's AI can change values but not add keys. On top of that:

- No publishing, and no deleting, renaming, or changing a key's type, plural, apply or deprecated state.
- Values and descriptions that look like secrets (private keys, API keys, tokens, passwords) are refused with
  `looks_like_secret`: every app gets the values and anyone can read them.
- A `read` key gets `read_only` (403) for changes. Each key may make 200 changes an hour (`rate_limited`, 429).
- Changes are logged in the activity with `via` (the tool's name from `X-SU-Client`), and set the key's
  `aiChangedAt` (shown "by AI" in the panel) until a person saves the key or publishes.

**Endpoints.** `Authorization: Bearer su_ai_…`, optionally `X-SU-Client: <tool name>`. JSON; errors are
`{ "error": { "type", "message" } }`.

| Endpoint | Does |
|---|---|
| `GET /ai/v1/me` | the person, the key's access, what it may do (`addKeys`, `changeValues`, `publish: false`), the apps |
| `GET /ai/v1/apps/{app}/keys` | every key as stored (section 1 values, rules), with `test` and `live` each `published`, `changed` or `not_published`, `released`, `updatedAt`, `aiChangedAt`, and `onTest` / `onLive` (`value`, `rules` count, `deprecated`) when that environment has an older version |
| `POST /ai/v1/apps/{app}/keys` | add a key: `name`, `type`, `value`, `description`, `tags`, `plural`, `options`, `apply` |
| `PATCH /ai/v1/apps/{app}/keys/{NAME}` | change `value` (texts per language: languages left out stay, `null` removes one), `description`, `tags`, `addOptions`; `expectedUpdatedAt` gives `conflict` (409) when someone changed the key since |
| `POST /ai/v1/apps/{app}/keys/{NAME}/rules` | add a rule (section 10 conditions and a value), for example `{ "minVersion": "2.4", "value": … }` so only new app versions get a change |
| `GET /ai/v1/apps/{app}/payload?platform=&version=&build=&values=` | `{ payload, newKeys, unpublishedChanges }` for generating code: `payload` (section 3 shape, `environment: "draft"`, `release: 0`) has every current key, so code can use keys made just now, but its values and rules are what's published (Live's, else Test's), so a build never ships unpublished changes. Keys never published (`newKeys`) use their current values; `unpublishedChanges` lists the keys whose changes aren't built in. `values=current` uses every key's current value instead |

**`skipupdate mcp`.** Speaks MCP (JSON-RPC 2.0, one message per line on stdin/stdout) with the AI key in `SKIPUPDATE_KEY`.
Its tools: `skipupdate_status`, `link_project`, `find_keys`, `get_key`, `ensure_text`, `ensure_value`,
`change_value`, `check_code`, `generate_code`. A project is linked by `skipupdate.json` in its folder (`app`,
`appName`, `platform` (`ios`, `android`, `web`, `flutter` or `react-native`), and the paths `swift`, `kotlin` +
`kotlinPackage`, `ts`, `js`, `dart`, `importFrom`, `defaults`, `assets`, plus an optional `version` and, for Flutter and
React Native, `platforms` (default `["ios", "android"]`)); it has no secrets. Generated files are written only inside the project.
Android apps with the Gradle plugin (a Gradle build file that applies `com.skipupdate`, or has a `skipupdate { }`
block) need no paths: their build makes `SU.kt`, the defaults and the images. There the server writes only
`su-new-keys.json` next to that build file: `{ "about", "defaultLanguage", "keys" }`, with the payload entries of the
keys that were never published, so code can use them before they're on Test. It deletes the file when there are none,
and asks for old generated files (`SU.kt`, `su-defaults.json`, `su-assets`) to be deleted, since the plugin stops the
build while they're there.
`ensure_text` and `ensure_value` reuse a key with the same text or value (never a deprecated one), never change an
existing key, and add new keys as unpublished changes; each result says how to use the key in code (`use`) and
what to tell the person (`warnings`). Generated code and built-in values come from the payload endpoint above, so
`link_project` and `generate_code` say which values they built in and which existing files they replaced.
`check_code` finds generated constants (`SUString.X`…) and runtime reads (`SU.shared.string("X")`, `SU.int("X")`,
`su.constant("X")`…), and groups its warnings by kind, naming every key and place.

**`skipupdate connect <tool>`** checks an AI key and adds `skipupdate mcp` to a tool's settings, with the full path to node:
`claude-code` (runs `claude mcp add --scope user`), `cursor` (`~/.cursor/mcp.json`), `vscode` (the user
`mcp.json`), `claude-desktop` (`claude_desktop_config.json`), `windsurf` (`~/.codeium/windsurf/mcp_config.json`),
or `show` (prints the settings). It keeps a `.bak` of a file it changes. The server offers the CLI for download at
`/cli/skipupdate.mjs` and `/cli/mcp.mjs`.


## 13. Workspaces and the demo server

**Workspaces.** Every person and every app belongs to one workspace, and people see only their own workspace's
apps and people. A normal install has one, `main`: everything made before workspaces existed is in it, and the
first visitor (setup) becomes its admin. Any app route (`/api/apps/{app}/…`, `/ai/v1/apps/{app}/…`) checks the app
is in the signed-in person's workspace before anything else and answers 404 otherwise, exactly like an unknown id.
App keys and secret keys belong to one app, so `/v1` needs no workspace check.

**Moving apps.** `GET /api/workspace/export` (admins) downloads every app of the workspace as one JSON file
(`format: "skipupdate-export"`, `version: 1`): per app its name, languages, tag colors, keys (with rules) and images
(base64, with their content-hash ids). `POST /api/workspace/import` adds those apps as new apps with new Test and
Live keys; everything comes in as unpublished changes, releases stay behind. An image whose bytes don't match its id
is refused, and a failed import leaves nothing behind.

**The demo server** is the same Worker with `DEMO = "1"` (`wrangler.toml`, `[env.demo]`). It has no setup; instead
`POST /api/signup { username, password, turnstile }` makes a workspace (`kind: "demo"`) with one admin, signed in at
once. Usernames are 3–32 lower-case letters, digits, `.`, `_` and `-`, unique across the server, and are what people
sign in with. When the server has a Turnstile secret, sign-up checks the Turnstile token (a bot check). A network
(IP address, kept only as a hash) can make 5 demos an hour and 10 a day, and `MAX_DEMOS` (default 500) can be open
at once. Each sign-up also adds one to `signups:<YYYY-MM-DD>` (UTC) in `demo_state`, which the hourly job never
deletes: the number of demos made each day.

Each demo starts with the Shop sample (the keys and images in `spec/fixtures`, three rules), published to Test, and
ends `expiresAt`, 7 days after sign-up. After that its people can't sign in, its AI keys stop working, and the hourly
job deletes the workspace: its people (with their AI keys), apps (with keys, rules, releases, images, activity and
secret keys) and every image no other app uses. A demo can also go sooner, when the server gets full (below).
`/api/session` shows `workspace: { kind, expiresAt, sampleAppId, limits, usage: { apps } }` to people in a demo, and
`demo: { signUp, days, turnstileSiteKey, limits }` to visitors.

| Demo limit | |
|---|---|
| apps | 2 |
| keys per app | 100 (also through import) |
| languages per app | 3 |
| rules per key | 10 |
| images | no uploads (`imageUploads: false`): the Shop sample's three images can be used in any app, also through import; a link to a picture goes in a URL key |
| releases per app | 50 |
| room per app | 2 MB: keys, rules and releases together (`bytesPerApp`); a new key, rule, edit, import or release that doesn't fit is refused, and deleting still works |
| import files | 500 KB |
| AI keys per person, secret keys per app | 2 |
| requests | 60 a minute per app key, secret key and AI key (per IP address for images); more answer 429 |
| people | 1 (no inviting) |

**Making room.** The hourly job also keeps the server from filling up. When more than 80% of `MAX_DEMOS` are open,
or the database is past 80% of `DEMO_DB_MB` (default 500, the free plan's size per database), it deletes the oldest
demos the same way as expired ones, until 70% are left. A demo less than a day old is never deleted this way. For the
size, it reads the database's size (`meta.size_after`) and deletes the share of demos above 70%. A SQLite file
doesn't shrink when rows go (the free pages are used again), so the job keeps the size it acted on (`room_mark` in
the `demo_state` table, migration 0007) and acts again only when the file has grown another 0.5% of `DEMO_DB_MB`, or
after it was below 70%. The demo server has no files bucket (R2) at all, so nothing on it can be billed: the Shop
sample's three images are part of the Worker (`backend/src/files.ts`), and Workers and D1 on the free plan stop at
their limits instead of charging. The landing
page and the demo banner say a demo is deleted after 7 days "or sooner if the demo server gets full".

On the demo server `/` is the landing page (`panel/landing.html`, the only page whose security policy allows the
Turnstile script and frame); the panel is at `/app` everywhere, and normal installs also show it at `/`. With
`WEB_ANALYTICS_TOKEN` set (demo server only, and never when the address is localhost), `/` and `/app` also get
Cloudflare Web Analytics' script, and their security policy allows it (`static.cloudflareinsights.com`,
`cloudflareinsights.com`); the demo sends `/app` through the Worker for this (`run_worker_first`). The panel's
live preview frames `/preview/` (the web sample with the web SDK, copied by `backend/scripts/copy-files.mjs`), the
only path other pages of the same site may frame.

## 14. Build files (the plugins)

SkipUpdate's plugins make one code file per app, so an app needs nothing else: no `SU.start` in its code, and on
Android, the web and React Native no command to run after publishing, since the file is made each time the app runs
or builds. On iOS and Flutter you make it again after publishing new keys (a right-click in Xcode, or
`dart run skipupdate`). The file holds:

- `SUString`, `SUColor`, … (section 9) for every key on Test, plus the keys in `su-new-keys.json` (section 12) that
  Test doesn't have;
- the values built in for development: Test's, plus those new keys;
- the values built in for release builds: Live's, plus Test's for keys not on Live yet, plus the new keys;
- both client keys, and the code that starts SkipUpdate with the right one. Release builds leave Test's values and
  key out.

| | Made by | File | Keys in | Development or release |
|---|---|---|---|---|
| Android | the Gradle plugin `com.skipupdate`, each build | `SU.kt` and the defaults (section 9) | `skipupdate { }` in the module's `build.gradle.kts` | the build variant |
| Web | the Vite plugin `skipupdate/vite`, each `vite` and `vite build` | `src/su.ts` (`src/su.js` without TypeScript) | `skipupdate({ testKey, liveKey })` in vite.config | `const LIVE = false;` on disk; the plugin makes it `true` in what `vite build` bundles |
| React Native | the Metro plugin `skipupdate-react-native/metro`, each time Metro starts | `src/su.ts` (`src/su.js`), images in `assets/su-assets` | `withSkipUpdate(config, { testKey, liveKey })` in metro.config.js | `__DEV__` |
| iOS | the Xcode plugin `SkipUpdatePlugin` (in Xcode, right-click the project → SkipUpdatePlugin) | `SU.swift` next to `skipupdate.json`, or at its `"swift"` (from that folder) | each `skipupdate.json` with a `"testKey"` in the Xcode project's folder or up to 3 folders below (not in hidden folders, `build`, `DerivedData`, `Pods`, `Carthage`, `node_modules`): `{ "testKey", "liveKey" }`; `"autoStart": false` leaves the start to the app | `#if DEBUG` |
| Flutter | `dart run skipupdate` (with `--test-key` and `--live-key` the first time) | `lib/su.dart`, or skipupdate.json's `"dart"`; images in skipupdate.json's `"assets"`, else in `assets/su-assets` when pubspec.yaml lists it (it's never changed) | `skipupdate.json` next to pubspec.yaml, where the command saves them: `{ "testKey", "liveKey" }` | `kDebugMode` |

The file starts the SDK by itself: the web and React Native files call `startSkipUpdate()` when they're first
imported (`autoStart: false` leaves that to the app), the Swift file when the app first reads a value, and Flutter
apps pass it to the scope: `runApp(const SkipUpdateScope(start: startSkipUpdate, child: MyApp()))`.

**Combining.** From the payloads for the app's platforms (`web`, `ios`, or `ios` and `android` for React Native and
Flutter) and `su-new-keys.json`:

- the code comes from Test's payload for the first platform, plus the new keys Test doesn't have (Test's entry wins);
- development values: per platform, Test's payload plus the new keys;
- release values: per platform, Live's payload; a key on Test but not on Live gets Test's entry; then the new keys.
  Without a live key (only allowed in development) they are Test's;
- when every platform's values are the same, the file has one payload, else one per platform (section 6); like the
  defaults file, the built-in values have no descriptions or tags.

Warnings: nothing on Test yet (no keys in the code); and for release builds only, nothing on Live yet, keys not on
Live yet, and keys from `su-new-keys.json` that aren't published yet.

**Downloads.** `GET {base}/v1/config?platform=&version=&build=&meta=1` with `Authorization: Bearer <token>`,
`X-SU-SDK: <maker>/<version>` (`vite`, `metro`, `xcode`, `dart`, `gradle`, `mcp`) and `If-None-Match`. On the web
`version` is package.json's, and in React Native the `version` option or app.json's `expo.version`; those files pass
the same version to `SU.start`, so the app asks for the values it has built in. On iOS and in Flutter it's
`skipupdate.json`'s `"version"` and `"build"`, else the Xcode project's `MARKETING_VERSION` and
`CURRENT_PROJECT_VERSION` (the first ones in the nearest `.xcodeproj` at or above `skipupdate.json`) or pubspec.yaml's
`version` (the build after its `+`): what the SDK sends too. Each answer is saved as `<cache>/<the first 20 hex digits of sha256(base + " " + token + " " + platform)>.json`: the ETag, a
newline, then the body. A 304 uses the saved copy, a 404 means nothing is published there, a 401 means the key is
unknown. When the server can't be reached the saved copy is used with a warning; with no saved copy it's a problem,
unless the file made earlier is there: then it stays. Images: `GET {base}/v1/assets/<id>`, saved as
`<cache>/assets/<id>`. The cache is `node_modules/.cache/skipupdate` (web, React Native), `.dart_tool/skipupdate`
(Flutter), or the plugin's work folder (iOS).

**Safety.** Keys are checked (an http(s) address with a `su_test_` or `su_live_` token, and not swapped). Release
builds need the live key: Android release variants, `vite build` (unless `live: false`, for a test site), and Metro's
store bundles (`--dev false`, `expo export`). A plugin only writes over a file that starts with
`// Generated by SkipUpdate`, so it never replaces one of yours.

**Exact output.** `cli/build.mjs` is the reference: `spec/generated/build/` has what it makes from
`spec/fixtures/build/` (`test.json`, `test-android.json`, `live.json`, `su-new-keys.json`): `su.ts` and `su.js`
(web), `su.react-native.ts`, `SU.swift` and `su.dart`. The Xcode plugin and `dart run skipupdate` make the same bytes.

**AI tools.** For these apps `skipupdate mcp` (section 12) writes `su-new-keys.json` where the plugin reads it (next
to vite.config, metro.config.js or `skipupdate.json`), and makes the file the same way when it can read the keys
(written as text in vite.config or metro.config.js, or in `skipupdate.json`), so code can use a new key at once. The
Vite and Metro plugins also make the file again when `su-new-keys.json` changes while they run.
