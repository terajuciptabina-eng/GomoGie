-- Group multiple media items published in one Story action into one Story post.
-- Legacy rows receive independent groups because their original upload-session boundaries
-- were not stored; this preserves every existing Story without guessing relationships.
ALTER TABLE gomogie_user_stories ADD COLUMN story_group_id TEXT;
UPDATE gomogie_user_stories SET story_group_id = id WHERE story_group_id IS NULL;
CREATE INDEX IF NOT EXISTS idx_gomogie_stories_group_created
  ON gomogie_user_stories (story_group_id, created_at);
