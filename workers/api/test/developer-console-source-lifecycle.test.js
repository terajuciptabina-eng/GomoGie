import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const read = path => readFile(new URL(path, import.meta.url), "utf8");

test("Pulse and Watch source registries remain strictly separated", async () => {
  const [worker, html] = await Promise.all([
    read("../src/index.js"),
    read("../../../index.html")
  ]);

  assert.ok(worker.includes('registryFeed?.contentType==="article"?"pulse":registryFeed?"watch":"unknown"'));
  assert.ok(worker.includes("sourceType,contentType:registryFeed?.contentType"));
  assert.ok(html.includes('id="developer-section-pulse"'));
  assert.ok(html.includes('id="developer-section-watch"'));
  assert.ok(html.includes('id="developerPulseSourcesList"'));
  assert.ok(html.includes('id="developerWatchSourcesList"'));
  assert.ok(html.includes('rows.filter(item=>item.sourceType==="pulse")'));
  assert.ok(html.includes('rows.filter(item=>item.sourceType==="watch")'));
  assert.ok(html.includes('const isArchived=item=>Boolean(item.retiredAt||item.lastEvent?.eventType==="replaced"||item.lastEvent?.eventType==="retired")'));
  assert.ok(html.includes('const isFailed=item=>!isArchived(item)&&!item.active'));
  assert.ok(html.includes('section("Active sources",active'));
  assert.ok(html.includes('section("Failed sources",failed'));
  assert.ok(html.includes('section("Archived · Replaced & retired",archived'));
  assert.ok(html.includes('class="developer-source-group-scroll"'));
  assert.ok(html.includes('max-height:430px'));

});

test("Global fallback must match source type and language and verify the candidate feed", async () => {
  const worker = await read("../src/index.js");
  const fallbackStart = worker.indexOf("async function findGlobalPulseFallback");
  const fallbackEnd = worker.indexOf("\n}", fallbackStart) + 2;
  assert.ok(fallbackStart >= 0 && fallbackEnd > fallbackStart);
  const fallback = worker.slice(fallbackStart, fallbackEnd);

  assert.ok(fallback.includes("candidate.language!==sourceLanguage"));
  assert.ok(fallback.includes("candidate.contentType!==sourceKind"));
  assert.ok(fallback.includes("if(!response.ok)continue"));
  assert.ok(fallback.includes("!/<rss\\b|<feed\\b|<rdf:RDF\\b/i.test(xml)"));
  assert.ok(fallback.includes("!/<(?:item|entry)\\b/i.test(xml)"));
  assert.ok(fallback.includes("alreadyActive:Boolean(row.active)"));
  assert.ok(worker.includes("category-matched global fallback"));
});

test("Source failures are classified, retried with backoff and replaced only after repeated failures", async () => {
  const worker = await read("../src/index.js");
  assert.ok(worker.includes('httpStatus>=400?String(httpStatus):httpStatus>=200&&httpStatus<300?"INVALID_FEED"'));
  assert.ok(worker.includes('permanentFailure=[400,401,403,404,410,422].includes(httpStatus)||failureCode==="INVALID_FEED"'));
  assert.ok(worker.includes("replacementThreshold=permanentFailure?2:5"));
  assert.ok(worker.includes('"408","425","429","500","502","503","504","TIMEOUT","FETCH_ERROR"'));
  assert.ok(worker.includes('status:"degraded_retrying"'));
  assert.ok(worker.includes('status:"failed_no_verified_replacement"'));
  assert.ok(worker.includes('status:"auto_replaced"'));
  assert.ok(worker.includes('status:globalFallback.alreadyActive?"fallback_covered":"global_fallback_activated"'));
  assert.ok(worker.includes("Keep archived Pulse articles"));
});

test("Manual activation and feed tests require a valid RSS or Atom feed with entries", async () => {
  const worker = await read("../src/index.js");
  assert.ok(worker.includes('const inspected=await inspectPulseFeed(source.feed_url,sourceMeta.contentType);'));
  assert.ok(worker.includes('if(!inspected.ok)return json({error:"source_feed_not_valid"'));
  assert.ok(worker.includes('ok:inspected.ok,httpStatus:inspected.httpStatus,itemCount:inspected.itemCount'));
  assert.ok(worker.includes("Source activated after successful RSS/Atom verification."));
  assert.ok(worker.includes("contentTypeMatches=expectedContentType==="));
});

test("Source action audit records the correct Pulse or Watch target type", async () => {
  const worker = await read("../src/index.js");
  assert.ok(worker.includes('"developer."+((NEWS_FEEDS.find(feed=>feed.id===sourceId)'));
  assert.ok(worker.includes('"pulse":"watch")+"_source"'));
});
