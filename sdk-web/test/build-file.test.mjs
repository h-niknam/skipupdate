// The web build file (spec/generated/build/su.js: what the Vite plugin writes), used unchanged, running on the SDK.
// It starts SkipUpdate by itself with the Test key and Test's values; its Live version (what `vite build` bundles)
// with the Live key and Live's values. Run: npm test
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { registerHooks } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { pathToFileURL } from "node:url";
import { liveVersion } from "../bin/build.mjs";
import { fakeDocument, fakeMedia, fakeServer, fakeStorage, install, settle } from "./helpers.mjs";

// Like generated.test.mjs: the file imports the bare specifier "skipupdate", pointed at our build (one SU instance).
const sdk = new URL("../dist/skipupdate.js", import.meta.url).href;
registerHooks({ resolve: (specifier, context, next) => (specifier === "skipupdate" ? { url: sdk, shortCircuit: true } : next(specifier, context)) });
const { SU } = await import("skipupdate");
const golden = new URL("../../spec/generated/build/su.js", import.meta.url);

test("the build file starts SkipUpdate by itself: Test's key and values while you work, Live's in builds", async () => {
  const server = fakeServer({ schema: 1, keys: {} });
  server.failures.push("network", "network");
  install({ fetch: server.fetch, storage: fakeStorage(), document: fakeDocument(), media: fakeMedia(false), languages: ["en-US"] });

  const dev = await import(golden.href);
  await settle();
  assert.equal(server.requests.length, 1, "started on import");
  assert.equal(server.requests[0].headers.authorization, "Bearer su_test_abcdefgh12345678");
  assert.equal(server.requests[0].url.host, "api.example.com");
  assert.equal(dev.SU_DEFAULTS.environment, "test");
  assert.equal(dev.SUString.HOME_TITLE, "Welcome");
  assert.equal(dev.SUString.CHECKOUT_THANKS("Sam"), "Thanks, Sam!", "a key from su-new-keys.json");
  assert.equal(SU.release, 0, "only the values built in (the server can't be reached)");

  const folder = mkdtempSync(join(tmpdir(), "su-build-file-"));
  const liveFile = join(folder, "su.js");
  writeFileSync(liveFile, liveVersion(readFileSync(golden, "utf8")));
  const live = await import(pathToFileURL(liveFile).href);
  await settle();
  assert.equal(server.requests.length, 2);
  assert.equal(server.requests[1].headers.authorization, "Bearer su_live_abcdefgh12345678");
  assert.equal(live.SU_DEFAULTS.environment, "live");
  assert.equal(live.SU_DEFAULTS.release, 4);
  assert.equal(live.SUString.HOME_TITLE, "Welcome back", "Live's value");
  assert.equal(live.SUBool.NEW_CHECKOUT, dev.SUBool.NEW_CHECKOUT, "not on Live yet: Test's value");
});
