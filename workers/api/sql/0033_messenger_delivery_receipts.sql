-- Phase 46: durable Messenger delivery acknowledgements.
-- Read state continues to derive from conversation_members.last_read_at.
-- One row per recipient/message keeps delivery acknowledgements idempotent.
CREATE TABLE IF NOT EXISTS gomogie_message_delivery_receipts (
  message_id TEXT NOT NULL REFERENCES messages(id) ON DELETE CASCADE,
  recipient_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  delivered_at TEXT NOT NULL,
  PRIMARY KEY(message_id, recipient_id)
);
CREATE INDEX IF NOT EXISTS idx_gomogie_message_delivery_recipient
  ON gomogie_message_delivery_receipts(recipient_id, delivered_at DESC);
