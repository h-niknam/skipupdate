// Unit tests for the pure parts: node --test test/*.test.ts
import assert from "node:assert/strict";
import { test } from "node:test";
import { buildPayload, compareVersions, overrideMatches, resolveKey, rolloutBucket, sortOverrides } from "../src/resolve.ts";
import { diff, snapshotHash } from "../src/snapshot.ts";
import type { Override, Snapshot, SnapshotKey } from "../src/types.ts";
import * as check from "../src/validate.ts";

const override = (fields: Partial<Override>): Override => ({
  id: fields.id ?? Math.random().toString(36).slice(2),
  platforms: [], minVersion: null, maxVersion: null, minBuild: null, maxBuild: null, value: null, createdAt: 1, ...fields,
});

const key = (fields: Partial<SnapshotKey>): SnapshotKey => ({
  name: "K", type: "string", description: "", tags: [], plural: false, options: null, apply: "instant", deprecated: false,
  value: "default", overrides: [], ...fields,
});

test("versions compare by number, not as text", () => {
  assert.equal(compareVersions("2.10", "2.9"), 1);
  assert.equal(compareVersions("2.4", "2.4.0"), 0);
  assert.equal(compareVersions("2.4.0-beta", "2.4"), 0);
  assert.equal(compareVersions("1.9.9", "2"), -1);
});

test("the most specific matching override wins; ties go to the newest", () => {
  const ios = override({ id: "ios", platforms: ["ios"], value: "ios", createdAt: 1 });
  const v24 = override({ id: "v24", minVersion: "2.4", value: "2.4+", createdAt: 2 });
  const iosV24 = override({ id: "iosV24", platforms: ["ios"], minVersion: "2.4", value: "ios 2.4+", createdAt: 0 });
  const k = key({ overrides: sortOverrides([ios, v24, iosV24]) });
  assert.deepEqual(k.overrides.map((o) => o.id), ["iosV24", "v24", "ios"]);
  assert.equal(resolveKey(k, { platform: "ios", version: "2.5", build: "1" }).value, "ios 2.4+");
  assert.equal(resolveKey(k, { platform: "android", version: "2.5", build: "1" }).value, "2.4+");
  assert.equal(resolveKey(k, { platform: "ios", version: "2.3", build: "1" }).value, "ios");
  assert.equal(resolveKey(k, { platform: "web", version: "1.0", build: "1" }).value, "default");
  // Equal specificity: the newer override comes first.
  const older = override({ id: "older", platforms: ["ios"], createdAt: 1 });
  const newer = override({ id: "newer", minVersion: "1.0", createdAt: 5 });
  assert.deepEqual(sortOverrides([older, newer]).map((o) => o.id), ["newer", "older"]);
});

test("version and build ranges are inclusive", () => {
  const k = key({ overrides: [override({ minVersion: "2.0", maxVersion: "2.5", minBuild: "100", maxBuild: "200", value: "in" })] });
  assert.equal(resolveKey(k, { platform: "ios", version: "2.5", build: "200" }).value, "in");
  assert.equal(resolveKey(k, { platform: "ios", version: "2.0", build: "100" }).value, "in");
  assert.equal(resolveKey(k, { platform: "ios", version: "2.5.1", build: "150" }).value, "default");
  assert.equal(resolveKey(k, { platform: "ios", version: "2.2", build: "99" }).value, "default");
});

test("text, colors and images merge per language or per light/dark", () => {
  const text = key({ type: "text", value: { en: "Hi", de: "Hallo" }, overrides: [override({ platforms: ["ios"], value: { de: "Servus" } })] });
  assert.deepEqual(resolveKey(text, { platform: "ios", version: "1", build: "1" }).value, { en: "Hi", de: "Servus" });
  const color = key({ type: "color", value: { light: "#FFFFFF", dark: "#000000" }, overrides: [override({ platforms: ["web"], value: { dark: "#111111" } })] });
  assert.deepEqual(resolveKey(color, { platform: "web", version: "1", build: "1" }).value, { light: "#FFFFFF", dark: "#111111" });
  const size = key({ type: "size", value: 16, overrides: [override({ platforms: ["web"], value: "fill" })] });
  assert.equal(resolveKey(size, { platform: "web", version: "1", build: "1" }).value, "fill");
});

test("payload: sorted keys, optional fields only when set", () => {
  const snapshot: Snapshot = {
    app: "Shop", languages: ["en"], defaultLanguage: "en",
    keys: [
      key({ name: "Z_FLAG", type: "bool", value: true, deprecated: true }),
      key({ name: "A_TEXT", type: "text", plural: true, apply: "next_launch", value: { en: { one: "1", other: "n" } } }),
      key({ name: "M_STYLE", type: "enum", options: ["a", "b"], value: "b" }),
    ],
  };
  const payload = buildPayload(snapshot, { platform: "ios", version: "1", build: "1" }, { environment: "live", release: 3, publishedAt: Date.UTC(2026, 10, 28, 10) });
  assert.deepEqual(Object.keys(payload.keys), ["A_TEXT", "M_STYLE", "Z_FLAG"]);
  assert.deepEqual(payload.keys.A_TEXT, { type: "text", value: { en: { one: "1", other: "n" } }, apply: "next_launch", plural: true });
  assert.deepEqual(payload.keys.M_STYLE, { type: "enum", value: "b", options: ["a", "b"] });
  assert.deepEqual(payload.keys.Z_FLAG, { type: "bool", value: true, deprecated: true });
  assert.equal(payload.publishedAt, "2026-11-28T10:00:00Z");
});

test("validation normalizes and explains", () => {
  const context: check.ValueContext = { languages: ["en", "de"], defaultLanguage: "en", plural: false, options: ["x", "y"], partial: false, assetExists: (id) => id.startsWith("a") };
  assert.equal(check.keyName(" home_title "), "HOME_TITLE");
  assert.throws(() => check.keyName("1ABC"));
  assert.throws(() => check.keyName("HOME_"));
  assert.deepEqual(check.value("color", { light: "#0a66ff", dark: "#fff" }, context), { light: "#0A66FF", dark: "#FFFFFF" });
  assert.deepEqual(check.value("color", { light: "#0A66FFFF" }, context), { light: "#0A66FF" });
  assert.deepEqual(check.value("color", { light: "#0A66FF80" }, context), { light: "#0A66FF80" });
  assert.throws(() => check.value("color", { dark: "#000000" }, context), /light/);
  assert.deepEqual(check.value("color", { dark: "#000000" }, { ...context, partial: true }), { dark: "#000000" });
  assert.deepEqual(check.value("text", { en: "Hi", de: "" }, context), { en: "Hi" });
  assert.throws(() => check.value("text", { de: "Hallo" }, context), /en text/);
  assert.throws(() => check.value("text", { fr: "Salut", en: "Hi" }, context), /languages/);
  assert.deepEqual(check.value("text", { en: { one: "1 item", other: "{count} items" } }, { ...context, plural: true }), { en: { one: "1 item", other: "{count} items" } });
  assert.throws(() => check.value("text", { en: { one: "1 item" } }, { ...context, plural: true }), /other/);
  assert.equal(check.value("int", "42", context), 42);
  assert.throws(() => check.value("int", 1.5, context));
  assert.equal(check.value("size", "fill", context), "fill");
  assert.equal(check.value("size", 12.345, context), 12.35);
  assert.throws(() => check.value("size", -1, context));
  assert.equal(check.value("enum", "y", context), "y");
  assert.throws(() => check.value("enum", "z", context));
  assert.equal(check.value("url", "myapp://home", context), "myapp://home");
  assert.throws(() => check.value("url", "not a url", context));
  const image = `a${"0".repeat(63)}.png`;
  assert.deepEqual(check.value("image", { light: image }, context), { light: image });
  assert.throws(() => check.value("image", { light: `b${"0".repeat(63)}.png` }, context), /uploaded/);
  assert.deepEqual(check.conditions({ platforms: ["ios", "android", "web"], minVersion: "2.0" }, compareVersions).platforms, []);
  assert.throws(() => check.conditions({ platforms: [] }, compareVersions), /platform/);
  assert.throws(() => check.conditions({ minVersion: "3.0", maxVersion: "2.0" }, compareVersions), /first version/);
});

test("diff and hash only care about what apps receive", async () => {
  const base: Snapshot = { app: "Shop", languages: ["en"], defaultLanguage: "en", keys: [key({ name: "A" }), key({ name: "B" })] };
  const withNewTags: Snapshot = { ...base, keys: [key({ name: "A", tags: ["x"], description: "new" }), key({ name: "B" })] };
  assert.equal(await snapshotHash(base), await snapshotHash(withNewTags));
  assert.deepEqual(diff(withNewTags, base).changes, []);
  const changed: Snapshot = { ...base, keys: [key({ name: "A", value: "other" }), key({ name: "C" })] };
  assert.deepEqual(diff(changed, base).changes.map(({ name, change }) => ({ name, change })), [
    { name: "A", change: "changed" }, { name: "B", change: "removed" }, { name: "C", change: "added" },
  ]);
  const [a] = diff(changed, base).changes;
  assert.equal(a.before?.value, "default");
  assert.equal(a.after?.value, "other");
  assert.deepEqual(diff(base, null).changes.map((c) => c.change), ["added", "added"]);
});

// ---------- targeting: countries and rollouts ----------

const uuid = (n: number) => `${n.toString(16).padStart(8, "0")}-0000-4000-8000-${(n * 7919).toString(16).padStart(12, "0")}`;

test("rollout buckets are fixed, spread evenly, and keep people in when the share grows", () => {
  // Pinned (and checked against a separate Python version) so the algorithm in SPEC.md section 10 can't drift.
  assert.equal(rolloutBucket("A", "x"), 4.69);
  assert.equal(rolloutBucket("NEW_CHECKOUT", "00000000-0000-4000-8000-000000000000"), 82.22);
  assert.equal(rolloutBucket("NEW_CHECKOUT", "3f2b8c1e-5a4d-4e6f-9b7a-1c2d3e4f5a6b"), 51.53);
  const buckets = Array.from({ length: 20000 }, (_, i) => rolloutBucket("NEW_CHECKOUT", uuid(i)));
  assert.ok(buckets.every((b) => b >= 0 && b < 100));
  for (const share of [1, 10, 50, 90]) {
    const inside = buckets.filter((b) => b < share).length / buckets.length * 100;
    assert.ok(Math.abs(inside - share) < 1.2, `${share}% rollout put ${inside.toFixed(2)}% inside`);
  }
  // Different keys split people differently.
  const other = Array.from({ length: 20000 }, (_, i) => rolloutBucket("DARK_BANNER", uuid(i)));
  const both = buckets.filter((b, i) => b < 50 && other[i] < 50).length / buckets.length * 100;
  assert.ok(Math.abs(both - 25) < 1.5, `two 50% rollouts overlap on ${both.toFixed(2)}%, not about 25%`);
});

test("country rules match only known, listed countries", () => {
  const de = override({ countries: ["DE", "AT"], value: "dach" });
  const k = key({ name: "PROMO", overrides: [de] });
  assert.equal(resolveKey(k, { platform: "ios", version: "1", build: "1", country: "AT" }).value, "dach");
  assert.equal(resolveKey(k, { platform: "ios", version: "1", build: "1", country: "US" }).value, "default");
  assert.equal(resolveKey(k, { platform: "ios", version: "1", build: "1", country: null }).value, "default");
  assert.equal(resolveKey(k, { platform: "ios", version: "1", build: "1" }).value, "default");
});

test("rollout rules use the install id; the panel preview can force in or out", () => {
  const rule = override({ rollout: 30, value: "new" });
  const k = key({ name: "NEW_CHECKOUT", overrides: [rule] });
  const ids = Array.from({ length: 200 }, (_, i) => uuid(i));
  for (const id of ids) {
    const expected = rolloutBucket("NEW_CHECKOUT", id) < 30 ? "new" : "default";
    assert.equal(resolveKey(k, { platform: "web", version: "1", build: "1", id }).value, expected);
  }
  assert.equal(resolveKey(k, { platform: "web", version: "1", build: "1" }).value, "default", "no id: in no rollout");
  assert.equal(overrideMatches(rule, { platform: "web", version: "1", build: "1", inRollout: true }, "NEW_CHECKOUT"), true);
  assert.equal(overrideMatches(rule, { platform: "web", version: "1", build: "1", id: ids[0], inRollout: false }, "NEW_CHECKOUT"), false);
});

test("countries and rollouts count for specificity and combine with other conditions", () => {
  const iosDe = override({ id: "iosDe", platforms: ["ios"], countries: ["DE"], value: "ios DE", createdAt: 1 });
  const de = override({ id: "de", countries: ["DE"], value: "DE", createdAt: 9 });
  const ios = override({ id: "ios", platforms: ["ios"], value: "ios", createdAt: 5 });
  const k = key({ overrides: sortOverrides([de, ios, iosDe]) });
  assert.deepEqual(k.overrides.map((o) => o.id), ["iosDe", "de", "ios"]);
  assert.equal(resolveKey(k, { platform: "ios", version: "1", build: "1", country: "DE" }).value, "ios DE");
  assert.equal(resolveKey(k, { platform: "android", version: "1", build: "1", country: "DE" }).value, "DE");
  assert.equal(resolveKey(k, { platform: "ios", version: "1", build: "1", country: "FR" }).value, "ios");
});

test("conditions accept countries and a share of users", () => {
  const c = check.conditions({ countries: ["de", " at ", "DE"] }, compareVersions);
  assert.deepEqual(c.countries, ["AT", "DE"]);
  assert.equal(c.rollout, null);
  assert.equal(check.conditions({ rollout: "12.345" }, compareVersions).rollout, 12.35);
  assert.equal(check.conditions({ platforms: ["ios"], rollout: 100 }, compareVersions).rollout, null, "100% is everyone");
  assert.throws(() => check.conditions({ rollout: 0 }, compareVersions), /percentage/);
  assert.throws(() => check.conditions({ rollout: 150 }, compareVersions), /percentage/);
  assert.throws(() => check.conditions({ countries: ["Germany"] }, compareVersions), /country code/);
  assert.throws(() => check.conditions({ rollout: 100 }, compareVersions), /Choose who gets/);
  assert.equal(check.tagColor("teal"), "teal");
  assert.throws(() => check.tagColor("neon"), /colors/);
});

test("releases made before countries and rollouts existed keep their hash", async () => {
  const old = override({ id: "o", platforms: ["ios"], value: "x" });
  delete old.countries;
  delete old.rollout;
  const before: Snapshot = { app: "Shop", languages: ["en"], defaultLanguage: "en", keys: [key({ name: "A", overrides: [old] })] };
  const now: Snapshot = { ...before, keys: [key({ name: "A", overrides: [override({ id: "o", platforms: ["ios"], countries: [], rollout: null, value: "x" })] })] };
  assert.equal(await snapshotHash(before), await snapshotHash(now));
  assert.deepEqual(diff(now, before).changes, []);
  const targeted: Snapshot = { ...before, keys: [key({ name: "A", overrides: [override({ id: "o", platforms: ["ios"], countries: ["DE"], value: "x" })] })] };
  assert.notEqual(await snapshotHash(targeted), await snapshotHash(before));
  assert.equal(diff(targeted, before).changes[0].change, "changed");
});
