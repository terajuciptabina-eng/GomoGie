-- Story-owned video storage supports both MP4 and iPhone QuickTime MOV.
-- Kept separate from post videos so Story expiry and audience access are independent.
CREATE TABLE IF NOT EXISTS gomogie_story_video_assets (
  id TEXT PRIMARY KEY,
  owner_id TEXT NOT NULL,
  object_key TEXT NOT NULL UNIQUE,
  mime_type TEXT NOT NULL CHECK (mime_type IN ('video/mp4','video/quicktime')),
  size_bytes INTEGER NOT NULL CHECK (size_bytes > 0 AND size_bytes <= 52428800),
  status TEXT NOT NULL DEFAULT 'ready' CHECK (status IN ('ready','deleted')),
  created_at TEXT NOT NULL,
  FOREIGN KEY (owner_id) REFERENCES users(id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS idx_gomogie_story_video_owner
  ON gomogie_story_video_assets(owner_id,created_at);
