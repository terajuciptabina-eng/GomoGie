-- Preserve an auditable history of automated and administrator-managed Pulse/Watch source changes.
CREATE TABLE IF NOT EXISTS gomogie_news_source_events (
  id TEXT PRIMARY KEY,
  source_id TEXT NOT NULL REFERENCES gomogie_news_sources(id) ON DELETE CASCADE,
  source_type TEXT NOT NULL CHECK (source_type IN ('pulse','watch')),
  event_type TEXT NOT NULL CHECK (event_type IN ('replaced','retired','activated','deactivated','failed')),
  actor_user_id TEXT REFERENCES users(id),
  actor_type TEXT NOT NULL DEFAULT 'system' CHECK (actor_type IN ('system','admin')),
  previous_feed_url TEXT,
  new_feed_url TEXT,
  failure_code TEXT,
  reason TEXT,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_news_source_events_source_created
  ON gomogie_news_source_events(source_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_news_source_events_created
  ON gomogie_news_source_events(created_at DESC);
