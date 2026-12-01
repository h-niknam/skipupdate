-- Targeting by country and by a share of users (SPEC.md section 10), and a color per tag.
ALTER TABLE overrides ADD COLUMN countries TEXT NOT NULL DEFAULT '[]'; -- JSON array of ISO codes; empty = every country
ALTER TABLE overrides ADD COLUMN rollout REAL;                         -- percent of installs, 0.01–99.99; NULL = everyone
ALTER TABLE apps ADD COLUMN tag_colors TEXT NOT NULL DEFAULT '{}';     -- JSON { "<tag>": "<color name>" }
