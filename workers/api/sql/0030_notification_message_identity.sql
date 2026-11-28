ALTER TABLE notifications ADD COLUMN message_id TEXT;
CREATE INDEX IF NOT EXISTS idx_notifications_message_id ON notifications(message_id);
