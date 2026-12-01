// The React Native build file (spec/generated/build/su.react-native.ts: what the Metro plugin writes), unchanged
// (Node strips its types), running on the SDK. In development (__DEV__) it starts with the Test key and Test's values
// for the platform; in store builds with the Live key and Live's values. Run: npm test
import "./stubs/register.mjs";
import assert from "node:assert/strict";
import { copyFileSync, mkdtempSync } from "node:fs";
import { registerHooks } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { pathToFileURL } from "node:url";
import { fakeServer, settle } from "./helpers.mjs";

const storage = new URL("./stubs/async-storage.mjs", import.meta.url).href;
registerHooks({
  resolve: (specifier, context, next) => (specifier === "@react-native-async-storage/async-storage" ? { url: storage, shortCircuit: true } : next(specifier, context)),
});
const { Platform } = await import("react-native");
const { SU } = await import("skipupdate-react-native");
const golden = new URL("../../spec/generated/build/su.react-native.ts", import.meta.url);

// Metro turns each require of an image into a number; here, the count so far.
const required = [];
globalThis.require = (path) => required.push(path);

test("__DEV__: the Test key and Test's values for the platform; store builds: the Live key and Live's values", async () => {
  const server = fakeServer({ schema: 1, keys: {} });
  server.failures.push("network", "network");
  SU.appearance = "light";

  globalThis.__DEV__ = true;
  Platform.OS = "android";
  const dev = await import(golden.href);
  await settle();
  assert.equal(server.requests.length, 1, "started on import");
  assert.equal(server.requests[0].headers.authorization, "Bearer su_test_abcdefgh12345678");
  assert.equal(server.requests[0].url.searchParams.get("version"), "1.0.0");
  assert.equal(dev.SU_DEFAULTS.android.environment, "test");
  assert.equal(dev.SUConst.SUPPORT_EMAIL, "android@example.com", "Android's Test values");
  assert.equal(dev.SUString.CHECKOUT_THANKS("Sam"), "Thanks, Sam!", "a key from su-new-keys.json");
  assert.deepEqual(required, [
    "../assets/su-assets/3cd135f2b55b2af7767b469ac1696d918bf92c80552c9fbe2097a66ab1fd2c90.png",
    "../assets/su-assets/6f4b645a41a1a099fb7f69ea15361b3999ffdfc0e02495c843f2760131a0a5c1.png",
  ]);
  assert.equal(dev.SUImage.HOME_BANNER, 1, "the image built in");

  // A store build: a second copy of the file, since a module runs once.
  globalThis.__DEV__ = false;
  Platform.OS = "ios";
  const copy = join(mkdtempSync(join(tmpdir(), "su-rn-build-")), "su.ts");
  copyFileSync(golden, copy);
  const live = await import(pathToFileURL(copy).href);
  await settle();
  assert.equal(server.requests.length, 2);
  assert.equal(server.requests[1].headers.authorization, "Bearer su_live_abcdefgh12345678");
  assert.equal(live.SU_DEFAULTS.environment, "live", "one payload: Live is the same on both platforms");
  assert.equal(live.SUString.HOME_TITLE, "Welcome back", "Live's value");
  assert.equal(live.SUBool.NEW_CHECKOUT, false, "not on Live yet: Test's value");
});
