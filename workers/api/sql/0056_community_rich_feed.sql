-- Rich community feed: pinned posts and native polls. Additive and safe for existing records.
ALTER TABLE community_posts ADD COLUMN is_pinned INTEGER NOT NULL DEFAULT 0;
CREATE INDEX IF NOT EXISTS idx_community_posts_pinned_feed ON community_posts(community_id,is_pinned DESC,created_at DESC);
CREATE TABLE IF NOT EXISTS community_post_polls (
  post_id TEXT PRIMARY KEY REFERENCES posts(id) ON DELETE CASCADE,
  question TEXT NOT NULL CHECK(length(question) BETWEEN 1 AND 180),
  ends_at TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS community_poll_options (
  id TEXT PRIMARY KEY,
  post_id TEXT NOT NULL REFERENCES community_post_polls(post_id) ON DELETE CASCADE,
  option_text TEXT NOT NULL CHECK(length(option_text) BETWEEN 1 AND 80),
  position INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS idx_community_poll_options_post ON community_poll_options(post_id,position);
CREATE TABLE IF NOT EXISTS community_poll_votes (
  post_id TEXT NOT NULL REFERENCES community_post_polls(post_id) ON DELETE CASCADE,
  option_id TEXT NOT NULL REFERENCES community_poll_options(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at TEXT NOT NULL,
  PRIMARY KEY(post_id,user_id)
);
CREATE INDEX IF NOT EXISTS idx_community_poll_votes_option ON community_poll_votes(option_id);
