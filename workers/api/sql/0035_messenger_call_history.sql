CREATE TABLE IF NOT EXISTS gomogie_call_events (
  call_id TEXT PRIMARY KEY,
  conversation_id TEXT NOT NULL,
  caller_id TEXT NOT NULL,
  callee_id TEXT NOT NULL,
  media_type TEXT NOT NULL CHECK (media_type IN ('audio', 'video')),
  status TEXT NOT NULL CHECK (status IN ('ringing', 'answered', 'declined', 'missed', 'ended')),
  started_at TEXT NOT NULL,
  answered_at TEXT,
  ended_at TEXT,
  updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_gomogie_call_events_conversation_started
  ON gomogie_call_events (conversation_id, started_at DESC);

CREATE INDEX IF NOT EXISTS idx_gomogie_call_events_callee_status
  ON gomogie_call_events (callee_id, status, started_at DESC);
