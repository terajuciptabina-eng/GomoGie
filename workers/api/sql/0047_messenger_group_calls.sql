CREATE TABLE IF NOT EXISTS gomogie_group_calls (
  call_id TEXT PRIMARY KEY,
  conversation_id TEXT NOT NULL,
  initiator_id TEXT NOT NULL,
  media_type TEXT NOT NULL CHECK (media_type IN ('audio', 'video')),
  status TEXT NOT NULL CHECK (status IN ('active', 'ended')),
  started_at TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  ended_at TEXT
);
CREATE INDEX IF NOT EXISTS idx_gomogie_group_calls_conversation_status
  ON gomogie_group_calls (conversation_id, status, started_at DESC);
CREATE TABLE IF NOT EXISTS gomogie_group_call_participants (
  call_id TEXT NOT NULL REFERENCES gomogie_group_calls(call_id) ON DELETE CASCADE,
  user_id TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('invited', 'joined', 'declined', 'left', 'missed', 'ended')),
  invited_at TEXT NOT NULL,
  joined_at TEXT,
  left_at TEXT,
  PRIMARY KEY (call_id, user_id)
);
CREATE INDEX IF NOT EXISTS idx_gomogie_group_call_participants_user_status
  ON gomogie_group_call_participants (user_id, status, invited_at DESC);

CREATE UNIQUE INDEX IF NOT EXISTS idx_gomogie_group_calls_one_active
  ON gomogie_group_calls (conversation_id) WHERE status='active';
