CREATE TABLE IF NOT EXISTS music_playlist_privacy (
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  playlist_id TEXT NOT NULL,
  visibility TEXT NOT NULL CHECK (visibility IN ('public','private')),
  share_token TEXT NOT NULL DEFAULT '',
  updated_at TEXT NOT NULL,
  PRIMARY KEY (user_id, playlist_id),
 );
CREATE UNIQUE INDEX IF NOT EXISTS idx_music_playlist_privacy_share_token ON music_playlist_privacy(share_token) WHERE share_token <> '';

-- Preserve existing Public playlists once, but make this table the authority thereafter.
INSERT OR IGNORE INTO music_playlist_privacy (user_id, playlist_id, visibility, share_token, updated_at)
SELECT
  mp.user_id,
  json_extract(entry.value, '$.id'),
  'public',
  json_extract(entry.value, '$.shareToken'),
  mp.updated_at
FROM music_playlists mp, json_each(mp.playlists_json) AS entry
WHERE json_extract(entry.value, '$.visibility') = 'public'
  AND length(json_extract(entry.value, '$.shareToken')) = 44
  AND substr(json_extract(entry.value, '$.shareToken'), 1, 8) = 'plshare-'
  AND substr(json_extract(entry.value, '$.shareToken'), 9) NOT GLOB '*[^0-9a-f]*';
