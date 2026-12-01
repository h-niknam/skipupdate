# SkipUpdate

**Change your app without an app update.**

Change a text, a color, an image or a feature on a website. Your app shows it a few seconds later.
No new build. No App Store review. No waiting.

### 👉 [Try the live demo: skipupdate.com](https://skipupdate.com)

Free, no email, ready in 1 minute.

[![A change in the SkipUpdate panel shows up in the web, Android and iOS apps without an update](.github/demo.gif)](https://skipupdate.com)

## What is it?

1. **A panel** (a website) where you change your app's texts, colors, images and more.
2. **A small library** in your app. iOS, Android, Flutter, React Native and the web.
3. **A server** that you run yourself: on any Linux server with Docker, or on Cloudflare. Your data stays yours.

## Why would I use it?

1. **Fix a typo in seconds**, not after days of app review.
2. **Turn a feature on or off** without a release. Try it with 10% of users first.
3. **Translate your app** in the panel, and add languages without a release.
4. **Old app versions keep working.** Every app has the values built in, so it also works offline.
5. **No string typos.** You write `SUString.HOME_TITLE`, not `"home_title"`, so your editor catches a wrong name.

## How does it work?

1. In the panel, add a key. For example `WELCOME` = `Hi {name}!`
2. SkipUpdate writes the code for you: `SUString.WELCOME("Sam")`
3. Use it in your app.
4. Press **Publish**: first to **Test** (your test builds), then to **Live** (everyone).
5. Apps get the new value at launch, when they come back to the front, and every 5 minutes.

The same key works in every app:

```
Web            h1.textContent = SUString.WELCOME("Sam")
Android        Text(SUString.WELCOME("Sam"))
iOS            Text(SUString.WELCOME(name: "Sam"))
Flutter        Text(SUString.WELCOME(name: 'Sam'))
React Native   <Text>{SUString.WELCOME("Sam")}</Text>
```

## What can I change?

1. **Texts** in every language, with plurals ("1 item", "3 items") and `{name}` placeholders.
2. **Colors**, one for light mode and one for dark mode.
3. **Images**, also light and dark.
4. **Flags**, to turn a feature on or off.
5. **Numbers**, like limits, prices and counts.
6. **Sizes**, **links** and **choices** (your own options, like `compact` or `full`).

## Can different users see different values?

Yes, with **rules**:

1. **By platform:** one text on iOS, another on Android.
2. **By app version:** new versions get the new value, old ones keep the old one.
3. **By country:** a different price in Germany.
4. **By share of users:** 10% first, then 50%, then everyone.

## Try it in 1 minute

1. Open **[skipupdate.com](https://skipupdate.com)**.
2. Pick a username and a password. No email.
3. You get your own demo, with a small shop app already in it.
4. Change a text or a color and press **Publish**. The app next to the panel changes.

The demo is small (2 apps, 100 keys each, 3 languages) and is deleted after 7 days.
Want to keep it? Press **Export everything**, then import it on your own server.

## Add it to your app

First get your two keys: in the panel, **Settings → Keys for your apps**.
The **Test** key is for your test builds, the **Live** key for the store. The setup below picks the right one for you.

**iOS**

1. Xcode → **File → Add Package Dependencies** → `https://github.com/h-niknam/skipupdate` → **SkipUpdate**.
2. Make `skipupdate.json` in your app's folder: `{ "testKey": "…", "liveKey": "…" }`
3. Right-click your project → **SkipUpdatePlugin**. It writes `SU.swift`.
4. Use it: `Text(SUString.HOME_TITLE)`

**Android**

1. In `app/build.gradle.kts`, add `id("com.skipupdate") version "0.2.0"` to `plugins`.
2. Add your keys: `skipupdate { testKey = "…"; liveKey = "…" }`
3. Build. It writes `SU.kt`.
4. Use it: `Text(SUString.HOME_TITLE)`

**Web**

1. `npm install skipupdate`
2. In `vite.config.ts`, add `skipupdate({ testKey: "…", liveKey: "…" })` from `skipupdate/vite`.
3. Run your app. It writes `src/su.ts`.
4. Use it: `title.textContent = SUString.HOME_TITLE`

**Flutter**

1. `flutter pub add skipupdate`
2. `dart run skipupdate --test-key "…" --live-key "…"`. It writes `lib/su.dart`.
3. Start it: `runApp(const SkipUpdateScope(start: startSkipUpdate, child: MyApp()))`
4. Use it: `Text(SUString.HOME_TITLE)`

**React Native** (Expo too)

1. `npm install skipupdate-react-native @react-native-async-storage/async-storage`
2. In `metro.config.js`, wrap your config: `withSkipUpdate(config, { testKey: "…", liveKey: "…" })`
3. Start Metro. It writes `src/su.ts`.
4. Use it: `const su = useSkipUpdate()` in your component, then `<Text>{SUString.HOME_TITLE}</Text>`

Full guides: [iOS](sdk-ios/README.md) · [Android](sdk-android/README.md) · [Web](sdk-web/README.md) ·
[Flutter](sdk-flutter/README.md) · [React Native](sdk-react-native/README.md)

## Host it yourself

Pick one. Both run the same SkipUpdate.

### A. Any Linux server (Docker)

1. **Start it**

   ```bash
   docker run -d --name skipupdate -p 8788:8788 -v skipupdate:/data --restart unless-stopped ghcr.io/h-niknam/skipupdate
   ```

2. **Open** `http://your-server:8788` and make your admin account.
   Then follow **Guide → Connect your app** in the panel.

3. **Add https** (for a real domain). Put [Caddy](https://caddyserver.com) in front, with this `Caddyfile`:

   ```
   skipupdate.example.com {
     reverse_proxy localhost:8788
   }
   ```

   And start SkipUpdate like this, so only Caddy can reach it:

   ```bash
   docker run -d --name skipupdate -p 127.0.0.1:8788:8788 -e TRUST_PROXY=1 -v skipupdate:/data --restart unless-stopped ghcr.io/h-niknam/skipupdate
   ```

Everything it keeps is in the `skipupdate` volume: the database, the images and the secret.
To update: `docker pull ghcr.io/h-niknam/skipupdate`, then `docker rm -f skipupdate` and start it again.

**No Docker?** Node.js 22.18 or newer is enough. Nothing to install:

```bash
git clone https://github.com/h-niknam/skipupdate
cd skipupdate/backend && npm start
```

### B. Cloudflare

Your own server on your own Cloudflare account, in 5 steps:

1. **Get the code**

   ```bash
   git clone https://github.com/h-niknam/skipupdate
   cd skipupdate/backend && npm install
   ```

2. **Sign in to Cloudflare** (it opens your browser once)

   ```bash
   npx wrangler login
   ```

3. **Make the database and the image storage.** Put the database id it prints in `wrangler.toml`.
   R2 (the image storage) must be turned on once in the Cloudflare dashboard.

   ```bash
   npx wrangler d1 create skipupdate
   npx wrangler r2 bucket create skipupdate-files
   ```

4. **Add a secret**

   ```bash
   openssl rand -base64 48 | npx wrangler secret put SECRET
   ```

5. **Deploy**

   ```bash
   npm run deploy
   ```

   Open the address it prints and make your admin account. Then follow **Guide → Connect your app** in the panel.

**Moving?** Coming from the demo, or between Docker and Cloudflare: press **Export everything** on the old server and
**Import apps** on the new one. More in [Run it on a Linux server](DETAILS.md#run-it-on-a-linux-server).

## Use it with AI

Your AI coding tool (Claude Code, Cursor, VS Code, Claude Desktop, Windsurf) can add texts to SkipUpdate while it writes your code.

1. In the panel: your name → **AI access** → **Make an AI key**.
2. Connect your tool: `npx skipupdate connect cursor` (or `claude-code`, `vscode`, `claude-desktop`, `windsurf`).
3. Ask the AI: *"Check the SkipUpdate connection and link this project."*
4. Work as usual: *"Add a Try again button to the payment error screen."* The AI adds the text as a key.
5. You check the AI's changes in the panel and publish them. The AI can never publish.

## More

1. [All the details](DETAILS.md): run it on your computer, translations, the server API, rules, the samples and the tests.
2. [What's new](CHANGELOG.md)
3. [How every part works together](spec/SPEC.md)

[MIT License](LICENSE)
