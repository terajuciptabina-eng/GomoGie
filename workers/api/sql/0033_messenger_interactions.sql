-- Phase 41 Messenger receipts, reactions, reply references and deletion tombstones.
-- Idempotent so the guarded workflow can safely re-apply this additive schema.
CREATE TABLE IF NOT EXISTS gomogie_message_delivery_receipts (
  message_id TEXT NOT NULL REFERENCES messages(id) ON DELETE CASCADE,
  recipient_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  delivered_at TEXT NOT NULL,
  PRIMARY KEY(message_id,recipient_id)
);
CREATE INDEX IF NOT EXISTS idx_gomogie_message_delivery_recipient
  ON gomogie_message_delivery_receipts(recipient_id,delivered_at DESC);

CREATE TABLE IF NOT EXISTS gomogie_message_reactions (
  message_id TEXT NOT NULL REFERENCES messages(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  reaction TEXT NOT NULL CHECK(reaction IN ('👍','❤️','😂','😮','😢','🙏')),
  created_at TEXT NOT NULL,
  PRIMARY KEY(message_id,user_id,reaction)
);
CREATE INDEX IF NOT EXISTS idx_gomogie_message_reactions_message
  ON gomogie_message_reactions(message_id,created_at);

CREATE TABLE IF NOT EXISTS gomogie_message_replies (
  message_id TEXT PRIMARY KEY REFERENCES messages(id) ON DELETE CASCADE,
  reply_to_message_id TEXT NOT NULL REFERENCES messages(id) ON DELETE CASCADE,
  created_at TEXT NOT NULL,
  CHECK(message_id <> reply_to_message_id)
);
CREATE INDEX IF NOT EXISTS idx_gomogie_message_replies_parent
  ON gomogie_message_replies(reply_to_message_id);

CREATE TABLE IF NOT EXISTS gomogie_message_deletions (
  message_id TEXT PRIMARY KEY REFERENCES messages(id) ON DELETE CASCADE,
  deleted_by TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  deleted_at TEXT NOT NULL
);
