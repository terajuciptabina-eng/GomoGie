-- GomoGie Stories media and licensed soundtrack support.
-- Additive columns only; existing image Stories remain valid.
ALTER TABLE gomogie_user_stories ADD COLUMN media_type TEXT NOT NULL DEFAULT 'image' CHECK (media_type IN ('image','video'));
ALTER TABLE gomogie_user_stories ADD COLUMN video_id TEXT;
ALTER TABLE gomogie_user_stories ADD COLUMN music_json TEXT NOT NULL DEFAULT '{}';
CREATE INDEX IF NOT EXISTS idx_gomogie_user_stories_video ON gomogie_user_stories(video_id);
