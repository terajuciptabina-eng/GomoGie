import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const frontend = await readFile(new URL("../../../index.html", import.meta.url), "utf8");
const studioStart = frontend.indexOf("function studio(){");
const studioEnd = frontend.indexOf("function discoverProfiles()", studioStart);
const studio = frontend.slice(studioStart, studioEnd);

test("Creator Studio content library filters published posts and videos using their actual media attachments", () => {
  assert.ok(frontend.includes('let studioContentFilter="all";'));
  assert.ok(studio.includes('data-studio-content-filter="all"'));
  assert.ok(studio.includes('data-studio-content-filter="posts"'));
  assert.ok(studio.includes('data-studio-content-filter="videos"'));
  assert.ok(studio.includes("filteredItems.map(postCard)"));
  assert.ok(studio.includes('media?.type==="video"'));
  assert.ok(studio.includes("Latest published content."));
});

test("Creator Studio reuses existing post edit, privacy and delete controls", () => {
  const postStart = frontend.indexOf("function postCard(p){");
  const postEnd = frontend.indexOf("function composer()", postStart);
  const postRenderer = frontend.slice(postStart, postEnd);
  assert.ok(postRenderer.includes("data-edit-post="));
  assert.ok(postRenderer.includes("data-change-post-privacy="));
  assert.ok(postRenderer.includes("data-delete-post="));
});
