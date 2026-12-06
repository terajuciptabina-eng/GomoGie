-- Authenticated creator video watch sessions. A view is counted after 3 seconds;
-- watch duration is accumulated from server-measured heartbeat intervals only.
CREATE TABLE IF NOT EXISTS gomogie_creator_video_sessions (
  session_id TEXT PRIMARY KEY,
  post_id TEXT NOT NULL REFERENCES posts(id) ON DELETE CASCADE,
  creator_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  viewer_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  last_heartbeat_at TEXT NOT NULL,
  watched_seconds INTEGER NOT NULL DEFAULT 0 CHECK (watched_seconds >= 0 AND watched_seconds <= 3600),
  is_view INTEGER NOT NULL DEFAULT 0 CHECK (is_view IN (0,1)),
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_gomogie_creator_video_sessions_owner_day
  ON gomogie_creator_video_sessions(creator_id,last_heartbeat_at);

CREATE INDEX IF NOT EXISTS idx_gomogie_creator_video_sessions_viewer
  ON gomogie_creator_video_sessions(viewer_id,created_at);
