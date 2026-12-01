# SkipUpdate for Android

Change your Android app's texts, colors, sizes, images, flags and numbers from the SkipUpdate panel, without an app
update. It works with skipupdate.com and with your own SkipUpdate server: the key carries the server's address. Android 7.0 (API 24) or later and Kotlin 2.0 or later; nothing else besides Kotlin's standard
library.

## 1. Add the package

From Maven Central, in `app/build.gradle.kts`:

```kotlin
dependencies {
    implementation("com.skipupdate:skipupdate-android:0.1.0")
}
```

## 2. Generate the code

From what is published on Test, with the CLI (Node.js 18 or newer), in your project's folder:

```bash
npx skipupdate pull --key "<Test key>" --platform android --kotlin app/src/main/java/com/example/app/SU.kt \
  --package com.example.app --defaults app/src/main/assets/su-defaults.json --assets app/src/main/assets/su-assets
```

`SU.kt` has a constant for every key (`SUString`, `SUColor`, …). `su-defaults.json` holds the values built into the
app, so it works offline and on the very first launch, and `su-assets` the images. Run it again after you publish
new keys.

## 3. Start it

Once, in `Application.onCreate` (or in your first Activity's `onCreate`):

```kotlin
SU.start(applicationContext, "https://su_live_…@your-server")
```

Then read values anywhere: `SUString.HOME_TITLE`, `SUString.CART_COUNT(3)`, `SUColor.PRIMARY`,
`SUBool.NEW_CHECKOUT`… `SU.addListener { … }` runs on the main thread when values change (a new release, the
language, light/dark).

With Jetpack Compose, this makes a composable recompose when values change:

```kotlin
@Composable
fun rememberSkipUpdate(): Int {
    var changes by remember { mutableIntStateOf(0) }
    DisposableEffect(Unit) {
        val listener = SU.Listener { changes++ }
        SU.addListener(listener)
        onDispose { SU.removeListener(listener) }
    }
    return changes
}

@Composable
fun Greeting() {
    rememberSkipUpdate()
    Text(SUString.HOME_TITLE)
}
```

The keys are in the panel's Settings: the Test key in debug builds, the Live key in release builds. The SDK checks
for new values at launch, when the app comes back to the foreground, and every 5 minutes. More in the
[main README](https://github.com/h-niknam/skipupdate#readme).

## This package's tests

```bash
cd sdk-android && ./gradlew :skipupdate:testDebugUnitTest
```
