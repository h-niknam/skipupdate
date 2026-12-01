// Test helpers: the spec fixtures, and fakes for the browser APIs the SDK uses, installed on globalThis.
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";

export const realFetch = globalThis.fetch;
export const TOKEN = "su_test_abcdefgh12345678";
export const KEY = `http://${TOKEN}@localhost:8793`;
export const CACHE = `skipupdate:cache:${TOKEN}`;

/** A fresh copy of spec/fixtures/<name>.json (read-only). */
export const fixture = (name) => JSON.parse(readFileSync(new URL(`../../spec/fixtures/${name}.json`, import.meta.url), "utf8"));

export function fakeStorage(entries = {}) {
  const map = new Map(Object.entries(entries));
  return {
    getItem: (name) => (map.has(name) ? map.get(name) : null),
    setItem: (name, value) => void map.set(name, String(value)),
    removeItem: (name) => void map.delete(name),
  };
}

export function fakeDocument() {
  const handlers = new Map();
  const cssVariables = new Map();
  return {
    visibilityState: "visible",
    documentElement: { style: { setProperty: (name, value) => void cssVariables.set(name, value) } },
    cssVariables,
    addEventListener: (type, fn) => handlers.set(type, [...(handlers.get(type) ?? []), fn]),
    removeEventListener: (type, fn) => handlers.set(type, (handlers.get(type) ?? []).filter((h) => h !== fn)),
    listenerCount: (type) => (handlers.get(type) ?? []).length,
    setVisibility(state) {
      this.visibilityState = state;
      for (const fn of handlers.get("visibilitychange") ?? []) fn();
    },
  };
}

/** matchMedia for "(prefers-color-scheme: dark)" with a switch for the system appearance. */
export function fakeMedia(dark = false) {
  const handlers = new Set();
  const list = { matches: dark, addEventListener: (_, fn) => handlers.add(fn), removeEventListener: (_, fn) => handlers.delete(fn) };
  return {
    matchMedia: () => list,
    setDark(value) {
      list.matches = value;
      for (const fn of handlers) fn();
    },
    listenerCount: () => handlers.size,
  };
}

/**
 * A fake SkipUpdate server for fetch: serves `payload` with an ETag and answers 304 when If-None-Match matches.
 * Push to `failures` to break the next requests: a status code, "network" (fetch rejects) or "garbage" (bad JSON).
 */
export function fakeServer(payload) {
  const server = {
    payload,
    requests: [],
    failures: [],
    etag: () => `"${createHash("sha256").update(JSON.stringify(server.payload)).digest("hex").slice(0, 16)}"`,
    async fetch(url, init = {}) {
      const headers = Object.fromEntries(Object.entries(init.headers ?? {}).map(([name, value]) => [name.toLowerCase(), value]));
      const request = { url: new URL(url), headers, cache: init.cache, status: 0 };
      server.requests.push(request);
      const failure = server.failures.shift();
      if (failure === "network") throw new TypeError("Failed to fetch");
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
  return server;
}

/** Puts fakes on globalThis. Anything left out is removed, like in plain Node (no fetch, storage, document…). */
export function install({ fetch, storage, document, media, languages } = {}) {
  const define = (name, value) => Object.defineProperty(globalThis, name, { value, configurable: true, writable: true });
  define("fetch", fetch);
  define("localStorage", storage);
  define("document", document);
  define("matchMedia", media?.matchMedia);
  define("navigator", languages ? { languages, language: languages[0] } : undefined);
}

/** Lets pending promise callbacks (fetch, response.json()) run. */
export const settle = async () => {
  for (let i = 0; i < 20; i++) await new Promise((resolve) => setImmediate(resolve));
};
