import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const read = path => readFile(new URL(path, import.meta.url), "utf8");

test("Developer Console uses a clear, role-aware section navigation", async () => {
  const html = await read("../../../index.html");
  for (const id of [
    "developer-section-overview",
    "developer-section-access",
    "developer-section-qa",
    "developer-section-users",
    "developer-section-reports",
    "developer-section-pulse",
    "developer-section-watch",
    "developer-section-analytics",
    "developer-section-audit",
    "developer-section-activity",
    "developer-section-settings",
    "developer-section-system"
  ]) {
    assert.ok(html.includes(id), `Missing Developer Console section anchor: ${id}`);
  }

  assert.match(html, /developer-console-nav/);
  assert.match(html, /aria-label="Developer Console sections"/);
  assert.match(html, /if\(developerRole==="super_admin"\)developerNavItems\.push/);
  assert.match(html, /if\(canManageUsers\)developerNavItems\.push/);
  assert.match(html, /if\(canModerate\)developerNavItems\.push/);
  assert.match(html, /if\(canAnalytics\)developerNavItems\.push/);
  assert.match(html, /if\(canLogs\)developerNavItems\.push/);
  assert.match(html, /if\(canSettings\)developerNavItems\.push/);
  assert.match(html, /if\(canSystem\)developerNavItems\.push/);
  assert.match(html, /IntersectionObserver/);
  assert.match(html, /_developerConsoleObserver\.disconnect\(\)/);
  assert.match(html, /loadDeveloperAudit\(false,audit\)/);
  assert.match(html, /if\(canLogs\)loadDeveloperAudit\(false,audit\)/);
  assert.match(html, /if\(canManageUsers\)loadDeveloperUsers\(\)/);
  assert.match(html, /if\(canModerate\)loadDeveloperReports\(\)/);
  assert.match(html, /if\(canModerate\)loadDeveloperNewsSources\(\)/);
  assert.match(html, /if\(canSystem\)loadDeveloperSystem\(\)/);
  assert.doesNotMatch(html, /if\(canLogs\)await loadDeveloperAudit/);
  assert.doesNotMatch(html, /if\(canManageUsers\)await loadDeveloperUsers/);
  assert.doesNotMatch(html, /if\(canModerate\)await loadDeveloperReports/);
  assert.doesNotMatch(html, /if\(canModerate\)await loadDeveloperNewsSources/);
  assert.match(html, /let developerAuditOffset=0,developerAuditTotal=0,developerAuditRequest=0/);
  assert.match(html, /let developerNewsSourcesRequest=0/);
  assert.match(html, /if\(requestId!==developerNewsSourcesRequest\)return/);
  assert.match(html, /const requestId=\+\+developerNewsSourcesRequest/);
  assert.match(html, /if\(requestId===developerNewsSourcesRequest\)\{lists\.forEach\(list=>\{if\(list\)list\.setAttribute\("aria-busy","false"\)\}\);refreshButtons\.forEach/);
  assert.match(html, /id="developerPulseSourcesList"/);
  assert.match(html, /id="developerWatchSourcesList"/);
  assert.match(html, /renderDeveloperNewsSourceGroup\("pulse",rows\.filter\(item=>item\.sourceType==="pulse"\)/);
  assert.match(html, /renderDeveloperNewsSourceGroup\("watch",rows\.filter\(item=>item\.sourceType==="watch"\)/);
  assert.match(html, /data-news-source-action/);
  assert.match(html, /let developerSystemRequest=0/);
  assert.match(html, /if\(requestId!==developerSystemRequest\)return/);
  assert.match(html, /if\(requestId===developerSystemRequest\)\{panel\.setAttribute\("aria-busy","false"\);if\(refresh\)refresh\.disabled=false\}/);
  assert.match(html, /id="developerSystemChecks" class="developer-modules"/);
  assert.match(html, /let developerReportsRequest=0/);
  assert.match(html, /const requestId=\+\+developerReportsRequest/);
  assert.match(html, /if\(requestId!==developerReportsRequest\)return/);
  assert.match(html, /if\(requestId===developerReportsRequest\)list\.setAttribute\("aria-busy","false"\)/);
  assert.match(html, /id="developerReportsList" class="developer-admin-list" role="status" aria-live="polite" aria-busy="true"/);
  assert.match(html, /const requestId=\+\+developerAuditRequest/);
  assert.match(html, /if\(requestId!==developerAuditRequest\)return/);
  assert.match(html, /finally\{if\(requestId===developerAuditRequest\)\{list\.setAttribute\("aria-busy","false"\);if\(more\)more\.disabled=false\}\}/);
  assert.match(html, /id="developerAuditScroll" class="developer-audit-scroll" role="region" aria-label="Audit log events" tabindex="0"/);
  assert.match(html, /\.developer-audit-scroll\{max-height:500px;min-height:180px;overflow-y:auto;overflow-x:hidden;overscroll-behavior:contain/);
  assert.match(html, /scrollbar-gutter:stable/);
  assert.match(html, /-webkit-overflow-scrolling:touch/);
  assert.match(html, /@media\(max-width:640px\)\{\.developer-audit-scroll\{max-height:min\(52vh,420px\);min-height:160px\}/);
  const auditScrollMarkup = html.slice(html.indexOf('id="developerAuditScroll"'), html.indexOf('id="developerAuditMore"'));
  assert.match(auditScrollMarkup, /id="developerAuditList"/);
  assert.doesNotMatch(auditScrollMarkup, /developerAuditMore/);
  assert.match(html, /id="developerAuditMore" class="secondary" hidden disabled/);
  assert.match(html, /developerAuditMetrics/);
  assert.match(html, /developerAuditRole/);
  assert.match(html, /developerAuditTarget/);
  assert.match(html, /developerAuditFrom/);
  assert.match(html, /developerAuditTo/);
  assert.match(html, /developerAuditExport/);
  assert.match(html, /actor_username/);
  assert.match(html, /Risk-sensitive actions/);
  assert.match(html, /Failed actions are counted only when the server records a failure event/);
  assert.match(html, /id="developerAuditMore" class="secondary" hidden disabled/);
  assert.match(html, /developer-insights-grid/);
  assert.match(html, /Active user share/);
  assert.match(html, /developer-activity-scroll/);
  assert.match(html, /aria-label="Recent developer activity entries" tabindex="0"/);
  assert.match(html, /max-height:340px;min-height:140px;overflow-y:auto/);
  assert.match(html, /max-height:min\(42vh,320px\)/);
  assert.match(html, /view\.insertAdjacentHTML\("beforeend",activityMarkup\)/);
  assert.match(html, /if\(canLogs\)developerNavItems\.push\(\["developer-section-activity","Recent activity"\]\)/);
  assert.match(html, /view\.insertAdjacentHTML\("beforeend",activityMarkup\);[\s\S]*?const developerNavItems/);
  assert.match(html, /const \[data,adminData,audit\]=await Promise\.all\(/);
  assert.match(html, /if\(canSettings&&developerSettingsResult\)/);
  assert.match(html, /if\(canSettings&&!developerSettingsResult\)/);
  assert.match(html, /if\(adminMarkup\|\|qaMarkup\)view\.insertAdjacentHTML\("beforeend",adminMarkup\+qaMarkup\)/);
  assert.match(html, /if\(canLogs\)developerNavItems\.push\(\["developer-section-activity","Recent activity"\]\)/);
  assert.doesNotMatch(html, /Music Services <small>Search and playback sources/);
  assert.doesNotMatch(html, /Feature Flags <small>Module availability/);
});

test("Developer Console app-shell cache version is consistent across release checks", async () => {
  const [worker, pagesWorkflow, workerWorkflow, unifiedReactions, messengerRealtime] = await Promise.all([
    read("../../../sw.js"),
    read("../../../.github/workflows/pages.yml"),
    read("../../../.github/workflows/cloudflare-worker.yml"),
    read("./unified-reactions.test.js"),
    read("./messenger-realtime.test.js")
  ]);

  assert.match(worker, /CACHE_NAME=CACHE_PREFIX\+"v80"/);
  for (const [name, source] of [
    ["Pages workflow", pagesWorkflow],
    ["Cloudflare Worker workflow", workerWorkflow],
    ["Unified reactions regression", unifiedReactions],
    ["Messenger realtime regression", messengerRealtime]
  ]) {
    assert.ok(source.includes("v80"), `${name} is missing the v80 cache assertion`);
    assert.ok(!source.includes("v79"), `${name} still contains a stale v79 cache assertion`);
  }
});

test("Audit Logs API supports validated filters, actor context, summary metrics and bounded CSV export", async () => {
  const worker = await read("../src/index.js");
  const route = worker.slice(worker.indexOf('path === "/v1/developer/audit"'), worker.indexOf('path === "/v1/developer/admins"'));
  assert.match(route, /url\.searchParams\.get\("from"\)/);
  assert.match(route, /url\.searchParams\.get\("to"\)/);
  assert.match(route, /url\.searchParams\.get\("role"\)/);
  assert.match(route, /url\.searchParams\.get\("targetType"\)/);
  assert.match(route, /COALESCE\(u\.username,'Unknown account'\) AS actor_username/);
  assert.match(route, /da\.role AS actor_role/);
  assert.match(route, /actorsToday/);
  assert.match(route, /riskyToday/);
  assert.match(route, /failedToday/);
  assert.match(route, /LIMIT 5000/);
  assert.match(route, /ORDER BY a\.created_at DESC,a\.id DESC/);
  assert.doesNotMatch(route, /DELETE FROM developer_audit_logs|UPDATE developer_audit_logs/);
});
