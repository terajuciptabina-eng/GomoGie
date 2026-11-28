CREATE TABLE IF NOT EXISTS music_playlists (
  user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  playlists_json TEXT NOT NULL DEFAULT '[]',
  updated_at TEXT NOT NULL
);
