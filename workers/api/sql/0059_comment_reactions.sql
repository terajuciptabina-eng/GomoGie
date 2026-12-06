-- Per-comment and per-reply reactions. Existing post reactions remain in the legacy reactions table.
CREATE TABLE IF NOT EXISTS comment_reactions (
  comment_id TEXT NOT NULL REFERENCES comments(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  reaction_type TEXT NOT NULL DEFAULT 'like' CHECK (reaction_type IN ('like','love','haha','wow','sad','angry')),
  created_at TEXT NOT NULL,
  PRIMARY KEY (comment_id,user_id)
);
CREATE INDEX IF NOT EXISTS idx_comment_reactions_comment ON comment_reactions(comment_id);
CREATE INDEX IF NOT EXISTS idx_comment_reactions_user ON comment_reactions(user_id,comment_id);
CREATE TRIGGER IF NOT EXISTS trg_comment_reactions_cleanup
AFTER UPDATE OF status ON comments
WHEN NEW.status <> 'published'
BEGIN
  DELETE FROM comment_reactions WHERE comment_id=NEW.id;
END;
