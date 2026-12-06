import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const worker = await readFile(new URL("../src/index.js", import.meta.url), "utf8");
const frontend = await readFile(new URL("../../../index.html", import.meta.url), "utf8");
const config = await readFile(new URL("../wrangler.toml", import.meta.url), "utf8");

test("Marketplace Request to Buy creates a pending order and notifies the correct seller", () => {
  const start = worker.indexOf('if(action==="orders"&&method==="POST"){');
  const end = worker.indexOf('if(action==="orders"&&method==="GET"){', start);
  assert.ok(start >= 0 && end > start, "Buy Now order creation route must exist");
  const route = worker.slice(start, end);
  assert.match(route, /listing\.seller_id===auth\.sub/);
  assert.match(route, /listing\.status!==\"active\"\|\|listing\.listing_type!==\"fixed\"/);
  assert.match(route, /status IN \('requested','accepted'\)/);
  assert.match(route, /marketplace_order_request/);
  assert.match(route, /bind\(uuid\(\),listing\.seller_id,auth\.sub,\"marketplace_order_request\",orderId,now\)/);
  assert.match(route, /notifyPushDevices\(env,listing\.seller_id/);
  assert.match(route, /paymentStatus:\"not_started\"/);
});

test("Marketplace order lifecycle enforces buyer and seller permissions through completion", () => {
  const start = worker.indexOf("const marketplaceOrderAction=path.match(");
  const end = worker.indexOf('if (path === "/v1/marketplace" && method === "GET")', start);
  assert.ok(start >= 0, "order lifecycle route must exist");
  const route = worker.slice(start, start + 5200);
  for (const marker of [
    '["accepted","declined"].includes(action)',
    'action==="cancelled"&&order.status==="requested"',
    'action==="payment_received"',
    '["dispatched","ready_for_collection"].includes(action)',
    'action==="completed"&&order.status==="accepted"',
    'UPDATE gomogie_marketplace_listings SET status=\'sold\'',
    'INSERT INTO notifications',
    'notifyPushDevices(env,recipientId'
  ]) assert.ok(route.includes(marker), "missing lifecycle rule: " + marker);
  assert.match(route, /order\.seller_id!==auth\.sub&&order\.buyer_id!==auth\.sub/);
  assert.match(route, /invalid_order_action/);
});

test("Marketplace notifications use the shared resolver for exact order and auction destinations", () => {
  assert.ok(frontend.includes("function resolveNotificationDestination(notification={})"));
  assert.ok(frontend.includes('if(type.startsWith("marketplace_order"))return {kind:"marketplace-order",orderId:String(notification.orderId||entityId||"")}'));
  assert.ok(frontend.includes("window.gomogiePendingMarketplaceOrderId=destination.orderId"));
  assert.ok(frontend.includes('"marketplace_live_auction_won","marketplace_live_auction_ended"'));
  assert.ok(frontend.includes("function openMarketplaceMessenger(username"));
  assert.ok(frontend.includes("connect(\"messages\",conversationId,peer)"));
});

test("Marketplace auction closure runs every minute without increasing news ingestion frequency", () => {
  assert.match(config, /crons = \["\* \* \* \* \*", "\*\/15 \* \* \* \*", "0 \* \* \* \*"\]/);
  assert.match(worker, /if\(controller\.cron==="\* \* \* \* \*"\)\{try\{const autoPosts=await runAdminAutoPost\(env\)[\s\S]*?return\}try\{const sync=await syncNewsFeeds\(env\)/);
  assert.match(worker, /async function processMarketplaceAuctionClosures\(env\)/);
});

test("Expired auctions automatically create a 24-hour winner checkout order and notify both parties", () => {
  const start = worker.indexOf("async function processMarketplaceAuctionClosures(env){");
  const end = worker.indexOf("\nasync function processMarketplaceAuctionPaymentReminders", start);
  assert.ok(start >= 0 && end > start);
  const closure = worker.slice(start, end);
  assert.match(closure, /INSERT INTO gomogie_marketplace_orders/);
  assert.match(closure, /'auction_winner'/);
  assert.match(closure, /payment_deadline_at/);
  assert.match(closure, /24\*60\*60\*1000/);
  assert.match(closure, /marketplace_order_auction_won/);
  assert.match(closure, /marketplace_order_auction_sold/);
  assert.match(worker, /processMarketplaceAuctionPaymentReminders\(env\)/);
});

test("Auction winner payment reminders expire unpaid orders and offer the winning price to the next bidder", () => {
  const start = worker.indexOf("async function processMarketplaceAuctionPaymentReminders(env){");
  const end = worker.indexOf("\nexport default {", start);
  assert.ok(start >= 0 && end > start);
  const reminders = worker.slice(start, end);
  assert.match(reminders, /payment_reminder_12h_at/);
  assert.match(reminders, /payment_reminder_final_at/);
  assert.match(reminders, /payment_deadline_at<=\?/);
  assert.match(reminders, /cancellation_reason='payment_expired'/);
  assert.match(reminders, /gomogie_marketplace_auction_offers/);
  assert.match(reminders, /second_bidder_id/);
  assert.match(reminders, /'auction_second_chance'/);
});

test("Second-chance auction offers are buyer-owned, time-limited and create a standard order on acceptance", () => {
  const start = worker.indexOf("const marketplaceAuctionOffer=path.match");
  const end = worker.indexOf("const marketplaceOrderAction=path.match", start);
  assert.ok(start >= 0 && end > start);
  const route = worker.slice(start, end);
  assert.match(route, /offer\.buyer_id!==auth\.sub/);
  assert.match(route, /offer\.expires_at<=now/);
  assert.match(route, /action!=="accept"/);
  assert.match(route, /order_source,payment_deadline_at/);
  assert.match(route, /auction_second_chance/);
});
