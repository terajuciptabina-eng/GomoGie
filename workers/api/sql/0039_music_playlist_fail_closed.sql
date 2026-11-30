-- Fail closed for legacy playlists without an authoritative per-owner privacy record.
-- A legacy snapshot alone cannot prove who originally created a private playlist.
-- Keep only records whose privacy row and immutable ownership registry agree.
UPDATE music_playlist_ownership
SET owner_user_id = NULL,
    ownership_status = 'quarantined'
WHERE NOT EXISTS (
  SELECT 1
  FROM music_playlist_privacy own
  WHERE own.playlist_id = music_playlist_ownership.playlist_id
    AND own.user_id = music_playlist_ownership.owner_user_id
)
OR EXISTS (
  SELECT 1
  FROM music_playlist_privacy foreign_record
  WHERE foreign_record.playlist_id = music_playlist_ownership.playlist_id
    AND foreign_record.user_id <> music_playlist_ownership.owner_user_id
);

-- New registrations always create a private privacy row before content is saved.
CREATE INDEX IF NOT EXISTS idx_music_playlist_privacy_playlist_owner
  ON music_playlist_privacy(playlist_id,user_id,visibility);
