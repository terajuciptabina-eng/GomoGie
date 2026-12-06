CREATE TABLE IF NOT EXISTS gomogie_admin_auto_post_settings (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  enabled INTEGER NOT NULL DEFAULT 1 CHECK (enabled IN (0,1)),
  interval_minutes INTEGER NOT NULL DEFAULT 60 CHECK (interval_minutes IN (15,30,60,180,360,720,1440)),
  max_posts INTEGER NOT NULL DEFAULT 2 CHECK (max_posts IN (1,2)),
  section_mode TEXT NOT NULL DEFAULT 'both' CHECK (section_mode IN ('pulse','watch','both')),
  next_run_at_ms INTEGER,
  lock_until_ms INTEGER NOT NULL DEFAULT 0,
  last_run_at TEXT,
  last_success_at TEXT,
  last_error TEXT,
  last_shared_count INTEGER NOT NULL DEFAULT 0,
  updated_at TEXT NOT NULL
);
INSERT INTO gomogie_admin_auto_post_settings
  (id,enabled,interval_minutes,max_posts,section_mode,next_run_at_ms,lock_until_ms,updated_at)
VALUES
  (1,1,60,2,'both',(unixepoch('now')+3600)*1000,0,strftime('%Y-%m-%dT%H:%M:%fZ','now'))
ON CONFLICT(id) DO NOTHING;
