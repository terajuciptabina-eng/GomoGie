import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const read = path => readFile(new URL(path, import.meta.url), "utf8");

test("Pulse and Watch source changes have durable system and admin event history", async () => {
  const [worker, schema] = await Promise.all([
    read("../src/index.js"),
    read("../sql/0063_news_source_events.sql")
  ]);

  assert.ok(schema.includes("CREATE TABLE IF NOT EXISTS gomogie_news_source_events"));
  assert.ok(schema.includes("actor_user_id TEXT REFERENCES users(id)"));
  assert.ok(schema.includes("source_type IN ('pulse','watch')"));
  assert.ok(schema.includes("event_type IN ('replaced','retired','activated','deactivated','failed')"));
  assert.ok(worker.includes("async function recordNewsSourceEvent(env,event)"));
  assert.ok(worker.includes("INSERT INTO gomogie_news_source_events"));
  assert.ok(worker.includes('eventType:"replaced"'));
  assert.ok(worker.includes('eventType:"failed"'));
  assert.ok(worker.includes('eventType,actorUserId:auth.sub,actorType:"admin"'));
});

test("Source diagnostics expose the latest event for each source", async () => {
  const worker = await read("../src/index.js");
  const html = await read("../../../index.html");

  assert.ok(worker.includes("FROM gomogie_news_source_events ORDER BY created_at DESC LIMIT 300"));
  assert.ok(worker.includes("eventsBySource"));
  assert.ok(worker.includes("lastEvent:event?{eventType:event.event_type"));
  assert.ok(html.includes('const event=item.lastEvent||null'));
  assert.ok(html.includes('replacementPending?"Replaced":activationPending?"Waiting":item.retiredAt?"Retired"'));
  assert.ok(html.includes("Last event: "));
  assert.ok(html.includes("Items in last 30 days"));
});

test("Watch manual activation verifies a Watch feed rather than defaulting to article", async () => {
  const worker = await read("../src/index.js");
  assert.ok(worker.includes('const inspected=await inspectPulseFeed(source.feed_url,sourceMeta.contentType);'));
});

test("Both production deployment workflows apply the source event migration before Worker deployment", async () => {
  const [workerCheck, workerDeploy] = await Promise.all([
    read("../../../.github/workflows/worker-check.yml"),
    read("../../../.github/workflows/cloudflare-worker.yml")
  ]);
  assert.ok(workerCheck.includes("Create Pulse and Watch source event audit history"));
  assert.ok(workerDeploy.includes("Create Pulse and Watch source event audit history"));
  assert.ok(workerCheck.indexOf("Create Pulse and Watch source event audit history") < workerCheck.indexOf("Deploy Worker to Cloudflare"));
  assert.ok(workerDeploy.indexOf("Create Pulse and Watch source event audit history") < workerDeploy.indexOf("Deploy Worker with Push configuration"));
});
