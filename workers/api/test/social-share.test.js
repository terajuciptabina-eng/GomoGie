import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
const worker = await readFile(new URL("../src/index.js", import.meta.url), "utf8");
const frontend = await readFile(new URL("../../../index.html", import.meta.url), "utf8");

test("social share routes return crawler-readable Open Graph and Twitter metadata", () => {
  assert.ok(worker.includes("async function handleSocialShareRoute(url,env,method,path,userAgent="" )"));
  assert.ok(worker.includes("(post|community|profile)"));
  for (const key of ["og:title","og:description","og:url","og:image","og:image:secure_url","twitter:card","twitter:image"]) assert.ok(worker.includes(key), `Missing metadata: ${key}`);
  assert.ok(worker.includes("twitter:card") && worker.includes("summary_large_image"));
  assert.ok(worker.includes("max-image-preview:large"));
  assert.ok(worker.includes("safeShareUrl"));
});
test("post previews only expose public published posts and use the first attached image", () => {
  assert.match(worker,/p\.status='published' AND p\.visibility='public' AND u\.status='active'/);
  assert.match(worker,/SELECT media_type,media_id FROM gomogie_post_attachments WHERE post_id=\? ORDER BY position ASC LIMIT 1/);
  assert.match(worker,/if\(linked&&linked\.visibility!==\"public\"\)return fallback\(\)/);
  assert.ok(worker.includes("/v1/media/"));
});
test("community previews only expose public community details and saved cover image", () => {
  assert.match(worker,/SELECT c\.name,c\.slug,c\.description,c\.visibility,c\.cover_image_url/);
  assert.match(worker,/if\(!row\|\|row\.visibility!==\"public\"\)return fallback\(\)/);
  assert.ok(worker.includes('row.cover_image_url||""'));
  assert.ok(frontend.includes('new URL(API_BASE+"/share/community/"+encodeURIComponent(slug))'));
});
test("profile previews respect public profile visibility", () => {
  assert.match(worker,/if\(!row\|\|Number\(row\.is_private\|\|0\)\)return fallback\(\)/);
  assert.ok(frontend.includes('API_BASE+"/share/profile/"+encodeURIComponent(profileAccount.handle||profileAccount.username||"")'));
});
test("feed and Reel share actions use crawler-readable post URLs", () => {
  assert.ok(frontend.includes('API_BASE+"/share/post/"+encodeURIComponent(b.dataset.share)'));
  assert.ok(frontend.includes('API_BASE+"/share/post/"+encodeURIComponent(postId)'));
});
test("legacy GomoGie community, post and profile deep links resolve dynamic link-card metadata", () => {
  assert.ok(worker.includes('target.searchParams.get("community")'));
  assert.ok(worker.includes('requestedHash.match(/^#post-'));
  assert.ok(worker.includes('requestedHash.match(/^#profile-'));
  assert.ok(worker.includes('handleSocialShareRoute(previewUrl,env,"GET",sharePath)'));
  assert.ok(worker.includes('description:decodeMeta(meta("og:description"))'));
});

test("share subdomain link previews resolve directly from public D1-backed share metadata", () => {
  assert.ok(worker.includes('const isShareHost=target.hostname.toLowerCase()==="share.hellogomogie.com"'));
  assert.ok(worker.includes('let sharePath=isShareHost?target.pathname:""'));
  assert.ok(worker.includes('handleSocialShareRoute(previewUrl,env,"GET",sharePath)'));
  assert.ok(worker.includes('gomogie-link-preview-cache-v3.invalid'));
  assert.ok(worker.includes('{"cache-control":"no-store"}'));
});
test("social crawler requests do not follow redirects away from dynamic share metadata", () => {
  assert.ok(worker.includes("crawler=false"));
  assert.ok(worker.includes("const browserRedirect=crawler?\"\":"));
  assert.ok(worker.includes("const browserRedirectScript=crawler?\"\":"));
  assert.ok(worker.includes("facebookexternalhit|facebot|whatsapp"));
  assert.ok(worker.includes("request.headers.get(\"user-agent\")||\"\""));
});
test("share metadata escapes user-controlled text and accepts only HTTP(S) image URLs", () => {
  assert.match(worker,/replace\(\/&\/g,"&amp;"\).*replace\(\/<\/g,"&lt;"\)/);
  assert.match(worker,/\["https:","http:"\]\.includes\(parsed\.protocol\)/);
  assert.ok(worker.includes("JSON.stringify(safeTarget)"));
});
