-- Immutable playlist ownership registry.
-- Public ownership already stored in the dedicated privacy table is trusted.
-- Legacy IDs present under multiple accounts are quarantined instead of guessed.
CREATE TABLE IF NOT EXISTS music_playlist_ownership (
  playlist_id TEXT PRIMARY KEY,
  owner_user_id TEXT REFERENCES users(id) ON DELETE CASCADE,
  ownership_status TEXT NOT NULL CHECK (ownership_status IN ('verified','quarantined')),
  created_at TEXT NOT NULL
);

WITH playlist_candidates AS (
  SELECT json_extract(entry.value,'$.id') AS playlist_id, mp.user_id
  FROM music_playlists mp,
       json_each(CASE WHEN json_valid(mp.playlists_json) THEN mp.playlists_json ELSE '[]' END) AS entry
  WHERE typeof(json_extract(entry.value,'$.id'))='text'
    AND length(json_extract(entry.value,'$.id')) BETWEEN 1 AND 80
),
candidate_summary AS (
  SELECT playlist_id, COUNT(DISTINCT user_id) AS owner_count, MIN(user_id) AS candidate_owner
  FROM playlist_candidates
  GROUP BY playlist_id
),
public_summary AS (
  SELECT playlist_id, COUNT(DISTINCT user_id) AS public_owner_count, MIN(user_id) AS public_owner
  FROM music_playlist_privacy
  WHERE visibility='public'
  GROUP BY playlist_id
),
resolved AS (
  SELECT c.playlist_id,
    CASE
      WHEN COALESCE(p.public_owner_count,0)=1 THEN p.public_owner
      WHEN COALESCE(p.public_owner_count,0)>1 THEN NULL
      WHEN c.owner_count=1 THEN c.candidate_owner
      ELSE NULL
    END AS owner_user_id,
    CASE
      WHEN COALESCE(p.public_owner_count,0)=1 THEN 'verified'
      WHEN COALESCE(p.public_owner_count,0)>1 THEN 'quarantined'
      WHEN c.owner_count=1 THEN 'verified'
      ELSE 'quarantined'
    END AS ownership_status
  FROM candidate_summary c
  LEFT JOIN public_summary p ON p.playlist_id=c.playlist_id
)
INSERT OR IGNORE INTO music_playlist_ownership (playlist_id,owner_user_id,ownership_status,created_at)
SELECT playlist_id,owner_user_id,ownership_status,datetime('now') FROM resolved;

CREATE INDEX IF NOT EXISTS idx_music_playlist_ownership_owner
  ON music_playlist_ownership(owner_user_id,ownership_status);
