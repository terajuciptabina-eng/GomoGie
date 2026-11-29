CREATE TABLE IF NOT EXISTS gomogie_realtime_tickets (
  token_hash TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  conversation_id TEXT NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
  expires_at TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_gomogie_realtime_tickets_expiry
  ON gomogie_realtime_tickets(expires_at);
CREATE INDEX IF NOT EXISTS idx_gomogie_realtime_tickets_user
  ON gomogie_realtime_tickets(user_id, expires_at);
