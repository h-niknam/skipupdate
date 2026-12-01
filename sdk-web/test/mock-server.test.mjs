// The SDK against the real stand-in backend, spec/mock-server.mjs, with Node's fetch. Run: npm test
// The test starts its own mock server on port 8793 (SU_MOCK_PORT to change it) and stops it at the end.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import { after, before, test } from "node:test";
import { SU } from "skipupdate";
import { fakeDocument, fakeMedia, fakeStorage, fixture, install, realFetch } from "./helpers.mjs";

const port = Number(process.env.SU_MOCK_PORT ?? 8793);
const base = `http://localhost:${port}`;
const token = "su_test_abcdefgh12345678";
const key = `http://${token}@localhost:${port}`;
let server;

before(async () => {
  const script = fileURLToPath(new URL("../../spec/mock-server.mjs", import.meta.url));
  server = spawn(process.execPath, [script, "--port", String(port), "--fixture", "payload-v1"], { stdio: ["ignore", "pipe", "pipe"] });
  await new Promise((resolve, reject) => {
    server.stdout.on("data", (data) => String(data).includes("mock server on") && resolve());
    server.on("exit", (code) => reject(new Error(`The mock server exited (${code}). Is port ${port} free? Set SU_MOCK_PORT to use another.`)));
  });
});

after(() => server?.kill());

const control = (path) => realFetch(`${base}${path}`, { method: "POST" });

test("mock server: 200 + ETag, 304 for If-None-Match, a 503 keeps the values, v2 applies, next launch uses the cache; id and country on every request", async () => {
  const storage = fakeStorage();
  install({ fetch: realFetch, storage, document: fakeDocument(), media: fakeMedia(false), languages: ["en-US"] });
  const options = { key, defaults: fixture("defaults"), version: "1.2.3", build: "45", country: "de" };

  await SU.start(options);
  assert.equal(SU.release, 1);
  assert.equal(SU.string("HOME_TITLE"), "Welcome");
  const etagV1 = JSON.parse(storage.getItem(`skipupdate:cache:${token}`)).etag;
  assert.match(etagV1, /^"[0-9a-f]{32}"$/);

  await SU.refresh(); // 304
  await control("/__fail?status=503&count=1");
  await SU.refresh(); // 503
  assert.equal(SU.release, 1);
  assert.equal(SU.string("HOME_TITLE"), "Welcome");

  await control("/__fixture?name=payload-v2");
  await SU.refresh(); // 200 with v2
  assert.equal(SU.release, 2);
  assert.equal(SU.string("HOME_TITLE"), "Welcome back");
  assert.equal(SU.string("PROMO_TEXT"), "Free shipping today"); // next_launch
  const etagV2 = JSON.parse(storage.getItem(`skipupdate:cache:${token}`)).etag;

  await SU.start(options); // the next launch
  assert.equal(SU.string("PROMO_TEXT"), "Sale ends Sunday");
  assert.equal(SU.image("HOME_BANNER"), `${base}/v1/assets/c04965ceb96cfdb1ad54f6f2432d3a0ec79c7dc3ec077ed6db1178b1a9e2d0d0.png`);
  const image = await realFetch(SU.image("HOME_BANNER"));
  assert.equal(image.status, 200);
  assert.equal(image.headers.get("content-type"), "image/png");

  const log = await (await realFetch(`${base}/__requests`)).json();
  const configs = log.filter((entry) => entry.path === "/v1/config");
  assert.deepEqual(configs.map((entry) => entry.status), [200, 304, 503, 200, 304]);
  assert.deepEqual(configs.map((entry) => entry.headers["if-none-match"]), [null, etagV1, etagV1, etagV1, etagV2]);
  for (const entry of configs) {
    assert.deepEqual(entry.query, { platform: "web", version: "1.2.3", build: "45", id: SU.installId, country: "DE" });
    assert.equal(entry.headers.authorization, `Bearer ${token}`);
    assert.equal(entry.headers["x-su-sdk"], "web/0.2.0");
  }
});
