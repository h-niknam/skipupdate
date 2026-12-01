# Shop: the SkipUpdate Flutter example

The same small "Shop" screen as the iOS, Android and web samples, in Flutter, using every key type. Every value
comes from `lib/su.dart`, the CLI's generated code for the fixture app (`spec/generated/su.dart`, copied unchanged),
and the banner's images are built in (`assets/su-assets/`), so it works offline too.

```bash
cd sample-flutter
flutter run --dart-define=SU_KEY="<Test key>"            # pick the iPhone simulator, an emulator or Chrome
```

- Without `SU_KEY` it shows its built-in values.
- More `--dart-define`s: `SU_VERSION=2.1` and `SU_BUILD=7` (instead of pubspec.yaml's `1.0.0+1`), `SU_COUNTRY=DE`.
- Android emulator: the app reaches your computer's `localhost` after `adb reverse tcp:8788 tcp:8788`. Debug builds
  allow plain `http://` to localhost only (`android/app/src/debug/res/xml/network_security_config.xml`); iOS allows
  local networking (`NSAllowsLocalNetworking` in `ios/Runner/Info.plist`).

Try it without a server of your own: `node spec/mock-server.mjs --port 8794` serves the fixture app (key
`http://su_test_abcdefgh12345678@localhost:8794`). `curl -X POST "localhost:8794/__fixture?name=payload-v2"` publishes
"release 2": pull to refresh, and texts, colors, sizes, the banner and the checkout change right away; the promo text
changes after a relaunch. With the real backend, `node backend/test/samples.ts v1|v2` does the same for the "Shop"
app the smoke test makes.

`flutter test` checks the screen with its built-in values, a language switch and dark mode.
