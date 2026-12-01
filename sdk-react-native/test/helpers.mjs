// Test helpers: the spec fixtures, an AsyncStorage-like storage, a fake host (the platform) and a fake server.
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";

export const TOKEN = "su_test_abcdefgh12345678";
export const KEY = `http://${TOKEN}@localhost:8793`;
export const CACHE = `skipupdate:cache:${TOKEN}`;

/** A fresh copy of spec/fixtures/<name>.json. */
export const fixture = (name) => JSON.parse(readFileSync(new URL(`../../spec/fixtures/${name}.json`, import.meta.url), "utf8"));

/** Like AsyncStorage: every call answers asynchronously. */
export function fakeStorage(entries = {}) {
  const map = new Map(Object.entries(entries));
  return {
    map,
    getItem: async (name) => (map.has(name) ? map.get(name) : null),
    setItem: async (name, value) => void map.set(name, String(value)),
    removeItem: async (name) => void map.delete(name),
  };
}

export const failingStorage = () => ({
  getItem: async () => { throw new Error("blocked"); },
  setItem: async () => { throw new Error("blocked"); },
  removeItem: () => { throw new Error("blocked"); },
});

/** What the engine asks the platform, with switches for light/dark and the foreground. */
export function fakeHost({ platform = "ios", languages = ["en-US"], dark = false, dev = false } = {}) {
  const appearance = new Set();
  const foreground = new Set();
  const host = {
    state: { platform, languages, dark, foreground: true, dev },
    platform: () => host.state.platform,
    deviceLanguages: () => host.state.languages,
    systemDark: () => host.state.dark,
    onAppearanceChange: (callback) => (appearance.add(callback), () => appearance.delete(callback)),
    isForeground: () => host.state.foreground,
    onForegroundChange: (callback) => (foreground.add(callback), () => foreground.delete(callback)),
    dev: () => host.state.dev,
    setDark(value) {
      host.state.dark = value;
      for (const callback of [...appearance]) callback();
    },
    setForeground(value) {
      host.state.foreground = value;
      for (const callback of [...foreground]) callback(value);
    },
    listeners: () => ({ appearance: appearance.size, foreground: foreground.size }),
  };
  return host;
}

/**
 * A fake SkipUpdate server on globalThis.fetch: serves `payload` with an ETag and answers 304 when If-None-Match
 * matches. Push to `failures` to break the next requests: a status code, "network" (fetch rejects), "garbage".
 * Set `gate` to a promise to hold answers until it resolves.
 */
export function fakeServer(payload) {
  const server = {
    payload,
    requests: [],
    failures: [],
    gate: null,
    etag: () => `"${createHash("sha256").update(JSON.stringify(server.payload)).digest("hex").slice(0, 16)}"`,
    async fetch(url, init = {}) {
      const headers = Object.fromEntries(Object.entries(init.headers ?? {}).map(([name, value]) => [name.toLowerCase(), value]));
      const request = { url: new URL(url), headers, init, status: 0 };
      server.requests.push(request);
      if (server.gate) await server.gate;
      const failure = server.failures.shift();
      if (failure === "network") throw new TypeError("Network request failed");
      const respond = (body, status, extra = {}) => {
        request.status = status;
        return new Response(body, { status, headers: extra });
      };
      if (failure === "garbage") return respond("<html>oops</html>", 200);
      if (failure) return respond(JSON.stringify({ error: "Simulated failure" }), failure);
      const etag = server.etag();
      if (headers["if-none-match"] === etag) return respond(null, 304, { ETag: etag });
      return respond(JSON.stringify(server.payload), 200, { ETag: etag, "Content-Type": "application/json" });
    },
  };
  globalThis.fetch = server.fetch;
  return server;
}

/** Lets pending promise callbacks run. */
export const settle = async () => {
  for (let i = 0; i < 20; i++) await new Promise((resolve) => setImmediate(resolve));
};

/** Counts console.warn calls while `body` runs, without printing them. */
export async function captureWarnings(body) {
  const original = console.warn;
  const warnings = [];
  console.warn = (...args) => warnings.push(args.join(" "));
  try {
    await body();
  } finally {
    console.warn = original;
  }
  return warnings;
}
