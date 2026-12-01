// SkipUpdate web SDK (spec/SPEC.md sections 2–8). No runtime dependencies.
//
// The app calls SU.start({ key, defaults: SU_DEFAULTS }) once. The generated su.ts / su.js then read values
// through SU.string(), SU.color(), ... Browser APIs (fetch, localStorage, crypto, matchMedia, document, timers) are
// looked up on globalThis when needed and guarded, so the SDK also runs in Node (tests, server rendering).
// Public APIs never throw: a broken value falls back to the bundled default, then to the type's fallback.

const SDK_VERSION = "0.1.1";
const DEFAULT_INTERVAL = 300; // seconds between refreshes while visible (SPEC 4)
const MIN_INTERVAL = 30;
const REQUEST_TIMEOUT = 30_000; // ms. One request at a time, so a hung request must not block every later one.
const LANGUAGE_STORAGE_KEY = "skipupdate:language";
const ID_STORAGE_KEY = "skipupdate:id"; // one install id, shared by Test and Live (SPEC 4)
const cacheStorageKey = (token: string) => `skipupdate:cache:${token}`; // per token: Test and Live never mix

// ---------- public types ----------

/** The value types (SPEC section 1). */
export type SUValueType = "text" | "string" | "url" | "bool" | "int" | "float" | "color" | "size" | "scale" | "enum" | "image";

/** One key of a payload. `value` stays loose because it comes from JSON and its shape depends on `type`. */
export interface SUKey {
  type: SUValueType | (string & {});
  value: unknown;
  /** "instant" (the default) or "next_launch". */
  apply?: "instant" | "next_launch" | (string & {});
  plural?: boolean;
  options?: readonly string[];
  deprecated?: boolean;
  /** Fields this SDK doesn't know are ignored. */
  [field: string]: unknown;
}

/** The payload of GET /v1/config (SPEC section 3). The bundled defaults (SU_DEFAULTS) have the same shape. */
export interface SUPayload {
  schema?: number;
  app?: string;
  environment?: string;
  release?: number;
  publishedAt?: string;
  languages?: readonly string[];
  defaultLanguage?: string;
  keys: Record<string, SUKey>;
  [field: string]: unknown;
}

/** "auto" follows prefers-color-scheme. */
export type SUAppearance = "auto" | "light" | "dark";

/** Values for the {placeholders} of a text. */
export type SUArgs = Record<string, string | number>;

/** A raw size: CSS px, "fill" (100%) or "wrap" (auto). */
export type SUSizeValue = number | "fill" | "wrap";

export interface SUOptions {
  /** The client key from the panel, for example "https://su_live_…@api.example.com". */
  key: string;
  /** The bundled defaults: SU_DEFAULTS from the generated su.ts / su.js. Used offline and on the first launch. */
  defaults?: SUPayload;
  /** App version sent to the server (default "0.0.0"). */
  version?: string;
  /** App build sent to the server (default "0"). */
  build?: string | number;
  /**
   * The user's country as a two-letter ISO 3166-1 code, like "DE" (any case; sent upper case). For testing
   * ("pretend to be in Germany") and for apps that know their user's country. Without it, the server uses the
   * country of the IP address. Anything else is not sent (with debugLogs, a warning says so).
   */
  country?: string;
  /** Seconds between refreshes while the page is visible (default 300, minimum 30). */
  refreshInterval?: number;
  /** Log what the SDK does to the console (default false). */
  debugLogs?: boolean;
}

/** A client key split into its parts (SPEC section 2). */
export interface SUClientKey {
  token: string;
  /** Scheme, host and port, without a path: "http://localhost:8788". */
  base: string;
  environment: "test" | "live";
}

/** Splits a client key into token and base URL. Returns null when it isn't a valid key. */
export function parseClientKey(clientKey: string): SUClientKey | null {
  try {
    const url = new URL(String(clientKey).trim());
    const token = decodeURIComponent(url.username);
    const match = /^su_(test|live)_[a-z0-9]+$/.exec(token);
    if (!match || !/^https?:$/.test(url.protocol) || !url.host) return null;
    return { token, base: `${url.protocol}//${url.host}`, environment: match[1] as "test" | "live" };
  } catch {
    return null;
  }
}

// ---------- state ----------

let session = 0; // bumped by every start(), so answers that belong to an older start() are dropped
let client: SUClientKey | null = null;
let settings = { version: "0.0.0", build: "0", country: "", interval: DEFAULT_INTERVAL, debug: false }; // country "": not sent
let defaults: SUPayload = { keys: {} };
let active: SUPayload | null = null; // the cached or downloaded payload in use; null while only defaults exist
let etag: string | null = null; // ETag of the cached payload
let inFlight: Promise<void> | null = null;
let abortRequest: (() => void) | null = null;
let timer: any = null;
let media: any = null; // MediaQueryList for prefers-color-scheme: dark
let teardown: Array<() => void> = []; // removes the event listeners added by the last start()
let appearance: SUAppearance = "auto";
let languageOverride: string | null = null;
let installId = ""; // sent as `id` with every config request (SPEC 4); "" until the first start()
const listeners = new Set<() => void>();
const warned = new Set<string>();
const pluralRules = new Map<string, Intl.PluralRules>();

// ---------- helpers ----------

/** globalThis without types: any browser API may be missing (Node, old browsers, privacy modes). */
const env = globalThis as any;

type Dict = Record<string, unknown>;
const isObject = (value: unknown): value is Dict => typeof value === "object" && value !== null && !Array.isArray(value);
const isNumber = (value: unknown): value is number => typeof value === "number" && Number.isFinite(value);
/** Own properties only, so names like "constructor" or "__proto__" never reach Object.prototype. */
const own = (object: unknown, name: string): any =>
  isObject(object) && Object.prototype.hasOwnProperty.call(object, name) ? object[name] : undefined;
const typeOf = (payload: SUPayload | null, name: string): unknown => own(own(payload?.keys, name), "type");
const asPayload = (value: unknown): SUPayload | null => (isObject(value) && isObject(value.keys) ? (value as SUPayload) : null);
const optionText = (value: unknown, fallback: string): string =>
  isNumber(value) ? String(value) : typeof value === "string" && value.trim() ? value.trim() : fallback;
/** options.country: exactly two letters, in upper case ("de" → "DE"); "" (not sent) for anything else (SPEC 4). */
const countryCode = (value: unknown): string => (typeof value === "string" && /^[A-Za-z]{2}$/.test(value) ? value.toUpperCase() : "");

function log(message: string, ...details: unknown[]): void {
  if (!settings.debug) return;
  try {
    console.info(`[SkipUpdate] ${message}`, ...details);
  } catch {}
}

/** A warning, only with debugLogs. */
function warn(message: string): void {
  if (!settings.debug) return;
  try {
    console.warn(`[SkipUpdate] ${message}`);
  } catch {}
}

/** One warning per key, and only with debugLogs (SPEC 8). */
function warnOnce(name: string, message: string): void {
  if (!settings.debug || warned.has(name)) return;
  warned.add(name);
  warn(message);
}

/** localStorage, or null when it's missing or blocked (merely touching it can throw, e.g. in sandboxed iframes). */
function storage(): Storage | null {
  try {
    const store = env.localStorage;
    return store && typeof store.getItem === "function" ? store : null;
  } catch {
    return null;
  }
}

function readStored(name: string): string | null {
  try {
    return storage()?.getItem(name) ?? null;
  } catch {
    return null;
  }
}

function writeStored(name: string, value: string | null): void {
  try {
    if (value === null) storage()?.removeItem(name);
    else storage()?.setItem(name, value);
  } catch (error) {
    log("couldn't write to localStorage; keeping the values in memory only", error); // quota full or blocked
  }
}

function readCache(token: string): { payload: SUPayload; etag: string | null } | null {
  try {
    const saved = JSON.parse(readStored(cacheStorageKey(token)) ?? "null");
    const payload = asPayload(saved?.payload);
    return payload ? { payload, etag: typeof saved.etag === "string" ? saved.etag : null } : null;
  } catch {
    return null;
  }
}

// ---------- install id (SPEC 4) ----------

const UUID_V4 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

/** A random UUID v4 in lower case: crypto.randomUUID() (secure pages only), else built from crypto.getRandomValues(). */
function newInstallId(): string {
  const webCrypto = env.crypto;
  try {
    const id = typeof webCrypto?.randomUUID === "function" ? String(webCrypto.randomUUID()).toLowerCase() : "";
    if (UUID_V4.test(id)) return id;
  } catch {}
  const bytes = new Uint8Array(16);
  try {
    webCrypto.getRandomValues(bytes);
  } catch {
    // No Web Crypto at all (Node before 19, very old browsers). The id only splits installs into rollouts.
    for (let i = 0; i < bytes.length; i++) bytes[i] = Math.floor(Math.random() * 256);
  }
  bytes[6] = (bytes[6] & 0x0f) | 0x40; // version 4
  bytes[8] = (bytes[8] & 0x3f) | 0x80; // variant 10xx (RFC 4122)
  const hex = Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

/**
 * The saved install id. The first start makes one and saves it in localStorage, and later starts reuse it.
 * When localStorage is missing or throws (private mode), the id made in this run stays in memory and is reused.
 */
function loadInstallId(): string {
  const saved = readStored(ID_STORAGE_KEY);
  if (saved !== null && UUID_V4.test(saved)) return saved;
  const id = installId || newInstallId();
  writeStored(ID_STORAGE_KEY, id);
  return id;
}

function notify(): void {
  for (const listener of [...listeners]) {
    try {
      listener();
    } catch (error) {
      // A broken listener must not stop the others or the SDK: report it like an uncaught error.
      try {
        if (typeof env.reportError === "function") env.reportError(error);
        else console.error(error);
      } catch {}
    }
  }
}

// ---------- language and appearance (SPEC 7) ----------

const baseLanguage = (tag: string) => tag.split("-")[0];

function deviceLanguages(): string[] {
  try {
    const nav = env.navigator;
    const tags: unknown[] = nav?.languages?.length ? Array.from(nav.languages) : [nav?.language];
    return tags.filter((tag): tag is string => typeof tag === "string" && tag !== "");
  } catch {
    return [];
  }
}

function availableLanguages(): string[] {
  const tags = active?.languages ?? defaults.languages;
  return Array.isArray(tags) ? tags.filter((tag): tag is string => typeof tag === "string") : [];
}

function defaultLanguage(): string {
  const tag = active?.defaultLanguage ?? defaults.defaultLanguage;
  return typeof tag === "string" ? tag : availableLanguages()[0] ?? "";
}

/** The first wanted tag that is available: the full tag (pt-BR) first, then its base language (pt). */
function matchLanguage(wanted: string[], available: string[]): string | undefined {
  const find = (tag: string) => available.find((candidate) => candidate.toLowerCase() === tag.toLowerCase());
  for (const tag of wanted) {
    const normalized = tag.replace(/_/g, "-");
    const found = find(normalized) ?? find(baseLanguage(normalized));
    if (found) return found;
  }
  return undefined;
}

function currentLanguage(): string {
  const wanted = languageOverride ? [languageOverride, ...deviceLanguages()] : deviceLanguages();
  return matchLanguage(wanted, availableLanguages()) ?? defaultLanguage();
}

function darkQuery(): any {
  try {
    return typeof env.matchMedia === "function" ? env.matchMedia("(prefers-color-scheme: dark)") : null;
  } catch {
    return null;
  }
}

function isDark(): boolean {
  if (appearance !== "auto") return appearance === "dark";
  try {
    return !!(media ?? darkQuery())?.matches;
  } catch {
    return false;
  }
}

// ---------- reading values (SPEC 8) ----------

/**
 * Looks a key up in the active payload, then in the bundled defaults. A layer only counts when its type
 * matches and `convert` accepts its value; otherwise the next layer is tried, and finally `fallback`.
 */
function read<T>(name: string, type: SUValueType, convert: (key: Dict) => T | undefined, fallback: T): T {
  let problem = "";
  try {
    for (const payload of [active, defaults]) {
      const key = own(payload?.keys, name);
      if (!isObject(key)) continue;
      const value = key.type === type ? convert(key) : undefined;
      if (value !== undefined) {
        if (problem) warnOnce(name, `${name} ${problem} in the downloaded values; using the bundled default.`);
        return value;
      }
      problem = key.type === type ? "has an invalid value" : `is a ${String(key.type)} key, not ${type}`;
    }
  } catch {
    problem = "couldn't be read";
  }
  warnOnce(name, `${name} ${problem || "is missing"}; using the ${type} fallback.`);
  return fallback;
}

const PLACEHOLDER = /\{\{|\}\}|\{([A-Za-z_][A-Za-z0-9_]*)\}/g;

/** Fills {name} placeholders. {{ and }} are a literal { and }. Placeholders without a value stay as written. */
function format(text: string, args?: Dict): string {
  return text.replace(PLACEHOLDER, (match, name?: string) => {
    if (name === undefined) return match[0]; // "{{" → "{", "}}" → "}"
    const value = own(args, name);
    return value === undefined || value === null ? match : String(value);
  });
}

function pluralCategory(language: string, count: number): string {
  try {
    let rules = pluralRules.get(language);
    if (!rules) {
      rules = new Intl.PluralRules(language);
      pluralRules.set(language, rules);
    }
    return rules.select(count);
  } catch {
    return count === 1 ? "one" : "other"; // no Intl, or a tag it doesn't know
  }
}

/** A text key; `count` is null for string() and a number for plural(). */
function text(name: string, count: number | null, args?: SUArgs): string {
  return read(name, "text", (key) => {
    const translations = key.value;
    if (!isObject(translations)) return undefined;
    const has = (tag: string) => typeof own(translations, tag) === "string" || isObject(own(translations, tag));
    // Current language → its base language → defaultLanguage → "" (SPEC 7).
    const current = currentLanguage();
    const language = [current, baseLanguage(current), defaultLanguage()].find(has);
    if (language === undefined) return "";
    let form = own(translations, language);
    if (isObject(form)) {
      // Plural forms: the category of the text's own language, else "other". string() on a plural key shows "other".
      const category = count === null ? "other" : pluralCategory(language, count);
      form = typeof own(form, category) === "string" ? own(form, category) : own(form, "other");
    }
    if (typeof form !== "string") return "";
    return format(form, count === null ? args : { ...args, count: String(count) });
  }, "");
}

const HEX_COLOR = /^#([0-9a-f]{6})([0-9a-f]{2})?$/i;

/** "#RRGGBB" stays as is; "#RRGGBBAA" (alpha last, like CSS) becomes "rgba(r, g, b, a)" for every browser. */
function cssColor(hex: unknown): string | undefined {
  const match = typeof hex === "string" ? HEX_COLOR.exec(hex.trim()) : null;
  if (!match) return undefined;
  const alpha = match[2] === undefined ? 255 : parseInt(match[2], 16);
  if (alpha === 255) return `#${match[1].toUpperCase()}`;
  const rgb = parseInt(match[1], 16);
  return `rgba(${rgb >> 16}, ${(rgb >> 8) & 255}, ${rgb & 255}, ${Math.round((alpha / 255) * 1000) / 1000})`;
}

/** A number of CSS px, "fill" or "wrap". A negative size can't be used, so it counts as missing (SPEC 8). */
const rawSize = (value: unknown): SUSizeValue | undefined =>
  (isNumber(value) && value >= 0) || value === "fill" || value === "wrap" ? value : undefined;

/** Scale (SPEC 1) → CSS object-fit. */
const OBJECT_FIT: Dict = { fit: "contain", fill: "cover", stretch: "fill", center: "none" };

const isAssetId = (id: unknown): id is string => typeof id === "string" && id !== "";

// ---------- applying downloads (SPEC 5) ----------

function keyNames(): string[] {
  return [...new Set([...Object.keys(active?.keys ?? {}), ...Object.keys(defaults.keys)])].sort();
}

/** Everything a listener can read, as one string, to tell whether anything changed. */
function snapshot(): string {
  const values: Dict = {};
  for (const name of keyNames()) values[name] = own(active?.keys, name) ?? own(defaults.keys, name);
  return JSON.stringify([values, SU.release, SU.environment, availableLanguages(), defaultLanguage(), currentLanguage()]);
}

function applyDownload(payload: SUPayload): void {
  const before = snapshot();
  const previous: Record<string, SUKey> = active?.keys ?? {};
  const keys: Record<string, SUKey> = Object.create(null); // no prototype: a key named "__proto__" stays a key
  // Start from what is in use, so keys missing from the download stay until the next launch.
  for (const name of Object.keys(previous)) keys[name] = previous[name];
  for (const name of Object.keys(payload.keys)) {
    const key = payload.keys[name];
    const known = own(previous, name) !== undefined || own(defaults.keys, name) !== undefined;
    // A known next_launch key keeps the value it had at launch (in `previous`, or the defaults when absent).
    // Its new value is in the cache and becomes active at the next start(). New keys are added right away.
    if (known && isObject(key) && key.apply === "next_launch") continue;
    keys[name] = key;
  }
  active = { ...payload, keys }; // app fields (release, languages, …) update right away
  if (snapshot() !== before) notify();
}

// ---------- network (SPEC 3 and 4) ----------

async function download(mine: number): Promise<void> {
  if (!client || typeof env.fetch !== "function") return;
  const { base, token } = client;
  const query = new URLSearchParams({ platform: "web", version: settings.version, build: settings.build, id: installId });
  if (settings.country) query.set("country", settings.country); // without it, the server uses the IP address
  const headers: Record<string, string> = { Authorization: `Bearer ${token}`, "X-SU-SDK": `web/${SDK_VERSION}` };
  if (active && etag) headers["If-None-Match"] = etag;
  const controller = typeof env.AbortController === "function" ? new env.AbortController() : null;
  const timeout = controller && typeof env.setTimeout === "function" ? env.setTimeout(() => controller.abort(), REQUEST_TIMEOUT) : null;
  timeout?.unref?.(); // Node only, like the refresh timer
  abortRequest = controller ? () => controller.abort() : null;
  try {
    // "no-store" keeps the browser's HTTP cache out of the way: our own If-None-Match / 304 handling decides.
    const response = await env.fetch(`${base}/v1/config?${query}`, { headers, cache: "no-store", signal: controller?.signal });
    if (mine !== session) return;
    if (response.status === 304) return log("no changes (304)");
    if (response.status !== 200) return log(`the server answered ${response.status}; keeping the current values`);
    const payload = asPayload(await response.json());
    if (mine !== session) return;
    if (!payload) return log("the answer isn't a SkipUpdate payload; keeping the current values");
    etag = response.headers?.get?.("ETag") ?? null;
    writeStored(cacheStorageKey(token), JSON.stringify({ etag, payload }));
    log(`downloaded release ${String(payload.release)}`);
    applyDownload(payload);
  } finally {
    if (timeout !== null) env.clearTimeout?.(timeout);
    if (mine === session) abortRequest = null;
  }
}

// ---------- refresh triggers (SPEC 4) ----------

function isVisible(): boolean {
  try {
    return env.document?.visibilityState !== "hidden";
  } catch {
    return true;
  }
}

function startTimer(): void {
  stopTimer();
  try {
    if (typeof env.setInterval !== "function") return;
    timer = env.setInterval(() => {
      if (isVisible()) void SU.refresh();
    }, settings.interval * 1000);
    timer?.unref?.(); // Node only: the refresh timer must not keep a script or test process alive
  } catch {
    timer = null;
  }
}

function stopTimer(): void {
  try {
    if (timer !== null) env.clearInterval?.(timer);
  } catch {}
  timer = null;
}

function listen(target: any, type: string, handler: () => void): void {
  try {
    if (typeof target?.addEventListener === "function") {
      target.addEventListener(type, handler);
      teardown.push(() => target.removeEventListener(type, handler));
    } else if (typeof target?.addListener === "function") {
      target.addListener(handler); // MediaQueryList in Safari before 14
      teardown.push(() => target.removeListener(handler));
    }
  } catch {}
}

function startTriggers(): void {
  // Coming back to the foreground fetches right away; the interval only runs while the page is visible.
  listen(env.document, "visibilitychange", () => {
    if (!isVisible()) return stopTimer();
    void SU.refresh();
    startTimer();
  });
  media = darkQuery();
  listen(media, "change", () => {
    if (appearance === "auto") notify();
  });
  if (isVisible()) startTimer();
}

function stopTriggers(): void {
  for (const remove of teardown) {
    try {
      remove();
    } catch {}
  }
  teardown = [];
  media = null;
  stopTimer();
  try {
    abortRequest?.();
  } catch {}
  abortRequest = null;
}

// ---------- public API ----------

export const SU = {
  /**
   * Starts the SDK: loads the install id, the defaults and the cached values (per token), then downloads the
   * published values now, whenever the page becomes visible again, and every `refreshInterval` while it is visible.
   * Calling it again starts over, like a new launch. Resolves after the first download attempt; never rejects.
   * Also accepts `start(key, options)`.
   */
  start(options: SUOptions | string, more?: Omit<SUOptions, "key">): Promise<void> {
    try {
      const o: Partial<SUOptions> = typeof options === "string" ? { ...more, key: options } : { ...options };
      const before = snapshot();
      stopTriggers();
      session++;
      inFlight = null;
      warned.clear();
      const interval = Number(o.refreshInterval);
      settings = {
        version: optionText(o.version, "0.0.0"),
        build: optionText(o.build, "0"),
        country: countryCode(o.country),
        interval: Math.max(MIN_INTERVAL, interval > 0 ? interval : DEFAULT_INTERVAL),
        debug: o.debugLogs === true,
      };
      if (o.country != null && !settings.country) warn(`options.country must be two letters, like "DE"; no country is sent.`);
      defaults = asPayload(o.defaults) ?? { keys: {} };
      client = parseClientKey(o.key as string);
      languageOverride = readStored(LANGUAGE_STORAGE_KEY) ?? languageOverride;
      installId = loadInstallId();
      const cached = client ? readCache(client.token) : null;
      active = cached?.payload ?? null;
      etag = cached?.etag ?? null;
      if (!client) {
        // Shown even without debugLogs: with a bad key the app silently never gets updates.
        console.warn("[SkipUpdate] The client key isn't valid (expected https://su_live_…@your-server). Using the bundled defaults only.");
      }
      if (snapshot() !== before) notify();
      if (!client) return Promise.resolve();
      startTriggers();
      return SU.refresh();
    } catch (error) {
      log("start failed", error);
      return Promise.resolve();
    }
  },

  /** Downloads the published values now (pull to refresh, tests). Joins a download that is running. Never rejects. */
  refresh(): Promise<void> {
    if (!inFlight && client) {
      const mine = session;
      inFlight = download(mine)
        .catch((error) => log("couldn't download the values; keeping the current ones", error))
        .finally(() => {
          if (mine === session) inFlight = null;
        });
    }
    return inFlight ?? Promise.resolve();
  },

  /** A translated text, with {placeholders} filled from `args`. */
  string(key: string, args?: SUArgs): string {
    return text(key, null, args);
  },

  /** A plural text for `count` ({count} is filled in), with the plural rules of the text's language. */
  plural(key: string, count: number, args?: SUArgs): string {
    return text(key, Number(count), args);
  },

  /** A constant text (type "string"). */
  constant(key: string): string {
    return read(key, "string", (k) => (typeof k.value === "string" ? k.value : undefined), "");
  },

  url(key: string): string {
    return read(key, "url", (k) => (typeof k.value === "string" ? k.value : undefined), "");
  },

  bool(key: string): boolean {
    return read(key, "bool", (k) => (typeof k.value === "boolean" ? k.value : undefined), false);
  },

  int(key: string): number {
    return read(key, "int", (k) => (isNumber(k.value) ? Math.trunc(k.value) : undefined), 0);
  },

  float(key: string): number {
    return read(key, "float", (k) => (isNumber(k.value) ? k.value : undefined), 0);
  },

  /** A CSS color for the current appearance: "#0A66FF", or "rgba(…)" when it has alpha. Missing dark uses light. */
  color(key: string): string {
    return read(key, "color", (k) => {
      const light = cssColor(own(k.value, "light"));
      return light && ((isDark() && cssColor(own(k.value, "dark"))) || light);
    }, "transparent");
  },

  /** A CSS size: "16px", "100%" (fill) or "auto" (wrap). */
  size(key: string): string {
    const value = SU.sizeValue(key);
    return value === "fill" ? "100%" : value === "wrap" ? "auto" : `${value}px`;
  },

  /** The raw size: CSS px, "fill" or "wrap". */
  sizeValue(key: string): SUSizeValue {
    return read(key, "size", (k) => rawSize(k.value), "wrap");
  },

  /** A CSS object-fit value: "contain" (fit), "cover" (fill), "fill" (stretch) or "none" (center). */
  scale(key: string): string {
    return read(key, "scale", (k): string | undefined => (typeof k.value === "string" ? own(OBJECT_FIT, k.value) : undefined), "contain");
  },

  /** The raw option of a choice key. The generated SUEnum falls back when it doesn't know the option. */
  enumValue(key: string): string {
    return read(key, "enum", (k) => {
      if (typeof k.value !== "string") return undefined;
      // An option the key's own options don't list counts as missing (SPEC 8). Without options there's nothing to check.
      const options = k.options;
      return !Array.isArray(options) || options.length === 0 || options.includes(k.value) ? k.value : undefined;
    }, "");
  },

  /** The image URL for the current appearance ({base}/v1/assets/<id>); "" when there is none. */
  image(key: string): string {
    return read(key, "image", (k) => {
      const light = own(k.value, "light");
      const dark = own(k.value, "dark");
      if (!isAssetId(light)) return undefined;
      const id = isDark() && isAssetId(dark) ? dark : light;
      return client ? `${client.base}/v1/assets/${encodeURIComponent(id)}` : ""; // no valid key: no server
    }, "");
  },

  /**
   * Sets --su-<key in kebab case> for every color and size key (--su-primary, --su-card-padding, …) on `element`
   * (default: document.documentElement). Values follow the current appearance; call it again from onChange.
   */
  applyCSSVariables(element?: { style: { setProperty(name: string, value: string): void } } | null): void {
    try {
      const style = (element ?? env.document?.documentElement)?.style;
      if (typeof style?.setProperty !== "function") return;
      for (const name of keyNames()) {
        const types = [typeOf(active, name), typeOf(defaults, name)];
        const variable = `--su-${name.toLowerCase().replace(/_/g, "-")}`;
        if (types.includes("color")) style.setProperty(variable, SU.color(name));
        else if (types.includes("size")) style.setProperty(variable, SU.size(name));
      }
    } catch (error) {
      log("couldn't set the CSS variables", error);
    }
  },

  /** Calls `callback` after values may have changed (download, language, appearance). Returns an unsubscribe function. */
  onChange(callback: () => void): () => void {
    if (typeof callback !== "function") return () => {};
    const listener = () => callback(); // own wrapper: the same callback can be added twice and removed separately
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
    };
  },

  /** The language texts are shown in. Setting it saves the choice for the next launch; null follows the device again. */
  get language(): string {
    try {
      return currentLanguage();
    } catch {
      return "";
    }
  },
  set language(value: string | null) {
    try {
      const next = typeof value === "string" && value.trim() ? value.trim() : null;
      if (next === languageOverride) return;
      languageOverride = next;
      writeStored(LANGUAGE_STORAGE_KEY, next);
      notify();
    } catch (error) {
      log("couldn't set the language", error);
    }
  },

  /** The languages of the current values. */
  get languages(): string[] {
    return availableLanguages();
  },

  /** The release in use; 0 while only the bundled defaults are in use. */
  get release(): number {
    return isNumber(active?.release) ? active.release : 0;
  },

  /** "test" or "live": from the downloaded values, else from the client key, else from the defaults. */
  get environment(): string {
    if (typeof active?.environment === "string") return active.environment;
    return client?.environment ?? (typeof defaults.environment === "string" ? defaults.environment : "");
  },

  /**
   * This install's id, sent as `id` with every config request so the server can place it in rollouts: a random
   * UUID v4, saved in localStorage ("skipupdate:id") and the same for Test and Live. "" until start() is called.
   */
  get installId(): string {
    return installId;
  },

  /** "auto" follows prefers-color-scheme; "light" and "dark" override it for colors and images. */
  get appearance(): SUAppearance {
    return appearance;
  },
  set appearance(value: SUAppearance) {
    const next: SUAppearance = value === "light" || value === "dark" ? value : "auto";
    if (next === appearance) return;
    appearance = next;
    notify();
  },
};
