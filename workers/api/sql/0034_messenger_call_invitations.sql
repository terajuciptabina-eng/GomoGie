CREATE TABLE IF NOT EXISTS gomogie_call_invitations (
  call_id TEXT PRIMARY KEY,
  conversation_id TEXT NOT NULL,
  caller_id TEXT NOT NULL,
  media_type TEXT NOT NULL CHECK (media_type IN ('audio', 'video')),
  offer_sdp TEXT NOT NULL,
  created_at TEXT NOT NULL,
  expires_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_gomogie_call_invitations_conversation_expiry
  ON gomogie_call_invitations (conversation_id, expires_at);
