# SkipUpdate: all the details

The short version is in the [README](README.md). This page has everything else: the folders, running it on your
computer, the demo server, every way to set up an app, translations, the server API, AI tools, rules, the samples,
the tests and deploying.

## What's inside

| Folder | What it is |
|---|---|
| `backend/` | The server: the panel API, the endpoint apps call, the database and the images. It also serves the panel. It runs as a Cloudflare Worker (D1 database, R2 images), or on Node.js on any server with `backend/node/` (SQLite file, images in a folder; see [Run it on a Linux server](#run-it-on-a-linux-server)). |
| `panel/` | The web panel (`app.html`), plain JavaScript with no build step, and the demo server's landing page (`landing.html`, with a small working copy of the panel and an app in `landing-demo.js`). Its font, Plus Jakarta Sans, is in `panel/fonts/` (SIL Open Font License). `npm run dev` and `npm run deploy` copy the CLI into `panel/cli/` (so people can download it from your server) and the web sample into `panel/preview/` (the demo's live preview). |
| `cli/` | `skipupdate pull`: generates typed constants (Swift, Kotlin, Dart, TypeScript, JavaScript), the defaults file and images. `skipupdate mcp` and `skipupdate connect`: SkipUpdate for AI coding tools. |
| `sdk-ios/` | Swift package `SkipUpdate` (iOS 15+, SwiftUI and UIKit). Swift Package Manager uses `Package.swift` at the root. |
| `sdk-android/` | Kotlin library `com.skipupdate:skipupdate-android` (API 24+), no dependencies, and the Gradle plugin `id("com.skipupdate")` that sets it up in one step (`gradle-plugin/`, Java). |
| `sdk-web/` | npm package `skipupdate` (ES module with types). It also ships the CLI: `npx skipupdate`. |
| `sdk-flutter/` | Dart package `skipupdate` (Flutter 3.27+: iOS, Android and the web). See its README. |
| `sdk-react-native/` | npm package `skipupdate-react-native` (TypeScript, no native code: Expo, Expo Go and bare React Native 0.72+). See its README. |
| `sample-ios/`, `sample-android/`, `sample-web/`, `sample-flutter/`, `sample-react-native/` | A small "Shop" app on each platform that uses every key type. The iOS one is an Xcode project, `Shop.xcodeproj`; the React Native one is an Expo app. |
| `spec/` | `SPEC.md`, the contract every part follows. Also fixtures, the expected generated code, and a mock server. |
| `tools/` | `guide-screenshots.mjs`: retakes the pictures in the panel's Guide (`panel/guide/`) after the UI changes. |
| `design-system/` | The panel's design system: colors, type, spacing and rules. |
| `scripts/`, `.github/` | One version for every package (`scripts/version.mjs`), and the CI and release workflows. Publishing: `RELEASING.md`. |

## Run it locally

```bash
cd backend
npm install
echo "SECRET=$(openssl rand -hex 32)" > .dev.vars
npm run dev
```

Or without Wrangler, the way it runs on a Linux server: `npm start` (Node.js 22.18 or newer, its data in
`backend/data/`). Open http://localhost:8788. The first visit creates the admin account. Then:

1. Add an app. It gets a **Test** key and a **Live** key.
2. Add keys and values.
3. **Publish** to Test. Check it in a debug build, then publish the same release to Live.

New to it? The panel has a **Guide** (top right): thirteen short chapters with pictures, from connecting your app and
"your first change" to rollouts, translations, undo and AI tools.

**Moving to another server:** your name (top right) → **Export everything** makes one file with every app, key,
rule and image. On the other server: Apps → **Import apps**. Everything arrives as unpublished changes.

## A demo server

The same backend can run as a public demo, where anyone can try SkipUpdate without hosting it:

```bash
cd backend
npm run dev:demo     # http://localhost:8789, its own local data (.wrangler/demo), next to npm run dev
```

- `/` is a landing page with **Try the demo**: sign up with a username and a password (no email) and get a private
  workspace with the Shop sample already in it, published to Test, and a live preview of the sample app next to the
  panel.
- Each demo is small (2 apps, 100 keys each, 3 languages, 2 MB per app, 60 requests a minute per key) and takes no image uploads:
  the Shop sample's images can be used, and a link to a picture goes in a URL key.
- A demo is deleted with everything in it 7 days after sign-up, by an hourly job, or sooner if the server gets full:
  past 80% of its demos (`MAX_DEMOS`) or of its database size (`DEMO_DB_MB`), the job deletes the oldest demos back to
  70%, never one less than a day old. A banner shows the date, with **Export everything** and **Host it yourself**.
- Nobody sees anyone else's apps or people. Sign-up is limited per network (5 an hour, 10 a day), and later the Cloudflare Turnstile bot
  check can be turned on.
- Visits and sign-ups: with `WEB_ANALYTICS_TOKEN` set, the landing page and the panel count visits with Cloudflare Web
  Analytics (no cookies). The number of demos made each day is kept after they're deleted (see below how to read it).
- Normal installs never have any of this: no sign-up, and the first visitor becomes the admin.

To put it online at skipupdate.com, see [The demo at skipupdate.com](#the-demo-at-skipupdatecom). The contract is in
`spec/SPEC.md` section 13.

## Use it in an app

1. Add the SDK:

   | Platform | Add it with |
   |---|---|
   | iOS | Xcode → File → Add Package Dependencies → `https://github.com/h-niknam/skipupdate` → **SkipUpdate**. Then `skipupdate.json` with your two keys in the app's folder, `{ "testKey": "<Test key>", "liveKey": "<Live key>" }`, and in Xcode, right-click the project → **SkipUpdatePlugin** (see [sdk-ios](sdk-ios/README.md)). It writes `SU.swift` next to skipupdate.json, which starts the SDK, so steps 2 and 3 aren't needed. Run it again after you publish new keys |
   | Android | The Gradle plugin, `id("com.skipupdate") version "0.2.0"`, and your two keys in `app/build.gradle.kts` (see [sdk-android](sdk-android/README.md)). It adds the SDK, makes the code on every build and starts the SDK, so steps 2 and 3 aren't needed. Without it: `implementation("com.skipupdate:skipupdate-android:0.2.0")`, from Maven Central |
   | Web | `npm install skipupdate`, then the Vite plugin, `skipupdate({ testKey, liveKey })` from `skipupdate/vite`, in vite.config (see [sdk-web](sdk-web/README.md)). It makes `src/su.ts` each time the app runs or builds and starts the SDK, so steps 2 and 3 aren't needed |
   | Flutter | `flutter pub add skipupdate`, then `dart run skipupdate --test-key "<Test key>" --live-key "<Live key>"` in the app's folder (see [sdk-flutter](sdk-flutter/README.md)). It saves the keys in `skipupdate.json` and makes `lib/su.dart`, with `startSkipUpdate()`, so step 2 isn't needed. Run `dart run skipupdate` again after you publish new keys |
   | React Native | `npm install skipupdate-react-native`, then the Metro plugin, `withSkipUpdate(config, { testKey, liveKey })` from `skipupdate-react-native/metro`, in metro.config.js (see [sdk-react-native](sdk-react-native/README.md)). It makes `src/su.ts` and the images each time Metro starts and starts the SDK, so steps 2 and 3 aren't needed |

   The same packages work with skipupdate.com and with your own server: the key you copy from Settings carries the
   server's address (`https://su_test_…@your-server`).

2. Generate constants and defaults from what is published on Test, with the CLI (Node.js 18 or newer; in a copy of
   this repository, `node cli/skipupdate.mjs` does the same):

   ```bash
   npx skipupdate pull --key "<Test key>" --platform ios --swift SU.swift --defaults su-defaults.json --assets su-assets  # iOS without the plugin
   npx skipupdate pull --key "<Test key>" --platform android --kotlin SU.kt --package com.example.app \
     --defaults app/src/main/assets/su-defaults.json --assets app/src/main/assets/su-assets   # Android without the plugin
   npx skipupdate pull --key "<Test key>" --platform web --ts src/su.ts                             # web without Vite
   npx skipupdate pull --key "<Test key>" --dart lib/su.dart --assets assets/su-assets              # Flutter without the command
   npx skipupdate pull --key "<Test key>" --react-native src/su.ts --assets assets/su-assets        # React Native without the plugin
   ```

   Flutter and React Native build the defaults into the generated file. They read iOS and Android, and keep one set
   per platform when a platform rule makes them differ.

3. Start the SDK once, when the app launches:

   | Platform | Start |
   |---|---|
   | iOS | By itself with the Xcode plugin's `SU.swift` (the first value read starts it); without it, `SU.shared.start("<key>")` |
   | Android | By itself with the Gradle plugin; without it, `SU.start(applicationContext, "<key>")` in `Application.onCreate` |
   | Web | By itself with the Vite plugin; without it, `SU.start({ key: "<key>", defaults: SU_DEFAULTS })` |
   | Flutter | `runApp(const SkipUpdateScope(start: startSkipUpdate, child: …))` with `dart run skipupdate`'s file; without it, `await SU.start("<key>", defaults: suDefaults)` in `main()`, then `runApp(SkipUpdateScope(child: …))` |
   | React Native | By itself with the Metro plugin; without it, `SU.start({ key: "<key>", defaults: SU_DEFAULTS, assets: SU_ASSETS, storage: AsyncStorage, version })`. Then `useSkipUpdate()` in components |

4. Read values anywhere: `SUString.HOME_TITLE`, `SUString.WELCOME(name: "Sam")`, `SUString.CART_COUNT(count: 3)`,
   `SUColor.PRIMARY`, `SUSize.CARD_PADDING`, `SUImage.HOME_BANNER`…

Use the Test key in debug builds and the Live key in release builds. The SDK checks for new values at launch,
when the app comes back to the foreground, and every 5 minutes. A key set to **On the next launch** waits for
the next start, so a screen never changes while someone is looking at it.

## Translations

The **Translations** tab shows, per language, how much is translated, what's missing and how many words are left
(also per tag), and has a spreadsheet-like table to translate in place. It warns when a translation lost or added
a `{placeholder}`. Import shows a preview of every change first; export can send a translator exactly what's
missing in one language.

Formats, for import and export: Excel (`.xlsx`), CSV, JSON, iOS String Catalog (`.xcstrings`), iOS `.strings`
and `.stringsdict`, Android `strings.xml`, XLIFF 1.2 and Flutter ARB. One-language formats can download every
language as a `.zip` in the folders each platform expects (`de.lproj/`, `values-de/`, …).

## Server API

Your own backends can read keys, values, texts and translations with a **secret key** (`su_sk_…`, made in an
app's Settings → Server API keys). For example: a push message in the user's language with the right plural,
server-rendered pages with the same values the apps get, or a CI step that fails when a translation is missing.

```bash
curl "http://localhost:8788/v1/texts/WELCOME?language=de&name=Sam" -H "Authorization: Bearer $SU_SECRET_KEY"
# {"key": "WELCOME", "language": "de", "text": "Hallo Sam!", …}
```

The panel has full **API docs** (top right): every endpoint with its parameters, code in curl, Node.js, Python
and Go, and a "Try it" button. The contract is in `spec/SPEC.md` section 11.

## Use it with AI (MCP)

AI coding tools (Claude Code, Cursor, VS Code, Claude Desktop, Windsurf) can use SkipUpdate while they write your
app's code. For every text and constant, the AI reuses the key that has it or adds a new one (an unpublished
change, marked "by AI"), updates `SU.swift`, `SU.kt` or `su.ts`, and tells you what isn't published or translated
yet. It can never publish. In apps with SkipUpdate's Gradle, Vite, Metro or Xcode plugin, the plugin makes the code:
the AI keeps `su-new-keys.json` up to date, with the keys that aren't published yet, and the plugin adds them, so the
code can use them right away. With the keys written in vite.config or metro.config.js, the AI also updates
`src/su.ts`, in iOS apps with the Xcode plugin `SU.swift`, and in Flutter apps where `dart run skipupdate` ran
`lib/su.dart` (the keys are in `skipupdate.json` there), the way the plugin or the command does.

1. In the panel: your name (top right) → **AI access** → **Make an AI key**.
2. Connect your tool, and paste the AI key when it asks. Then restart the tool. It needs Node.js 18 or newer:

   ```bash
   npx skipupdate connect cursor
   ```

   Instead of `cursor`: `claude-code`, `vscode`, `claude-desktop`, `windsurf`, or `show` for any other tool. The
   helper keeps a copy of itself in `~/.skipupdate/cli/`, so the tool can start it later. Without npm, get it from
   your server: `mkdir -p ~/.skipupdate && curl -fsSL https://your-server/cli/skipupdate.mjs -o ~/.skipupdate/skipupdate.mjs && curl -fsSL https://your-server/cli/mcp.mjs -o ~/.skipupdate/mcp.mjs`,
   then `node ~/.skipupdate/skipupdate.mjs connect cursor`.
3. In your app's project, ask the AI: "Check the SkipUpdate connection and link this project." It saves
   `skipupdate.json` (no secrets in it: commit it).
4. Work as usual, for example: "Add a Try again button to the payment error screen."
5. Look at the AI's changes ("by AI" in the key list and in Publish) and publish them.

The panel's **AI access** page has the same steps with the commands ready to copy. The generated files always have
every key, but their built-in values are what's published (Live, else Test), so a build never ships unpublished
changes; only keys that were never published use their current values. The AI key works as you, with
your role, so an editor's AI can't add keys. It can't publish, delete, rename or change types; values that look like
secrets are refused; and it can make at most 200 changes an hour. The contract is in `spec/SPEC.md` section 12.

## Key types

| Type | For | Generated as |
|---|---|---|
| Text | Translated text, with plurals and `{placeholders}` | `SUString` |
| Constant text | The same in every language: emails, ids | `SUConst` |
| URL | Links and deep links | `SUURL` |
| Flag | Turn a feature on or off | `SUBool` |
| Whole number, Decimal | Limits, counts, factors, prices | `SUInt`, `SUFloat` |
| Color | A light color and an optional dark one | `SUColor` |
| Size | Points, or Fill / Wrap (match_parent / wrap_content) | `SUSize` |
| Scale type | Fit, Fill, Stretch, Center | `SUScale` |
| Choice | One of your own options (a real enum in code) | `SUEnum` |
| Image | PNG, JPEG or WebP, light and dark | `SUImage` |

## How it works

- **Rules (overrides).** A key can have different values by platform, app version range, build range, country,
  and a share of users ("10% of users"). The most specific match wins. App version and build are sent
  automatically, so old and new app versions can get different values. The country comes from the request's
  IP address (Cloudflare), or from the SDK's `country` option for testing. For a share of users, each install
  has a random id (not linked to a person or device); raising a rule from 10% to 50% keeps the first 10% in.
- **Releases.** Publishing makes a release that never changes. Test and Live each point at one release.
  Publishing to Live what QA saw on Test reuses the same release. Rollback means pointing at an older release.
- **Old app versions never break.** Once a key is in a Live release, its type is locked and it can only be
  deprecated, not deleted or renamed. Apps always have built-in defaults, and an enum value an old app doesn't
  know falls back to the value it was built with.
- **Roles.** Editors change values and publish. Developers also add keys and change types. Admins also manage
  apps and people.
- **Texts.** Import and export in every format listed under [Translations](#translations). Placeholders convert
  automatically: `{name}` becomes `%1$@` on iOS and `%1$s` on Android, and `{count}` in a plural becomes `%lld` / `%d`.

## Try the samples

The samples are built against the fixture app in `spec/fixtures`. Create it on a fresh local database:

```bash
cd backend
npm run reset-local    # stop the dev server first
npm run dev            # in its own terminal
npm run smoke          # checks everything end to end, creates the app "Shop" and prints its Test key
```

`node test/samples.ts v1` and `node test/samples.ts v2` switch the Test environment between the two fixture
payloads. Start a sample on v1, publish v2, then bring the sample back to the front (or pull to refresh in Flutter
and React Native): texts, colors, sizes and the banner change right away. Apps on version 2.0 or later also get their
own title. Each sample is one small screen with one example of each kind of value, and a language switch.

**iOS in Xcode:** open `sample-ios/Shop.xcodeproj`. In Product › Scheme › Edit Scheme… › Run › Arguments, replace
the key after `-suKey` with your Test key, then press Run. The key already there is the mock server's
(`node spec/mock-server.mjs --port 8791`). Turn on `-suVersion 2.1` to pretend to be a newer app version, or
`-suCountry DE` to pretend to be in Germany.

`node test/targeting.ts add` adds two rules to "Shop" and publishes them to Test (3 items in Germany, a
"compact" checkout for 50% of installs); `node test/targeting.ts remove` takes them away again. The iOS and
Android samples log their install id (the `SUSAMPLE` lines) and the web one logs it in the browser console, so you
can see which half it's in.

```bash
# iOS from a terminal: builds the same Xcode project and runs it on the booted simulator
FRESH=1 CONSOLE=1 sample-ios/run.sh "<Test key>" -suVersion 1.0 -suBuild 1

# Android (an emulator; "adb reverse" lets it reach localhost)
cd sample-android && ./gradlew :app:assembleDebug
adb install -r app/build/outputs/apk/debug/app-debug.apk
adb reverse tcp:8788 tcp:8788
adb shell am start -n com.skipupdate.sample/.MainActivity --es suKey "<Test key>"   # add --es suCountry DE to test a country

# Web (add &country=DE to test a country)
cd sdk-web && npm install && npm run build && cd ..
node sample-web/serve.mjs
open "http://localhost:5175/sample-web/?key=<Test key>&version=1.0&build=1"

# Flutter (iPhone simulator, Android emulator after "adb reverse", or Chrome); add --dart-define=SU_COUNTRY=DE
cd sample-flutter && flutter run --dart-define=SU_KEY="<Test key>"

# React Native with Expo (press i or a; it runs in Expo Go)
cd sdk-react-native && npm install && npm run build && cd ../sample-react-native && npm install
EXPO_PUBLIC_SU_KEY="<Test key>" npx expo start
```

The Flutter and React Native samples also work with the mock server, which never touches your apps:
`node spec/mock-server.mjs --port 8794` and the key `http://su_test_abcdefgh12345678@localhost:8794`
(`curl -X POST "localhost:8794/__fixture?name=payload-v2"` switches it to release 2).

## Tests

| Part | Command | Tests |
|---|---|---|
| Backend | `cd backend && npm test` (logic and file formats), `npm run smoke` (whole flow, fresh database), `node test/targeting.ts` (countries and rollouts), `node test/serverapi.ts` (server API), `node test/mcp.ts` (AI access and `skipupdate mcp` over MCP, also for Flutter and React Native projects), `node test/demo.ts` (the demo server: sign-up, every app route tried across workspaces, limits, export and import, deletion after a week; needs `npm run dev:demo`), `npm run check` (types). Targeting, server API and AI each work on a temporary app of their own. | 32 + 15 steps + 11 + 12 + 14 + 16 checks |
| CLI | `cd cli && npm test` (incl. Dart, React Native, pulling two platforms from a local server, the build files against their golden files, and `skipupdate mcp` in projects with the Gradle, Vite, Metro or Xcode plugin or `dart run skipupdate`) | 24 |
| Web SDK | `cd sdk-web && npm test` (incl. the Vite plugin) | 44 |
| Android SDK | `cd sdk-android && ./gradlew :skipupdate:testDebugUnitTest` | 64 |
| Android Gradle plugin | `cd sdk-android && ./gradlew :gradle-plugin:test` (the same code as the CLI's golden files, downloads with ETag and saved copies for offline builds, keys, release values, keys from AI tools) | 24 |
| iOS SDK | `swift test` at the root or in `sdk-ios` (macOS; incl. the Xcode plugin: its file against the golden one and against `build.mjs`, downloads, and redraws), `bash sdk-ios/Tests/plugin-e2e.sh` (the plugin end to end) | 87 |
| Flutter SDK | `cd sdk-flutter && flutter test` (incl. `dart run skipupdate`) | 69 |
| React Native SDK | `cd sdk-react-native && npm test` (in Node, with stand-ins for React and React Native; incl. the Metro plugin) | 42 |
| Flutter sample | `cd sample-flutter && flutter test`; React Native sample: `cd sample-react-native && npm run typecheck` | 1 / types |
| Linux server | The backend's end-to-end tests against `npm start` instead of `npm run dev`: `DATA_DIR=$(mktemp -d) npm start`, then `node test/smoke.ts`, `node test/targeting.ts check`, `node test/serverapi.ts`, `node test/mcp.ts`. CI also runs them against the Docker image (`.github/workflows/docker.yml`) | the same |

The generated code in `spec/generated` is the contract between the CLI and the SDKs. The CLI tests and the
smoke test check the CLI produces exactly these files, and each SDK's tests compile and run them.

## Run it on a Linux server

The same server code as on Cloudflare runs on Node.js (22.18 or newer), with no packages to install:
`backend/node/server.mjs` gives it a SQLite database (Node's built-in `node:sqlite`), a folder for the images and the
panel's files, in place of Cloudflare's D1, R2 and static assets. Docker is the easiest way to run it:

```bash
docker run -d --name skipupdate -p 8788:8788 -v skipupdate:/data --restart unless-stopped ghcr.io/h-niknam/skipupdate
```

Or from a copy of this repository: `cd backend && npm start`. The image is built from the `Dockerfile` at the root,
for amd64 and arm64 (a Raspberry Pi, an ARM server), and published by `.github/workflows/docker.yml`.

Everything it keeps is in one folder, `/data` in Docker (`backend/data/` with `npm start`):

| File | What it is |
|---|---|
| `skipupdate.db` | The database, one SQLite file (with `-wal` and `-shm` next to it while it runs) |
| `files/` | The images |
| `secret` | The sign-in secret, made on the first start. Changing it signs everyone out |

Settings, all optional, as environment variables (`-e NAME=value` with Docker):

| Setting | Default | |
|---|---|---|
| `PORT` | 8788 | The port it listens on |
| `HOST` | 0.0.0.0 | The address it listens on |
| `DATA_DIR` | `/data` in Docker, else `backend/data` | Where it keeps everything |
| `SECRET` | the `secret` file | The sign-in secret (32 characters or more) |
| `TRUST_PROXY` | off | `1` behind a reverse proxy (Caddy, nginx, Cloudflare): the visitor's address, https and the host name then come from `X-Forwarded-For`, `X-Forwarded-Proto` and `X-Forwarded-Host`, and the country from `CF-IPCountry` |

**https.** Put a reverse proxy in front. With [Caddy](https://caddyserver.com), which gets the certificate by itself:

```
skipupdate.example.com {
  reverse_proxy localhost:8788
}
```

Then start SkipUpdate with `-p 127.0.0.1:8788:8788 -e TRUST_PROXY=1`, so only the proxy can reach it: with
`TRUST_PROXY` on, whoever can reach the port could claim any address. Sign-in cookies are marked secure when the
proxy says the visitor came over https.

**Countries.** Rules by country need to know where an app is. On Cloudflare that comes with every request. On your
own server it comes from Cloudflare's `CF-IPCountry` header when the domain goes through Cloudflare's proxy (with
`TRUST_PROXY` on). Without it the country is unknown, so country rules don't match, and every other rule works.

**Updates.** `docker pull ghcr.io/h-niknam/skipupdate`, then `docker rm -f skipupdate` and the same `docker run` again;
with `npm start`, `git pull` and start it again. New database changes (migrations) apply by themselves at start.

**Backups.** In the panel, your name → **Export everything** makes one file with every app, key, rule and image. Or
copy the data folder while SkipUpdate is stopped.

**Moving between Cloudflare and a Linux server.** Export everything on one, Apps → **Import apps** on the other.

One process serves everything, which is plenty for a team: apps only ask at launch, when they come back to the front, and every 5 minutes. The demo-only parts (sign-up, the request
limit per key) are for Cloudflare.

## Deploy to Cloudflare

Sign in once with `npx wrangler login` (it opens the browser). The demo has run at https://skipupdate.com since
2026-12-01; a normal install hasn't been tried on a real account yet.

A normal install, your own team's server:

```bash
cd backend
npx wrangler d1 create skipupdate          # put the database id in wrangler.toml
npx wrangler r2 bucket create skipupdate-files
npx wrangler secret put SECRET             # a long random value; changing it signs everyone out
npm run deploy
```

### The demo at skipupdate.com

It runs on the Workers free plan. skipupdate.com must be a zone in the same Cloudflare account: bought with
Cloudflare Registrar, it already is; bought elsewhere, add it in the dashboard (Free plan) and set the two
nameservers Cloudflare gives at the registrar. The deploy then makes the DNS record and the certificate (`routes`
under `[env.demo]` in `wrangler.toml`). The `*.workers.dev` address is off, so the demo has one address. For
www.skipupdate.com, add a redirect rule in the dashboard.

```bash
cd backend
npx wrangler d1 create skipupdate-demo     # put its id in wrangler.toml under [env.demo] (database_id)
openssl rand -base64 48 | npx wrangler secret put SECRET --env demo
```

Then make a Turnstile widget (dashboard → Turnstile, hostname skipupdate.com). Its site key goes in
`TURNSTILE_SITE_KEY` in `wrangler.toml` under `[env.demo.vars]`, and its secret in
`npx wrangler secret put TURNSTILE_SECRET --env demo`. Last:

```bash
npm run deploy:demo                        # applies the migrations to the real database, then deploys
```

In the dashboard, turn on **Always Use HTTPS** for skipupdate.com (SSL/TLS → Edge Certificates), so nobody signs in
over plain http.

To see who comes: in the dashboard, **Web Analytics → Add a site** (skipupdate.com), pick the JS snippet, and put its
token in `WEB_ANALYTICS_TOKEN` under `[env.demo.vars]`, then deploy. Web Analytics then shows visits to `/` (the
landing page) and `/app` (the panel), where people came from and their countries. The demos made each day, in the
dashboard's D1 console (skipupdate-demo) or with `wrangler d1 execute skipupdate-demo --env demo --remote --command`:

```sql
SELECT substr(key, 9) AS day, value AS demos FROM demo_state WHERE key LIKE 'signups:%' ORDER BY day
```

Good to know about the free plan:

- 100,000 requests a day. Past that, Cloudflare answers Error 1027 until midnight UTC; nothing is charged.
- The demo uses no R2 (file storage), so it needs no R2 subscription and nothing on it can be billed. It takes no
  uploads, and the Shop sample's three images are part of the Worker (`src/files.ts`). Workers and D1 on the free
  plan stop at their limits instead of charging. Wrangler warns that `FILES` isn't on `env.demo`: that's on purpose.
- Cloudflare's docs don't limit the per-key rate limit (`[[env.demo.ratelimits]]`) to paid plans. If the deploy
  refuses it anyway, delete that block: the demo then runs without the per-minute limit.
- Each request gets 10 ms of CPU, which is why passwords use 10,000 PBKDF2 rounds. After the deploy, try a sign-up
  and **Export everything** once.
