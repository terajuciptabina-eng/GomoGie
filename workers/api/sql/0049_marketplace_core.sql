-- Persistent GomoGie Marketplace core.
-- Money values are stored as integer sen; no payment is captured by this migration.
CREATE TABLE IF NOT EXISTS gomogie_marketplace_listings (
  id TEXT PRIMARY KEY,
  seller_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  title TEXT NOT NULL CHECK(length(title) BETWEEN 3 AND 100),
  description TEXT NOT NULL DEFAULT '' CHECK(length(description) <= 3000),
  category TEXT NOT NULL DEFAULT 'Other' CHECK(length(category) <= 40),
  listing_type TEXT NOT NULL CHECK(listing_type IN ('fixed','auction','live')),
  price_sen INTEGER NOT NULL CHECK(price_sen > 0),
  currency TEXT NOT NULL DEFAULT 'MYR' CHECK(currency = 'MYR'),
  condition TEXT NOT NULL DEFAULT 'used' CHECK(condition IN ('new','used','refurbished')),
  image_url TEXT NOT NULL DEFAULT '',
  location TEXT NOT NULL DEFAULT '' CHECK(length(location) <= 120),
  status TEXT NOT NULL DEFAULT 'active' CHECK(status IN ('active','sold','ended','removed')),
  ends_at TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_marketplace_listings_status_created
  ON gomogie_marketplace_listings(status, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_marketplace_listings_seller
  ON gomogie_marketplace_listings(seller_id, created_at DESC);
CREATE TABLE IF NOT EXISTS gomogie_marketplace_bids (
  id TEXT PRIMARY KEY,
  listing_id TEXT NOT NULL REFERENCES gomogie_marketplace_listings(id) ON DELETE CASCADE,
  bidder_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  amount_sen INTEGER NOT NULL CHECK(amount_sen > 0),
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_marketplace_bids_listing
  ON gomogie_marketplace_bids(listing_id, amount_sen DESC, created_at DESC);
CREATE TABLE IF NOT EXISTS gomogie_marketplace_favourites (
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  listing_id TEXT NOT NULL REFERENCES gomogie_marketplace_listings(id) ON DELETE CASCADE,
  created_at TEXT NOT NULL,
  PRIMARY KEY(user_id, listing_id)
);
CREATE TABLE IF NOT EXISTS gomogie_marketplace_orders (
  id TEXT PRIMARY KEY,
  listing_id TEXT NOT NULL REFERENCES gomogie_marketplace_listings(id),
  buyer_id TEXT NOT NULL REFERENCES users(id),
  seller_id TEXT NOT NULL REFERENCES users(id),
  quantity INTEGER NOT NULL DEFAULT 1 CHECK(quantity BETWEEN 1 AND 20),
  unit_price_sen INTEGER NOT NULL CHECK(unit_price_sen > 0),
  status TEXT NOT NULL DEFAULT 'requested' CHECK(status IN ('requested','accepted','declined','cancelled','completed')),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_marketplace_orders_buyer
  ON gomogie_marketplace_orders(buyer_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_marketplace_orders_seller
  ON gomogie_marketplace_orders(seller_id, created_at DESC);
