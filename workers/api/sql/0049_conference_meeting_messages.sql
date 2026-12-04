-- Standalone GomoGie Conference meeting chat.
-- Conference messages are scoped to a conference session, never a Messenger conversation.
CREATE TABLE IF NOT EXISTS gomogie_conference_messages (
  message_id TEXT PRIMARY KEY,
  conference_id TEXT NOT NULL,
  sender_id TEXT NOT NULL,
  body TEXT NOT NULL CHECK(length(body) BETWEEN 1 AND 4000),
  created_at TEXT NOT NULL,
  FOREIGN KEY(conference_id) REFERENCES gomogie_conference_sessions(conference_id),
  FOREIGN KEY(sender_id) REFERENCES users(id)
);
CREATE INDEX IF NOT EXISTS idx_gomogie_conference_messages_room
  ON gomogie_conference_messages(conference_id, created_at DESC);
