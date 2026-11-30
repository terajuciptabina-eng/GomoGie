CREATE TABLE IF NOT EXISTS music_playlist_privacy (
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  playlist_id TEXT NOT NULL,
  visibility TEXT NOT NULL CHECK (visibility IN ('public','private')),
  share_token TEXT NOT NULL DEFAULT '',
  updated_at TEXT NOT NULL,
  PRIMARY KEY (user_id, playlist_id)
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_music_playlist_privacy_share_token ON music_playlist_privacy(share_token) WHERE share_token <> '';

-- Deliberately do not import legacy visibility flags: older cache migration could
-- assign a playlist to the wrong account, so its former Public/Private flag is
-- not trustworthy. Existing playlists default to Private until their owner republishes.
