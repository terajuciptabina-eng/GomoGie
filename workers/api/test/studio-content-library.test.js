import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const frontend = await readFile(new URL("../../../index.html", import.meta.url), "utf8");
const studioStart = frontend.indexOf("function studio(){");
const studioEnd = frontend.indexOf("function discoverProfiles()", studioStart);
const studio = frontend.slice(studioStart, studioEnd);
const start = frontend.indexOf("function studio(){");
const end = frontend.indexOf("function discoverProfiles()", start);
const studio = frontend.slice(start, end);

test("Creator Studio loads the signed-in creator's own profile content", () => {
  assert.notEqual(start, -1, "Studio renderer must exist");
  assert.ok(studio.includes("loadProfileData(profileAccount)"));
  assert.ok(studio.includes("profilePostsByUser.get(id)||[]"));
  assert.ok(studio.includes("items.map(postCard)"));
  assert.ok(frontend.includes('apiRequest("/v1/users/"+encodeURIComponent(username)+"/relationships"'));
});

test("Creator Studio shows only API-backed audience counts and never invents performance metrics", () => {
  assert.ok(studio.includes('metric(audience?.data?Number(audience.data.followers||0):"—","Followers"'));
  assert.ok(studio.includes('metric(audience?.data?Number(audience.data.following||0):"—","Following"'));
  assert.ok(studio.includes('metric(audience?.data?Number(audience.data.friends||0):"—","Friends"'));
  assert.ok(studio.includes("Reach, impressions, views and engagement analytics are not currently provided by the API."));
  assert.ok(studio.includes("No estimated or sample figures are shown here."));
  assert.doesNotMatch(studio, /Math\.random|sampleViews|fakeReach|demoMetric|mockReach/i);
});

test("Creator Studio provides profile, publishing and refresh actions", () => {
  assert.ok(studio.includes('id="studioViewProfile"'));
  assert.ok(studio.includes('id="studioCreatePost"'));
  assert.ok(studio.includes('id="studioRefresh"'));
  assert.ok(studio.includes('active="profile";render()'));
  assert.ok(studio.includes("profilePostsByUser.delete(id)"));
});

test("Studio refreshes after the live profile request completes", () => {
  assert.ok(frontend.includes('(active==="studio"&&currentUser&&String(currentUser.id)===id)'));
});

test("Creator Studio has responsive desktop and mobile layouts", () => {
  const cssStart = frontend.indexOf('<style id="gomogie-studio">');
  const cssEnd = frontend.indexOf("</style>", cssStart);
  assert.notEqual(cssStart, -1);
  const css = frontend.slice(cssStart, cssEnd);
  assert.match(css, /\.studio-metrics\{display:grid;grid-template-columns:repeat\(4,minmax\(0,1fr\)\)/);
  assert.match(css, /@media\(max-width:700px\)[\s\S]*?\.studio-metrics\{grid-template-columns:repeat\(2,minmax\(0,1fr\)\)/);
});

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
