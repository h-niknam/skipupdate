export const PLATFORMS = ["ios", "android", "web"] as const;
export type Platform = (typeof PLATFORMS)[number];

export const KEY_TYPES = ["text", "string", "url", "bool", "int", "float", "color", "size", "scale", "enum", "image"] as const;
export type KeyType = (typeof KEY_TYPES)[number];

export const ROLES = ["admin", "developer", "editor"] as const;
export type Role = (typeof ROLES)[number];

export const ENVIRONMENTS = ["test", "live"] as const;
export type Environment = (typeof ENVIRONMENTS)[number];

export type Apply = "instant" | "next_launch";

export type Override = {
  id: string;
  platforms: Platform[];
  minVersion: string | null;
  maxVersion: string | null;
  minBuild: string | null;
  maxBuild: string | null;
  /** ISO 3166-1 codes, upper case; empty = every country. Missing in releases made before countries existed. */
  countries?: string[];
  /** Share of installs in percent (0.01–99.99); null or missing = everyone. */
  rollout?: number | null;
  value: unknown;
  createdAt: number;
};

export type SnapshotKey = {
  name: string;
  type: KeyType;
  description: string;
  tags: string[];
  plural: boolean;
  options: string[] | null;
  apply: Apply;
  deprecated: boolean;
  value: unknown;
  /** In resolution order: the first one that matches wins. */
  overrides: Override[];
};

/** Everything apps can receive, frozen at publish time. Keys sorted by name. */
export type Snapshot = {
  app: string;
  languages: string[];
  defaultLanguage: string;
  keys: SnapshotKey[];
};

export type ClientRequest = {
  platform: Platform;
  version: string;
  build: string;
  /** ISO 3166-1 code, upper case; null or missing = unknown, so country rules don't match. */
  country?: string | null;
  /** The app's install id; null or missing = in no rollout. */
  id?: string | null;
  /** Panel preview only: true puts the request inside every rollout, false outside all of them. */
  inRollout?: boolean;
};

export type PayloadKey = {
  type: KeyType;
  value: unknown;
  apply?: "next_launch";
  plural?: true;
  options?: string[];
  deprecated?: true;
  description?: string;
  tags?: string[];
};

/** What apps download (SPEC.md section 3). */
export type Payload = {
  schema: 1;
  app: string;
  environment: Environment | "draft";
  release: number;
  publishedAt: string;
  languages: string[];
  defaultLanguage: string;
  keys: Record<string, PayloadKey>;
};
