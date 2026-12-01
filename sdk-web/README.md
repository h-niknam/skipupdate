# SkipUpdate for the web

Change your web app's texts, colors, sizes, images, flags and numbers from the SkipUpdate panel, without a new
release. It works with skipupdate.com and with your own SkipUpdate server: the key carries the server's address. No dependencies.

```ts
title.textContent = SUString.HOME_TITLE;
count.textContent = SUString.CART_COUNT(3);          // "3 items", "3 Artikel", "3 товара"
button.style.background = SUColor.PRIMARY;
```

## 1. Add the package

```bash
npm install skipupdate
```

## 2. Add the Vite plugin

In `vite.config.ts`, with your keys from the panel (Settings → Keys for your apps):

```ts
import { defineConfig } from "vite";
import skipupdate from "skipupdate/vite";

export default defineConfig({
  plugins: [
    skipupdate({
      testKey: "https://su_test_…@skipupdate.com",
      liveKey: "https://su_live_…@skipupdate.com",
    }),
  ],
});
```

Each time your app runs (`vite`) or builds (`vite build`), the plugin downloads your values and writes `src/su.ts`
(`src/su.js` without TypeScript): a constant for every key on Test (`SUString`, `SUColor`, …), the values built into
the app, so it works offline and on the very first load, and the code that starts SkipUpdate. While you work it has
Test's values and the Test key; builds get Live's values and the Live key, and leave Test's out. Commit `src/su.ts`
like the rest of your code, so type checks (`tsc`) and builds without internet work too.

## 3. Use it

```ts
import { SU } from "skipupdate";
import { SUString } from "./su";

render();
SU.onChange(render); // a new release, the language or light/dark changed
```

Importing `./su` starts SkipUpdate. It checks for new values when the page loads, when the tab comes back, and every
5 minutes. More in the [main README](https://github.com/h-niknam/skipupdate#readme).

`vite build` needs the `liveKey`, and tells you about keys that aren't on Live yet. Plugin options:

| Option | |
|---|---|
| `file` | Where the file goes, from the folder of vite.config. Default `src/su.ts` |
| `autoStart: false` | Start SkipUpdate yourself: call `startSkipUpdate()` from `./su` |
| `live: false` | A test site's build: Test's values and key (default: Live's in `vite build`) |
| `offline: true` | Use the values from the last download instead of asking the server |

AI tools with the SkipUpdate MCP server (`npx skipupdate connect <tool>`) add keys to `su-new-keys.json` next to
vite.config; the plugin adds them to `src/su.ts` until they're published. Commit that file too.

## Not using Vite?

Make the code with the CLI (Node.js 18 or newer), from what is published on Test, and start SkipUpdate yourself:

```bash
npx skipupdate pull --key "<Test key>" --platform web --ts src/su.ts
```

```ts
import { SU } from "skipupdate";
import { SU_DEFAULTS } from "./su";

await SU.start({ key: "https://su_live_…@your-server", defaults: SU_DEFAULTS });
```

Use the Test key while you develop and the Live key in production, and run `pull` again after you publish new keys.

## The CLI

`npx skipupdate pull` generates the code for every platform (`--swift`, `--kotlin`, `--dart`, `--react-native`,
`--ts`, `--js`), and `npx skipupdate connect <tool>` adds SkipUpdate to an AI coding tool (MCP). `npx skipupdate`
lists every option.
