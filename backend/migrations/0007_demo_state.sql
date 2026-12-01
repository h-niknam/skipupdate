-- A few values the demo server's hourly job keeps between runs (SPEC.md section 13): room_mark is the database size at
-- which it last made room, so it acts again only when the file grows past it. Empty on normal installs.
CREATE TABLE demo_state (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);
