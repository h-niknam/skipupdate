// SkipUpdate for React Native: the engine (SPEC.md sections 2–8), without React Native imports so it can be tested
// in Node. index.ts connects it to React Native (AppState, Appearance, the device's languages) and adds the hook.
// Public APIs never throw: a broken value falls back to the bundled default, then to the type's fallback.
import { pluralCategory } from "./plurals.js";

const SDK_VERSION = "0.1.1";
const DEFAULT_INTERVAL = 300; // seconds between refreshes while the app is in the foreground (SPEC 4)
const MIN_INTERVAL = 30;
const REQUEST_TIMEOUT = 30_000; // ms. One request at a time, so a hung request must not block every later one.
const LANGUAGE_STORAGE_KEY = "skipupdate:language";
const ID_STORAGE_KEY = "skipupdate:id"; // one install id, shared by Test and Live (SPEC 4)
const cacheStorageKey = (token: string) => `skipupdate:cache:${token}`; // per token: Test and Live never mix
const PLATFORMS = ["ios", "android", "web"];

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

/** The payload of GET /v1/config (SPEC section 3). */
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

/** The built-in values (SU_DEFAULTS from the generated su.ts): one payload, or one per platform when they differ. */
export type SUDefaults = SUPayload | { ios?: SUPayload; android?: SUPayload; web?: SUPayload };

/** "auto" follows the system's light or dark mode. */
export type SUAppearance = "auto" | "light" | "dark";

/** Values for the {placeholders} of a text. */
export type SUArgs = Record<string, string | number>;

/** A raw size: density-independent pixels, "fill" or "wrap". */
export type SUSizeValue = number | "fill" | "wrap";

/** A size for a style: a number (dp), "100%" (fill) or "auto" (wrap). */
export type SUDimension = number | "100%" | "auto";

/** An <Image resizeMode>: "contain" (fit), "cover" (fill), "stretch" or "center". */
export type SUResizeMode = "contain" | "cover" | "stretch" | "center";

/** An <Image source>: a bundled image (from SU_ASSETS), { uri } to download, or {} when there is no image. */
export type SUImageSource = number | { uri?: string };

/**
 * Where the SDK keeps its few values between launches: the install id, the language choice and the last download.
 * AsyncStorage fits as it is; for MMKV, wrap getString/set/delete.
 */
export interface SUStorage {
  getItem(key: string): Promise<string | null> | string | null | undefined;
  setItem(key: string, value: string): Promise<unknown> | unknown;
  removeItem(key: string): Promise<unknown> | unknown;
}

export interface SUOptions {
  /** The client key from the panel, for example "https://su_live_…@api.example.com". */
  key: string;
  /** The built-in values: SU_DEFAULTS from the generated su.ts. Used offline and on the first launch. */
  defaults?: SUDefaults;
  /** Bundled images: SU_ASSETS from the generated su.ts (the CLI's --assets), so images show offline. */
  assets?: Record<string, number>;
  /**
   * Keeps the install id, the language choice and the last download between launches: pass AsyncStorage
   * (@react-native-async-storage/async-storage). Without it everything is kept in memory for this run only.
   */
  storage?: SUStorage;
  /** The app version for version rules, like "1.2.0" (expo-application's nativeApplicationVersion). Default "0.0.0". */
  version?: string;
  /** The app build for build rules, like "45" (expo-application's nativeBuildVersion). Default "0". */
  build?: string | number;
  /**
   * The user's country as a two-letter ISO 3166-1 code, like "DE" (any case; sent upper case). For testing and for
   * apps that know their user's country. Without it, the server uses the country of the IP address.
   */
  country?: string;
  /** The device's preferred languages, like ["de-DE", "en"] (expo-localization's getLocales()). Default: read from React Native. */
  languages?: readonly string[] | (() => readonly string[]);
  /** "ios", "android" or "web": the platform's rules apply. Default: Platform.OS. */
  platform?: string;
  /** Seconds between refreshes while the app is in the foreground (default 300, minimum 30). */
  refreshInterval?: number;
  /** Log what the SDK does to the console (default false). */
  debugLogs?: boolean;
}

/** What useSkipUpdate() returns: a new object whenever something changed. */
export interface SUState {
  /** The values saved on the device are loaded (start() resolved). Until then the built-in values show. */
  ready: boolean;
  release: number;
  environment: string;
  language: string;
  languages: string[];
  appearance: SUAppearance;
  isDark: boolean;
}

/** A client key split into its parts (SPEC section 2). */
export interface SUClientKey {
  token: string;
  /** Scheme, host and port, without a path: "http://localhost:8788". */
  base: string;
  environment: "test" | "live";
}

/** What the engine needs from the platform. index.ts gives React Native's. */
export interface SUHost {
  /** Platform.OS. */
  platform(): string;
  /** The device's preferred languages, best first. */
  deviceLanguages(): string[];
  /** The system is in dark mode. */
  systemDark(): boolean;
  /** Calls back when the system's light/dark changes. Returns a function that stops it. */
  onAppearanceChange(callback: () => void): () => void;
  /** The app is in the foreground. */
  isForeground(): boolean;
  /** Calls back when the app comes to the foreground (true) or goes to the background (false). */
  onForegroundChange(callback: (foreground: boolean) => void): () => void;
  /** __DEV__: setup mistakes are worth a warning. */
  dev(): boolean;
}

const NO_HOST: SUHost = {
  platform: () => "web",
  deviceLanguages: () => [],
  systemDark: () => false,
  onAppearanceChange: () => () => {},
  isForeground: () => true,
  onForegroundChange: () => () => {},
  dev: () => false,
};

/** Splits a client key into token and base URL. Returns null when it isn't a valid key. */
export function parseClientKey(clientKey: string): SUClientKey | null {
  try {
    const text = String(clientKey).trim();
    // React Native's URL can't read the user part, so the key is split by hand: scheme://token@host[:port][/…]
    const match = /^(https?):\/\/(su_(test|live)_[a-z0-9]+)@(\[[0-9a-fA-F:.]+\]|[A-Za-z0-9.-]+)(:\d{1,5})?(?:[/?#].*)?$/.exec(text);
    if (!match) return null;
    return { token: match[2], base: `${match[1]}://${match[4].toLowerCase()}${match[5] ?? ""}`, environment: match[3] as "test" | "live" };
  } catch {
    return null;
  }
}

// ---------- helpers ----------

const env = globalThis as any;

type Dict = Record<string, unknown>;
const isObject = (value: unknown): value is Dict => typeof value === "object" && value !== null && !Array.isArray(value);
const isNumber = (value: unknown): value is number => typeof value === "number" && Number.isFinite(value);
/** Own properties only, so names like "constructor" or "__proto__" never reach Object.prototype. */
const own = (object: unknown, name: string): any =>
  isObject(object) && Object.prototype.hasOwnProperty.call(object, name) ? object[name] : undefined;
const asPayload = (value: unknown): SUPayload | null => (isObject(value) && isObject(value.keys) ? (value as SUPayload) : null);
const optionText = (value: unknown, fallback: string): string =>
  isNumber(value) ? String(value) : typeof value === "string" && value.trim() ? value.trim() : fallback;
/** options.country: exactly two letters, in upper case ("de" → "DE"); "" (not sent) for anything else (SPEC 4). */
const countryCode = (value: unknown): string => (typeof value === "string" && /^[A-Za-z]{2}$/.test(value) ? value.toUpperCase() : "");
const baseLanguage = (tag: string) => tag.split("-")[0];
const UUID_V4 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

/** The defaults are one payload, or one per platform: this platform's, else any. */
function pickDefaults(defaults: unknown, platform: string): SUPayload | null {
  const payload = asPayload(defaults);
  if (payload || !isObject(defaults)) return payload;
  return asPayload(own(defaults, platform)) ?? Object.keys(defaults).map((name) => asPayload(own(defaults, name))).find(Boolean) ?? null;
}

/** A random UUID v4 in lower case. Hermes has no Web Crypto unless the app adds it; the id only splits installs into rollouts. */
function newInstallId(): string {
  const bytes = new Uint8Array(16);
  try {
    env.crypto.getRandomValues(bytes);
  } catch {
    for (let i = 0; i < bytes.length; i++) bytes[i] = Math.floor(Math.random() * 256);
  }
  bytes[6] = (bytes[6] & 0x0f) | 0x40; // version 4
  bytes[8] = (bytes[8] & 0x3f) | 0x80; // variant 10xx (RFC 4122)
  const hex = Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

/** Keeps values in memory when the app gives no storage. */
function memoryStorage(): SUStorage {
  const values = new Map<string, string>();
  return {
    getItem: (name) => values.get(name) ?? null,
    setItem: (name, value) => void values.set(name, value),
    removeItem: (name) => void values.delete(name),
  };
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

const HEX_COLOR = /^#([0-9a-f]{6})([0-9a-f]{2})?$/i;

/** "#RRGGBB" stays as is; "#RRGGBBAA" (alpha last, like CSS) becomes "rgba(r, g, b, a)". */
function styleColor(hex: unknown): string | undefined {
  const match = typeof hex === "string" ? HEX_COLOR.exec(hex.trim()) : null;
  if (!match) return undefined;
  const alpha = match[2] === undefined ? 255 : parseInt(match[2], 16);
  if (alpha === 255) return `#${match[1].toUpperCase()}`;
  const rgb = parseInt(match[1], 16);
  return `rgba(${rgb >> 16}, ${(rgb >> 8) & 255}, ${rgb & 255}, ${Math.round((alpha / 255) * 1000) / 1000})`;
}

const rawSize = (value: unknown): SUSizeValue | undefined =>
  (isNumber(value) && value >= 0) || value === "fill" || value === "wrap" ? value : undefined;

/** Scale (SPEC 1) → <Image resizeMode>. */
const RESIZE_MODE: Record<string, SUResizeMode> = { fit: "contain", fill: "cover", stretch: "stretch", center: "center" };

const isAssetId = (id: unknown): id is string => typeof id === "string" && id !== "";

// ---------- the engine ----------

export function createSkipUpdate(host: SUHost = NO_HOST) {
  let session = 0; // bumped by every start(), so answers that belong to an older start() are dropped
  let client: SUClientKey | null = null;
  let settings = { version: "0.0.0", build: "0", country: "", platform: "web", interval: DEFAULT_INTERVAL, debug: false };
  let defaults: SUPayload = { keys: {} };
  let assets: Record<string, number> = {};
  let active: SUPayload | null = null; // the cached or downloaded payload in use; null while only defaults exist
  let etag: string | null = null;
  const initialStorage = memoryStorage();
  let storage: SUStorage = initialStorage;
  let languageOption: SUOptions["languages"] = undefined;
  let inFlight: Promise<void> | null = null;
  let starting: Promise<void> | null = null; // the local load and first download of the latest start()
  let ready = false;
  let abortRequest: (() => void) | null = null;
  let timer: any = null;
  let teardown: Array<() => void> = [];
  let appearance: SUAppearance = "auto";
  let languageOverride: string | null = null;
  let installId = "";
  let state: SUState | null = null; // what useSkipUpdate() returns; rebuilt after every change
  let warnedNoStorage = false;
  const listeners = new Set<() => void>();
  const warned = new Set<string>();

  // ---------- logging ----------

  function log(message: string, ...details: unknown[]): void {
    if (!settings.debug) return;
    try {
      console.log(`[SkipUpdate] ${message}`, ...details); // console.warn would open a LogBox warning in development
    } catch {}
  }

  /** One warning per key, and only with debugLogs (SPEC 8). */
  function warnOnce(name: string, message: string): void {
    if (!settings.debug || warned.has(name)) return;
    warned.add(name);
    log(message);
  }

  function notify(): void {
    state = null;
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

  // ---------- storage ----------

  async function readStored(name: string): Promise<string | null> {
    try {
      const value = await storage.getItem(name);
      return typeof value === "string" ? value : null;
    } catch {
      return null;
    }
  }

  async function writeStored(name: string, value: string | null): Promise<void> {
    try {
      if (value === null) await storage.removeItem(name);
      else await storage.setItem(name, value);
    } catch (error) {
      log("couldn't save to the storage; keeping the values in memory only", error);
    }
  }

  async function readCache(token: string): Promise<{ payload: SUPayload; etag: string | null } | null> {
    try {
      const saved = JSON.parse((await readStored(cacheStorageKey(token))) ?? "null");
      const payload = asPayload(saved?.payload);
      return payload ? { payload, etag: typeof saved.etag === "string" ? saved.etag : null } : null;
    } catch {
      return null;
    }
  }

  /** The saved install id, or a new one (saved). When storage fails, the id made in this run is reused. */
  async function loadInstallId(): Promise<string> {
    const saved = await readStored(ID_STORAGE_KEY);
    if (saved !== null && UUID_V4.test(saved)) return saved;
    const id = installId || newInstallId();
    await writeStored(ID_STORAGE_KEY, id);
    return id;
  }

  // ---------- language and appearance (SPEC 7) ----------

  function deviceLanguages(): string[] {
    try {
      const tags = typeof languageOption === "function" ? languageOption() : languageOption ?? host.deviceLanguages();
      return Array.from(tags ?? []).filter((tag): tag is string => typeof tag === "string" && tag !== "");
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

  function isDark(): boolean {
    if (appearance !== "auto") return appearance === "dark";
    try {
      return host.systemDark();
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

  const assetURL = (id: string) => (client ? `${client.base}/v1/assets/${encodeURIComponent(id)}` : "");

  /** The asset id of an image key for the current appearance, or undefined. */
  function imageId(name: string): string | undefined {
    return read<string | undefined>(name, "image", (k) => {
      const light = own(k.value, "light");
      const dark = own(k.value, "dark");
      if (!isAssetId(light)) return undefined;
      return isDark() && isAssetId(dark) ? dark : light;
    }, undefined);
  }

  // ---------- applying downloads (SPEC 5) ----------

  function keyNames(): string[] {
    return [...new Set([...Object.keys(active?.keys ?? {}), ...Object.keys(defaults.keys)])].sort();
  }

  /** Everything a listener can read, as one string, to tell whether anything changed. */
  function snapshot(): string {
    try {
      const values: Dict = {};
      for (const name of keyNames()) values[name] = own(active?.keys, name) ?? own(defaults.keys, name);
      return JSON.stringify([values, active?.release, active?.environment, availableLanguages(), defaultLanguage(), currentLanguage()]);
    } catch {
      return String(Math.random()); // can't tell: treat it as a change
    }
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

  async function download(mine: number, key: SUClientKey): Promise<void> {
    if (typeof env.fetch !== "function") return;
    const query = [
      ["platform", settings.platform],
      ["version", settings.version],
      ["build", settings.build],
      ["id", installId],
      ...(settings.country ? [["country", settings.country]] : []), // without it, the server uses the IP address
    ].map(([name, value]) => `${name}=${encodeURIComponent(value)}`).join("&");
    const headers: Record<string, string> = { Authorization: `Bearer ${key.token}`, "X-SU-SDK": `react-native/${SDK_VERSION}` };
    if (active && etag) headers["If-None-Match"] = etag;
    const controller = typeof env.AbortController === "function" ? new env.AbortController() : null;
    const timeout = controller ? setTimeout(() => controller.abort(), REQUEST_TIMEOUT) : null;
    (timeout as any)?.unref?.(); // Node only (tests)
    abortRequest = controller ? () => controller.abort() : null;
    try {
      const response = await env.fetch(`${key.base}/v1/config?${query}`, { headers, signal: controller?.signal });
      if (mine !== session) return;
      if (response.status === 304) return log("no changes (304)");
      if (response.status !== 200) return log(`the server answered ${response.status}; keeping the current values`);
      const payload = asPayload(JSON.parse(await response.text()));
      if (mine !== session) return;
      if (!payload) return log("the answer isn't a SkipUpdate payload; keeping the current values");
      const newEtag: string | null = response.headers?.get?.("ETag") ?? null;
      await writeStored(cacheStorageKey(key.token), JSON.stringify({ etag: newEtag, payload }));
      if (mine !== session) return;
      etag = newEtag;
      log(`downloaded release ${String(payload.release)}`);
      applyDownload(payload);
    } finally {
      if (timeout !== null) clearTimeout(timeout);
      if (mine === session) abortRequest = null;
    }
  }

  function refresh(): Promise<void> {
    if (!ready) return starting ?? Promise.resolve(); // start() downloads as soon as the saved values are loaded
    if (!inFlight && client) {
      const mine = session;
      inFlight = download(mine, client)
        .catch((error) => log("couldn't download the values; keeping the current ones", error))
        .finally(() => {
          if (mine === session) inFlight = null;
        });
    }
    return inFlight ?? Promise.resolve();
  }

  // ---------- refresh triggers (SPEC 4) ----------

  function startTimer(): void {
    stopTimer();
    try {
      timer = setInterval(() => {
        if (safeForeground()) void refresh();
      }, settings.interval * 1000);
      timer?.unref?.(); // Node only (tests)
    } catch {
      timer = null;
    }
  }

  function stopTimer(): void {
    try {
      if (timer !== null) clearInterval(timer);
    } catch {}
    timer = null;
  }

  function safeDev(): boolean {
    try {
      return host.dev();
    } catch {
      return false;
    }
  }

  function safeForeground(): boolean {
    try {
      return host.isForeground();
    } catch {
      return true;
    }
  }

  function listen(add: () => () => void): void {
    try {
      teardown.push(add());
    } catch {}
  }

  function startTriggers(): void {
    // Coming back to the foreground fetches right away; the interval only runs while in the foreground.
    listen(() => host.onForegroundChange((foreground) => {
      if (!foreground) return stopTimer();
      void refresh();
      startTimer();
    }));
    if (safeForeground()) startTimer();
  }

  // The system's light/dark matters with or without a server, so this listener stays from the first start() on.
  let appearanceListening = false;
  function listenToAppearance(): void {
    if (appearanceListening) return;
    appearanceListening = true;
    try {
      host.onAppearanceChange(() => {
        if (appearance === "auto") notify();
      });
    } catch {}
  }

  function stopTriggers(): void {
    for (const remove of teardown) {
      try {
        remove();
      } catch {}
    }
    teardown = [];
    stopTimer();
    try {
      abortRequest?.();
    } catch {}
    abortRequest = null;
  }

  // ---------- start ----------

  /** Loads the install id, the language choice and the cached payload. */
  async function loadSaved(mine: number): Promise<void> {
    const [id, language, cached] = await Promise.all([
      loadInstallId(),
      readStored(LANGUAGE_STORAGE_KEY),
      client ? readCache(client.token) : Promise.resolve(null),
    ]);
    if (mine !== session) return; // a newer start() took over
    installId = id;
    if (language) languageOverride = language;
    active = cached?.payload ?? null;
    etag = cached?.etag ?? null;
    ready = true;
    log(`started: ${settings.platform} ${settings.version} (${settings.build}), ${cached ? `saved release ${String(cached.payload.release)}` : "no saved values"}`);
    notify(); // always: useSkipUpdate().ready turns true
  }

  function start(options: SUOptions | string, more?: Omit<SUOptions, "key">): Promise<void> {
    try {
      const o: Partial<SUOptions> = typeof options === "string" ? { ...more, key: options } : { ...options };
      const before = snapshot();
      stopTriggers();
      listenToAppearance();
      const mine = ++session;
      inFlight = null;
      ready = false;
      warned.clear();
      const interval = Number(o.refreshInterval);
      let platform = "web";
      try {
        platform = String(host.platform());
      } catch {}
      const wanted = typeof o.platform === "string" && PLATFORMS.includes(o.platform) ? o.platform : PLATFORMS.includes(platform) ? platform : "web";
      settings = {
        version: optionText(o.version, "0.0.0"),
        build: optionText(o.build, "0"),
        country: countryCode(o.country),
        platform: wanted,
        interval: Math.max(MIN_INTERVAL, interval > 0 ? interval : DEFAULT_INTERVAL),
        debug: o.debugLogs === true,
      };
      if (o.country != null && !settings.country) log(`options.country must be two letters, like "DE"; no country is sent.`);
      defaults = pickDefaults(o.defaults, wanted) ?? { keys: {} };
      assets = isObject(o.assets) ? (o.assets as Record<string, number>) : {};
      languageOption = o.languages;
      const previousToken = client?.token;
      const previousStorage = storage;
      client = parseClientKey(o.key as string);
      if (o.storage && typeof o.storage.getItem === "function") storage = o.storage;
      else if (!warnedNoStorage && previousStorage === initialStorage && safeDev()) {
        warnedNoStorage = true; // once: the app works, but forgets everything at every launch
        console.warn("[SkipUpdate] No storage given: pass storage: AsyncStorage to SU.start() so the install id, the downloaded values and the language survive restarts.");
      }
      // Another key's (or storage's) values go now; the same key keeps its values until the saved ones are loaded,
      // so a restart doesn't flash the built-in values.
      if (client?.token !== previousToken || storage !== previousStorage) {
        active = null;
        etag = null;
      }
      if (!client) {
        // Shown even without debugLogs: with a bad key the app silently never gets updates.
        console.warn("[SkipUpdate] The client key isn't valid (expected https://su_live_…@your-server). Using the built-in values only.");
      }
      if (snapshot() !== before) notify();
      const loaded = loadSaved(mine).catch((error) => log("couldn't load the saved values", error));
      starting = loaded.then(() => {
        if (mine !== session || !client) return;
        startTriggers();
        return refresh();
      });
      return loaded;
    } catch (error) {
      log("start failed", error);
      return Promise.resolve();
    }
  }

  // ---------- public API ----------

  const SU = {
    /**
     * Starts the SDK: the built-in values right away, then the values saved on the device (install id, language,
     * last download), then a download now, whenever the app comes back to the foreground and every refreshInterval
     * while it is in the foreground. Resolves once the saved values are loaded (it doesn't wait for the network).
     * Calling it again starts over, like a new launch. Never rejects. Also accepts start(key, options).
     */
    start,

    /** Downloads the published values now (pull to refresh, tests). Joins a running download. Never rejects. */
    refresh,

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

    /** A color for the current appearance: "#0A66FF", or "rgba(…)" when it has alpha. Missing dark uses light. */
    color(key: string): string {
      return read(key, "color", (k) => {
        const light = styleColor(own(k.value, "light"));
        return light && ((isDark() && styleColor(own(k.value, "dark"))) || light);
      }, "transparent");
    },

    /** A size for a style: a number (dp), "100%" (fill) or "auto" (wrap). */
    size(key: string): SUDimension {
      const value = SU.sizeValue(key);
      return value === "fill" ? "100%" : value === "wrap" ? "auto" : value;
    },

    /** The raw size: dp, "fill" or "wrap". */
    sizeValue(key: string): SUSizeValue {
      return read(key, "size", (k) => rawSize(k.value), "wrap");
    },

    /** An <Image resizeMode>: "contain" (fit), "cover" (fill), "stretch" or "center". */
    scale(key: string): SUResizeMode {
      return read(key, "scale", (k): SUResizeMode | undefined => (typeof k.value === "string" ? own(RESIZE_MODE, k.value) : undefined), "contain");
    },

    /** The raw option of a choice key. The generated SUEnum falls back when it doesn't know the option. */
    enumValue(key: string): string {
      return read(key, "enum", (k) => {
        const options = k.options;
        // An option the key's own options don't list counts as missing (SPEC 8). Without options there's nothing to check.
        return typeof k.value === "string" && (!Array.isArray(options) || options.length === 0 || options.includes(k.value)) ? k.value : undefined;
      }, "");
    },

    /**
     * An <Image source> for the current appearance: the bundled image (SU_ASSETS) when there is one, else
     * { uri: "{base}/v1/assets/<id>" } (React Native caches it), or {} when there is no image.
     */
    image(key: string): SUImageSource {
      const id = imageId(key);
      if (id === undefined) return {};
      const bundled = own(assets, id);
      if (typeof bundled === "number" || isObject(bundled)) return bundled as SUImageSource;
      const url = assetURL(id);
      return url ? { uri: url } : {};
    },

    /** The image URL for the current appearance ({base}/v1/assets/<id>); "" when there is none. */
    imageURL(key: string): string {
      const id = imageId(key);
      return id === undefined ? "" : assetURL(id);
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

    /** The state useSkipUpdate() returns: the same object until something changes. */
    getState(): SUState {
      if (!state) {
        state = {
          ready,
          release: SU.release,
          environment: SU.environment,
          language: SU.language,
          languages: SU.languages,
          appearance,
          isDark: isDark(),
        };
      }
      return state;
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
        void writeStored(LANGUAGE_STORAGE_KEY, next);
        notify();
      } catch (error) {
        log("couldn't set the language", error);
      }
    },

    /** The languages of the current values. */
    get languages(): string[] {
      return availableLanguages();
    },

    /** The release in use; 0 while only the built-in values are in use. */
    get release(): number {
      return isNumber(active?.release) ? active.release : 0;
    },

    /** "test" or "live": from the downloaded values, else from the client key, else from the defaults. */
    get environment(): string {
      if (typeof active?.environment === "string") return active.environment;
      return client?.environment ?? (typeof defaults.environment === "string" ? defaults.environment : "");
    },

    /** This install's id (a random UUID v4, saved in the storage, the same for Test and Live). "" until start() resolves. */
    get installId(): string {
      return installId;
    },

    /** The values saved on the device are loaded. */
    get isReady(): boolean {
      return ready;
    },

    /** "auto" follows the system's light or dark mode; "light" and "dark" override it for colors and images. */
    get appearance(): SUAppearance {
      return appearance;
    },
    set appearance(value: SUAppearance) {
      const next: SUAppearance = value === "light" || value === "dark" ? value : "auto";
      if (next === appearance) return;
      appearance = next;
      notify();
    },

    /** Colors and images use their dark variant now. */
    get isDark(): boolean {
      return isDark();
    },
  };
  return SU;
}

export type SkipUpdate = ReturnType<typeof createSkipUpdate>;
