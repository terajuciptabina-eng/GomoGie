-- Automatic auction winner checkout, payment reminders and one second-chance offer.
-- Payments remain manual/off-platform; GomoGie never collects or holds funds.
ALTER TABLE gomogie_marketplace_orders ADD COLUMN order_source TEXT NOT NULL DEFAULT 'buy_now'
  CHECK(order_source IN ('buy_now','auction_winner','auction_second_chance'));
ALTER TABLE gomogie_marketplace_orders ADD COLUMN payment_deadline_at TEXT;
ALTER TABLE gomogie_marketplace_orders ADD COLUMN payment_reminder_12h_at TEXT;
ALTER TABLE gomogie_marketplace_orders ADD COLUMN payment_reminder_final_at TEXT;
ALTER TABLE gomogie_marketplace_orders ADD COLUMN payment_expired_at TEXT;
ALTER TABLE gomogie_marketplace_orders ADD COLUMN cancellation_reason TEXT NOT NULL DEFAULT '';
CREATE INDEX IF NOT EXISTS idx_marketplace_auction_payment_deadline
  ON gomogie_marketplace_orders(order_source,status,payment_status,payment_deadline_at);
CREATE UNIQUE INDEX IF NOT EXISTS idx_marketplace_one_auction_winner_order
  ON gomogie_marketplace_orders(listing_id) WHERE order_source='auction_winner';
CREATE UNIQUE INDEX IF NOT EXISTS idx_marketplace_one_auction_second_chance_order
  ON gomogie_marketplace_orders(listing_id) WHERE order_source='auction_second_chance';

CREATE TABLE IF NOT EXISTS gomogie_marketplace_auction_offers (
  id TEXT PRIMARY KEY,
  listing_id TEXT NOT NULL REFERENCES gomogie_marketplace_listings(id) ON DELETE CASCADE,
  buyer_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  seller_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  offer_price_sen INTEGER NOT NULL CHECK(offer_price_sen > 0),
  status TEXT NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','accepted','declined','expired')),
  expires_at TEXT NOT NULL,
  order_id TEXT REFERENCES gomogie_marketplace_orders(id),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE(listing_id,buyer_id)
);
CREATE INDEX IF NOT EXISTS idx_marketplace_auction_offers_buyer
  ON gomogie_marketplace_auction_offers(buyer_id,status,expires_at);
