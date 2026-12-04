import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const frontend = await readFile(new URL("../../../index.html", import.meta.url), "utf8");
const start = frontend.indexOf("function studio(){");
const end = frontend.indexOf("function discoverProfiles()", start);
const studio = frontend.slice(start, end);

test("Creator Studio loads the signed-in creator's own profile content", () => {
  assert.notEqual(start, -1, "Studio renderer must exist");
  assert.ok(studio.includes("loadProfileData(profileAccount)"));
  assert.ok(studio.includes("profilePostsByUser.get(id)||[]"));
  assert.ok(studio.includes("filteredItems.map(postCard)"));
  assert.ok(frontend.includes('apiRequest("/v1/users/"+encodeURIComponent(username)+"/relationships"'));
});

test("Creator Studio shows API-backed audience and first-stage performance metrics only", () => {
  assert.ok(studio.includes('metric(audience?.data?Number(audience.data.followers||0):"—","Followers"'));
  assert.ok(studio.includes('metric(audience?.data?Number(audience.data.following||0):"—","Following"'));
  assert.ok(studio.includes('metric(audience?.data?Number(audience.data.friends||0):"—","Friends"'));
  assert.ok(studio.includes('metric(analytics?.data?Number(analytics.data.reach||0):"—","Reach"'));
  assert.ok(studio.includes('metric(analytics?.data?Number(analytics.data.impressions||0):"—","Impressions"'));
  assert.ok(studio.includes("Only signed-in members are counted"));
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
