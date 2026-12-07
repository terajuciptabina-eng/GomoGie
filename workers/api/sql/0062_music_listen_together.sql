-- Friends-only synchronized Music rooms. Playback is coordinated, never relayed.
CREATE TABLE IF NOT EXISTS gomogie_music_listen_rooms (
  room_id TEXT PRIMARY KEY,
  host_user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  playlist_id TEXT NOT NULL,
  playlist_name TEXT NOT NULL,
  tracks_json TEXT NOT NULL,
  current_track_id TEXT NOT NULL,
  current_track_index INTEGER NOT NULL DEFAULT 0,
  playback_state TEXT NOT NULL CHECK(playback_state IN ('playing','paused')),
  position_seconds REAL NOT NULL DEFAULT 0,
  server_updated_at INTEGER NOT NULL,
  revision INTEGER NOT NULL DEFAULT 1,
  status TEXT NOT NULL CHECK(status IN ('active','ended')),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  ended_at TEXT
);
CREATE INDEX IF NOT EXISTS idx_music_listen_rooms_host_status
  ON gomogie_music_listen_rooms(host_user_id,status,created_at DESC);
CREATE INDEX IF NOT EXISTS idx_music_listen_rooms_status_expiry
  ON gomogie_music_listen_rooms(status,expires_at);
CREATE TABLE IF NOT EXISTS gomogie_music_listen_tickets (
  token_hash TEXT PRIMARY KEY,
  room_id TEXT NOT NULL REFERENCES gomogie_music_listen_rooms(room_id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  role TEXT NOT NULL CHECK(role IN ('host','listener')),
  expires_at TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_music_listen_tickets_expiry
  ON gomogie_music_listen_tickets(expires_at);
