# SkipUpdate for Android

Change your Android app's texts, colors, sizes, images, flags and numbers from the SkipUpdate panel, without an app
update. It works with skipupdate.com and with your own SkipUpdate server: the key carries the server's address. Android 7.0 (API 24) or later and Kotlin 2.0 or later; nothing else besides Kotlin's standard
library.

## 1. Add the Gradle plugin

In `app/build.gradle.kts`, add the plugin and your two keys (from the panel: Settings → Keys for your apps). Then
sync.

```kotlin
plugins {
    // …your other plugins
    id("com.skipupdate") version "0.2.0"
}

skipupdate {
    testKey = "https://su_test_…@your-server"   // debug builds
    liveKey = "https://su_live_…@your-server"   // release builds
}
```

That's all the setup. On every build, the plugin:

- adds the SDK, `com.skipupdate:skipupdate-android` of the same version, from Maven Central;
- makes `SU.kt`, with a constant for every key on Test (`SUString`, `SUColor`, …). No CLI, no Node.js;
- builds in the values and images, so the app works offline and on the very first launch: Test's in debug builds,
  Live's in release builds (and Test's for keys that aren't on Live yet, with a warning);
- puts the build's key in the manifest, and the SDK starts by itself when the app starts: no `Application` class.

The keys only read, and they ship inside the app anyway, so commit them. Builds without internet (or with
`--offline`) use the last download. It needs the Android Gradle plugin 8.6 or newer and `compileSdk` 33 or newer.

## 2. Show values

```kotlin
@Composable
fun Greeting() {
    Text(SUString.HOME_TITLE)
}
```

Read values anywhere: `SUString.HOME_TITLE`, `SUString.CART_COUNT(3)`, `SUColor.PRIMARY`, `SUBool.NEW_CHECKOUT`…
With Jetpack Compose, screens redraw by themselves when values change (a new release, the language, light/dark).
With views, `SU.addListener { … }` runs on the main thread when they change: set the text again there.

Android Studio's previews and JVM unit tests show the values built into debug builds too: the app doesn't start
there, so the plugin also puts them in the debug build's code.

The SDK checks for new values at launch, when the app comes back to the foreground, and every 5 minutes. New keys
later? Publish them to Test and build again: `SU.kt` gets the new names. More in the
[main README](https://github.com/h-niknam/skipupdate#readme).

### Options

```kotlin
skipupdate {
    packageName = "com.example.app.config" // the package of SU.kt; default: the module's namespace
    autoStart = false                      // then start it yourself, later (after a consent screen, say): SU.start(context)
}
```

### Keys made by AI tools

The SkipUpdate MCP server (`skipupdate mcp`) writes `su-new-keys.json` next to `build.gradle.kts`: the keys an AI
tool made that aren't published yet, so the code can use them before they're on Test. Commit it. It goes away once
every key is published, and release builds warn about the ones that aren't.

## Without the plugin

Add the SDK, make `SU.kt` with the CLI (Node.js 18 or newer), and start it yourself:

```kotlin
dependencies {
    implementation("com.skipupdate:skipupdate-android:0.2.0")
}
```

```bash
npx skipupdate pull --key "<Test key>" --platform android --kotlin app/src/main/java/com/example/app/SU.kt \
  --package com.example.app --defaults app/src/main/assets/su-defaults.json --assets app/src/main/assets/su-assets
```

`su-defaults.json` holds the values built into the app, and `su-assets` the images. Run it again after you publish
new keys. Then, once, in `Application.onCreate` (the Test key in debug builds, the Live key in release builds):

```kotlin
SU.start(applicationContext, "https://su_live_…@your-server")
```

## This package's tests

```bash
cd sdk-android && ./gradlew :skipupdate:testDebugUnitTest :gradle-plugin:test
```
