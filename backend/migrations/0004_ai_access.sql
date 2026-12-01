-- AI access (SPEC.md section 12): personal AI keys that let AI coding tools, through `skipupdate mcp`, read keys and make
-- unpublished changes as the person who made the key, with that person's role. Only the SHA-256 is kept.
-- AI keys can never publish.
CREATE TABLE ai_keys (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  hash TEXT NOT NULL UNIQUE,
  hint TEXT NOT NULL,                 -- "ab12…wxyz", so people can tell keys apart
  access TEXT NOT NULL DEFAULT 'draft' CHECK (access IN ('read', 'draft')),
  created_at INTEGER NOT NULL,
  last_used_at INTEGER
);
CREATE INDEX ai_keys_by_user ON ai_keys (user_id);

-- Changes made through an AI tool: the activity log names the tool ("Claude Code"), and the hourly AI limit counts them.
ALTER TABLE activity ADD COLUMN via TEXT;
ALTER TABLE activity ADD COLUMN ai_key_id TEXT;
CREATE INDEX activity_by_ai_key ON activity (ai_key_id, at);

-- Set when an AI tool adds or changes a key; cleared when a person saves the key or publishes.
ALTER TABLE keys ADD COLUMN ai_changed_at INTEGER;
