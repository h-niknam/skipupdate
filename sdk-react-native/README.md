# SkipUpdate for React Native

Change your React Native app's texts, colors, sizes, images, flags and numbers from the SkipUpdate panel, without
an app update. Plain TypeScript with no native code, so it works in Expo (also in Expo Go) and in bare React Native
0.72 or later. It works with skipupdate.com and with your own SkipUpdate server: the key carries the server's address.

```tsx
<Text>{SUString.HOME_TITLE}</Text>
<Text>{SUString.CART_COUNT(3)}</Text>                       {/* "3 items", "3 Artikel", "3 товара" */}
<Pressable style={{ backgroundColor: SUColor.PRIMARY, padding: SUSize.CARD_PADDING }} />
<Image source={SUImage.HOME_BANNER} resizeMode={SUScale.BANNER_SCALE} />
```

## 1. Add the package

The SDK, plus AsyncStorage, where it keeps its values between launches:

```bash
npm install skipupdate-react-native
npx expo install @react-native-async-storage/async-storage    # bare React Native: npm install it
```

Working on the SDK itself? Install this folder instead (`npm install ../sdk-react-native`, after `npm run build`
here) and let Metro look at it, as `sample-react-native/metro.config.js` does.

## 2. Add the Metro plugin

In `metro.config.js`, with your keys from the panel (Settings → Keys for your apps):

```js
const { getDefaultConfig } = require("expo/metro-config"); // bare React Native: @react-native/metro-config
const { withSkipUpdate } = require("skipupdate-react-native/metro");

const config = getDefaultConfig(__dirname);

module.exports = withSkipUpdate(config, {
  testKey: "https://su_test_…@skipupdate.com",
  liveKey: "https://su_live_…@skipupdate.com",
});
```

Each time Metro starts (`npx expo start`, and the bundle step of a store build), the plugin downloads your values and
writes `src/su.ts` (`src/su.js` without TypeScript): a constant for every key on Test (`SUString`, `SUColor`, …), the
values and images built into the app (the images go in `assets/su-assets`), so it works offline and on the very first
launch, and the code that starts SkipUpdate. `__DEV__` picks: development has Test's values and the Test key; store
builds get Live's values and the Live key, and leave Test's out. It reads both iOS and Android: when a platform rule
makes their values differ, the file holds one set per platform and the SDK picks the right one. Commit `src/su.ts` and
`assets/su-assets` with your code.

## 3. Use it

```tsx
import { useSkipUpdate } from "skipupdate-react-native";
import { SUString } from "./src/su";

export default function App() {
  const su = useSkipUpdate();               // re-renders when values change
  if (!su.ready) return null;               // a few milliseconds: the values saved on the device are loading
  return <Text>{SUString.HOME_TITLE}</Text>;
}
```

- Importing `./src/su` starts SkipUpdate. The built-in values are there right away; it then loads what's saved on the
  device (the last download, the install id, the language choice) without waiting for the network. It downloads in
  the background, again when the app comes back to the foreground, and every 5 minutes while the app is open.
- Every component that shows SkipUpdate values calls `useSkipUpdate()`, so it re-renders after a download, a
  language change or light/dark. Outside React: `SU.onChange(callback)` returns an unsubscribe function.
- The bundle step of a store build (`--dev false`, `expo export`, EAS) needs the `liveKey`, and tells you about keys
  that aren't on Live yet.
- AI tools with the SkipUpdate MCP server add keys to `su-new-keys.json` next to metro.config.js; the plugin adds them
  to `src/su.ts` until they're published. Commit that file too.

| Plugin option | |
|---|---|
| `file` | Where the file goes, from the project folder. Default `src/su.ts` |
| `assets` | Where the images built in go. Default `assets/su-assets` |
| `version` | The app's version, for version rules. Default: `expo.version` in app.json (bare React Native: give it here) |
| `autoStart: false` | Start SkipUpdate yourself: call `startSkipUpdate()` from `./src/su`, or `SU.start` with the options below |
| `offline: true` | Use the values from the last download instead of asking the server |

Without the plugin, make the code with the CLI (`npx skipupdate pull --key "<Test key>" --react-native src/su.ts
--assets assets/su-assets`) and call `SU.start({ key, defaults: SU_DEFAULTS, assets: SU_ASSETS, storage: AsyncStorage })`
yourself, with the Test key in debug builds and the Live key in release builds.

## Reading values

| Key type | Generated | Gives you |
|---|---|---|
| Text | `SUString.HOME_TITLE`, `SUString.WELCOME("Sam")`, `SUString.CART_COUNT(3)` | `string` in the current language, placeholders filled, the right plural form |
| Constant text, URL | `SUConst.SUPPORT_EMAIL`, `SUURL.TERMS_URL` | `string` |
| Flag | `SUBool.NEW_CHECKOUT` | `boolean` |
| Whole number, Decimal | `SUInt.MAX_ITEMS`, `SUFloat.PRICE_FACTOR` | `number` |
| Color | `SUColor.PRIMARY` | a color string for the current light/dark: `"#0A66FF"`, or `"rgba(…)"` with alpha |
| Size | `SUSize.CARD_PADDING` | for styles: a number (dp), `"100%"` (fill) or `"auto"` (wrap) |
| Scale type | `SUScale.BANNER_SCALE` | an `<Image resizeMode>`: `"contain"`, `"cover"`, `"stretch"` or `"center"` |
| Choice | `SUEnum.CHECKOUT_STYLE` | a string union, like `"bold"`. An option this app version doesn't know gives the one it was built with |
| Image | `SUImage.HOME_BANNER` | an `<Image source>`: the bundled image (from `SU_ASSETS`), else `{ uri }` (React Native caches it), else `{}` |

Without the generated code: `SU.string("HOME_TITLE")`, `SU.plural("CART_COUNT", 3)`, `SU.bool(…)`, `SU.int(…)`,
`SU.float(…)`, `SU.color(…)`, `SU.size(…)` and `SU.sizeValue(…)` (raw), `SU.scale(…)`, `SU.enumValue(…)`,
`SU.image(…)` and `SU.imageURL(…)`, `SU.constant(…)`, `SU.url(…)`. Nothing throws: a missing or broken value falls
back to the built-in one, then to an empty value.

## Language, light and dark

- `SU.language` is the language texts are shown in: the first of the device's languages the app has, else the
  main language. `SU.language = "de"` picks one and remembers it; `null` follows the device again. The device's
  languages come from React Native (iOS's preferred languages, Android's locale); with expo-localization or
  react-native-localize, pass them: `languages: () => getLocales().map((l) => l.languageTag)`.
- Plural forms: Hermes has no `Intl.PluralRules`, so the SDK has the CLDR rules for the common languages built in
  (the same table as the iOS SDK). With a polyfill or JSC it uses `Intl.PluralRules`.
- Colors and images follow the system's light or dark mode (`Appearance`). Apps with their own switch set
  `SU.appearance = "dark"` (or `"light"`, `"auto"`). `useSkipUpdate().isDark` tells which one is in use.

## Options

With `autoStart: false` or without the plugin, you call `SU.start` yourself:

```ts
SU.start({
  key, defaults: SU_DEFAULTS, assets: SU_ASSETS, storage: AsyncStorage,
  version: "2.1.0", build: "45", // for version and build rules (default "0.0.0" and "0")
  country: "DE",                 // pretend to be in Germany; default: the country of the IP address
  platform: "ios",               // default: Platform.OS (other platforms send "web")
  refreshInterval: 600,          // seconds, minimum 30
  debugLogs: true,               // what the SDK does, in the console
});
```

Also `SU.refresh()` (pull to refresh), `SU.release` (0 while only the built-in values are used), `SU.environment`
and `SU.installId` (a random id, only used for "10% of users" rules).

**MMKV instead of AsyncStorage:** `storage: { getItem: (k) => mmkv.getString(k) ?? null, setItem: (k, v) => mmkv.set(k, v), removeItem: (k) => mmkv.delete(k) }`.

## This package's tests

```bash
cd sdk-react-native && npm install && npm test
```

They run in Node with stand-ins for React and React Native, on the spec's fixtures, and on the generated
`spec/generated/su.react-native.ts` (the CLI's) and `spec/generated/build/su.react-native.ts` (the Metro plugin's),
run as they are and type-checked against `dist/index.d.ts`. The Metro plugin's tests make files in temporary
project folders, against a local server.
