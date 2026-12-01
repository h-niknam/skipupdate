# Shop: the SkipUpdate React Native example (Expo)

The same small "Shop" screen as the iOS, Android and web samples, in React Native with Expo, using every key type.
Every value comes from `src/su.ts`, the CLI's generated code for the fixture app
(`node cli/skipupdate.mjs pull --react-native src/su.ts --assets assets/su-assets`), and the banner's images are bundled
(`SU_ASSETS`), so it works offline too.

```bash
cd sdk-react-native && npm install && npm run build && cd ..
cd sample-react-native && npm install
EXPO_PUBLIC_SU_KEY="<Test key>" npx expo start             # then press i (iOS simulator) or a (Android emulator)
```

- It runs in Expo Go (no native build needed): the SDK has no native code, and Expo Go has AsyncStorage.
- Without `EXPO_PUBLIC_SU_KEY` it shows its built-in values.
- More: `EXPO_PUBLIC_SU_VERSION=2.1` and `EXPO_PUBLIC_SU_BUILD=7` (instead of app.json's version and build),
  `EXPO_PUBLIC_SU_COUNTRY=DE`.
- Android emulator: the app reaches your computer's `localhost` after `adb reverse tcp:8788 tcp:8788`.
- `package.json` uses the SDK from `../sdk-react-native` (`npm run start` builds it first), and `metro.config.js`
  lets Metro find it. An app that installs the SDK from npm needs neither.

Try it without a server of your own: `node spec/mock-server.mjs --port 8794` serves the fixture app (key
`http://su_test_abcdefgh12345678@localhost:8794`). `curl -X POST "localhost:8794/__fixture?name=payload-v2"` publishes
"release 2": pull to refresh, and texts, colors, sizes, the banner and the checkout change right away; the promo text
changes after a relaunch.

`npm run typecheck` checks the app and the generated code against React Native's types.
