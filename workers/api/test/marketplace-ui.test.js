import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

test("Marketplace catalogue uses persistent authenticated API actions, not local demo mutations", async () => {
  const frontend = await readFile(new URL("../../../index.html", import.meta.url), "utf8");
  const start = frontend.indexOf("function marketplacePage(){");
  const end = frontend.indexOf("\nasync function loadDiscoverCommunityHighlights()", start);
  assert.ok(start >= 0 && end > start, "Marketplace page source must exist");
  const page = frontend.slice(start, end);
  assert.ok(page.includes('apiRequest(endpoint'));
  assert.ok(page.includes('apiRequest("/v1/marketplace"'));
  assert.ok(page.includes('apiRequest("/v1/media"'));
  assert.ok(page.includes('"/orders"'));
  assert.ok(page.includes('"/bid"'));
  assert.ok(page.includes('/favourite'));
  assert.ok(page.includes('/v1/marketplace/orders'));
  assert.ok(!page.includes('GOMOGIE_DEMO_MARKETPLACE_LISTINGS'));
  assert.ok(!page.includes('Demo bid updated locally'));
  assert.ok(!page.includes('Temporary listing preview added'));
});

test("API helper serializes plain object request bodies while preserving FormData uploads", async () => {
  const frontend = await readFile(new URL("../../../index.html", import.meta.url), "utf8");
  const helperStart = frontend.indexOf("async function apiRequestUncached(");
  const helperEnd = frontend.indexOf("\nasync function uploadImage(", helperStart);
  assert.ok(helperStart >= 0 && helperEnd > helperStart, "shared API request helper must exist");
  const helper = frontend.slice(helperStart, helperEnd);
  assert.match(helper, /Object\.prototype\.toString\.call\(body\)===\"\[object Object\]\"\?JSON\.stringify\(body\):body/);
  assert.match(helper, /body:normalizedBody/);
  assert.match(helper, /options\.body&&!\(options\.body instanceof FormData\)/);
});

test("Marketplace Buy Now payload uses the Worker contract", async () => {
  const frontend = await readFile(new URL("../../../index.html", import.meta.url), "utf8");
  const worker = await readFile(new URL("../src/index.js", import.meta.url), "utf8");
  const start = frontend.indexOf("function marketplacePage(){");
  const end = frontend.indexOf("\nasync function loadDiscoverCommunityHighlights()", start);
  const page = frontend.slice(start, end);
  assert.match(page, /type=String\(data\.get\("type"\)\|\|"fixed"\)/);
  assert.match(page, /priceSen=Math\.round\(Number\(data\.get\("price"\)\)\*100\)/);
  assert.match(page, /title:String\(data\.get\("title"\)\|\|""\)\.trim\(\)/);
  assert.match(worker, /const price=Number\(input\?\.priceSen\)/);
  assert.match(worker, /!\["fixed","auction","live"\]\.includes\(type\)/);
  assert.match(worker, /!Number\.isSafeInteger\(price\)/);
});

test("Marketplace product detail dialog renders the listing image and a full-width action", async () => {
  const frontend = await readFile(new URL("../../../index.html", import.meta.url), "utf8");
  const start = frontend.indexOf("function marketplacePage(){");
  const end = frontend.indexOf("\nasync function loadDiscoverCommunityHighlights()", start);
  const page = frontend.slice(start, end);
  assert.ok(page.includes("marketplace-dialog-image"));
  assert.ok(page.includes('item.imageUrl||""'));
  assert.ok(page.includes("data-dialog-buy>Request to buy"));
  assert.ok(frontend.includes(".marketplace-dialog-actions>.discover-market-buy{width:100%;min-height:48px"));
  assert.ok(frontend.includes(".marketplace-dialog-image img{display:block;width:100%;height:100%;min-height:360px;object-fit:cover"));
});

test("Marketplace upload uses the existing validated image pipeline and server-side limits", async () => {
  const frontend = await readFile(new URL("../../../index.html", import.meta.url), "utf8");
  const worker = await readFile(new URL("../src/index.js", import.meta.url), "utf8");
  const page = frontend.slice(frontend.indexOf("function marketplacePage(){"), frontend.indexOf("\nasync function loadDiscoverCommunityHighlights()"));
  assert.match(page, /accept="image\/jpeg,image\/png,image\/webp,image\/gif"/);
  assert.match(page, /upload\.append\("purpose","post"\)/);
  assert.match(worker, /IMAGE_LIMIT = 8 \* 1024 \* 1024/);
  assert.match(worker, /detectImageType\(bytes\)/);
  assert.match(worker, /gomogie_marketplace_listings/);
});

test("Marketplace order requests explain own listings and expose async feedback", async () => {
  const frontend = await readFile(new URL("../../../index.html", import.meta.url), "utf8");
  const start = frontend.indexOf("function marketplacePage(){");
  const end = frontend.indexOf("\nasync function loadDiscoverCommunityHighlights()", start);
  const page = frontend.slice(start, end);
  assert.ok(page.includes('const isOwnListing=String(item.sellerId||"")===String(currentUser?.id||"")'));
  assert.ok(page.includes("You cannot request to buy your own listing."));
  assert.ok(page.includes("Sending request…"));
  assert.ok(page.includes("Request sent to the seller. Payment has not started."));
  assert.ok(page.includes("marketplace-order-status"));
  assert.ok(page.includes('if(button?.hasAttribute("data-market-buy")){if(item.type==="fixed"&&String(item.sellerId||"")!==String(currentUser?.id||""))'));
});

test("Marketplace mobile detail image fills the dialog width without cropping the full photo", async () => {
  const frontend = await readFile(new URL("../../../index.html", import.meta.url), "utf8");
  assert.ok(frontend.includes(".marketplace-product-dialog>.marketplace-dialog-image img{display:block!important;width:100%!important;height:auto!important"));
  assert.ok(frontend.includes("object-fit:contain!important"));
  assert.ok(frontend.includes(".marketplace-product-dialog{display:flex!important;flex-direction:column!important"));
});

test("Marketplace My Orders renders order records and distinguishes buyer from seller", async () => {
  const frontend = await readFile(new URL("../../../index.html", import.meta.url), "utf8");
  const page = frontend.slice(frontend.indexOf("function marketplacePage(){"), frontend.indexOf("\\nasync function loadDiscoverCommunityHighlights()"));
  assert.ok(page.includes("const renderOrderCard=order=>"));
  assert.ok(page.includes('order.buyer_id||"")===String(currentUser?.id||"")'));
  assert.ok(page.includes("Your purchase requests and requests received for your listings"));
  assert.ok(page.includes('requestedMode==="orders"?"/v1/marketplace/orders"'));
});

test("Marketplace My Listings requests seller-owned listings including inactive statuses", async () => {
  const frontend = await readFile(new URL("../../../index.html", import.meta.url), "utf8");
  const worker = await readFile(new URL("../src/index.js", import.meta.url), "utf8");
  const page = frontend.slice(frontend.indexOf("function marketplacePage(){"), frontend.indexOf("\\nasync function loadDiscoverCommunityHighlights()"));
  assert.ok(page.includes('requestedMode==="mine"?"/v1/marketplace?scope=mine&type=all&limit=100"'));
  assert.ok(worker.includes('url.searchParams.get("scope") === "mine"'));
  assert.ok(worker.includes("(?='mine' AND l.seller_id=?)"));
  assert.ok(page.includes("All your listings, including inactive and sold items"));
});

test("Marketplace tabs switch data mode and prevent stale responses overwriting the selected tab", async () => {
  const frontend = await readFile(new URL("../../../index.html", import.meta.url), "utf8");
  const page = frontend.slice(frontend.indexOf("function marketplacePage(){"), frontend.indexOf("\\nasync function loadDiscoverCommunityHighlights()"));
  assert.ok(page.includes("const syncTabs=()=>"));
  assert.ok(page.includes("loadSequence=0"));
  assert.ok(page.includes("sequence!==loadSequence||requestedMode!==mode"));
  assert.ok(page.includes('mode="orders";activeType="all"'));
  assert.ok(page.includes('mode="mine";activeType="all"'));
});
