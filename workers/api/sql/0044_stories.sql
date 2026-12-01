-- GomoGie Stories: persistent media-backed stories with a 24-hour lifetime.
-- Additive only; existing member, post and media records are unchanged.
CREATE TABLE IF NOT EXISTS gomogie_story_records_v2_20261201 (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  media_id TEXT NOT NULL UNIQUE,
  caption TEXT NOT NULL DEFAULT '',
  visibility TEXT NOT NULL DEFAULT 'public' CHECK (visibility IN ('public','followers','friends')),
  created_at TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
  FOREIGN KEY (media_id) REFERENCES gomogie_media_assets(id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS idx_gomogie_story_records_v2_20261201_expiry
  ON gomogie_story_records_v2_20261201 (expires_at);
CREATE INDEX IF NOT EXISTS idx_gomogie_story_records_v2_20261201_author_expiry
  ON gomogie_story_records_v2_20261201 (user_id, expires_at, created_at);
CREATE INDEX IF NOT EXISTS idx_gomogie_story_records_v2_20261201_visibility_expiry
  ON gomogie_story_records_v2_20261201 (visibility, expires_at, created_at);
