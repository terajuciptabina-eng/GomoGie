-- GomoGie Marketplace: listings and server-validated auction bids.
CREATE TABLE IF NOT EXISTS gomogie_marketplace_listings (
  id TEXT PRIMARY KEY,
  seller_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  title TEXT NOT NULL CHECK(length(title) BETWEEN 3 AND 100),
  description TEXT NOT NULL DEFAULT '' CHECK(length(description) <= 3000),
  category TEXT NOT NULL DEFAULT 'other',
  listing_type TEXT NOT NULL CHECK(listing_type IN ('fixed','auction')),
  starting_price INTEGER NOT NULL CHECK(starting_price >= 1),
  current_price INTEGER NOT NULL CHECK(current_price >= 1),
  currency TEXT NOT NULL DEFAULT 'MYR' CHECK(currency='MYR'),
  status TEXT NOT NULL DEFAULT 'active' CHECK(status IN ('active','ended','sold','cancelled')),
  ends_at TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_gomogie_marketplace_active
  ON gomogie_marketplace_listings(status, listing_type, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_gomogie_marketplace_seller
  ON gomogie_marketplace_listings(seller_id, created_at DESC);
CREATE TABLE IF NOT EXISTS gomogie_marketplace_bids (
  id TEXT PRIMARY KEY,
  listing_id TEXT NOT NULL REFERENCES gomogie_marketplace_listings(id) ON DELETE CASCADE,
  bidder_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  amount INTEGER NOT NULL CHECK(amount >= 1),
  created_at TEXT NOT NULL,
  UNIQUE(listing_id, bidder_id, amount)
);
CREATE INDEX IF NOT EXISTS idx_gomogie_marketplace_bids_listing
  ON gomogie_marketplace_bids(listing_id, amount DESC, created_at ASC);
CREATE INDEX IF NOT EXISTS idx_gomogie_marketplace_bids_bidder
  ON gomogie_marketplace_bids(bidder_id, created_at DESC);
