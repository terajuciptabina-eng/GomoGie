-- GomoGie Stories are permanent until their owner deletes them.
-- Keep expires_at for backward-compatible schema consumers, but move existing
-- stories to a far-future sentinel and stop using the column for expiry logic.
UPDATE gomogie_user_stories
SET expires_at = '9999-12-31T23:59:59.999Z';

CREATE INDEX IF NOT EXISTS idx_gomogie_user_stories_author_created
  ON gomogie_user_stories (user_id, created_at);
