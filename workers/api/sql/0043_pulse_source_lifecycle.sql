-- Track Pulse source health and lifecycle without deleting historical articles.
CREATE TABLE IF NOT EXISTS gomogie_news_source_lifecycle (
  source_id TEXT PRIMARY KEY REFERENCES gomogie_news_sources(id) ON DELETE CASCADE,
  consecutive_failures INTEGER NOT NULL DEFAULT 0,
  last_failure_at TEXT,
  last_failure_code TEXT,
  last_failure_message TEXT,
  retired_at TEXT,
  retirement_reason TEXT,
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
