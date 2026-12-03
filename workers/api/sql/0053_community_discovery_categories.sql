-- Community discovery categories. Additive migration; existing communities remain General.
ALTER TABLE communities ADD COLUMN category TEXT NOT NULL DEFAULT 'General';
CREATE INDEX IF NOT EXISTS idx_communities_category_created ON communities(category,created_at DESC);
