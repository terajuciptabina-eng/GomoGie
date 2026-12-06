import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

test("public Marketplace highlights are fetched for signed-out visitors", async () => {
  const frontend = await readFile(new URL("../../../index.html", import.meta.url), "utf8");
  const start = frontend.indexOf("async function bindDiscoverMarketplaceHighlights()");
  const end = frontend.indexOf("\nfunction openDiscoverMarketplaceListing(", start);
  assert.ok(start >= 0 && end > start);
  const section = frontend.slice(start, end);
  assert.ok(section.includes('apiRequest("/v1/marketplace?type=all&limit=12"'));
  assert.ok(!section.includes("if(!currentUser){row.innerHTML="));
  assert.ok(section.includes("if(!currentUser){openAuth();return;}"), "saving a listing must still require sign-in");
  assert.ok(frontend.includes("data-highlight-signin"), "purchase and bid actions must be gated separately from viewing");
  assert.ok(frontend.includes('backdrop.querySelector("[data-highlight-signin]")'));
});

test("Marketplace private tabs check the selected mode only after it is initialized", async () => {
  const frontend = await readFile(new URL("../../../index.html", import.meta.url), "utf8");
  const start = frontend.indexOf("function marketplacePage(){");
  const end = frontend.indexOf("async function loadDiscoverCommunityHighlights()", start);
  const page = frontend.slice(start, end);
  const loadStart = page.indexOf("const load=async()=>{");
  const declaration = page.indexOf("const sequence=++marketplaceLoadSequence,requestedMode=mode;", loadStart);
  const guard = page.indexOf('if(!currentUser&&requestedMode!=="all")', loadStart);
  assert.ok(loadStart >= 0 && declaration > loadStart && guard > declaration);
  assert.ok(page.includes('requestedMode==="orders"?"your orders":"your listings"'));
});

test("invalid optional bearer tokens do not block public content while protected actions remain authenticated", async () => {
  const worker = await readFile(new URL("../src/index.js", import.meta.url), "utf8");
  assert.ok(worker.includes("const optionalAuthRequest = optionalProfileAuth || optionalCommentsAuth || optionalMarketplaceAuth || optionalPostAuth || optionalFeedAuth || optionalNewsAuth || optionalCommunityAuth;"));
  assert.ok(worker.includes("const auth = needsAuth || optionalAuthRequest ? await authenticate(request, env, authDiagnostic) : null;"));
  assert.ok(worker.includes("if (needsAuth && !auth)"));
  assert.ok(worker.includes('const optionalFeedAuth = path === "/v1/feed" && !followingFeedRequest'));
  assert.ok(worker.includes('const publicMarketplaceListRead = method === "GET"'));
  assert.ok(worker.includes('const publicPostRead = method === "GET"'));
});

test("Home and Following feeds exclude community-linked posts for full and incremental reads", async () => {
  const worker = await readFile(new URL("../src/index.js", import.meta.url), "utf8");
  assert.ok(worker.includes('const audienceSql = audienceSqlBase + " AND NOT EXISTS (SELECT 1 FROM community_posts cp WHERE cp.post_id=p.id)"'));
  assert.ok(worker.includes('const removedIds = incremental ? changedIds.filter(id=>knownIds.has(id)&&!visibleIds.has(id)) : []'));
});
test("public feed and exact public-post endpoints retain server-side audience filtering", async () => {
  const worker = await readFile(new URL("../src/index.js", import.meta.url), "utf8");
  assert.ok(worker.includes("p.status='published' AND p.visibility='public' AND u.status='active'"));
  assert.ok(worker.includes("post.visibility === \"public\""));
  assert.ok(worker.includes("if (!canView) return json({error:\"post_not_found\""));
});

test("signed-out Home renders a deliberate sign-in card instead of a disabled post editor", async () => {
  const frontend = await readFile(new URL("../../../index.html", import.meta.url), "utf8");
  const start = frontend.indexOf("function composer(){");
  const end = frontend.indexOf("\nfunction discoveryHeader(", start);
  assert.ok(start >= 0 && end > start);
  const composer = frontend.slice(start, end);
  assert.ok(composer.includes('if(!currentUser){'));
  assert.ok(composer.includes('class="composer guest-composer"'));
  assert.ok(composer.includes('id="guestComposerSignIn"'));
  assert.ok(!composer.slice(0, composer.indexOf(" const me=currentUser")).includes("textarea"));
  assert.ok(!composer.slice(0, composer.indexOf(" const me=currentUser")).includes("composerImageInput"));
  const bindStart = frontend.indexOf("function bindComposer(){");
  const bindEnd = frontend.indexOf("\nfunction ", bindStart + 10);
  const bind = frontend.slice(bindStart, bindEnd);
  assert.ok(bind.indexOf('guestSignIn?.addEventListener("click",()=>openAuth())') < bind.indexOf("if(!imageInput||!videoInput||!preview)return"));
  assert.ok(frontend.includes(".guest-composer-signin:focus-visible"));
});

test("guest profile avatar rendering resolves legacy relative media URLs and avoids invalid image sources", async () => {
  const frontend = await readFile(new URL("../../../index.html", import.meta.url), "utf8");
  assert.ok(frontend.includes("function profileAvatarSource(value)"));
  assert.ok(frontend.includes("if(/^\\/v1\\/media\\/[0-9a-f-]+$/i.test(raw))return API_BASE+raw;"));
  assert.ok(frontend.includes("avatarSrc=profileAvatarSource(avatar)"));
  assert.ok(frontend.includes("profile-avatar-empty{display:block}"));
  assert.ok(frontend.includes("avatarSrc?"));
  assert.ok(frontend.includes("parsed.protocol!==\"https:\"&&parsed.protocol!==\"http:\""));
});

test("frontend API and Worker media URLs use the same production origin", async () => {
  const frontend = await readFile(new URL("../../../index.html", import.meta.url), "utf8");
  const worker = await readFile(new URL("../src/index.js", import.meta.url), "utf8");
  const frontendOrigin = frontend.split('const API_BASE="')[1]?.split('"')[0];
  assert.ok(frontendOrigin, "Frontend API_BASE must be configured");
  assert.ok(worker.includes('function mediaUrl(id) { return "' + frontendOrigin + '/v1/media/'), "Worker media URL must use the frontend API origin");
});

test("guest header uses a branded avatar fallback and logged-in header normalizes avatar URLs", async () => {
  const frontend = await readFile(new URL("../../../index.html", import.meta.url), "utf8");
  assert.ok(frontend.includes('id="topAvatarFallback" aria-hidden="true">G</span>'));
  assert.ok(frontend.includes('id="topAvatar" alt="" hidden'));
  assert.ok(frontend.includes(".account-avatar-fallback{display:grid"));
  assert.ok(frontend.includes("topAvatarSrc=profileAvatarSource("));
  assert.ok(frontend.includes("topAvatar.onerror=()=>{topAvatar.hidden=true"));
  assert.ok(frontend.includes("topAvatarFallback.hidden=false"));
  assert.ok(frontend.includes('topAvatar.removeAttribute("src")'));
});
