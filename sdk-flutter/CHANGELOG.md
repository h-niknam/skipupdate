## 0.2.0

- `dart run skipupdate` makes `lib/su.dart` from your two keys, saved in `skipupdate.json` the first time: a constant
  for every key on Test, the values built in (Test's in debug builds, Live's in release builds) and
  `startSkipUpdate()`, which starts SkipUpdate with the right key. No Node.js. It builds the images in too when
  `pubspec.yaml` lists `assets/su-assets/`, keeps the last download for offline (`--offline`), adds the keys AI tools
  made (`su-new-keys.json`), and only writes over a file SkipUpdate made.
- `SkipUpdateScope(start: startSkipUpdate, child: …)` starts SkipUpdate, and the first frame waits until the values
  saved on the device are loaded (2 seconds at most). So `main()` needs no `await SU.start(…)` anymore.
- `SU.testStorage` and `SU.testHttpClient`, for tests of code that calls `SU.start` itself, like `startSkipUpdate()`.

The CLI's `lib/su.dart` and `await SU.start(…)` before `runApp` still work. See also the
[changelog](https://github.com/h-niknam/skipupdate/blob/main/CHANGELOG.md) for the other packages.

## 0.1.1

No changes in the Flutter package. This version fixes the Android SDK for apps on Kotlin 2.0 to 2.3; see the
[changelog](https://github.com/h-niknam/skipupdate/blob/main/CHANGELOG.md).

## 0.1.0

First release. All SkipUpdate packages share one version; see the
[changelog](https://github.com/h-niknam/skipupdate/blob/main/CHANGELOG.md).
