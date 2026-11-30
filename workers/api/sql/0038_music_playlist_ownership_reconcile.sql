-- Reconcile ownership against every account snapshot and quarantine duplicate IDs.
-- A playlist ID found under multiple user accounts cannot be safely assigned.
WITH candidates AS (
  SELECT json_extract(entry.value,'$.id') AS playlist_id, mp.user_id
  FROM music_playlists mp, json_each(CASE WHEN json_valid(mp.playlists_json) THEN mp.playlists_json ELSE '[]' END) AS entry
  WHERE typeof(json_extract(entry.value,'$.id'))='text'
    AND length(json_extract(entry.value,'$.id')) BETWEEN 1 AND 80
), summary AS (
  SELECT playlist_id, COUNT(DISTINCT user_id) AS owners, MIN(user_id) AS sole_owner
  FROM candidates GROUP BY playlist_id
), privacy AS (
  SELECT playlist_id, COUNT(DISTINCT user_id) AS privacy_owners, MIN(user_id) AS privacy_owner
  FROM music_playlist_privacy GROUP BY playlist_id
)
UPDATE music_playlist_ownership
SET owner_user_id=(
  SELECT CASE
    WHEN summary.owners=1 AND (COALESCE(privacy.privacy_owners,0)=0 OR (privacy.privacy_owners=1 AND privacy.privacy_owner=summary.sole_owner)) THEN summary.sole_owner
    ELSE NULL END
  FROM summary LEFT JOIN privacy ON privacy.playlist_id=summary.playlist_id
  WHERE summary.playlist_id=music_playlist_ownership.playlist_id
),
ownership_status=(
  SELECT CASE
    WHEN summary.owners=1 AND (COALESCE(privacy.privacy_owners,0)=0 OR (privacy.privacy_owners=1 AND privacy.privacy_owner=summary.sole_owner)) THEN 'verified'
    ELSE 'quarantined' END
  FROM summary LEFT JOIN privacy ON privacy.playlist_id=summary.playlist_id
  WHERE summary.playlist_id=music_playlist_ownership.playlist_id
)
WHERE playlist_id IN (SELECT playlist_id FROM summary);

CREATE INDEX IF NOT EXISTS idx_music_playlist_privacy_owner_playlist
  ON music_playlist_privacy(user_id,playlist_id,visibility);
