-- Workspaces keep groups of people and their apps apart (SPEC.md section 13). A normal install has one, "main", and
-- everything made before workspaces existed belongs to it. The demo server makes one per sign-up and deletes it,
-- with its people, apps and images, a week later.
CREATE TABLE workspaces (
  id TEXT PRIMARY KEY,
  kind TEXT NOT NULL CHECK (kind IN ('main', 'demo')),
  created_at INTEGER NOT NULL,
  expires_at INTEGER,                 -- demo workspaces only: everything in it is deleted after this
  sample_app_id TEXT                  -- demo workspaces only: the Shop sample made at sign-up (for the live preview)
);
INSERT INTO workspaces (id, kind, created_at) VALUES ('main', 'main', CAST(strftime('%s', 'now') AS INTEGER) * 1000);

-- No REFERENCES clause: SQLite can't add a foreign key column that has a default. demo.ts deletes a workspace's
-- people and apps itself (apps cascade to keys, rules, releases, images and activity).
ALTER TABLE users ADD COLUMN workspace_id TEXT NOT NULL DEFAULT 'main';
ALTER TABLE apps ADD COLUMN workspace_id TEXT NOT NULL DEFAULT 'main';
CREATE INDEX users_by_workspace ON users (workspace_id);
CREATE INDEX apps_by_workspace ON apps (workspace_id);
CREATE INDEX workspaces_by_expiry ON workspaces (kind, expires_at);

-- Demo sign-ups per IP address, for the hourly limit. Only a SHA-256 of the address is kept.
CREATE TABLE demo_signups (
  ip_hash TEXT NOT NULL,
  at INTEGER NOT NULL
);
CREATE INDEX demo_signups_by_ip ON demo_signups (ip_hash, at);
