import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

test("Marketplace catalogue uses persistent authenticated API actions, not local demo mutations", async () => {
  const frontend = await readFile(new URL("../../../index.html", import.meta.url), "utf8");
  const start = frontend.indexOf("function marketplacePage(){");
  const end = frontend.indexOf("async function loadDiscoverCommunityHighlights()", start);
  assert.ok(start >= 0 && end > start, "Marketplace page source must exist");
  const page = frontend.slice(start, end);
  assert.ok(page.includes('apiRequest(endpoint'));
  assert.ok(page.includes('apiRequest("/v1/marketplace"'));
  assert.ok(page.includes('apiRequest("/v1/media"'));
  assert.ok(page.includes('"/orders"'));
  assert.ok(page.includes('"/bid"'));
  assert.ok(page.includes('/favourite'));
  assert.ok(page.includes('/v1/marketplace/orders'));
  assert.ok(page.includes('const syntheticTuples=[...GOMOGIE_ORIGINAL_MARKETPLACE_LISTINGS,...GOMOGIE_DEMO_MARKETPLACE_LISTINGS]'));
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
  const end = frontend.indexOf("async function loadDiscoverCommunityHighlights()", start);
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
  const end = frontend.indexOf("async function loadDiscoverCommunityHighlights()", start);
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
  const end = frontend.indexOf("async function loadDiscoverCommunityHighlights()", start);
  const page = frontend.slice(start, end);
  assert.ok(page.includes('const isOwnListing=String(item.sellerId||"")===String(currentUser?.id||"")'));
  assert.ok(page.includes("You cannot request to buy your own listing."));
  assert.ok(page.includes("Sending request…"));
  assert.ok(page.includes("Request sent to the seller. Payment has not started."));
  assert.ok(page.includes("marketplace-order-status"));
  assert.ok(page.includes('if(button?.hasAttribute("data-market-buy")){if(!currentUser){openDetails(item);return;}if(item.type==="fixed"&&String(item.sellerId||"")!==String(currentUser?.id||""))'));
});

test("Marketplace mobile detail image fills the dialog width without cropping the full photo", async () => {
  const frontend = await readFile(new URL("../../../index.html", import.meta.url), "utf8");
  assert.ok(frontend.includes(".marketplace-product-dialog>.marketplace-dialog-image img{display:block!important;width:100%!important;height:auto!important"));
  assert.ok(frontend.includes("object-fit:contain!important"));
  assert.ok(frontend.includes(".marketplace-product-dialog{display:flex!important;flex-direction:column!important"));
});

test("Marketplace My Orders renders order status rather than Buy Now listing actions", async () => {
  const frontend = await readFile(new URL("../../../index.html", import.meta.url), "utf8");
  const start = frontend.indexOf("function marketplacePage(){");
  const end = frontend.indexOf("async function loadDiscoverCommunityHighlights()", start);
  const page = frontend.slice(start, end);
  assert.ok(page.includes("const renderOrderCard=order=>"));
  assert.ok(page.includes('mode===\"orders\"?visible.map(renderOrderCard)'));
  assert.ok(page.includes("Purchase requests you sent and requests received"));
  assert.ok(page.includes('if(mode===\"orders\")return;'));
});
test("Marketplace My Listings uses the server-side owner filter", async () => {
  const frontend = await readFile(new URL("../../../index.html", import.meta.url), "utf8");
  assert.ok(frontend.includes('requestedMode==="mine"?"&mine=1":"'));
  assert.ok(frontend.includes("Listings published by your account"));
});

test("Marketplace order cards expose role-specific accept, decline, cancel and receipt actions", async () => {
  const frontend = await readFile(new URL("../../../index.html", import.meta.url), "utf8");
  const start = frontend.indexOf("function marketplacePage(){");
  const end = frontend.indexOf("async function loadDiscoverCommunityHighlights()", start);
  const page = frontend.slice(start, end);
  assert.ok(page.includes('data-order-action="accepted"'));
  assert.ok(page.includes('data-order-action="declined"'));
  assert.ok(page.includes('data-order-action="cancelled"'));
  assert.ok(page.includes('data-order-action="completed"'));
  assert.ok(page.includes('/v1/marketplace/orders/"+encodeURIComponent(order.id)'));
  assert.ok(page.includes("Contact the buyer in Messenger to arrange payment"));
  assert.ok(page.includes("Mark payment received"));
  assert.ok(page.includes("Mark as dispatched"));
  assert.ok(page.includes("Ready for collection"));
});

test("Marketplace order API enforces seller and buyer lifecycle transitions", async () => {
  const worker = await readFile(new URL("../src/index.js", import.meta.url), "utf8");
  assert.ok(worker.includes('const marketplaceOrderAction=path.match(/^\\/v1\\/marketplace\\/orders\\/([0-9a-f-]+)$/i)'));
  assert.ok(worker.includes('const now=new Date().toISOString(),isSeller=order.seller_id===auth.sub'));
  assert.ok(worker.includes('["accepted","declined"].includes(action)'));
  assert.ok(worker.includes('action==="cancelled"&&order.status==="requested"'));
  assert.ok(worker.includes('action==="completed"&&order.status==="accepted"&&["dispatched","ready_for_collection"].includes(order.delivery_status)'));
  assert.ok(worker.includes('action==="payment_received"'));
  assert.ok(worker.includes('["dispatched","ready_for_collection"].includes(action)'));
  assert.ok(worker.includes('payment_status=\'confirmed\''));
  assert.ok(worker.includes('notifyPushDevices(env,recipientId'));
  assert.ok(worker.includes('return json({order:{id:orderId,...updates,updatedAt:now}})'));
});


test("Marketplace My Orders uses compact two-column mobile cards with contained status and actions", async () => {
 const frontend = await readFile(new URL("../../../index.html", import.meta.url), "utf8");
 assert.ok(frontend.includes('cards.classList.toggle("is-orders",mode==="orders")'));
 assert.ok(frontend.includes("/* GomoGie Marketplace final mobile layout: must follow legacy full-width overrides */"));
 const finalLayout = frontend.slice(frontend.lastIndexOf("/* GomoGie Marketplace final mobile layout:"));
 assert.ok(finalLayout.includes("grid-template-columns:repeat(2,minmax(0,1fr))!important"));
 assert.ok(finalLayout.includes("aspect-ratio:1.25/1!important"));
 assert.ok(finalLayout.includes("overflow-wrap:anywhere!important"));
});

test("Marketplace tabs show the selected mode and keep its active control visible", async () => {
 const frontend = await readFile(new URL("../../../index.html", import.meta.url), "utf8");
 assert.ok(frontend.includes("const syncMarketplaceTabs=()=>"));
 assert.ok(frontend.includes('button.hasAttribute("data-market-orders")?mode==="orders"'));
 assert.ok(frontend.includes('button.hasAttribute("data-market-mine")?mode==="mine"'));
 assert.ok(frontend.includes('button.classList.toggle("active",selected)'));
 assert.ok(frontend.includes('activeTab.scrollIntoView({block:"nearest",inline:"nearest",behavior:"auto"})'));
});


test("Marketplace category, My Orders and My Listings expose an explicit persistent selected state", async () => {
 const frontend = await readFile(new URL("../../../index.html", import.meta.url), "utf8");
 assert.ok(frontend.includes('button.setAttribute("aria-pressed",selected?"true":"false")'));
 assert.ok(frontend.includes('tabs.querySelector(\'button[aria-pressed="true"]\')'));
 assert.ok(frontend.includes('.marketplace-page .marketplace-category-tabs button[aria-pressed="true"]'));
 assert.ok(frontend.includes('data-market-orders aria-pressed="false"'));
 assert.ok(frontend.includes('data-market-mine aria-pressed="false"'));
});

test("Real Marketplace detail dialog matches synthetic mobile panel dimensions and image frame", async () => {
 const frontend = await readFile(new URL("../../../index.html", import.meta.url), "utf8");
 assert.ok(frontend.includes(".discover-demo-product-panel.marketplace-product-dialog{"));
 assert.ok(frontend.includes("max-height:min(78dvh,540px)!important"));
 assert.ok(frontend.includes("height:clamp(190px,52vw,230px)!important"));
 assert.ok(frontend.includes("object-fit:contain!important"));
 assert.ok(frontend.includes(".marketplace-product-dialog>.marketplace-dialog-content{"));
 assert.ok(frontend.includes("overflow-y:auto!important;overscroll-behavior:contain!important"));
 assert.ok(frontend.includes('imageHost.style.backgroundImage="url("+JSON.stringify(photo.currentSrc||photo.src)+")"'));
});

test("Marketplace My Orders cards keep the same compact two-column proportions as All listings", async () => {
 const frontend = await readFile(new URL("../../../index.html", import.meta.url), "utf8");
 assert.ok(frontend.includes(".marketplace-page .marketplace-page-grid.is-orders{"));
 assert.ok(frontend.includes("grid-template-columns:repeat(2,minmax(0,1fr))!important"));
 assert.ok(frontend.includes("aspect-ratio:1.25/1!important"));
 assert.ok(frontend.includes("font-size:10px!important;line-height:1.35!important"));
});
test("Discover Marketplace Highlights load real active listings sorted newest-first", async () => {
 const frontend = await readFile(new URL("../../../index.html", import.meta.url), "utf8");
 assert.ok(frontend.includes("async function bindDiscoverMarketplaceHighlights()"));
 assert.ok(frontend.includes('apiRequest("/v1/marketplace?type=all&limit=12",{cacheTtlMs:0})'));
 assert.ok(frontend.includes(".sort((a,b)=>Date.parse(b.createdAt||0)-Date.parse(a.createdAt||0))"));
 assert.ok(!frontend.includes("row.insertAdjacentHTML(\"beforeend\",GOMOGIE_DEMO_MARKETPLACE_LISTINGS.map(renderDiscoverDemoMarketplaceCard).join(\"\"))"));
});
test("Discover Marketplace highlight actions use real order, bid and favourite API endpoints", async () => {
 const frontend = await readFile(new URL("../../../index.html", import.meta.url), "utf8");
 assert.ok(frontend.includes('"/v1/marketplace/"+encodeURIComponent(item.id)+"/orders"'));
 assert.ok(frontend.includes('"/v1/marketplace/"+encodeURIComponent(item.id)+"/bid"'));
 assert.ok(frontend.includes('"/v1/marketplace/"+encodeURIComponent(item.id)+"/favourite"'));
});
test("Marketplace synthetic and real detail dialogs share the same mobile dimensions", async () => {
 const frontend = await readFile(new URL("../../../index.html", import.meta.url), "utf8");
 assert.ok(frontend.includes(".discover-demo-product-panel,.discover-demo-product-panel.marketplace-product-dialog{"));
 assert.ok(frontend.includes("max-height:min(78dvh,540px)!important"));
 assert.ok(frontend.includes("height:clamp(190px,52vw,230px)!important"));
});

test("Final mobile CSS cascade overrides legacy one-column My Orders rule", async () => {
 const frontend = await readFile(new URL("../../../index.html", import.meta.url), "utf8");
 const finalBlock = frontend.slice(frontend.lastIndexOf("/* GomoGie Marketplace final mobile layout:"));
 assert.ok(finalBlock.includes("grid-template-columns:repeat(2,minmax(0,1fr))!important"));
 const legacyFullWidth=frontend.lastIndexOf(".marketplace-page .marketplace-page-grid.is-orders{grid-template-columns:minmax(0,1fr)!important");
 assert.ok(legacyFullWidth>=0,"legacy full-width My Orders override must be present");
 assert.ok(frontend.lastIndexOf("/* GomoGie Marketplace final mobile layout:")>legacyFullWidth,"final two-column rule must follow the legacy full-width override");
 assert.ok(finalBlock.includes("aspect-ratio:1.25/1!important"));
});

test("Marketplace retains all 23 original and synthetic demo items beside live listings", async () => {
 const frontend = await readFile(new URL("../../../index.html", import.meta.url), "utf8");
 const originalStart = frontend.indexOf("const GOMOGIE_ORIGINAL_MARKETPLACE_LISTINGS=[");
 const demoStart = frontend.indexOf("const GOMOGIE_DEMO_MARKETPLACE_LISTINGS=[");
 const rendererStart = frontend.indexOf("function renderDiscoverDemoMarketplaceCard");
 assert.ok(originalStart >= 0 && demoStart > originalStart && rendererStart > demoStart);
 const originals = frontend.slice(originalStart, demoStart);
 const demos = frontend.slice(demoStart, rendererStart);
 assert.equal((originals.match(/\["(?:fixed|auction|live)"/g) || []).length, 3);
 assert.equal((demos.match(/\["(?:fixed|auction|live)"/g) || []).length, 20);
 assert.ok(frontend.includes("const synthetic=[...GOMOGIE_ORIGINAL_MARKETPLACE_LISTINGS,...GOMOGIE_DEMO_MARKETPLACE_LISTINGS]"));
 assert.ok(frontend.includes("synthetic.map((demo,index)=>renderDiscoverDemoMarketplaceCard"));
 assert.ok(frontend.includes('requestedMode==="all"?syntheticTuples.map((tuple,index)=>'));
 assert.ok(frontend.includes("isSynthetic:true,demoTuple:tuple"));
});
test("Synthetic Marketplace items remain demo-only and never call real order or bid APIs", async () => {
 const frontend = await readFile(new URL("../../../index.html", import.meta.url), "utf8");
 const rendererStart = frontend.indexOf("function renderDiscoverDemoMarketplaceCard");
 const rendererEnd = frontend.indexOf("async function bindDiscoverMarketplaceHighlights", rendererStart);
 const renderer = frontend.slice(rendererStart, rendererEnd);
 assert.ok(renderer.includes("data-synthetic-market-card"));
 assert.ok(renderer.includes("data-demo-view"));
 assert.ok(!renderer.includes("data-market-buy"));
 assert.ok(frontend.includes("openDiscoverDemoProduct(syntheticCard)"));
 assert.ok(frontend.includes("if(card.hasAttribute(\"data-synthetic-market-card\"))"));
 assert.ok(frontend.includes("openDiscoverDemoProduct(card);return;"));
});
test("Live Marketplace listings are ordered before the preserved synthetic demo catalogue", async () => {
 const frontend = await readFile(new URL("../../../index.html", import.meta.url), "utf8");
 assert.ok(frontend.includes('apiRequest("/v1/marketplace?type=all&limit=12",{cacheTtlMs:0})'));
 assert.ok(frontend.includes(".sort((a,b)=>Date.parse(b.createdAt||0)-Date.parse(a.createdAt||0))"));
 assert.ok(frontend.includes("[...items.map(renderItem),...synthetic.map((demo,index)=>renderDiscoverDemoMarketplaceCard"));
 assert.ok(frontend.includes("listings=[...liveItems.sort((a,b)=>Date.parse(b.createdAt||0)-Date.parse(a.createdAt||0)),...syntheticItems]"));
});

test("Marketplace Highlights use a swipeable mobile carousel without changing All Listings grid", async () => {
 const frontend = await readFile(new URL("../../../index.html", import.meta.url), "utf8");
 const start = frontend.lastIndexOf("/* GomoGie Marketplace Highlights: swipeable mobile carousel");
 const block = frontend.slice(start);
 assert.ok(start >= 0, "final Highlights mobile carousel rules must exist");
 assert.ok(block.includes("#discoverMarketCards{"));
 assert.ok(block.includes("display:flex!important;flex-flow:row nowrap!important"));
 assert.ok(block.includes("overflow-x:auto!important"));
 assert.ok(block.includes("scroll-snap-type:x mandatory"));
 assert.ok(block.includes("flex:0 0 calc((100% - 24px)/3)!important"));
 assert.ok(block.includes("#discoverMarketCards>.discover-market-card"));
 assert.ok(block.includes("#discoverMarketCards .discover-market-card-copy"));
 assert.ok(block.includes("#discoverMarketCards .discover-market-buy"));
 assert.ok(!block.includes(".discover-market-card-row{"), "carousel overflow rules must not affect All Listings");
 assert.ok(frontend.includes("grid-template-columns:repeat(2,minmax(0,1fr))!important"));
});
test("Marketplace Highlights keep price, bid metadata and action button inside card layout", async () => {
 const frontend = await readFile(new URL("../../../index.html", import.meta.url), "utf8");
 const block = frontend.slice(frontend.lastIndexOf("/* GomoGie Marketplace Highlights: swipeable mobile carousel"));
 assert.ok(block.includes("#discoverMarketCards .discover-market-price{grid-column:1!important;grid-row:3!important"));
 assert.ok(block.includes("#discoverMarketCards .discover-market-card-meta{"));
 assert.ok(block.includes("#discoverMarketCards .discover-market-buy{grid-column:1!important;grid-row:5!important"));
});
test("Marketplace listing images degrade to an intentional placeholder when an image URL fails", async () => {
 const frontend = await readFile(new URL("../../../index.html", import.meta.url), "utf8");
 assert.ok(frontend.includes("className:&quot;discover-market-image-placeholder&quot;,textContent:&quot;Image unavailable&quot;"));
});

// CI trigger: validate the compact Discover Marketplace Highlights layout.


test("Marketplace order lifecycle migration adds payment and fulfilment tracking without collecting funds", async () => {
 const migration = await readFile(new URL("../sql/0050_marketplace_order_lifecycle.sql", import.meta.url), "utf8");
 assert.match(migration, /payment_status TEXT NOT NULL DEFAULT 'not_started'/);
 assert.match(migration, /fulfillment_method/);
 assert.match(migration, /delivery_status TEXT NOT NULL DEFAULT 'not_started'/);
 assert.match(migration, /tracking_reference/);
 assert.match(migration, /payment_confirmed_at/);
 assert.match(migration, /received_at/);
 assert.match(migration, /does not collect or hold funds/i);
});
test("Marketplace order cards expose payment, delivery and collection stages for both parties", async () => {
 const frontend = await readFile(new URL("../../../index.html", import.meta.url), "utf8");
 const page = frontend.slice(frontend.indexOf("function marketplacePage(){"), frontend.indexOf("\\nasync function loadDiscoverCommunityHighlights()"));
 assert.ok(page.includes('data-order-action="payment_received"'));
 assert.ok(page.includes('data-order-action="dispatched"'));
 assert.ok(page.includes('data-order-action="ready_for_collection"'));
 assert.ok(page.includes('data-order-action="completed"'));
 assert.ok(page.includes("paymentStatus:o.payment_status||\"not_started\""));
 assert.ok(page.includes("deliveryStatus:o.delivery_status||\"not_started\""));
 assert.ok(page.includes("trackingReference:o.tracking_reference||\"\""));
 assert.ok(page.includes("Mark payment received"));
 assert.ok(page.includes("Confirm received"));
 assert.ok(page.includes("data-order-messenger"));
 assert.ok(page.includes('button?.hasAttribute("data-order-messenger")'));
 assert.ok(frontend.includes("window.gomogiePendingMarketplaceOrderId=destination.orderId"));
 assert.ok(frontend.includes('orderId:String(notification.orderId||entityId||"")'));
 assert.ok(frontend.includes('orderId:url.searchParams.get("order")||""'));
});


test("A newly placed Marketplace order creates a seller inbox notification and sends Web Push", async () => {
 const worker = await readFile(new URL("../src/index.js", import.meta.url), "utf8");
 const start = worker.indexOf('if(action==="orders"&&method==="POST")');
 const end = worker.indexOf('if(action==="orders"&&method==="GET")', start);
 const route = worker.slice(start, end);
 assert.ok(route.includes('INSERT INTO notifications (id,recipient_id,actor_id,type,entity_id,is_read,created_at)'));
 assert.ok(route.includes('listing.seller_id,auth.sub,"marketplace_order_request",orderId,now'));
 assert.ok(route.includes('notifyPushDevices(env,listing.seller_id'));
 assert.ok(route.includes('type:"marketplace_order_request"'));
 assert.ok(route.includes('preview:"new_order"'));
 assert.ok(route.indexOf('if(!Number(result.meta?.changes||0))') < route.indexOf('INSERT INTO notifications'));
 assert.ok(route.includes('order_already_requested'));
});
test("Seller receives a distinct new-order notification with a direct My Orders destination", async () => {
 const frontend = await readFile(new URL("../../../index.html", import.meta.url), "utf8");
 const worker = await readFile(new URL("../src/index.js", import.meta.url), "utf8");
 assert.ok(worker.includes('marketplace_order_request:{title:"New Marketplace order",body:name+" sent you an order request.'));
 assert.ok(frontend.includes('if(type==="marketplace_order_request")return {verb:"sent you a Marketplace order request — review it in My Orders"'));
 assert.ok(frontend.includes('if(type.startsWith("marketplace_order"))return {kind:"marketplace-order"'));
 assert.ok(frontend.includes("window.gomogiePendingMarketplaceOrderId=destination.orderId"));
});


test("Marketplace bids notify the seller and the previous highest bidder only after a bid is accepted", async () => {
 const worker = await readFile(new URL("../src/index.js", import.meta.url), "utf8");
 const bidStart = worker.indexOf('if(action==="bid"&&method==="POST")');
 const bidEnd = worker.indexOf('if(action==="favourite"', bidStart);
 assert.ok(bidStart >= 0 && bidEnd > bidStart);
 const bidRoute = worker.slice(bidStart, bidEnd);
 assert.ok(bidRoute.includes("previousHighest"));
 assert.ok(bidRoute.includes("marketplace_bid_received"));
 assert.ok(bidRoute.includes("marketplace_live_bid_received"));
 assert.ok(bidRoute.includes("marketplace_outbid"));
 assert.ok(bidRoute.includes("marketplace_live_outbid"));
 assert.ok(bidRoute.indexOf("if(!Number(result.meta?.changes||0))") < bidRoute.indexOf("INSERT INTO notifications"));
 assert.ok(bidRoute.includes("notifyPushDevices(env,listing.seller_id"));
 assert.ok(bidRoute.includes("notifyPushDevices(env,previousHighest.bidder_id"));
});

test("Expired Marketplace auctions close once and notify the winner and seller", async () => {
 const worker = await readFile(new URL("../src/index.js", import.meta.url), "utf8");
 const migration = await readFile(new URL("../sql/0051_marketplace_auction_results.sql", import.meta.url), "utf8");
 assert.match(migration, /auction_result_notified_at/);
 assert.match(worker, /async function processMarketplaceAuctionClosures\(env\)/);
 assert.match(worker, /status='ended'.*auction_result_notified_at IS NULL/);
 assert.match(worker, /marketplace_auction_ended/);
 assert.match(worker, /marketplace_auction_won/);
 assert.match(worker, /marketplace_live_auction_ended/);
 assert.match(worker, /marketplace_live_auction_won/);
 assert.match(worker, /processMarketplaceAuctionClosures\(env\)/);
});

test("Marketplace notification types have dedicated copy and deep links to the listing", async () => {
 const frontend = await readFile(new URL("../../../index.html", import.meta.url), "utf8");
 const worker = await readFile(new URL("../src/index.js", import.meta.url), "utf8");
 for (const type of ["marketplace_bid_received","marketplace_outbid","marketplace_live_bid_received","marketplace_live_outbid","marketplace_auction_won","marketplace_auction_ended","marketplace_live_auction_won","marketplace_live_auction_ended"]) {
  assert.ok(frontend.includes(type), "frontend must handle "+type);
  assert.ok(worker.includes(type), "worker must emit "+type);
 }
 assert.match(worker, /params\.set\("listing",notification\.entityId/);
});

test("Marketplace Messenger opens the intended seller or buyer conversation with an item-specific editable draft", async () => {
 const frontend = await readFile(new URL("../../../index.html", import.meta.url), "utf8");
 assert.match(frontend, /async function openMarketplaceMessenger\(username/);
 assert.match(frontend, /apiRequest\("\/v1\/conversations",\{method:"POST",body:\{username:peer\}\}\)/);
 assert.match(frontend, /connect\("messages",conversationId,peer\)/);
 assert.match(frontend, /gomogiePendingMarketplaceMessageDraft/);
 assert.match(frontend, /input\.value=marketplaceDraft\.text/);
 assert.match(frontend, /data-order-messenger data-peer=/);
 assert.match(frontend, /data-dialog-message/);
 assert.match(frontend, /data-dialog-message-bidder/);
 assert.match(frontend, /Message seller/);
 assert.match(frontend, /Message buyer/);
 assert.doesNotMatch(frontend, /data-order-messenger\)\{active="connect";nav\(\);connect\("messages","",""\)/);
});

test("Marketplace auction detail refreshes live bid totals and supports seller-to-highest-bidder messaging", async () => {
 const frontend = await readFile(new URL("../../../index.html", import.meta.url), "utf8");
 const worker = await readFile(new URL("../src/index.js", import.meta.url), "utf8");
 assert.match(frontend, /setInterval\(refreshAuction,item\.type==="live"\?3000:8000\)/);
 assert.match(frontend, /data-auction-current-bid/);
 assert.match(frontend, /data-auction-bid-count/);
 assert.match(frontend, /data-dialog-message-bidder/);
 assert.match(worker, /currentBidSen:Number\(summary\?\.highest_bid\|\|listing\.price_sen\)/);
 assert.match(worker, /bidCount:Number\(summary\?\.bid_count\|\|0\)/);
});


test("Marketplace auction expiry is checked every minute without accelerating news ingestion", async () => {
 const worker = await readFile(new URL("../src/index.js", import.meta.url), "utf8");
 const config = await readFile(new URL("../wrangler.toml", import.meta.url), "utf8");
 assert.match(config, /crons = \["\* \* \* \* \*", "\*\/15 \* \* \* \*", "0 \* \* \* \*"\]/);
 assert.match(worker, /processMarketplaceAuctionClosures\(env\)/);
 assert.match(worker, /if\(controller\.cron==="\* \* \* \* \*"\)\{try\{const autoPosts=await runAdminAutoPost\(env\)[\s\S]*?return\}try\{const sync=await syncNewsFeeds\(env\)/);
});


test("Marketplace notification deep links restore every standard and Live Auction result after a page reload", async () => {
 const frontend = await readFile(new URL("../../../index.html", import.meta.url), "utf8");
 const start = frontend.indexOf("function handleNotificationDeepLink()");
 const end = frontend.indexOf("\nwindow.addEventListener(\"focus\",()=>{refreshNotificationBadge()", start);
 assert.ok(start >= 0 && end > start, "notification deep-link handler must exist");
 const handler = frontend.slice(start, end);
 const resolverStart = frontend.indexOf("function resolveNotificationDestination(");
 const resolverEnd = frontend.indexOf("function openNotificationDestination(", resolverStart);
 const resolver = frontend.slice(resolverStart, resolverEnd);
 for (const type of ["marketplace_bid_received","marketplace_outbid","marketplace_auction_won","marketplace_auction_ended","marketplace_live_bid_received","marketplace_live_outbid","marketplace_live_auction_won","marketplace_live_auction_ended"]) {
  assert.ok(resolver.includes('"'+type+'"'), "shared resolver must map " + type);
 }
 assert.ok(handler.includes("openNotificationDestination(resolveNotificationDestination(notification))"));
});

test("Auction checkout migration adds deadlines, reminder markers and second-chance offers", async () => {
 const migration = await readFile(new URL("../sql/0052_marketplace_auction_checkout.sql", import.meta.url), "utf8");
 for (const column of ["order_source","payment_deadline_at","payment_reminder_12h_at","payment_reminder_final_at","payment_expired_at","cancellation_reason"]) assert.ok(migration.includes(column));
 assert.ok(migration.includes("gomogie_marketplace_auction_offers"));
 assert.ok(migration.includes("auction_second_chance"));
 assert.ok(migration.includes("UNIQUE(listing_id,buyer_id)"));
});

test("My Orders renders auction payment deadlines and actionable second-chance offers", async () => {
 const frontend = await readFile(new URL("../../../index.html", import.meta.url), "utf8");
 assert.ok(frontend.includes("Payment deadline: "));
 assert.ok(frontend.includes("SECOND CHANCE"));
 assert.ok(frontend.includes('data-offer-action="accept"'));
 assert.ok(frontend.includes('data-offer-action="decline"'));
 assert.ok(frontend.includes('/v1/marketplace/auction-offers/'));
 assert.ok(frontend.includes('data.auctionOffers||[]'));
 assert.ok(frontend.includes("marketplace_order_auction_payment_final_reminder"));
});

test("Marketplace tab loads discard stale responses after switching between My Orders, My Listings and catalogue", async () => {
 const frontend = await readFile(new URL("../../../index.html", import.meta.url), "utf8");
 const start = frontend.indexOf("function marketplacePage(){");
 const end = frontend.indexOf("async function loadDiscoverCommunityHighlights()", start);
 assert.ok(start >= 0 && end > start, "Marketplace page source must exist");
 const page = frontend.slice(start, end);
 assert.ok(page.includes("marketplaceLoadSequence=0"));
 assert.ok(page.includes("const sequence=++marketplaceLoadSequence,requestedMode=mode;"));
 assert.ok(page.includes("if(sequence!==marketplaceLoadSequence||requestedMode!==mode)return;"));
 assert.ok(page.includes('requestedMode==="mine"?"&mine=1":"'));
 assert.ok(page.includes('if(pendingListingId&&requestedMode==="all")'));
 assert.ok(page.includes('if(sequence!==marketplaceLoadSequence||requestedMode!==mode)return;'));
});

test("Marketplace listing detail exposes only native Post to GomoGie and Copy link actions", async () => {
 const frontend=await readFile(new URL("../../../index.html",import.meta.url),"utf8");
 const start=frontend.indexOf("function marketplacePage(){"),end=frontend.indexOf("async function loadDiscoverCommunityHighlights()",start);
 const page=frontend.slice(start,end);
 const helper=frontend.slice(frontend.indexOf("async function shareMarketplaceListing("),frontend.indexOf("function marketplacePage(){",frontend.indexOf("async function shareMarketplaceListing(")));
 assert.ok(page.includes("data-dialog-share"));
 assert.ok(frontend.includes("shareMarketplaceListing(item)"));
 assert.ok(frontend.includes('SHARE_BASE+"/share/marketplace/"+encodeURIComponent(item.id)'));
 assert.ok(helper.includes("Post to GomoGie"));
 assert.ok(helper.includes("data-copy-marketplace-link"));
 assert.ok(!helper.includes("WhatsApp"));
 assert.ok(!helper.includes("Facebook"));
 assert.ok(!helper.includes("navigator.share"));
});

test("Marketplace sharing can prefill the GomoGie post composer with the exact listing URL and preview trigger", async () => {
 const frontend=await readFile(new URL("../../../index.html",import.meta.url),"utf8");
 const helper=frontend.slice(frontend.indexOf("async function shareMarketplaceListing("),frontend.indexOf("function marketplacePage(){",frontend.indexOf("async function shareMarketplaceListing(")));
 assert.ok(helper.includes("data-share-to-gomogie-post"));
 assert.ok(helper.includes('active="home";render()'));
 assert.ok(helper.includes('composerText.value=message+"\\n"+shareUrl'));
 assert.ok(helper.includes('composerText.dispatchEvent(new Event("input",{bubbles:true}))'));
 assert.ok(helper.includes('composerText.focus()'));
});


test("Marketplace product cards expose a direct Share action without replacing the favourite control", async () => {
 const frontend=await readFile(new URL("../../../index.html",import.meta.url),"utf8");
 const start=frontend.indexOf("function marketplacePage(){");
 const end=frontend.indexOf("async function loadDiscoverCommunityHighlights()",start);
 const page=frontend.slice(start,end);
 assert.ok(page.includes('class="discover-market-share"'));
 assert.ok(page.includes('aria-label="Share item"'));
 assert.ok(page.includes("data-market-share-card"));
 assert.ok(page.includes('button?.hasAttribute("data-market-share-card")'));
 assert.ok(page.includes("void shareMarketplaceListing(item)"));
 assert.ok(page.includes("data-market-favourite"));
});

test("Universal incoming-link resolver routes Marketplace listings after session restoration", async () => {
 const frontend=await readFile(new URL("../../../index.html",import.meta.url),"utf8");
 const resolver=frontend.slice(frontend.indexOf("async function openIncomingGomoGieLink()"),frontend.indexOf("async function loadGomoGieData()"));
 assert.ok(resolver.includes('url.searchParams.get("listing")'));
 assert.ok(resolver.includes('url.searchParams.get("marketplace")'));
 assert.ok(resolver.includes('window.gomogiePendingMarketplaceListingId=listing'));
 assert.ok(resolver.includes('active="marketplace";render()'));
 assert.ok(frontend.includes('if(pendingListingId)window.gomogiePendingMarketplaceListingId=pendingListingId'));
 assert.ok(frontend.includes("clearSharedListingUrl(target.id)"));
 assert.ok(frontend.includes("clearSharedListingUrl(endedItem.id)"));
 assert.ok(frontend.includes('url.searchParams.delete("listing");url.searchParams.delete("marketplace")'));
 assert.ok(frontend.includes("await openIncomingGomoGieLink()"));
});
