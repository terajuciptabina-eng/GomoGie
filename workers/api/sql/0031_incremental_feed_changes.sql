-- Incremental feed change journal.
-- Triggers capture post, reaction and comment changes without requiring frontend polling
-- to reload the complete feed. The API applies the viewer's existing audience rules
-- before returning changed post records.
CREATE TABLE IF NOT EXISTS gomogie_feed_changes (
  seq INTEGER PRIMARY KEY AUTOINCREMENT,
  post_id TEXT NOT NULL,
  changed_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX IF NOT EXISTS idx_gomogie_feed_changes_post_seq
  ON gomogie_feed_changes(post_id,seq);

CREATE TRIGGER IF NOT EXISTS gomogie_feed_posts_insert
AFTER INSERT ON posts
BEGIN
  INSERT INTO gomogie_feed_changes(post_id) VALUES (NEW.id);
END;
CREATE TRIGGER IF NOT EXISTS gomogie_feed_posts_update
AFTER UPDATE ON posts
WHEN OLD.content IS NOT NEW.content
  OR OLD.visibility IS NOT NEW.visibility
  OR OLD.status IS NOT NEW.status
  OR OLD.comments_enabled IS NOT NEW.comments_enabled
BEGIN
  INSERT INTO gomogie_feed_changes(post_id) VALUES (NEW.id);
END;
CREATE TRIGGER IF NOT EXISTS gomogie_feed_posts_delete
AFTER DELETE ON posts
BEGIN
  INSERT INTO gomogie_feed_changes(post_id) VALUES (OLD.id);
END;

CREATE TRIGGER IF NOT EXISTS gomogie_feed_reactions_insert
AFTER INSERT ON reactions
BEGIN
  INSERT INTO gomogie_feed_changes(post_id) VALUES (NEW.post_id);
END;
CREATE TRIGGER IF NOT EXISTS gomogie_feed_reactions_update
AFTER UPDATE ON reactions
WHEN OLD.reaction_type IS NOT NEW.reaction_type
BEGIN
  INSERT INTO gomogie_feed_changes(post_id) VALUES (NEW.post_id);
END;
CREATE TRIGGER IF NOT EXISTS gomogie_feed_reactions_delete
AFTER DELETE ON reactions
BEGIN
  INSERT INTO gomogie_feed_changes(post_id) VALUES (OLD.post_id);
END;

CREATE TRIGGER IF NOT EXISTS gomogie_feed_comments_insert
AFTER INSERT ON comments
BEGIN
  INSERT INTO gomogie_feed_changes(post_id) VALUES (NEW.post_id);
END;
CREATE TRIGGER IF NOT EXISTS gomogie_feed_comments_update
AFTER UPDATE ON comments
WHEN OLD.status IS NOT NEW.status OR OLD.content IS NOT NEW.content
BEGIN
  INSERT INTO gomogie_feed_changes(post_id) VALUES (NEW.post_id);
END;
CREATE TRIGGER IF NOT EXISTS gomogie_feed_comments_delete
AFTER DELETE ON comments
BEGIN
  INSERT INTO gomogie_feed_changes(post_id) VALUES (OLD.post_id);
END;
