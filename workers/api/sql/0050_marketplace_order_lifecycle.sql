-- Extend marketplace orders with seller-confirmed offline payment and fulfilment tracking.
-- GomoGie does not collect or hold funds.
ALTER TABLE gomogie_marketplace_orders ADD COLUMN payment_status TEXT NOT NULL DEFAULT 'not_started'
  CHECK(payment_status IN ('not_started','confirmed'));
ALTER TABLE gomogie_marketplace_orders ADD COLUMN fulfillment_method TEXT
  CHECK(fulfillment_method IS NULL OR fulfillment_method IN ('delivery','collection'));
ALTER TABLE gomogie_marketplace_orders ADD COLUMN delivery_status TEXT NOT NULL DEFAULT 'not_started'
  CHECK(delivery_status IN ('not_started','dispatched','ready_for_collection'));
ALTER TABLE gomogie_marketplace_orders ADD COLUMN tracking_reference TEXT NOT NULL DEFAULT ''
  CHECK(length(tracking_reference) <= 80);
ALTER TABLE gomogie_marketplace_orders ADD COLUMN payment_confirmed_at TEXT;
ALTER TABLE gomogie_marketplace_orders ADD COLUMN dispatched_at TEXT;
ALTER TABLE gomogie_marketplace_orders ADD COLUMN received_at TEXT;
CREATE INDEX IF NOT EXISTS idx_marketplace_orders_lifecycle
  ON gomogie_marketplace_orders(status,payment_status,delivery_status,updated_at DESC);
