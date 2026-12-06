import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const frontend = await readFile(new URL("../../../index.html", import.meta.url), "utf8");
const worker = await readFile(new URL("../src/index.js", import.meta.url), "utf8");
const migration = await readFile(new URL("../sql/0057_creator_post_impressions.sql", import.meta.url), "utf8");
const videoMigration = await readFile(new URL("../sql/0060_creator_video_watch_analytics.sql", import.meta.url), "utf8");
const workflow = await readFile(new URL("../../../.github/workflows/cloudflare-worker.yml", import.meta.url), "utf8");
const workerCheckWorkflow = await readFile(new URL("../../../.github/workflows/worker-check.yml", import.meta.url), "utf8");

test("Creator impression schema deduplicates one authenticated viewer per post per day", () => {
  assert.ok(migration.includes("CREATE TABLE IF NOT EXISTS gomogie_creator_post_impressions"));
  assert.ok(migration.includes("UNIQUE(post_id, viewer_id, event_day)"));
  assert.ok(migration.includes("idx_gomogie_creator_impressions_owner_day"));
  assert.ok(migration.includes("idx_gomogie_creator_impressions_viewer_day"));
  assert.ok(workflow.includes("sql/0057_creator_post_impressions.sql"));
  assert.ok(workerCheckWorkflow.includes("sql/0057_creator_post_impressions.sql"));
  assert.ok(workerCheckWorkflow.includes("github.event_name == 'push' && github.ref == 'refs/heads/main'"));
});

test("Impression endpoint requires authentication and accepts only valid published posts", () => {
  assert.ok(worker.includes('path.startsWith("/v1/analytics/")'));
  assert.ok(worker.includes('if (path === "/v1/analytics/impressions" && method === "POST")'));
  assert.ok(worker.includes("invalid_post_id"));
  assert.ok(worker.includes("p.status='published' AND u.status='active'"));
  assert.ok(worker.includes("INSERT OR IGNORE INTO gomogie_creator_post_impressions"));
});

test("Impression endpoint excludes creator self-views and enforces post and community visibility", () => {
  assert.ok(worker.includes('post.user_id === auth.sub) return json({ recorded: false, reason: "own_post" })'));
  assert.ok(worker.includes("const communityAccess = await communityPostAccess(post.id,auth.sub)"));
  assert.ok(worker.includes('post.visibility === "followers"'));
  assert.ok(worker.includes('post.visibility === "friends"'));
  assert.ok(worker.includes("post_not_visible"));
});

test("Creator analytics endpoint is private and returns deduplicated reach and impressions for a bounded range", () => {
  assert.ok(worker.includes("const creatorAnalyticsMatch = path.match"));
  assert.ok(worker.includes('target.id !== auth.sub'));
  assert.ok(worker.includes("analytics_forbidden"));
  assert.ok(worker.includes("[7,30,90].includes(requestedDays)"));
  assert.ok(worker.includes("COUNT(*) AS impressions,COUNT(DISTINCT viewer_id) AS reach"));
});

test("Frontend records only verified posts after sustained visibility and skips the creator's own posts", () => {
  assert.ok(frontend.includes("data-analytics-verified="));
  assert.ok(frontend.includes('root.querySelectorAll(\'article.card[data-analytics-verified="true"]\')'));
  assert.ok(frontend.includes("entry.intersectionRatio>=0.5"));
  assert.ok(frontend.includes("},1000)"));
  assert.ok(frontend.includes('card.dataset.analyticsAuthorId===String(currentUser.id)'));
  assert.ok(frontend.includes('apiRequest("/v1/analytics/impressions",{method:"POST"'));
});

test("Studio displays reach and impressions from the private analytics API, never sample estimates", () => {
  assert.ok(frontend.includes('/analytics?days="+days'));
  assert.ok(frontend.includes("let studioAnalyticsDays=30"));
  assert.ok(frontend.includes("[7,30,90].includes(days)"));
  assert.ok(frontend.includes('"Reach"'));
  assert.ok(frontend.includes('"Impressions"'));
  assert.ok(frontend.includes("analytics.data.reach"));
  assert.ok(frontend.includes("analytics.data.impressions"));
  assert.ok(frontend.includes("Only signed-in members are counted"));
});

test("Signing out clears cached Creator Studio analytics and audience data", () => {
  assert.ok(frontend.includes('currentUser=null;studioAnalytics={id:"",days:studioAnalyticsDays,data:null,loading:false,error:""};studioAudience={id:"",data:null,loading:false,error:""};'));
});

test("Creator Studio video watch schema stores authenticated sessions and bounded playback duration", () => {
  assert.ok(videoMigration.includes("CREATE TABLE IF NOT EXISTS gomogie_creator_video_sessions"));
  assert.ok(videoMigration.includes("watched_seconds INTEGER NOT NULL DEFAULT 0"));
  assert.ok(videoMigration.includes("UNIQUE") === false);
  assert.ok(workflow.includes("sql/0060_creator_video_watch_analytics.sql"));
  assert.ok(workerCheckWorkflow.includes("sql/0060_creator_video_watch_analytics.sql"));
  assert.ok(worker.includes('path === "/v1/analytics/video-watch" && method === "POST"'));
  assert.ok(worker.includes("Math.min(15,Math.floor((Date.parse(now)-Date.parse(existing.last_heartbeat_at))/1000))"));
  assert.ok(worker.includes("total>=3?1:0"));
  assert.ok(worker.includes("COUNT(DISTINCT CASE WHEN is_view=1 THEN session_id END) AS video_views"));
  assert.ok(worker.includes("SUM(watched_seconds)"));
});

test("Studio displays server-sourced video views, watch time and engagement breakdown", () => {
  assert.ok(frontend.includes('"Video views"'));
  assert.ok(frontend.includes('"Watch time"'));
  assert.ok(frontend.includes('"Likes"'));
  assert.ok(frontend.includes('"Comments"'));
  assert.ok(frontend.includes('apiRequest("/v1/analytics/video-watch"'));
  assert.ok(frontend.includes("setInterval(send,10000)"));
});

test("Creator analytics API returns a complete daily series for the selected range", () => {
  assert.ok(worker.includes("GROUP BY event_day ORDER BY event_day"));
  assert.ok(worker.includes("GROUP BY date(last_heartbeat_at) ORDER BY day"));
  assert.ok(worker.includes("GROUP BY date(r.created_at) ORDER BY day"));
  assert.ok(worker.includes("GROUP BY date(c.created_at) ORDER BY day"));
  assert.ok(worker.includes("daily.push({date,reach:"));
  assert.ok(worker.includes("watchTimeSeconds:Number(video.watch_seconds||0)"));
});
