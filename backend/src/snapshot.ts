// The draft (what the panel edits) and releases (what apps get) share one shape: a Snapshot.
import { sortOverrides } from "./resolve.ts";
import type { Override, Snapshot, SnapshotKey } from "./types.ts";

export type KeyRow = {
  id: string;
  name: string;
  type: SnapshotKey["type"];
  description: string;
  tags: string;
  options: string | null;
  plural: number;
  apply: SnapshotKey["apply"];
  value: string;
  deprecated: number;
  released: number;
  created_at: number;
  updated_at: number;
  ai_changed_at?: number | null; // set while an AI change waits for a person (saving the key or publishing)
};

export type OverrideRow = {
  id: string;
  key_id: string;
  platforms: string;
  min_version: string | null;
  max_version: string | null;
  min_build: string | null;
  max_build: string | null;
  countries: string;
  rollout: number | null;
  value: string;
  created_at: number;
};

export function overrideFromRow(row: OverrideRow): Override {
  return {
    id: row.id,
    platforms: JSON.parse(row.platforms),
    minVersion: row.min_version,
    maxVersion: row.max_version,
    minBuild: row.min_build,
    maxBuild: row.max_build,
    countries: JSON.parse(row.countries ?? "[]"),
    rollout: row.rollout ?? null,
    value: JSON.parse(row.value),
    createdAt: row.created_at,
  };
}

export function keyFromRows(row: KeyRow, overrides: OverrideRow[]): SnapshotKey {
  return {
    name: row.name,
    type: row.type,
    description: row.description,
    tags: JSON.parse(row.tags),
    plural: row.plural === 1,
    options: row.options ? JSON.parse(row.options) : null,
    apply: row.apply,
    deprecated: row.deprecated === 1,
    value: JSON.parse(row.value),
    overrides: sortOverrides(overrides.filter((o) => o.key_id === row.id).map(overrideFromRow)),
  };
}

export async function loadDraft(db: D1Database, appId: string): Promise<{ snapshot: Snapshot; rows: KeyRow[] }> {
  const [app, keys, overrides] = await db.batch([
    db.prepare("SELECT name, languages, default_language FROM apps WHERE id = ?").bind(appId),
    db.prepare("SELECT * FROM keys WHERE app_id = ? ORDER BY name").bind(appId),
    db.prepare("SELECT * FROM overrides WHERE app_id = ?").bind(appId),
  ]);
  const appRow = app.results[0] as { name: string; languages: string; default_language: string } | undefined;
  if (!appRow) throw new Error("No such app");
  const rows = keys.results as KeyRow[];
  const overrideRows = overrides.results as OverrideRow[];
  return {
    rows,
    snapshot: {
      app: appRow.name,
      languages: JSON.parse(appRow.languages),
      defaultLanguage: appRow.default_language,
      keys: rows.map((row) => keyFromRows(row, overrideRows)),
    },
  };
}

/** Only what apps receive. Descriptions and tags don't need a publish; override ids and dates don't matter. */
function deliveredKey(key: SnapshotKey) {
  return {
    type: key.type,
    value: key.value,
    apply: key.apply,
    plural: key.plural,
    options: key.options,
    deprecated: key.deprecated,
    overrides: key.overrides.map((o) => {
      const fields: unknown[] = [o.platforms, o.minVersion, o.maxVersion, o.minBuild, o.maxBuild, o.value];
      // Only when set, so releases made before countries and rollouts existed keep the same hash.
      if (o.countries?.length) fields.push(["countries", o.countries]);
      if (o.rollout != null) fields.push(["rollout", o.rollout]);
      return fields;
    }),
  };
}

/** Whether two versions of a key give apps the same values: its value and its rules (not descriptions or deprecation). */
export function sameValues(a: SnapshotKey, b: SnapshotKey): boolean {
  const values = (key: SnapshotKey) => canonical({ value: key.value, overrides: deliveredKey(key).overrides });
  return values(a) === values(b);
}

/** JSON with sorted object keys, so equal content always gives the same text. */
function canonical(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonical).join(",")}]`;
  if (value && typeof value === "object") {
    return `{${Object.keys(value).sort().map((k) => `${JSON.stringify(k)}:${canonical((value as Record<string, unknown>)[k])}`).join(",")}}`;
  }
  return JSON.stringify(value) ?? "null";
}

export async function snapshotHash(snapshot: Snapshot): Promise<string> {
  const delivered = {
    app: snapshot.app,
    languages: snapshot.languages,
    defaultLanguage: snapshot.defaultLanguage,
    keys: Object.fromEntries(snapshot.keys.map((key) => [key.name, deliveredKey(key)])),
  };
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(canonical(delivered)));
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

/** One key that differs. `before` is the key in the release, `after` the key in the draft. */
export type Change = {
  name: string;
  change: "added" | "changed" | "removed";
  type: SnapshotKey["type"];
  before: SnapshotKey | null;
  after: SnapshotKey | null;
};

/** What publishing `draft` would change compared to `release` (null = nothing published yet). */
export function diff(draft: Snapshot, release: Snapshot | null): { changes: Change[]; settingsChanged: boolean } {
  const before = new Map((release?.keys ?? []).map((key) => [key.name, key]));
  const after = new Map(draft.keys.map((key) => [key.name, key]));
  const changes: Change[] = [];
  for (const [name, key] of after) {
    const old = before.get(name);
    if (!old) changes.push({ name, change: "added", type: key.type, before: null, after: key });
    else if (canonical(deliveredKey(old)) !== canonical(deliveredKey(key))) changes.push({ name, change: "changed", type: key.type, before: old, after: key });
  }
  for (const [name, key] of before) if (!after.has(name)) changes.push({ name, change: "removed", type: key.type, before: key, after: null });
  changes.sort((a, b) => (a.name < b.name ? -1 : 1));
  const settingsChanged =
    release !== null &&
    (release.app !== draft.app ||
      canonical(release.languages) !== canonical(draft.languages) ||
      release.defaultLanguage !== draft.defaultLanguage);
  return { changes, settingsChanged };
}
