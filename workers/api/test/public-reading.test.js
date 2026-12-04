import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const worker = await readFile(new URL("../src/index.js", import.meta.url), "utf8");
const frontend = await readFile(new URL("../../../index.html", import.meta.url), "utf8");

test("anonymous visitors can read active Marketplace listings without enabling private Marketplace APIs", () => {
  assert.ok(worker.includes('const publicMarketplaceListRead = method === "GET" && path === "/v1/marketplace" && url.searchParams.get("mine") !== "1"'));
  assert.ok(worker.includes('const publicMarketplaceDetailRead = method === "GET" && /^\\/v1\\/marketplace\\/[0-9a-f-]+$/i.test(path)'));
  assert.ok(worker.includes("!publicMarketplaceListRead && !publicMarketplaceDetailRead"));
  assert.ok(worker.includes("const viewerId=auth?.sub||\"\";"));
  assert.ok(worker.includes(".bind(viewerId,mine?1:0,viewerId,mine?1:0,type,type"));
  assert.ok(worker.includes("u.status='active' AND ((?=1 AND l.seller_id=?) OR (?=0 AND l.status='active'))"));
  assert.ok(worker.includes('if(!auth&&(listing.status!=="active"||!seller))return json({error:"listing_not_found"},404)'));
  assert.ok(worker.includes("const visibleBids=auth?(bids.results||[]):"));
});

test("anonymous Marketplace visitors can browse and open a listing, while buying, bidding and account actions still require sign-in", () => {
  const start=frontend.indexOf("function marketplacePage(){");
  const end=frontend.indexOf("async function loadDiscoverCommunityHighlights()",start);
  const page=frontend.slice(start,end);
  assert.ok(page.includes('if(!currentUser&&requestedMode!=="all")'));
  assert.ok(page.includes("void load();"));
  assert.ok(!page.includes('Sign in to browse and use Marketplace.'));
  assert.ok(page.includes('data-dialog-signin'));
  assert.ok(page.includes('if(!currentUser){openAuth();return;}'));
  assert.ok(page.includes('if(!currentUser){openAuth();return;}'));
  assert.ok(page.includes('try{const saved=!item.isFavourite;'));
  assert.ok(page.includes('if(!currentUser){openDetails(item);return;}if(item.type==="fixed"'));
  assert.ok(page.includes('if(!currentUser){openAuth();return;}mode="orders"'));
  assert.ok(page.includes('if(!currentUser){openAuth();return;}mode="mine"'));
});

test("public post deep links are readable anonymously but non-public posts remain private", () => {
  assert.ok(worker.includes('const publicPostRead = method === "GET" && /^\\/v1\\/posts\\/[0-9a-f-]+$/i.test(path)'));
  assert.ok(worker.includes("!publicPostRead"));
  assert.ok(worker.includes("communityPostAccess(post.id,viewerId)"));
  assert.ok(worker.includes("post.user_id === viewerId || post.visibility === \"public\""));
  assert.ok(worker.includes("if (!canView) return json({error:\"post_not_found\""));
  assert.ok(frontend.includes('apiRequest("/v1/posts/"+encodeURIComponent(postId))'));
  assert.ok(frontend.includes("async function openSharedPostDeepLink()"));
});

test("public community discovery and posts are visible anonymously without exposing approval or private communities", () => {
  assert.ok(worker.includes("const publicCommunityRead = method === \"GET\""));
  assert.ok(worker.includes("(?='' AND c.visibility='public')"));
  assert.ok(worker.includes("(?<>'' AND c.visibility IN ('public','approval'))"));
  assert.ok(worker.includes('if(community.visibility!=="public"&&community.owner_id!==viewerId&&!isMember&&action!=="join")'));
  assert.ok(worker.includes('.bind(viewerId,community.id).all()'));
  assert.ok(frontend.includes('c.owner?.id===currentUser?.id'));
  const resolver=frontend.slice(frontend.indexOf("async function openIncomingGomoGieLink()"),frontend.indexOf("async function loadGomoGieData()"));
  assert.ok(resolver.includes("await openCommunity(community);return true;"));
  assert.ok(!resolver.includes('if(!currentUser){openAuth();return true}'));
});
