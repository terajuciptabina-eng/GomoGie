CREATE TABLE IF NOT EXISTS gomogie_creator_post_impressions (
  id TEXT PRIMARY KEY,
  post_id TEXT NOT NULL REFERENCES posts(id) ON DELETE CASCADE,
  creator_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  viewer_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  event_day TEXT NOT NULL,
  created_at TEXT NOT NULL,
  UNIQUE(post_id, viewer_id, event_day)
);

CREATE INDEX IF NOT EXISTS idx_gomogie_creator_impressions_owner_day
  ON gomogie_creator_post_impressions(creator_id, event_day);

CREATE INDEX IF NOT EXISTS idx_gomogie_creator_impressions_viewer_day
  ON gomogie_creator_post_impressions(viewer_id, event_day);
