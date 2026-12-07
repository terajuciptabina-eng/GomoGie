-- Additive metadata for playlist attachments embedded in Feed posts.
-- Existing single-track soundtrack rows remain music_type='track'.
ALTER TABLE gomogie_post_music ADD COLUMN music_type TEXT NOT NULL DEFAULT 'track';
ALTER TABLE gomogie_post_music ADD COLUMN playlist_share_token TEXT NOT NULL DEFAULT '';
ALTER TABLE gomogie_post_music ADD COLUMN playlist_title TEXT NOT NULL DEFAULT '';
ALTER TABLE gomogie_post_music ADD COLUMN playlist_owner_username TEXT NOT NULL DEFAULT '';
ALTER TABLE gomogie_post_music ADD COLUMN playlist_cover_url TEXT NOT NULL DEFAULT '';
ALTER TABLE gomogie_post_music ADD COLUMN playlist_track_count INTEGER NOT NULL DEFAULT 0;
