// Checks country and rollout rules end to end on a running backend (after test/smoke.ts made the admin):
//   node test/targeting.ts [check] [base URL]   on a temporary app of its own: add two rules, publish to Test,
//                                                check what apps get, take the rules away, check Test is back on
//                                                its first release, then delete the app
//   node test/targeting.ts add [base URL]       add the rules to the app "Shop" and publish to Test, to try them
//                                                in the sample apps (refuses when Shop has other unpublished changes)
//   node test/targeting.ts remove [base URL]    take them away from "Shop" again and publish
// The rules: MAX_ITEMS is 3 in Germany, and CHECKOUT_STYLE is "compact" for 50% of installs.
import assert from "node:assert/strict";
import { rolloutBucket } from "../src/resolve.ts";

const [mode = "check", BASE = "http://localhost:8788"] = process.argv.slice(2);
assert.ok(["check", "add", "remove"].includes(mode), "Usage: node test/targeting.ts check|add|remove [base URL]");
const PASSWORD = "correct-horse-battery"; // the admin test/smoke.ts creates
const COUNTRY_RULE = { key: "MAX_ITEMS", countries: ["DE"], value: 3 };
const ROLLOUT_RULE = { key: "CHECKOUT_STYLE", rollout: 50, value: "compact" };

let cookie = "";
async function call(method: string, path: string, body?: unknown) {
  const response = await fetch(BASE + path, {
    method,
    headers: { "X-SU-Panel": "1", "Content-Type": "application/json", ...(cookie ? { Cookie: cookie } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const setCookie = response.headers.get("Set-Cookie");
  if (setCookie) cookie = setCookie.split(";")[0];
  const text = await response.text();
  return { status: response.status, data: text ? JSON.parse(text) : null };
}
async function ok(method: string, path: string, body?: unknown) {
  const result = await call(method, path, body);
  assert.ok(result.status < 300, `${method} ${path} → ${result.status} ${JSON.stringify(result.data)}`);
  return result.data;
}
async function config(token: string, params: Record<string, string>) {
  const query = new URLSearchParams({ platform: "ios", version: "1.0", build: "1", ...params });
  const response = await fetch(`${BASE}/v1/config?${query}`, { headers: { Authorization: `Bearer ${token}` } });
  assert.equal(response.status, 200);
  return (await response.json()).keys as Record<string, { value: unknown }>;
}
const step = (text: string) => console.log(`✓ ${text}`);

await ok("POST", "/api/login", { email: "ada@example.com", password: PASSWORD });
let app: { id: string; name: string };
if (mode === "check") {
  const name = `Targeting check ${Date.now()}`;
  app = { id: (await ok("POST", "/api/apps", { name, languages: ["en"] })).id, name };
  await ok("POST", `/api/apps/${app.id}/keys`, { name: "MAX_ITEMS", type: "int", value: 9, tags: ["cart"] });
  await ok("POST", `/api/apps/${app.id}/keys`, { name: "CHECKOUT_STYLE", type: "enum", options: ["classic", "compact", "bold"], value: "bold" });
  await ok("POST", `/api/apps/${app.id}/publish`, { environment: "test", note: "before the rules" });
  step(`made the temporary app "${name}" and published release 1 to Test`);
} else {
  app = (await ok("GET", "/api/apps")).apps.find((a: { name: string }) => a.name === "Shop");
  assert.ok(app, 'No app "Shop". Run test/smoke.ts on a fresh database first.');
}
const detail = await ok("GET", `/api/apps/${app.id}`);
const token = detail.environments.test.key.match(/\/\/([^@]+)@/)[1];
const keys = async () => (await ok("GET", `/api/apps/${app.id}/keys`)).keys as { id: string; name: string; overrides: { id: string; countries?: string[]; rollout?: number | null }[] }[];
const isOurs = (o: { countries?: string[]; rollout?: number | null }, name: string) =>
  (name === COUNTRY_RULE.key && JSON.stringify(o.countries) === JSON.stringify(COUNTRY_RULE.countries)) ||
  (name === ROLLOUT_RULE.key && o.rollout === ROLLOUT_RULE.rollout);

async function publishTest() {
  const changes = await ok("GET", `/api/apps/${app.id}/changes?environment=test`);
  if (!changes.next) return { release: changes.current?.number, changes };
  const { release } = await ok("POST", `/api/apps/${app.id}/publish`, { environment: "test", note: `targeting test (${mode})` });
  return { release, changes };
}

async function addRules() {
  const before = await ok("GET", `/api/apps/${app.id}/changes?environment=test`);
  assert.equal(before.next, null, "The draft has unpublished changes. Publish or undo them first, so this test only publishes its own rules.");
  const list = await keys();
  for (const rule of [COUNTRY_RULE, ROLLOUT_RULE]) {
    const key = list.find((k) => k.name === rule.key)!;
    if (key.overrides.some((o) => isOurs(o, key.name))) continue;
    const { key: _, ...body } = rule;
    await ok("POST", `/api/apps/${app.id}/keys/${key.id}/overrides`, body);
  }
  const { release, changes } = await publishTest();
  assert.deepEqual(changes.changes.map((c: { name: string }) => c.name).sort(), [ROLLOUT_RULE.key, COUNTRY_RULE.key].sort());
  step(`added the two rules and published release ${release} to Test (was ${before.current?.number})`);
  return before.current?.number as number;
}

async function removeRules() {
  for (const key of await keys()) {
    for (const o of key.overrides) if (isOurs(o, key.name)) await ok("DELETE", `/api/apps/${app.id}/overrides/${o.id}`);
  }
  const { release, changes } = await publishTest();
  step(`removed the rules; Test is on release ${release}${changes.next?.reused ? " (an existing release, reused)" : ""}`);
  return release as number;
}

if (mode === "add") {
  await addRules();
  console.log(`Test key: ${detail.environments.test.key}\nIn Germany MAX_ITEMS is 3; CHECKOUT_STYLE is "compact" for installs whose bucket is under 50.`);
} else if (mode === "remove") {
  await removeRules();
} else {
  const startRelease = await addRules();

  // What the publish dialog shows for the next publish is covered above; now what apps get.
  assert.equal((await config(token, { country: "DE" })).MAX_ITEMS.value, 3);
  assert.equal((await config(token, { country: "de" })).MAX_ITEMS.value, 3, "lower case is fine");
  assert.equal((await config(token, { country: "US" })).MAX_ITEMS.value, 9);
  assert.equal((await config(token, { country: "" })).MAX_ITEMS.value, 9, "empty = unknown country");
  assert.equal((await config(token, { country: "Germany" })).MAX_ITEMS.value, 9, "a malformed country is ignored, not refused");
  step("the country rule applies only to Germany");

  const ids = Array.from({ length: 40 }, (_, i) => `${(i * 2654435761 >>> 0).toString(16).padStart(8, "0")}-1c2d-4e3f-8a9b-${i.toString(16).padStart(12, "0")}`);
  let inside = 0;
  for (const id of ids) {
    const expected = rolloutBucket(ROLLOUT_RULE.key, id) < ROLLOUT_RULE.rollout ? "compact" : "bold";
    if (expected === "compact") inside++;
    assert.equal((await config(token, { id })).CHECKOUT_STYLE.value, expected, `install ${id}`);
  }
  assert.ok(inside > 5 && inside < 35, `${inside} of ${ids.length} installs inside a 50% rollout`);
  assert.equal((await config(token, {})).CHECKOUT_STYLE.value, "bold", "no install id: in no rollout");
  step(`the 50% rollout follows the install id (${inside} of ${ids.length} installs inside)`);

  const cli = await config(token, { meta: "1", country: "DE", id: ids.find((id) => rolloutBucket(ROLLOUT_RULE.key, id) < 50)! });
  assert.equal(cli.MAX_ITEMS.value, 9);
  assert.equal(cli.CHECKOUT_STYLE.value, "bold");
  step("the CLI (meta=1) gets the untargeted values for the built-in defaults");

  const preview = await ok("GET", `/api/apps/${app.id}/preview?platform=ios&version=1.0&build=1&country=DE&rollout=in`);
  assert.equal(preview.payload.keys.MAX_ITEMS.value, 3);
  assert.equal(preview.payload.keys.CHECKOUT_STYLE.value, "compact");
  assert.ok(preview.winners.MAX_ITEMS && preview.winners.CHECKOUT_STYLE);
  const outside = await ok("GET", `/api/apps/${app.id}/preview?platform=ios&version=1.0&build=1&country=FR`);
  assert.equal(outside.payload.keys.CHECKOUT_STYLE.value, "bold");
  step("the panel preview can pick a country and put itself inside or outside rollouts");

  const maxItems = (await keys()).find((k) => k.name === COUNTRY_RULE.key)!;
  const envs = await ok("GET", `/api/apps/${app.id}/keys/${maxItems.id}/environments`);
  assert.equal(envs.test.key.overrides.length, 1);
  assert.deepEqual(envs.test.key.overrides[0].countries, ["DE"]);
  step("a key's Test and Live versions can be compared");

  const colored = await ok("PATCH", `/api/apps/${app.id}/tags`, { tag: "cart", color: "orange" });
  assert.equal(colored.tagColors.cart, "orange");
  assert.equal((await call("PATCH", `/api/apps/${app.id}/tags`, { tag: "cart", color: "neon" })).status, 400);
  step("tags can get a color");

  const endRelease = await removeRules();
  assert.equal(endRelease, startRelease, "Test is back on the release it had before");
  step("Test is back where it started");

  await ok("DELETE", `/api/apps/${app.id}`, { confirm: app.name });
  step("deleted the temporary app");
}
