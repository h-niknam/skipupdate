# SkipUpdate for iOS

Change your iOS app's texts, colors, sizes, images, flags and numbers from the SkipUpdate panel, without an app
update. It works with skipupdate.com and with your own SkipUpdate server: the key carries the server's address. iOS 15
or later, SwiftUI and UIKit, Xcode 15 or later; nothing else besides Apple's frameworks.

## 1. Add the package and your keys

In Xcode: File → Add Package Dependencies → `https://github.com/h-niknam/skipupdate` → add **SkipUpdate** to your app
target.

Then make `skipupdate.json` in your app's folder (the one with `ContentView.swift`), with your two keys from the panel
(Settings → Keys for your apps):

```json
{
  "testKey": "https://su_test_…@your-server",
  "liveKey": "https://su_live_…@your-server"
}
```

## 2. Run the plugin

In Xcode's Project navigator, right-click your project → **SkipUpdatePlugin**. Xcode asks to let it change files and
connect to your server: allow both. It writes `SU.swift` next to `skipupdate.json`, with:

- a constant for every key on Test (`SUString`, `SUColor`, …). No CLI, no Node.js;
- the values built in, so the app works offline and on the very first launch: Test's in debug builds (when you run
  from Xcode), Live's in release builds (TestFlight and the App Store), and Test's for keys that aren't on Live yet,
  with a warning;
- the keys: the first value your app reads starts SkipUpdate, with the Test key in debug builds and the Live key in
  release builds. No code in your `App`.

Projects made with Xcode 16 or later pick up `SU.swift` by themselves; in older ones, add it to the app target once
(File → Add Files to …). Run the plugin again after you publish new keys. The keys only read, and they ship inside the
app anyway, so commit `skipupdate.json` and `SU.swift`. Without internet, the plugin uses the last download.

Images aren't built in: the app downloads each one the first time it shows it, and keeps it.

In a Swift package without an Xcode project, run it from the package's folder:

```bash
swift package --allow-network-connections all --allow-writing-to-package-directory skipupdate
```

## 3. Show values

```swift
struct ContentView: View {
    var body: some View {
        Text(SUString.HOME_TITLE)
            .foregroundStyle(SUColor.PRIMARY.color)
    }
}
```

Read values anywhere: `SUString.HOME_TITLE`, `SUString.CART_COUNT(count: 3)`, `SUColor.PRIMARY`,
`SUBool.NEW_CHECKOUT`, `SUImageView(SUImage.HOME_BANNER)`… On iOS 17 and later, SwiftUI views redraw by themselves
when values change (a new release, the language). On iOS 15 and 16, add `@ObservedObject private var su = SU.shared`
to the views that show values. With UIKit, `SU.didChangeNotification` is posted on the main thread when they change:
set the text again there.

The SDK checks for new values at launch, when the app comes back to the foreground, and every 5 minutes. New keys
later? Publish them to Test and run the plugin again: `SU.swift` gets the new names. More in the
[main README](https://github.com/h-niknam/skipupdate#readme).

### Options

Besides the keys, `skipupdate.json` can have:

```json
{
  "swift": "Generated/SU.swift",
  "autoStart": false,
  "version": "2.1",
  "build": "7"
}
```

- `swift`: where the file goes, from `skipupdate.json`'s folder. Default: `SU.swift` next to it.
- `autoStart: false`: then start it yourself, later (after a consent screen, say): call `startSkipUpdate()`, which is
  in `SU.swift`.
- `version` and `build`: the app version and build that the server's version rules see for the values built in.
  Default: the first `MARKETING_VERSION` and `CURRENT_PROJECT_VERSION` in your Xcode project.

The plugin looks for `skipupdate.json` in the project's folder and up to 3 folders down, so an app with several targets
can have one per target, each with its own `SU.swift`. It skips build folders, `DerivedData`, `Pods`, `Carthage` and
`node_modules`. It never writes over a file it didn't make.

### Keys made by AI tools

The SkipUpdate MCP server (`skipupdate mcp`) writes `su-new-keys.json` next to `skipupdate.json`: the keys an AI tool
made that aren't published yet, so the code can use them before they're on Test. Commit it. It goes away once every key
is published, and the plugin warns about the ones that aren't.

## Without the plugin

Add the package, make `SU.swift` with the CLI (Node.js 18 or newer), and start it yourself:

```bash
npx skipupdate pull --key "<Test key>" --platform ios --swift MyApp/SU.swift --defaults MyApp/su-defaults.json \
  --assets MyApp/su-assets
```

Add `su-defaults.json` (the values built into the app) and the `su-assets` folder (the images) to the app target. Run
it again after you publish new keys. Then, once, when the app starts (the Test key in debug builds, the Live key in
release builds):

```swift
@main
struct MyApp: App {
    init() {
        SU.start("https://su_live_…@your-server")
    }

    var body: some Scene {
        WindowGroup { ContentView() }
    }
}
```

## This package's tests

```bash
swift test                          # at the repository root or in sdk-ios, on a Mac
bash sdk-ios/Tests/plugin-e2e.sh    # the plugin the way an app runs it, against spec/mock-server.mjs
```

The plugin is a Swift copy of `cli/build.mjs`, so the MCP server and the plugin make the same `SU.swift`. Its tests
check it against `spec/generated/build/SU.swift`, and, when Node.js is installed, against `cli/build.mjs` itself on
random cases (`Tests/SkipUpdatePluginTests/reference.mjs`). `plugin-e2e.sh` needs Node.js too.
