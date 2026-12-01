// Picks each key's value for one app version on one platform (SPEC.md section 10).
// Pure functions: the panel's preview and the app endpoint use the same code.
import type { ClientRequest, Environment, Override, Payload, PayloadKey, Snapshot, SnapshotKey } from "./types.ts";

/** "2.10.1" > "2.9". Missing parts are 0; anything after "-" or "+" is ignored. */
export function compareVersions(a: string, b: string): number {
  const parts = (v: string) => v.split(/[-+]/)[0].split(".").map((p) => Number.parseInt(p, 10) || 0);
  const x = parts(a);
  const y = parts(b);
  for (let i = 0; i < Math.max(x.length, y.length); i++) {
    const diff = (x[i] ?? 0) - (y[i] ?? 0);
    if (diff !== 0) return diff < 0 ? -1 : 1;
  }
  return 0;
}

/**
 * Where an install falls for one key, from 0.00 to 99.99 (SPEC.md section 10). The same install always lands
 * in the same place for a key, so raising a rollout from 10% to 20% keeps the first 10% in.
 * FNV-1a over the UTF-16 code units of "<KEY>:<id>", then murmur3's finalizer to spread the bits.
 */
export function rolloutBucket(keyName: string, id: string): number {
  const text = `${keyName}:${id}`;
  let hash = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  hash ^= hash >>> 16;
  hash = Math.imul(hash, 0x85ebca6b);
  hash ^= hash >>> 13;
  hash = Math.imul(hash, 0xc2b2ae35);
  hash ^= hash >>> 16;
  return ((hash >>> 0) % 10000) / 100;
}

const countriesOf = (override: Override) => override.countries ?? [];
const rolloutOf = (override: Override) => override.rollout ?? null;

/** One point each for platforms, a version range, a build range, countries and a rollout. */
export function specificity(override: Override): number {
  return (
    (override.platforms.length > 0 ? 1 : 0) +
    (override.minVersion || override.maxVersion ? 1 : 0) +
    (override.minBuild || override.maxBuild ? 1 : 0) +
    (countriesOf(override).length > 0 ? 1 : 0) +
    (rolloutOf(override) != null ? 1 : 0)
  );
}

/** Most specific first; among equals, the newest first. The first match wins. */
export function sortOverrides(overrides: Override[]): Override[] {
  return [...overrides].sort((a, b) => specificity(b) - specificity(a) || b.createdAt - a.createdAt || a.id.localeCompare(b.id));
}

export function overrideMatches(override: Override, request: ClientRequest, keyName: string): boolean {
  if (override.platforms.length > 0 && !override.platforms.includes(request.platform)) return false;
  if (override.minVersion && compareVersions(request.version, override.minVersion) < 0) return false;
  if (override.maxVersion && compareVersions(request.version, override.maxVersion) > 0) return false;
  if (override.minBuild && compareVersions(request.build, override.minBuild) < 0) return false;
  if (override.maxBuild && compareVersions(request.build, override.maxBuild) > 0) return false;
  const countries = countriesOf(override);
  if (countries.length > 0 && !(request.country && countries.includes(request.country))) return false;
  const rollout = rolloutOf(override);
  if (rollout != null) {
    if (request.inRollout !== undefined) return request.inRollout;
    if (!request.id || rolloutBucket(keyName, request.id) >= rollout) return false;
  }
  return true;
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** Text, colors and images merge per language or per light/dark, so an override can change just one part. */
export function mergeValue(type: SnapshotKey["type"], base: unknown, override: unknown): unknown {
  if ((type === "text" || type === "color" || type === "image") && isPlainObject(base) && isPlainObject(override)) {
    return { ...base, ...override };
  }
  return override;
}

export function resolveKey(key: SnapshotKey, request: ClientRequest): { value: unknown; override: Override | null } {
  const winner = key.overrides.find((override) => overrideMatches(override, request, key.name)) ?? null;
  return { value: winner ? mergeValue(key.type, key.value, winner.value) : key.value, override: winner };
}

export type PayloadInfo = {
  environment: Environment | "draft"; // "draft": unpublished values, only for code generation (SPEC.md section 12)
  release: number;
  publishedAt: number;
  /** Adds description and tags (for the CLI), taken from the current draft. */
  meta?: Map<string, { description: string; tags: string[] }>;
};

export function buildPayload(snapshot: Snapshot, request: ClientRequest, info: PayloadInfo): Payload {
  const keys: Record<string, PayloadKey> = {};
  for (const key of [...snapshot.keys].sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0))) {
    const entry: PayloadKey = { type: key.type, value: resolveKey(key, request).value };
    if (key.apply === "next_launch") entry.apply = "next_launch";
    if (key.type === "text" && key.plural) entry.plural = true;
    if (key.type === "enum") entry.options = key.options ?? [];
    if (key.deprecated) entry.deprecated = true;
    const meta = info.meta?.get(key.name);
    if (meta) {
      if (meta.description) entry.description = meta.description;
      if (meta.tags.length) entry.tags = meta.tags;
    }
    keys[key.name] = entry;
  }
  return {
    schema: 1,
    app: snapshot.app,
    environment: info.environment,
    release: info.release,
    publishedAt: new Date(info.publishedAt).toISOString().replace(/\.\d{3}Z$/, "Z"),
    languages: snapshot.languages,
    defaultLanguage: snapshot.defaultLanguage,
    keys,
  };
}
