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
  assert.ok(studio.includes('"Video views"'));
  assert.ok(studio.includes('"Watch time"'));
  assert.ok(studio.includes('"Likes"'));
  assert.ok(studio.includes('"Comments"'));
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

test("Desktop sidebar includes Marketplace between Communities and Connect using the shared icon registry", () => {
  const labels = frontend.slice(frontend.indexOf("const labels={"), frontend.indexOf("const NAV_ICON_PATHS="));
  assert.ok(labels.indexOf('communities:["♧","Communities"]') < labels.indexOf('marketplace:["","Marketplace"]'));
  assert.ok(labels.indexOf('marketplace:["","Marketplace"]') < labels.indexOf('connect:["✉","Connect"]'));
  assert.ok(frontend.includes('marketplace:\'<path d="M3 9h18l-1.5-5h-15z"'));
  assert.ok(frontend.includes('const html=Object.entries(navLabels).map'));
  assert.ok(frontend.includes('data-page="\'+k+\'"'));
});

test("Creator Studio supports API-backed 7, 30 and 90 day analytics ranges", () => {
  assert.ok(frontend.includes("let studioAnalyticsDays=30"));
  assert.ok(frontend.includes("/analytics?days=\"+days"));
  assert.ok(frontend.includes("[7,30,90].includes(days)"));
  assert.ok(frontend.includes('data-studio-analytics-days'));
  assert.ok(frontend.includes('aria-label="Analytics date range"'));
});

test("Creator Studio renders animated, accessible daily analytics charts from API time series", () => {
  assert.ok(frontend.includes("function studioChartMarkup(title,subtitle,daily,series)"));
  assert.ok(frontend.includes('studioChartMarkup("Audience growth"'));
  assert.ok(frontend.includes('studioChartMarkup("Video views"'));
  assert.ok(frontend.includes('studioChartMarkup("Watch time"'));
  assert.ok(frontend.includes('studioChartMarkup("Engagement"'));
  assert.ok(frontend.includes("analytics?.data?.daily"));
  assert.ok(frontend.includes("studio-line-draw"));
  assert.ok(frontend.includes("prefers-reduced-motion:reduce"));
  assert.ok(frontend.includes("tabindex=\"0\" aria-label=\"'+esc(item.label"));
  assert.ok(frontend.includes("No activity recorded in this period yet."));
});
