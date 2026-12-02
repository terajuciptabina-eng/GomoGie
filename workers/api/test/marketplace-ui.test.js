import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

test("Marketplace catalogue uses persistent authenticated API actions, not local demo mutations", async () => {
  const frontend = await readFile(new URL("../../../index.html", import.meta.url), "utf8");
  const start = frontend.indexOf("function marketplacePage(){");
  const end = frontend.indexOf("\nasync function loadDiscoverCommunityHighlights()", start);
  assert.ok(start >= 0 && end > start, "Marketplace page source must exist");
  const page = frontend.slice(start, end);
  assert.match(page, /apiRequest\(endpoint/);
  assert.match(page, /apiRequest\("\/v1\/marketplace"/);
  assert.match(page, /apiRequest\("\/v1\/media"/);
  assert.match(page, /apiRequest\("\/v1\/marketplace\/"+encodeURIComponent\(item\.id\)\+"\/orders"/);
  assert.match(page, /apiRequest\("\/v1\/marketplace\/"+encodeURIComponent\(item\.id\)\+"\/bid"/);
  assert.match(page, /\/favourite/);
  assert.match(page, /\/v1\/marketplace\/orders/);
  assert.doesNotMatch(page, /GOMOGIE_DEMO_MARKETPLACE_LISTINGS/);
  assert.doesNotMatch(page, /Demo bid updated locally|Temporary listing preview added/);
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
