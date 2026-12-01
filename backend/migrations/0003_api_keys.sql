-- Secret keys for the server API (read-only access for your own backends). The key itself is shown once when it's
-- made and never stored: only its SHA-256.
CREATE TABLE api_keys (
  id TEXT PRIMARY KEY,
  app_id TEXT NOT NULL REFERENCES apps(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  hash TEXT NOT NULL UNIQUE,
  hint TEXT NOT NULL,                 -- "ab12…wxyz", so people can tell keys apart
  created_by TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  last_used_at INTEGER
);
CREATE INDEX api_keys_by_app ON api_keys (app_id);
