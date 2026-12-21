import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const worker = await readFile(new URL("../src/index.js", import.meta.url), "utf8");
const page = await readFile(new URL("../../../index.html", import.meta.url), "utf8");
const migration = await readFile(new URL("../sql/0058_admin_auto_post_scheduler.sql", import.meta.url), "utf8");
const workflow = await readFile(new URL("../../../.github/workflows/cloudflare-worker.yml", import.meta.url), "utf8");
const deployWorkflow = await readFile(new URL("../../../.github/workflows/worker-check.yml", import.meta.url), "utf8");

test("auto-post settings are Super Admin-authorized and validated server-side", () => {
  assert.match(worker, /path === "\/v1\/developer\/settings" && method === "PATCH"/);
  assert.match(worker, /admin\.role !== "super_admin"/);
  assert.match(worker, /\[15,30,60,180,360,720,1440\]/);
  assert.match(worker, /\[1,2\]/);
  assert.match(worker, /\["pulse","watch","both"\]/);
  assert.match(worker, /developer\.auto_post\.settings_updated/);
});

test("scheduler uses minute Cron with atomic due-time and lock claim", () => {
  assert.match(worker, /runAdminAutoPost\(env\)/);
  assert.match(worker, /next_run_at_ms<=\? AND lock_until_ms<=\?/);
  assert.match(worker, /lock_until_ms=0/);
  assert.match(worker, /controller\.cron==="\* \* \* \* \*"/);
});

test("publisher retains native Pulse/Watch shares and duplicate protection", () => {
  assert.match(worker, /const alreadyPublished = async item/);
  assert.match(worker, /canonical_url/);
  assert.match(worker, /titleKey/);
  assert.match(worker, /seenCandidates\.has\(section\)/);
  assert.match(worker, /instr\(content,\?\)>0/);
  assert.match(worker, /\[\[gomogie-discovery:/);
  const publisherStart=worker.indexOf("async function publishAdminDiscoveryPosts");
  const publisherEnd=worker.indexOf("\nasync function ",publisherStart+1);
  const publisherSource=worker.slice(publisherStart,publisherEnd<0?undefined:publisherEnd);
  assert.ok(publisherStart>=0 && /bind\("GomoGie"\)/.test(publisherSource), "Discovery posts must always be authored by the dedicated GomoGie account.");
});

test("D1 migration seeds existing hourly both-sections behaviour", () => {
  assert.match(migration, /CREATE TABLE IF NOT EXISTS gomogie_admin_auto_post_settings/);
  assert.match(migration, /VALUES\s*\(1,1,60,2,'both'/);
  assert.match(migration, /ON CONFLICT\(id\) DO NOTHING/);
  assert.match(migration, /lock_until_ms/);
});

test("Developer Console exposes all Auto Posting controls", () => {
  for (const value of ["developerAutoPostForm","developerAutoPostFrequency","developerAutoPostMax","developerAutoPostSection","developerAutoPostEnabled","developerAutoPostNow","/v1/developer/auto-post/publish-now","Super Admin only"]) assert.ok(page.includes(value), "Missing UI control/access label: "+value);
});

test("Worker workflow applies the auto-post settings migration", () => {
  assert.match(workflow, /sql\/0058_admin_auto_post_scheduler\.sql/);
});
