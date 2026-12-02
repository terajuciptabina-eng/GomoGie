-- Record one-time Marketplace auction result notifications.
ALTER TABLE gomogie_marketplace_listings ADD COLUMN auction_result_notified_at TEXT;
CREATE INDEX IF NOT EXISTS idx_marketplace_auction_expiry
  ON gomogie_marketplace_listings(status, listing_type, ends_at);
