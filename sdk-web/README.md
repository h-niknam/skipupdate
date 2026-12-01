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

## 2. Generate the code

From what is published on Test. The CLI comes with this package (Node.js 18 or newer):

```bash
npx skipupdate pull --key "<Test key>" --platform web --ts src/su.ts
```

`src/su.ts` has a constant for every key (`SUString`, `SUColor`, …) and `SU_DEFAULTS`, the values built into the
app, so it works offline and on the very first load. Use `--js src/su.js` for JavaScript. Run it again after you
publish new keys.

## 3. Start it

```ts
import { SU } from "skipupdate";
import { SU_DEFAULTS, SUString } from "./su";

await SU.start({ key: "https://su_live_…@your-server", defaults: SU_DEFAULTS });
render();
SU.onChange(render); // a new release, the language or light/dark changed
```

The keys are in the panel's Settings: the Test key while you develop, the Live key in production. The SDK checks
for new values when the page loads, when the tab comes back, and every 5 minutes. More in the
[main README](https://github.com/h-niknam/skipupdate#readme).

## The CLI

`npx skipupdate pull` generates the code for every platform (`--swift`, `--kotlin`, `--dart`, `--react-native`,
`--ts`, `--js`), and `npx skipupdate connect <tool>` adds SkipUpdate to an AI coding tool (MCP). `npx skipupdate`
lists every option.
