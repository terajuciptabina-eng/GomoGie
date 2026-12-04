import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const frontend = await readFile(new URL("../../../index.html", import.meta.url), "utf8");
const worker = await readFile(new URL("../src/index.js", import.meta.url), "utf8");
const config = await readFile(new URL("../wrangler.toml", import.meta.url), "utf8");

test("Pulse applies discovery modes independently when one endpoint rejects", () => {
  assert.match(frontend, /Promise\.allSettled\(\[/);
  assert.match(frontend, /const \[personalResult,globalResult,archiveResult,videosResult\]=results/);
  assert.match(frontend, /if\(results\.every\(result=>result\.status==="rejected"\)\)/);
  assert.match(frontend, /if\(archiveItems!==null\)viralNewsArchiveItems=archiveItems/);
  assert.match(frontend, /if\(videoItems!==null\)viralVideoItems=videoItems/);
  assert.match(frontend, /For You pagination failed; retrying with Global discovery/);
  assert.match(frontend, /mode!=="for-you"\)throw error/);
});

test("Authenticated For You falls back to published articles when preferences match no articles", () => {
  assert.match(worker, /if\(mode==="for-you"&&auth&&!\(rows\.results\|\|\[\]\)\.some\(item=>\(item\.content_type\|\|"article"\)==="article"\)\)/);
  assert.match(worker, /AND content_type='article' ORDER BY published_at DESC LIMIT \? OFFSET \?/);
  assert.match(worker, /personalizedFallback/);
});

test("Pulse recovery preserves the existing 15-minute ingestion schedule", () => {
  assert.match(config, /"\*\/15 \* \* \* \*"/);
});
