// Makes the pictures in panel/guide/ for the panel's Guide. Needs Google Chrome, and a running backend with the
// fixture app "Shop" (backend/test/smoke.ts, then backend/test/samples.ts v2).
//   node tools/guide-screenshots.mjs [http://localhost:8788]
// It starts its own headless Chrome with an empty, temporary profile, signs in as the smoke test's admin, opens each
// screen and saves a sharp (2x) WebP of the part that matters, once in light (<name>.webp) and once in dark
// (<name>-dark.webp): the landing page and the Guide show the one that matches their theme. It only looks: nothing is
// saved or published, and the small demo app it makes for the Translations pictures is deleted again.
import { spawn } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const BASE = process.argv[2] ?? "http://localhost:8788";
const OUT = join(dirname(fileURLToPath(import.meta.url)), "..", "panel", "guide");
const CHROME = process.env.CHROME ?? "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
const PORT = 9339;
const WIDTH = 1280;
const HEIGHT = 860;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const profile = mkdtempSync(join(tmpdir(), "su-guide-"));
const chrome = spawn(CHROME, [
  "--headless=new", `--remote-debugging-port=${PORT}`, `--user-data-dir=${profile}`, "--no-first-run", "--no-default-browser-check",
  "--disable-extensions", "--hide-scrollbars", `--window-size=${WIDTH},${HEIGHT}`, "about:blank",
], { stdio: "ignore" });

let ws;
let demo = null;
let nextId = 1;
const waiting = new Map();
function send(method, params = {}) {
  const id = nextId++;
  ws.send(JSON.stringify({ id, method, params }));
  return new Promise((resolve, reject) => waiting.set(id, { resolve, reject, method }));
}
async function evaluate(expression) {
  const { result, exceptionDetails } = await send("Runtime.evaluate", { expression: `(async () => { ${expression} })()`, awaitPromise: true, returnByValue: true });
  if (exceptionDetails) throw new Error(`${exceptionDetails.exception?.description ?? exceptionDetails.text}\n in: ${expression.slice(0, 200)}`);
  return result.value;
}
async function go(hash) {
  await send("Page.navigate", { url: `${BASE}/?shots=1${hash}` });
  for (let i = 0; i < 50; i++) {
    await sleep(100);
    // Drawn: the top bar (or the sign-in card) is there and nothing is loading. The panel first asks for the session.
    if (await evaluate("return document.readyState === 'complete' && !!document.querySelector('.topbar, .auth-card') && !document.querySelector('.loading')")) break;
  }
  await sleep(500);
}
/** Saves the area of `selector` (plus padding), or of the given rectangle, as panel/guide/<name>.webp. */
async function shoot(name, target, pad = 0) {
  const rect = typeof target === "string"
    ? await evaluate(`const r = document.querySelector(${JSON.stringify(target)}).getBoundingClientRect(); return { x: r.x, y: r.y + scrollY, width: r.width, height: r.height };`)
    : target;
  const clip = { x: Math.max(0, rect.x - pad), y: Math.max(0, rect.y - pad), width: Math.min(WIDTH, rect.width + pad * 2), height: rect.height + pad * 2, scale: 1 };
  const { data } = await send("Page.captureScreenshot", { format: "webp", quality: 90, clip, captureBeyondViewport: true });
  writeFileSync(join(OUT, `${name}.webp`), Buffer.from(data, "base64"));
  console.log(`✓ ${name}.webp (${Math.round(clip.width)}×${Math.round(clip.height)})`);
}
const THEMES = [["light", ""], ["dark", "-dark"]];
/** The panel follows the system setting (theme.js), so emulating it switches the panel to light or dark. */
const theme = (name) => send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-color-scheme", value: name }] });
const click = (selector) => evaluate(`document.querySelector(${JSON.stringify(selector)}).click(); await new Promise(r => setTimeout(r, 700));`);

try {
  // Connect to the page Chrome opened.
  let pageUrl;
  for (let i = 0; i < 50 && !pageUrl; i++) {
    await sleep(200);
    try { pageUrl = (await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json()).find((t) => t.type === "page")?.webSocketDebuggerUrl; } catch {}
  }
  if (!pageUrl) throw new Error("Chrome didn't start. Set CHROME to its path.");
  ws = new WebSocket(pageUrl);
  await new Promise((resolve, reject) => { ws.onopen = resolve; ws.onerror = reject; });
  ws.onmessage = (event) => {
    const message = JSON.parse(event.data);
    const entry = waiting.get(message.id);
    if (!entry) return;
    waiting.delete(message.id);
    if (message.error) entry.reject(new Error(`${entry.method}: ${message.error.message}`));
    else entry.resolve(message.result);
  };
  await send("Page.enable");
  await send("Emulation.setDeviceMetricsOverride", { width: WIDTH, height: HEIGHT, deviceScaleFactor: 2, mobile: false });
  await send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-color-scheme", value: "light" }] });

  // Sign in, and start with the default layout (rows, dialogs in the middle).
  await go("#/login");
  const signedIn = await evaluate(`
    const r = await fetch("/api/login", { method: "POST", headers: { "X-SU-Panel": "1", "Content-Type": "application/json" }, body: JSON.stringify({ email: "ada@example.com", password: "correct-horse-battery" }) });
    localStorage.setItem("su.dialogLayout", JSON.stringify("center"));
    localStorage.setItem("su.keysView", JSON.stringify("rows"));
    localStorage.setItem("su.lastType", JSON.stringify("text"));
    localStorage.removeItem("su.theme");
    return r.ok;`);
  if (!signedIn) throw new Error("Couldn't sign in as ada@example.com (the admin test/smoke.ts creates).");
  const shop = await evaluate(`const { apps } = await (await fetch("/api/apps")).json(); return apps.find((a) => a.name === "Shop")?.id;`);
  if (!shop) throw new Error('No app "Shop". Run backend/test/smoke.ts first.');

  for (const [name, s] of THEMES) {
    await theme(name);
    await go("#/");
    await shoot(`apps${s}`, { x: 0, y: 0, width: WIDTH, height: 300 });

    await go(`#/apps/${shop}`);
    await shoot(`keys${s}`, { x: 0, y: 0, width: WIDTH, height: 640 });

    await click(".filter-button:nth-of-type(4)"); // Status
    await click(".popover .menu-section:nth-child(2) .menu-check:nth-child(2) input"); // Has rules
    await evaluate("return true");
    await shoot(`filters${s}`, { x: 0, y: 0, width: WIDTH, height: 780 });
    await evaluate(`document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" })); await new Promise(r => setTimeout(r, 300));`);
    await go(`#/apps/${shop}`);

    await click('.segmented.icons button[aria-label="Grid"]');
    await shoot(`grid${s}`, { x: 0, y: 0, width: WIDTH, height: 700 });
    await click('.segmented.icons button[aria-label="Rows"]');

    // View as app: your changes next to Live, only the keys that differ, in English and German.
    await click(".filter-chips > button.subtle"); // "Clear all": drop the "Has rules" filter from the filters picture
    await evaluate(`localStorage.setItem("su.viewAs.${shop}", JSON.stringify({ platforms: ["ios"], versions: ["2.4"], builds: ["1"], countries: ["*"], shares: ["out"], sources: ["draft", "live"], languages: ["en", "de"], appearances: ["light"], show: "differ" })); return true;`);
    await click(".toolbar-end button[aria-pressed]");
    await evaluate("await new Promise(r => setTimeout(r, 1200)); return true");
    await shoot(`compare${s}`, { x: 0, y: 0, width: WIDTH, height: 760 });
    await click(".viewas-head .icon-button");

    // A key with a rule: HOME_TITLE has another title for app version 2.0 and later.
    await evaluate(`[...document.querySelectorAll(".key-row")].find((r) => r.querySelector(".key-name").textContent === "HOME_TITLE").click(); await new Promise(r => setTimeout(r, 1500));`);
    await shoot(`editor${s}`, ".dialog", 0);

    // A new rule, filled in but never saved.
    await evaluate(`
      const sleep = (ms) => new Promise(r => setTimeout(r, ms));
      [...document.querySelectorAll(".section-head button")].find((b) => b.textContent.includes("Add a rule")).click();
      await sleep(400);
      const card = document.querySelector(".rule-card.new");
      const country = card.querySelector(".country-search");
      for (const name of ["Germany", "Austria"]) {
        country.focus();
        country.value = name;
        country.dispatchEvent(new Event("input", { bubbles: true }));
        await sleep(150);
        country.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
        await sleep(150);
      }
      [...card.querySelectorAll(".toggle")].find((b) => b.textContent === "Only some").click();
      const percent = card.querySelector('input[aria-label="Share of users in percent"]');
      percent.value = "50";
      percent.dispatchEvent(new Event("input", { bubbles: true }));
      const en = card.querySelector("textarea");
      en.value = "Welcome! Our spring sale is on.";
      en.dispatchEvent(new Event("input", { bubbles: true }));
      country.blur();
      card.scrollIntoView({ block: "start" });
      await sleep(500);`);
    await shoot(`rule${s}`, ".rule-card.new", 0);
    // Close without saving.
    await evaluate(`
      document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }));
      await new Promise(r => setTimeout(r, 400));
      [...document.querySelectorAll(".dialog button")].find((b) => b.textContent === "Discard")?.click();
      await new Promise(r => setTimeout(r, 400));`);

    await click(".publish-button");
    await click('.env-choice[data-env="live"]');
    await sleep(800);
    await shoot(`publish${s}`, ".dialog", 0);
    await evaluate(`document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" })); await new Promise(r => setTimeout(r, 300));`);

    await go(`#/apps/${shop}/releases`);
    await shoot(`releases${s}`, { x: 0, y: 0, width: WIDTH, height: 620 });

    // AI access: the first steps of the setup.
    await go("#/ai");
    const steps = await evaluate(`const r = document.querySelector(".ai-page > section:nth-of-type(2)").getBoundingClientRect(); return { x: r.x, y: r.y + scrollY, width: r.width, height: r.height };`);
    await shoot(`ai${s}`, { x: steps.x, y: steps.y, width: steps.width, height: Math.min(steps.height, 900) }, 12);
  }

  // Translations: Shop is fully translated, so a small demo app (made here and deleted below) shows progress.
  demo = await evaluate(`
    const call = async (method, path, body) => {
      const r = await fetch(path, { method, headers: { "X-SU-Panel": "1", "Content-Type": "application/json" }, body: body ? JSON.stringify(body) : undefined });
      if (!r.ok) throw new Error(method + " " + path + " " + r.status);
      return r.json();
    };
    const { id } = await call("POST", "/api/apps", { name: "Travel (guide demo)", languages: ["en", "de", "ru", "fr"], defaultLanguage: "en" });
    const add = (key) => call("POST", "/api/apps/" + id + "/keys", key);
    await add({ name: "HOME_TITLE", type: "text", value: { en: "Where to next?", de: "Wohin als Nächstes?", ru: "Куда дальше?", fr: "On va où ?" }, tags: ["home"], description: "Big title on the home screen" });
    await add({ name: "WELCOME", type: "text", value: { en: "Hi {name}, ready for {city}?", de: "Hallo {name}, bereit für {city}?", ru: "Привет, {name}!" }, tags: ["home"], description: "Greeting under the title" });
    await add({ name: "TRIPS_COUNT", type: "text", plural: true, value: { en: { one: "{count} trip", other: "{count} trips" }, de: { one: "{count} Reise", other: "{count} Reisen" } }, tags: ["trips"] });
    await add({ name: "BOOK_BUTTON", type: "text", value: { en: "Book now", de: "Jetzt buchen", fr: "Réserver" }, tags: ["checkout"] });
    await add({ name: "PRICE_NOTE", type: "text", value: { en: "Prices include taxes and fees." }, tags: ["checkout"], description: "Small print under the price" });
    await add({ name: "SEARCH_HINT", type: "text", value: { en: "Search cities, hotels and places", ru: "Города, отели и места" }, tags: ["search"] });
    return id;`);
  for (const [name, s] of THEMES) {
    await theme(name);
    await go(`#/apps/${demo}/translations`);
    await shoot(`translations${s}`, { x: 0, y: 0, width: WIDTH, height: 820 });
  }
} finally {
  if (demo) {
    await evaluate(`await fetch("/api/apps/${demo}", { method: "DELETE", headers: { "X-SU-Panel": "1", "Content-Type": "application/json" }, body: JSON.stringify({ confirm: "Travel (guide demo)" }) }); return true;`).catch(() => {});
  }
  ws?.close();
  chrome.kill();
  await sleep(300);
  rmSync(profile, { recursive: true, force: true });
}
