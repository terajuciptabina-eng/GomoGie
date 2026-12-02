CREATE TABLE IF NOT EXISTS gomogie_conference_sessions (
 conference_id TEXT PRIMARY KEY,
 source_call_id TEXT NOT NULL UNIQUE,
 source_conversation_id TEXT NOT NULL,
 initiator_id TEXT NOT NULL,
 media_type TEXT NOT NULL CHECK(media_type IN ('audio','video')),
 status TEXT NOT NULL CHECK(status IN ('active','ended')),
 started_at TEXT NOT NULL,
 expires_at TEXT NOT NULL,
 ended_at TEXT
);
CREATE INDEX IF NOT EXISTS idx_gomogie_conference_sessions_active ON gomogie_conference_sessions(status,started_at DESC);
CREATE TABLE IF NOT EXISTS gomogie_conference_tickets (
 token_hash TEXT PRIMARY KEY,
 conference_id TEXT NOT NULL,
 user_id TEXT NOT NULL,
 expires_at TEXT NOT NULL,
 created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_gomogie_conference_tickets_expiry ON gomogie_conference_tickets(expires_at);
