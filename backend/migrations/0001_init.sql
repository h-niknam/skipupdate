-- People who use the panel. Roles: admin (everything), developer (keys and types), editor (values).
CREATE TABLE users (
  id TEXT PRIMARY KEY,
  email TEXT NOT NULL UNIQUE COLLATE NOCASE,
  name TEXT NOT NULL,
  role TEXT NOT NULL CHECK (role IN ('admin', 'developer', 'editor')),
  password TEXT NOT NULL,              -- "pbkdf2$<iterations>$<salt>$<hash>"
  session_epoch INTEGER NOT NULL DEFAULT 1, -- bumped to sign the user out everywhere
  created_at INTEGER NOT NULL,
  last_login_at INTEGER
);

CREATE TABLE login_failures (
  ip TEXT NOT NULL,
  at INTEGER NOT NULL
);
CREATE INDEX login_failures_by_ip ON login_failures (ip, at);

CREATE TABLE apps (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  languages TEXT NOT NULL,             -- JSON array, e.g. ["en","de"]
  default_language TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);

-- The draft: what the panel edits. Publishing copies it into a release.
CREATE TABLE keys (
  id TEXT PRIMARY KEY,
  app_id TEXT NOT NULL REFERENCES apps(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  type TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  tags TEXT NOT NULL DEFAULT '[]',
  options TEXT,                        -- JSON array, enum keys only
  plural INTEGER NOT NULL DEFAULT 0,
  apply TEXT NOT NULL DEFAULT 'instant' CHECK (apply IN ('instant', 'next_launch')),
  value TEXT NOT NULL,                 -- JSON default value
  deprecated INTEGER NOT NULL DEFAULT 0,
  released INTEGER NOT NULL DEFAULT 0, -- has been Live: its type is locked and it can't be deleted
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  UNIQUE (app_id, name)
);

CREATE TABLE overrides (
  id TEXT PRIMARY KEY,
  key_id TEXT NOT NULL REFERENCES keys(id) ON DELETE CASCADE,
  app_id TEXT NOT NULL REFERENCES apps(id) ON DELETE CASCADE,
  platforms TEXT NOT NULL DEFAULT '[]', -- JSON array of ios/android/web; empty = all
  min_version TEXT,
  max_version TEXT,
  min_build TEXT,
  max_build TEXT,
  value TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE INDEX overrides_by_key ON overrides (key_id);
CREATE INDEX overrides_by_app ON overrides (app_id);

-- Releases never change. Environments point at one.
CREATE TABLE releases (
  id TEXT PRIMARY KEY,
  app_id TEXT NOT NULL REFERENCES apps(id) ON DELETE CASCADE,
  number INTEGER NOT NULL,
  snapshot TEXT NOT NULL,              -- JSON (see src/snapshot.ts)
  hash TEXT NOT NULL,                  -- of what apps receive, to reuse a release instead of duplicating it
  note TEXT NOT NULL DEFAULT '',
  created_by TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  UNIQUE (app_id, number)
);

CREATE TABLE environments (
  app_id TEXT NOT NULL REFERENCES apps(id) ON DELETE CASCADE,
  name TEXT NOT NULL CHECK (name IN ('test', 'live')),
  token TEXT NOT NULL UNIQUE,
  release_id TEXT REFERENCES releases(id) ON DELETE SET NULL,
  published_at INTEGER,
  published_by TEXT,
  PRIMARY KEY (app_id, name)
);

-- Uploaded images. The file itself is in R2 under assets/<id>; ids are content hashes.
CREATE TABLE assets (
  app_id TEXT NOT NULL REFERENCES apps(id) ON DELETE CASCADE,
  id TEXT NOT NULL,
  name TEXT NOT NULL,
  content_type TEXT NOT NULL,
  size INTEGER NOT NULL,
  created_at INTEGER NOT NULL,
  PRIMARY KEY (app_id, id)
);

CREATE TABLE activity (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  app_id TEXT NOT NULL REFERENCES apps(id) ON DELETE CASCADE,
  user_name TEXT NOT NULL,
  action TEXT NOT NULL,
  subject TEXT NOT NULL DEFAULT '',
  at INTEGER NOT NULL
);
CREATE INDEX activity_by_app ON activity (app_id, at DESC);
