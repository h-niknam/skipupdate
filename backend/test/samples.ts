// Puts the fixture app's Test environment on one of the two payloads the sample apps are built and tested
// against, on a running backend (after test/smoke.ts created the app "Shop"):
//   node test/samples.ts v1 [http://localhost:8788]   Test → release 1, exactly spec/fixtures/payload-v1.json
//   node test/samples.ts v2 [http://localhost:8788]   the draft becomes payload-v2.json plus one HOME_TITLE
//                                                     override for app version 2.0 and later; published to Test
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const [mode = "v1", BASE = "http://localhost:8788"] = process.argv.slice(2);
assert.ok(mode === "v1" || mode === "v2", "Usage: node test/samples.ts v1|v2 [base URL]");
const fixtures = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "spec", "fixtures");
const fixture = (name: string) => JSON.parse(readFileSync(join(fixtures, `${name}.json`), "utf8"));
const PASSWORD = "correct-horse-battery"; // the admin test/smoke.ts creates
const V2_TITLE = { en: "Welcome to version 2", de: "Willkommen bei Version 2", ru: "Добро пожаловать в версию 2" };

let cookie = "";
async function call(method: string, path: string, body?: unknown) {
  const response = await fetch(BASE + path, {
    method,
    headers: { "X-SU-Panel": "1", "Content-Type": "application/json", ...(cookie ? { Cookie: cookie } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  cookie = response.headers.get("Set-Cookie")?.split(";")[0] ?? cookie;
  const data = await response.json().catch(() => null);
  return { status: response.status, data };
}
async function ok(method: string, path: string, body?: unknown) {
  const { status, data } = await call(method, path, body);
  assert.ok(status < 300, `${method} ${path} → ${status} ${JSON.stringify(data)}`);
  return data;
}
async function config(token: string, version: string) {
  const response = await fetch(`${BASE}/v1/config?platform=ios&version=${version}&build=1`, { headers: { Authorization: `Bearer ${token}` } });
  assert.equal(response.status, 200);
  return response.json();
}

await ok("POST", "/api/login", { email: "ada@example.com", password: PASSWORD });
const app = (await ok("GET", "/api/apps")).apps.find((a: any) => a.name === "Shop");
assert.ok(app, "No app named Shop. Run test/smoke.ts on a fresh database first.");
const detail = await ok("GET", `/api/apps/${app.id}`);
const token = new URL(detail.environments.test.key).username;

if (mode === "v1") {
  const releases = (await ok("GET", `/api/apps/${app.id}/releases`)).releases;
  await ok("POST", `/api/apps/${app.id}/environments/test`, { releaseId: releases.find((r: any) => r.number === 1).id });
} else {
  const target = fixture("payload-v2").keys;
  const { keys } = await ok("GET", `/api/apps/${app.id}/keys`);
  for (const key of keys) {
    for (const o of key.overrides) await ok("DELETE", `/api/apps/${app.id}/overrides/${o.id}`);
    if (target[key.name]) continue;
    assert.ok(!key.released, `${key.name} is in a Live release and isn't in payload-v2.json`);
    await ok("DELETE", `/api/apps/${app.id}/keys/${key.id}`);
  }
  for (const [name, want] of Object.entries<any>(target)) {
    const fields = { value: want.value, apply: want.apply ?? "instant", deprecated: want.deprecated === true, plural: want.plural === true, options: want.options };
    const key = keys.find((k: any) => k.name === name);
    if (key) await ok("PATCH", `/api/apps/${app.id}/keys/${key.id}`, fields);
    else await ok("POST", `/api/apps/${app.id}/keys`, { name, type: want.type, ...fields });
  }
  const title = (await ok("GET", `/api/apps/${app.id}/keys`)).keys.find((k: any) => k.name === "HOME_TITLE");
  await ok("POST", `/api/apps/${app.id}/keys/${title.id}/overrides`, { minVersion: "2.0", value: V2_TITLE });
  const published = await call("POST", `/api/apps/${app.id}/publish`, { environment: "test", note: "Sample check: v2" });
  assert.ok(published.status === 200 || /nothing/i.test(published.data?.error ?? ""), JSON.stringify(published.data));
}

// Check what apps get now.
const expected = fixture(mode === "v1" ? "payload-v1" : "payload-v2").keys;
const now = await config(token, "1.0");
assert.deepEqual(now.keys, expected, `apps on version 1.0 get exactly payload-${mode}.json`);
if (mode === "v2") assert.deepEqual((await config(token, "2.1")).keys.HOME_TITLE.value, V2_TITLE);
console.log(`Test is on ${mode}: release ${now.release}.${mode === "v2" ? ` Apps on 2.0 or later see "${V2_TITLE.en}".` : ""}\nTest key: ${detail.environments.test.key}`);
