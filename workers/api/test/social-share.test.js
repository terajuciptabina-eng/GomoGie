import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
const worker = await readFile(new URL("../src/index.js", import.meta.url), "utf8");
const frontend = await readFile(new URL("../../../index.html", import.meta.url), "utf8");
const config = await readFile(new URL("../wrangler.toml", import.meta.url), "utf8");

test("social share routes return crawler-readable branded Open Graph and Twitter metadata", () => {
  assert.ok(worker.includes('async function handleSocialShareRoute(url,env,method,path)'));
  assert.ok(worker.includes("(post|community|profile|marketplace|playlist)"));
  for (const key of ["og:title","og:description","og:url","og:image","og:image:secure_url","twitter:card","twitter:image"]) assert.ok(worker.includes(key), `Missing metadata: ${key}`);
  assert.ok(worker.includes("twitter:card") && worker.includes("summary_large_image"));
  assert.ok(worker.includes("max-image-preview:large"));
  assert.ok(worker.includes("safeShareUrl"));
  assert.ok(worker.includes('const imageMeta=safeImage?'));
  assert.ok(worker.includes('og:image:type'));
  assert.ok(worker.includes('twitter:image:alt'));
  assert.ok(worker.includes('const twitterCard=safeImage?"summary_large_image":"summary"'));
  assert.ok(worker.includes("content=\"'+safeImage+'\""));
  assert.ok(!worker.includes("gomogie-facebook-share-v3.jpg?v=20261204-2"));
});
test("post share pages only expose public posts and retain the attached image", () => {
  assert.match(worker,/p\.status='published' AND p\.visibility='public' AND u\.status='active'/);
  assert.ok(worker.includes("WHERE a.post_id=? AND a.media_type='image' AND a.media_id IS NOT NULL ORDER BY a.position ASC LIMIT 1"));
  assert.match(worker,/if\(linked&&linked\.visibility!==\"public\"\)return fallback\(\)/);
  assert.ok(worker.includes("/share/media/"));
  assert.ok(worker.includes("handleSocialShareMediaRoute(env,method,path)"));
});
test("share landing page and crawler metadata use the actual post media, never a generic promotional image", () => {
  assert.ok(worker.includes('class="preview-image"'));
  assert.ok(worker.includes("src=\"'+safeImage+'\""));
  assert.ok(worker.includes('${imageMarkup}'));
  assert.ok(worker.includes('<div class="preview-no-image">'));
  assert.ok(worker.includes("a.media_type='image' AND a.media_id IS NOT NULL ORDER BY a.position ASC LIMIT 1"));
  assert.ok(worker.includes("JOIN gomogie_video_assets v ON v.id=a.video_id AND v.status='ready'"));
  assert.ok(worker.includes("og:video:type"));
  assert.ok(worker.includes('image="",imageType="",video=""'), "Image and video metadata must be initialized for every share route");
  assert.ok(worker.includes("video.other"));
  assert.ok(worker.includes(".preview-image,.preview-video{display:block;width:100%"));
  assert.ok(worker.includes("aspect-ratio:1200/630"));
  assert.ok(worker.includes("object-fit:contain"));
  assert.ok(!worker.includes("aspect-ratio:16/10"));
});

test("WhatsApp share images are served from the share host with public-only access and crawler-safe headers", () => {
  assert.ok(worker.includes("async function handleSocialShareMediaRoute(env,method,path)"));
  assert.ok(worker.includes("await env.MEDIA_BUCKET.head(asset.object_key)"), "Image route must answer HEAD requests");
  assert.ok(worker.includes("env.IMAGES.input(object.body)"), "Share image must be optimized from its R2 object");
  assert.match(config,/\[images\]\s+binding\s*=\s*"IMAGES"/);
  assert.ok(worker.includes('.transform({width:1200,height:630,fit:"scale-down"})'));
  assert.ok(worker.includes('.output({format:"image/jpeg",quality:70,anim:false})'));
  assert.ok(worker.includes("await caches.default.put(cacheKey,response.clone())"), "Optimized thumbnail must be cached");
  assert.ok(worker.includes('"content-disposition":"inline"'));
  assert.ok(worker.includes('"cross-origin-resource-policy":"cross-origin"'));
  assert.ok(worker.includes('"access-control-allow-origin":"*"'));
  assert.ok(worker.includes("p.visibility='public' AND u.status='active'"));
  assert.ok(worker.includes("a.media_type='image'"));
  assert.ok(worker.includes('image="https://share.hellogomogie.com/share/media/"+encodeURIComponent(media.media_id)'));
  assert.ok(worker.includes('imageType=media.mime_type||""'));
});
test("community previews only expose public community details and saved cover image", () => {
  assert.match(worker,/SELECT c\.name,c\.slug,c\.description,c\.visibility,c\.cover_image_url/);
  assert.match(worker,/if\(!row\|\|row\.visibility!==\"public\"\)return fallback\(\)/);
  assert.ok(worker.includes('row.cover_image_url||""'));
  assert.ok(frontend.includes('new URL(SHARE_BASE+"/share/community/"+encodeURIComponent(slug))'));
});
test("public playlist previews expose only verified Public playlists and their real cover art", () => {
  const route=worker.slice(worker.indexOf('}else if(kind==="playlist"){'),worker.indexOf('}else if(kind==="profile"){',worker.indexOf('}else if(kind==="playlist"){')));
  assert.ok(route.includes('if(!/^plshare-[a-f0-9]{36}$/.test(id))return fallback()'));
  assert.ok(route.includes("pp.visibility='public' AND pp.share_token=?"));
  assert.ok(route.includes("po.ownership_status='verified'"));
  assert.ok(route.includes("u.status='active'"));
  assert.ok(route.includes("playlist.tracks"));
  assert.ok(route.includes('track?.art'));
  assert.ok(route.includes('title=String(playlist.name||"Shared playlist").slice(0,100)+" · GomoGie Music"'));
  assert.ok(route.includes('target="https://hellogomogie.com/?page=music&playlist="+encodeURIComponent(row.share_token)'));
  assert.ok(route.includes('description=Number(tracks.length).toLocaleString("en")'));
});
test("compact Public playlist links reversibly encode the full 144-bit share token", () => {
  assert.ok(worker.includes("function decodeShortSharePlaylistToken(value)"));
  assert.ok(worker.includes('/^[A-Za-z0-9_-]{24}$/'));
  assert.ok(worker.includes("if(binary.length!==18)return \"\""));
  assert.ok(worker.includes('return "plshare-"+hex'));
  assert.ok(worker.includes('const shortPlaylistMatch=path.match('));
  assert.ok(worker.includes('([A-Za-z0-9_-]{24})'));
  const token="plshare-3d4953bcdf8c7dd6fa2ecc9215c29d00cf2e";
  const code=Buffer.from(token.slice(8),"hex").toString("base64url");
  assert.equal(code.length,24);
  assert.equal("plshare-"+Buffer.from(code,"base64url").toString("hex"),token);
  assert.ok(worker.includes('shortPlaylistToken?"/share/playlist/"+shortPlaylistToken:path'));
  assert.ok(worker.includes('else if(shortPlaylistToken)sharePath="/share/playlist/"+shortPlaylistToken'));
  assert.ok(worker.includes('handleSocialShareRoute(url,env,method,socialSharePath)'));
});
test("legacy Music playlist deep links resolve to the same public-only playlist preview", () => {
  assert.ok(worker.includes('target.searchParams.get("page")==="music"'));
  assert.ok(worker.includes('target.searchParams.get("playlist")||""'));
  assert.ok(worker.includes('sharePath="/share/playlist/"+encodeURIComponent(musicPlaylistToken)'));
  assert.ok(worker.includes('sharePath && /^\\/share\\/(post|community|profile|marketplace|playlist)'));
  assert.ok(worker.includes('handleSocialShareRoute(previewUrl,env,"GET",sharePath)'));
});
test("profile previews respect public profile visibility", () => {
  assert.match(worker,/if\(!row\|\|Number\(row\.is_private\|\|0\)\)return fallback\(\)/);
  assert.ok(frontend.includes('SHARE_BASE+"/share/profile/"+encodeURIComponent(profileAccount.handle||profileAccount.username||"")'));
});
test("feed and Reel share actions use crawler-readable post URLs", () => {
  assert.ok(frontend.includes('SHARE_BASE+"/share/post/"+encodeURIComponent(b.dataset.share)+"?v=20261204-5"'));
  assert.ok(frontend.includes('SHARE_BASE+"/share/post/"+encodeURIComponent(postId)'));
});
test("legacy GomoGie community, post and profile deep links resolve dynamic link-card metadata", () => {
  assert.ok(worker.includes('target.searchParams.get("community")'));
  assert.ok(worker.includes('requestedHash.match(/^#post-'));
  assert.ok(worker.includes('requestedHash.match(/^#profile-'));
  assert.ok(worker.includes('handleSocialShareRoute(previewUrl,env,"GET",sharePath)'));
  assert.ok(worker.includes('description:decodeMeta(meta("og:description"))'));
});

test("shared post deep links fetch the exact post and scroll it into view after session restoration", () => {
  assert.ok(frontend.includes('async function openSharedPostDeepLink()'));
  assert.ok(frontend.includes('match(/^#post-([0-9a-f-]{36})$/i)'));
  assert.ok(frontend.includes('apiRequest("/v1/posts/"+encodeURIComponent(postId))'));
  assert.ok(frontend.includes('posts.unshift(normalized)'));
  assert.ok(frontend.includes('document.getElementById("post-"+postId)'));
  assert.ok(frontend.includes('card.scrollIntoView({behavior:"smooth",block:"center"})'));
  assert.ok(frontend.includes("if(!notificationHandled)await openIncomingGomoGieLink()"));
});

test("share subdomain link previews resolve directly from public D1-backed share metadata", () => {
  assert.ok(worker.includes('const isShareHost=target.hostname.toLowerCase()==="share.hellogomogie.com"'));
  assert.ok(worker.includes('let sharePath=isShareHost?target.pathname:""'));
  assert.ok(worker.includes('handleSocialShareRoute(previewUrl,env,"GET",sharePath)'));
  assert.ok(worker.includes('gomogie-link-preview-cache-v3.invalid'));
  assert.ok(worker.includes('{"cache-control":"no-store"}'));
});
test("share preview pages keep crawler metadata and auto-open the exact app destination for people", () => {
  assert.ok(!worker.includes("http-equiv=\\\"refresh\\\""));
  assert.ok(!worker.includes("location.replace("));
  assert.ok(worker.includes('canonical" href="${safeShareUrl}"'));
  assert.ok(worker.includes("url.origin+url.pathname+url.search"), "Preserve cache-busting query in canonical and og:url");
  assert.ok(worker.includes('og:url" content="${safeShareUrl}"'));
  assert.ok(worker.includes("const crawler=/facebookexternalhit|facebot|whatsapp|twitterbot"));
  assert.ok(worker.includes("if(crawler)return"));
  assert.ok(worker.includes("window.location.assign(target)"));
  assert.ok(worker.includes('href="${safeTarget}"'), "Keep an explicit Open in GomoGie fallback link");
});

test("short post links resolve to the existing public post preview without a database mapping", () => {
  assert.ok(worker.includes("function decodeShortSharePostId(value)"));
  assert.ok(worker.includes("const socialSharePath=shortPostId?"));
  assert.ok(worker.includes('if(shortPostId)sharePath="/share/post/"+shortPostId'));
  assert.ok(frontend.includes("function encodeSharePostId(value)"));
  assert.ok(frontend.includes("function shortenShareUrl(value)"));
  assert.ok(frontend.includes('shareUrl=shortenShareUrl(url)||String(url||"")'));
  assert.ok(frontend.includes('class="gm-share-link-url"'));
  assert.ok(frontend.includes('navigator.share({title:"GomoGie Reel",url:shareUrl})'));
});

test("share artwork uses the exact official GomoGie wordmark paths", async () => {
  assert.ok(worker.includes("GomoGie-wordmark-transparent.svg"));
  assert.ok(frontend.includes("gomogie-facebook-share-v3.jpg"));
  assert.ok(!worker.includes("gomogie-facebook-share-v3.jpg"));
  assert.ok(!worker.includes("Official GomoGie branded share preview"));
  assert.ok(worker.includes('alt="GomoGie"'));
  assert.ok(worker.includes(".brand-logo{display:block"));
  assert.ok(!worker.includes('<span class="mark">G</span>'));
});
test("share landing page uses premium responsive visual hierarchy", () => {
  assert.ok(worker.includes("Connect · Share · Discover"));
  assert.ok(worker.includes("radial-gradient(ellipse at 50% 0%"));
  assert.ok(worker.includes("font-size:clamp(27px,4.5vw,43px)"));
  assert.ok(worker.includes("@media(max-width:520px)"));
  assert.ok(worker.includes("Discover the conversation on GomoGie"));
  assert.ok(worker.includes("prefers-reduced-motion:reduce"));
});
test("share metadata escapes user-controlled text and accepts only HTTP(S) image URLs", () => {
  assert.match(worker,/replace\(\/&\/g,"&amp;"\).*replace\(\/<\/g,"&lt;"\)/);
  assert.match(worker,/\["https:","http:"\]\.includes\(parsed\.protocol\)/);
  assert.ok(worker.includes("const safeTarget=String(target||"));
});

test("premium Facebook share artwork uses the official logo path geometry and 1200x630 layout", async () => {
  const artwork = await readFile(new URL("../../../assets/brand/gomogie-facebook-share-v3.svg", import.meta.url), "utf8");
  const official = await readFile(new URL("../../../assets/brand/GomoGie-wordmark-transparent.svg", import.meta.url), "utf8");
  assert.ok(artwork.includes('width="1200" height="630"'));
  assert.ok(artwork.includes("M 1202,290"));
  assert.ok(artwork.includes("M 1632,297"));
  assert.ok(official.includes("M 1202,290"));
  assert.ok(artwork.includes("Your people. Your moments."));
});

test("Marketplace share pages expose only active listings and exact listing metadata", () => {
 assert.ok(worker.includes("(post|community|profile|marketplace|playlist)"));
 assert.ok(worker.includes('kind==="marketplace"'));
 assert.ok(worker.includes("l.status='active' AND u.status='active'"));
 assert.ok(worker.includes("gomogie_marketplace_bids WHERE listing_id=?"));
 assert.ok(worker.includes('target="https://hellogomogie.com/?marketplace="+encodeURIComponent(row.listing_type)+"&listing="+encodeURIComponent(row.id)'));
 assert.equal(worker.includes('image=row.image_url||""'),false);
 assert.ok(worker.includes("sharePath && /^\\/share\\/(post|community|profile|marketplace|playlist)"));
});
test("Marketplace sharing offers native GomoGie post composition and copy-link actions", () => {
 const helper=frontend.slice(frontend.indexOf("async function shareMarketplaceListing("),frontend.indexOf("function marketplacePage(){",frontend.indexOf("async function shareMarketplaceListing(")));
 assert.ok(helper.includes('SHARE_BASE+"/share/marketplace/"+encodeURIComponent(item.id)'));
 assert.ok(helper.includes("Post to GomoGie"));
 assert.ok(helper.includes("data-copy-marketplace-link"));
 assert.ok(helper.includes('composerText.dispatchEvent(new Event("input",{bubbles:true}))'));
 assert.ok(!helper.includes("WhatsApp"));
 assert.ok(!helper.includes("Facebook"));
 assert.ok(!helper.includes("navigator.share"));
 assert.ok(frontend.includes("data-dialog-share"));
});

test("Marketplace share metadata converts stored relative media paths to absolute crawler-readable URLs", () => {
 assert.ok(worker.includes('new URL(String(row.image_url||""),url.origin)'));
 assert.ok(worker.includes('if(["https:","http:"].includes(listingImage.protocol))image=listingImage.href'));
 assert.equal(worker.includes('image=row.image_url||""'),false);
});


test("Marketplace share pages link to the exact listing and expose its real listing image metadata", () => {
 const route=worker.slice(worker.indexOf('}else if(kind==="marketplace"){'),worker.indexOf('}else if(kind==="profile"){',worker.indexOf('}else if(kind==="marketplace"){')));
 assert.ok(route.includes("l.id,l.title,l.description,l.listing_type,l.price_sen,l.image_url"));
 assert.ok(route.includes("l.status='active' AND u.status='active'"));
 assert.ok(route.includes('new URL(String(row.image_url||""),url.origin)'));
 assert.ok(route.includes('target="https://hellogomogie.com/?marketplace="+encodeURIComponent(row.listing_type)+"&listing="+encodeURIComponent(row.id)'));
 assert.ok(route.includes('image=listingImage.href'));
});

test("Universal deep links open the exact Marketplace, Community, Post and Profile destinations", () => {
 assert.ok(frontend.includes("async function openIncomingGomoGieLink()"));
 const resolver=frontend.slice(frontend.indexOf("async function openIncomingGomoGieLink()"),frontend.indexOf("async function loadGomoGieData()"));
 assert.ok(resolver.includes('url.searchParams.get("listing")'));
 assert.ok(resolver.includes('url.searchParams.get("community")'));
 assert.ok(resolver.includes('match(/^#post-([0-9a-f-]{36})$/i)'));
 assert.match(resolver,/profileMatch=String\(url\.hash\|\|\"\"\)\.match\(\/\^#profile-/);
 assert.ok(resolver.includes("openSharedPostDeepLink()"));
 assert.ok(resolver.includes("openSharedProfileDeepLink(profileMatch[1])"));
 assert.ok(resolver.includes("await openCommunity(community)"));
 assert.ok(frontend.includes("await openIncomingGomoGieLink()"), "Login must resume the pending destination");
});

test("Share this Reel caption uses the shared mention autocomplete and inserts selected usernames", () => {
  const shareStart=frontend.indexOf("async function showGomoShare");
  const shareEnd=frontend.indexOf("\nfunction findPostById",shareStart);
  assert.ok(shareStart>=0&&shareEnd>shareStart,"Share modal function must exist");
  const share=frontend.slice(shareStart,shareEnd);
  assert.ok(share.includes('id="gmShareMentionSuggestions"'),"Share caption must include its mention suggestions list");
  assert.ok(share.includes('bindMentionAutocomplete(layer.querySelector("#gmShareCaption"),layer.querySelector("#gmShareMentionSuggestions"))'),"Share caption must use the same autocomplete as the main post composer");
  assert.ok(share.includes('const payload={content,visibility:"public",shareFromPostId:post.id}'),"Mentioned caption must be submitted through the existing post API");
  assert.ok(frontend.includes('function bindMentionAutocomplete(input,dropdown,options={})'),"Shared mention selection must use the canonical autocomplete implementation");
});
