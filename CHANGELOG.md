# Changelog

All packages share one version: `skipupdate` (web and the CLI) and `skipupdate-react-native` on npm, `skipupdate` on
pub.dev, `com.skipupdate:skipupdate-android` on Maven Central, and the SkipUpdate Swift package (this repository's
tags).

## Unreleased

- The server also runs on any Linux server: `docker run -p 8788:8788 -v skipupdate:/data ghcr.io/h-niknam/skipupdate`,
  or `npm start` in `backend/` with Node.js 22.18 or newer. The same code as on Cloudflare, with the database in one
  SQLite file and the images in a folder (`backend/node/`). Cloudflare works as before.
- Android: Android Studio's Compose previews and JVM unit tests show the built-in values instead of empty texts. The
  app doesn't start there, so the Gradle plugin also puts the values in debug builds' code, and the SDK reads them
  until it starts.
- Flutter: widget tests and previews without `SkipUpdateScope` show the built-in values instead of empty texts: the
  generated `su.dart` reads through `SU.builtIn(suDefaults)`.
- Demo server: with `WEB_ANALYTICS_TOKEN` set, the landing page and the panel count visits with Cloudflare Web
  Analytics (no cookies), and the number of demos made each day is kept after the demos are deleted.
- The npm release step logs verbosely, so a failed trusted-publishing sign-in says why.

## 0.2.0

- Android: a Gradle plugin, `id("com.skipupdate")`, sets SkipUpdate up in one step: the plugin and your two keys in
  `app/build.gradle.kts`. On every build it adds the SDK, makes `SU.kt` from what's on Test (no CLI, no Node.js),
  builds in the values and images (Test's in debug builds, Live's in release builds) and puts the build's key in the
  manifest. The Guide's Android setup is now 2 steps instead of 5.
- Android: the SDK starts by itself when the app has a key in its manifest (the plugin puts it there), and
  `SU.start(context)` starts it with that key later when `autoStart = false`. Jetpack Compose screens redraw by
  themselves when values change, so `rememberSkipUpdate()` isn't needed anymore.
- Android: apps can compile against API 33 or newer. 0.1.x asked for `compileSdk` 36.
- Web: a Vite plugin, `skipupdate/vite`, sets SkipUpdate up in one step: `skipupdate({ testKey, liveKey })` in
  vite.config. Each time the app runs or builds it makes `src/su.ts` from what's on Test, with the values built in and
  the code that starts SkipUpdate: Test's values and key while you work, Live's in `vite build` (which leaves Test's
  out). No CLI to run, and no `SU.start` in the app's code.
- React Native: a Metro plugin, `withSkipUpdate(config, { testKey, liveKey })` from `skipupdate-react-native/metro`,
  does the same each time Metro starts: `src/su.ts` with the values and images built in (`__DEV__` picks Test or
  Live), and the code that starts SkipUpdate, with AsyncStorage when the app has it and the version from app.json.
- iOS: an Xcode command plugin, `SkipUpdatePlugin`, makes the code without the CLI (no Node.js): put your two keys
  in `skipupdate.json` in the app's folder, then in Xcode right-click the project → SkipUpdatePlugin. It writes
  `SU.swift` next to it, with the values built in (Test's in debug builds, Live's in release builds) and the code that
  starts SkipUpdate the first time the app reads a value: no su-defaults.json and no `SU.start` in the app anymore.
- iOS: SwiftUI views redraw by themselves when values change on iOS 17 and newer, so
  `@ObservedObject private var su = SU.shared` is only needed on iOS 15 and 16. `SUOptions(defaultsJSON:)` takes the
  built-in values as text.
- Flutter: `dart run skipupdate --test-key … --live-key …` makes `lib/su.dart` (no Node.js) and saves the keys in
  `skipupdate.json`, so next time it's just `dart run skipupdate`. The file has a constant for every key on Test, the
  values built in (Test's in debug builds, Live's in release builds) and `startSkipUpdate()`, which
  `SkipUpdateScope(start: startSkipUpdate, child: …)` calls: `main()` needs no `await SU.start(…)` anymore. The
  images are built in too when pubspec.yaml lists `assets/su-assets/`.
- MCP: in Android apps with the Gradle plugin, web apps with the Vite plugin, React Native apps with the Metro plugin
  and iOS apps with the Xcode plugin, the AI keeps `su-new-keys.json` up to date (the keys that aren't published yet)
  and the plugins add those keys to the code, so it can use new keys right away. With the keys written in vite.config
  or metro.config.js, it also makes `src/su.ts` itself, the way the plugin does; in iOS apps with the Xcode plugin,
  `SU.swift`; and in Flutter apps where `dart run skipupdate` ran, `lib/su.dart`, the way the command does.
- Spec: section 14 describes the build files, with the exact output in `spec/generated/build`.

## 0.1.1

- Android: the package now asks for Kotlin's 2.1 standard library instead of 2.4, so it builds in apps on Kotlin 2.0
  to 2.3, like a new Android Studio project. In those apps, 0.1.0 failed with "Module was compiled with an
  incompatible version of Kotlin".
- Panel: the Guide has a new chapter, "Connect your app": the setup for each platform, step by step, with the app's
  own keys already in the code.
- The other packages have no changes besides the version number.

## 0.1.0

First release: the panel and server (Cloudflare Workers, D1, R2), SDKs for iOS, Android, Flutter, React Native and
the web, the CLI (`skipupdate pull`) and the MCP server for AI coding tools (`skipupdate connect`).
