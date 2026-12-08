import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const read = path => readFile(new URL(path, import.meta.url), "utf8");

test("Pulse and Watch source registries remain strictly separated", async () => {
  const [worker, html] = await Promise.all([
    read("../src/index.js"),
    read("../../../index.html")
  ]);

  assert.match(worker, /registryFeed\?\.contentType==="article"\?"pulse":registryFeed\?"watch":"unknown"/);
  assert.match(worker, /sourceType,contentType:registryFeed\?\.contentType/);
  assert.match(html, /id="developer-section-pulse"/);
  assert.match(html, /id="developer-section-watch"/);
  assert.match(html, /id="developerPulseSourcesList"/);
  assert.match(html, /id="developerWatchSourcesList"/);
  assert.match(html, /rows\.filter\(item=>item\.sourceType==="pulse"\)/);
  assert.match(html, /rows\.filter\(item=>item\.sourceType==="watch"\)/);
});

test("Global fallback must match source type and language and verify the candidate feed", async () => {
  const worker = await read("../src/index.js");
  const fallbackStart = worker.indexOf("async function findGlobalPulseFallback");
  const fallbackEnd = worker.indexOf("\n}", fallbackStart) + 2;
  assert.ok(fallbackStart >= 0 && fallbackEnd > fallbackStart);
  const fallback = worker.slice(fallbackStart, fallbackEnd);

  assert.match(fallback, /candidate\.language!==sourceLanguage/);
  assert.match(fallback, /candidate\.contentType!==sourceKind/);
  assert.match(fallback, /if\(!response\.ok\)continue/);
  assert.match(fallback, /<rss\\b\|<feed\\b\|<rdf:RDF\\b/);
  assert.match(fallback, /<(?:item\|entry)\\b/);
  assert.match(fallback, /alreadyActive:Boolean\(row\.active\)/);
  assert.match(fallback, /category-matched global fallback/);
});

test("Source failures are classified, retried with backoff and replaced only after repeated failures", async () => {
  const worker = await read("../src/index.js");
  assert.match(worker, /httpStatus>=400\?String\(httpStatus\):httpStatus>=200&&httpStatus<300\?"INVALID_FEED"/);
  assert.match(worker, /permanentFailure=\[400,401,403,404,410,422\]\.includes\(httpStatus\)\|\|failureCode==="INVALID_FEED"/);
  assert.match(worker, /replacementThreshold=permanentFailure\?2:5/);
  assert.match(worker, /"408","425","429","500","502","503","504","TIMEOUT","FETCH_ERROR"/);
  assert.match(worker, /status:"degraded_retrying"/);
  assert.match(worker, /status:"failed_no_verified_replacement"/);
  assert.match(worker, /status:"auto_replaced"/);
  assert.match(worker, /status:globalFallback\.alreadyActive\?"fallback_covered":"global_fallback_activated"/);
  assert.match(worker, /Keep archived Pulse articles/);
});

test("Manual activation and feed tests require a valid RSS or Atom feed with entries", async () => {
  const worker = await read("../src/index.js");
  assert.match(worker, /const inspected=await inspectPulseFeed\(source\.feed_url\);\s*if\(!inspected\.ok\)return json\(\{error:"source_feed_not_valid"/);
  assert.match(worker, /ok:inspected\.ok,httpStatus:inspected\.httpStatus,itemCount:inspected\.itemCount/);
  assert.match(worker, /"Source activated after successful RSS\/Atom verification\."/);
});

test("Source action audit records the correct Pulse or Watch target type", async () => {
  const worker = await read("../src/index.js");
  assert.match(worker, /"developer\.\+\(\(NEWS_FEEDS\.find\(feed=>feed\.id===sourceId\)/);
  assert.match(worker, /"pulse":"watch"\)\+"_source"/);
});
