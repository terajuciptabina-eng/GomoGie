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

test("Marketplace notifications open the specific order and auction listing", () => {
  assert.ok(frontend.includes('type==="marketplace_order"||type==="marketplace_order_request"'));
  assert.ok(frontend.includes('window.gomogiePendingMarketplaceOrderId=marketplaceOrder'));
  assert.ok(frontend.includes('marketplace_live_auction_won","marketplace_live_auction_ended'));
  assert.ok(frontend.includes("function openMarketplaceMessenger(username"));
  assert.ok(frontend.includes("connect(\"messages\",conversationId,peer)"));
});

test("Marketplace auction closure runs every minute without increasing news ingestion frequency", () => {
  assert.match(config, /crons = \["\* \* \* \* \*", "\*\/15 \* \* \* \*", "0 \* \* \* \*"\]/);
  assert.match(worker, /if\(controller\.cron==="\* \* \* \* \*"\)return;try\{const sync=await syncNewsFeeds\(env\)/);
  assert.match(worker, /async function processMarketplaceAuctionClosures\(env\)/);
});
