import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const worker = await readFile(new URL("../src/index.js", import.meta.url), "utf8");
const migration = await readFile(new URL("../sql/0053_community_discovery_categories.sql", import.meta.url), "utf8");
const richMigration = await readFile(new URL("../sql/0056_community_rich_feed.sql", import.meta.url), "utf8");
const frontend = await readFile(new URL("../../../index.html", import.meta.url), "utf8");

test("public community reads retain optional authenticated viewer membership context", () => {
  assert.ok(worker.includes('const publicCommunityRead = method === "GET"'));
  assert.ok(worker.includes('const optionalCommunityAuth = publicCommunityRead && !!request.headers.get("Authorization");'));
  assert.ok(worker.includes('optionalNewsAuth || optionalCommunityAuth'));
  assert.ok(worker.includes('const viewerId=auth?.sub||"";'));
  assert.ok(worker.includes('membershipStatus:mine?.status||null'));
  assert.ok(worker.includes('if(!isMember)return json({error:"membership_required",message:"Join this community before publishing a post."},403);'));
});

test("community posts support @mentions for active members with exact-post notifications", () => {
  assert.ok(worker.includes('url.searchParams.get("community")'));
  assert.ok(worker.includes("cm.community_id=? AND cm.user_id=u.id AND cm.status='active'"));
  assert.ok(worker.includes("mention_requires_community_membership"));
  assert.ok(worker.includes('type:"mention",preview:content.slice(0,120)'));
  assert.ok(frontend.includes("communityPostMentionSuggestions"));
  assert.ok(frontend.includes("{community:slug}"));
});
test("community posts render clickable hashtags and member mentions", () => {
  assert.ok(frontend.includes("data-open-hashtag"));
  assert.ok(frontend.includes("data-open-profile-username"));
  assert.ok(frontend.includes("postTextHtml(p.content)"));
});
test("community discovery supports validated categories and stable sort modes", () => {
  assert.ok(migration.includes("ADD COLUMN category TEXT NOT NULL DEFAULT 'General'"));
  assert.ok(worker.includes('url.searchParams.get("category")'));
  assert.ok(worker.includes('url.searchParams.get("sort") === "newest"'));
  assert.ok(worker.includes("validCategories"));
  assert.ok(worker.includes("category:c.category||"));
});

test("community directory exposes category and sort controls", () => {
  assert.ok(frontend.includes("communityCategoryFilter"));
  assert.ok(frontend.includes("communitySort"));
  assert.ok(frontend.includes("community-category-chip"));
  assert.ok(frontend.includes("communityMembershipFilter"));
  assert.ok(frontend.includes("name=\"coverImageUrl\""));
});

test("community management APIs enforce membership and owner/moderator boundaries", () => {
  assert.match(worker, /mine\?\.status==="banned"[\s\S]*?community_membership_blocked/);
  assert.match(worker, /c\.visibility IN \('public','approval'\)/);
  assert.match(worker, /if\(!action&&method==="GET"\)/);
  assert.match(worker, /target\.membership_role==="moderator"&&community\.owner_id!==auth\.sub/);
  assert.match(worker, /method==="DELETE"[\s\S]*?DELETE FROM community_members/);
  assert.match(worker, /action==="rules"&&actionId&&\(method==="PATCH"\|\|method==="DELETE"\)/);
  assert.match(worker, /action==="events"&&actionId&&\(method==="PATCH"\|\|method==="DELETE"\)/);
  assert.match(worker, /action==="posts"&&actionId&&\(method==="PATCH"\|\|method==="DELETE"\)/);
});

test("private community posts are not published to the public feed", () => {
  assert.match(worker, /postVisibility=community\.visibility==="public"\?"public":"private"/);
  assert.match(worker, /community\.visibility==="public"&&visibility!=="public"[\s\S]*?UPDATE posts SET visibility='private'/);
});

test("community frontend exposes complete owner, member and content management", () => {
  for (const marker of [
    "communitySettingsForm","communityEditToggle","data-rule-edit","data-rule-delete",
    "data-event-edit","data-event-delete","data-post-edit","data-post-delete",
    "data-post-report","data-member-ban","data-member-restore"
  ]) assert.ok(frontend.includes(marker), `Missing Communities control: ${marker}`);
  assert.ok(frontend.includes("Your request has been sent for approval."));
  assert.ok(frontend.includes("Membership restricted"));
});

test("starter community copy is migrated to English without replacing existing records", async () => {
  const { readFile } = await import("node:fs/promises");
  const english = await readFile(new URL("../sql/0055_community_english_content.sql", import.meta.url), "utf8");
  assert.ok(english.includes("Home Renovation Malaysia"));
  assert.ok(english.includes("Kelantan Community"));
  assert.ok(english.includes("Be respectful"));
  assert.ok(english.includes("Share responsibly"));
  assert.ok(english.includes("WHERE slug='rumah-renovasi-malaysia'"));
});

test("My Communities filters include pending private-community requests without exposing them in the public directory", () => {
  assert.ok(worker.includes('url.searchParams.get("membership")'));
  assert.match(worker, /\?='pending' AND EXISTS\(SELECT 1 FROM community_members mine WHERE mine\.community_id=c\.id AND mine\.user_id=\? AND mine\.status='pending'\)/);
  const directoryQueryStart = worker.indexOf('const rows = await env.DB.prepare(\n      "SELECT c.id');
  const directoryQueryEnd = worker.indexOf(").all();", directoryQueryStart) + 1;
  const directoryQuery = worker.slice(directoryQueryStart, directoryQueryEnd);
  assert.equal((directoryQuery.match(/\?/g) || []).length, 20, "community directory SQL placeholders must match all 20 bound values");
  assert.ok(directoryQuery.includes(".bind(viewerId,viewerId,membership,membership,viewerId,viewerId,membership,viewerId,q,q,q,category,category,membership,membership,viewerId,membership,viewerId,membership,viewerId)"));
});

test("community share links open the exact community after sign-in", () => {
  assert.ok(frontend.includes('new URL(SHARE_BASE+"/share/community/"+encodeURIComponent(slug))'));
  assert.ok(frontend.includes('url.searchParams.get("community")'));
  assert.ok(frontend.includes('await openCommunity(community)'));
  assert.ok(frontend.includes("if(!currentUser){openAuth();return true}"));
  assert.ok(frontend.includes("await openIncomingGomoGieLink()"));
});

test("community feed supports member-only rich media posts, reactions, comments, polls and pinning", () => {
  assert.ok(richMigration.includes("ALTER TABLE community_posts ADD COLUMN is_pinned"));
  assert.ok(richMigration.includes("CREATE TABLE IF NOT EXISTS community_post_polls"));
  assert.ok(richMigration.includes("CREATE TABLE IF NOT EXISTS community_poll_votes"));
  assert.ok(worker.includes("communityPostAccess"));
  assert.ok(worker.includes("communityPollVoteMatch"));
  assert.ok(worker.includes("gomogie_post_attachments"));
  assert.ok(worker.includes("UPDATE community_posts SET is_pinned"));
  assert.ok(frontend.includes("communityPostMedia"));
  assert.ok(frontend.includes("communityPollQuestion"));
  assert.ok(frontend.includes("data-community-comment"));
  assert.ok(frontend.includes("data-community-react"));
  assert.ok(frontend.includes("data-community-pin"));
});
