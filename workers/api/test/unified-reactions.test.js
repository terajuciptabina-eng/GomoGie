import test from "node:test";
import assert from "node:assert/strict";
import vm from "node:vm";
import { readFile } from "node:fs/promises";

const worker = await readFile(new URL("../src/index.js", import.meta.url), "utf8");
const migration = await readFile(new URL("../sql/0059_comment_reactions.sql", import.meta.url), "utf8");
const frontend = await readFile(new URL("../../../index.html", import.meta.url), "utf8");
const serviceWorker = await readFile(new URL("../../../sw.js", import.meta.url), "utf8");
const deployment = await readFile(new URL("../../../.github/workflows/cloudflare-worker.yml", import.meta.url), "utf8");
const workerCheck = await readFile(new URL("../../../.github/workflows/worker-check.yml", import.meta.url), "utf8");

test("Home and Following feed return the authenticated user's canonical post reaction", () => {
  assert.match(worker, /const select = "SELECT p\.id[\s\S]*?SELECT reaction_type FROM reactions mine WHERE mine\.post_id=p\.id AND mine\.user_id=\?\) AS my_reaction/);
  assert.ok(worker.includes(".bind(viewerId,...audienceBinds,...changedIds).all()"));
  assert.ok(worker.includes(".bind(viewerId,...audienceBinds,limit,offset).all()"));
  assert.ok(worker.includes("myReaction: row.my_reaction || null"));
  assert.ok(frontend.includes("myReaction=item.myReaction||null"));
  assert.ok(frontend.includes("if(myReaction)liked.add(id);else liked.delete(id)"));
});

test("post Like and Unlike return server-confirmed state and count", () => {
  assert.ok(worker.includes("myReaction:type, reactionCount:Number(count?.count||0)"));
  assert.ok(worker.includes("myReaction:null, reactionCount:Number(count?.count||0)"));
  assert.ok(worker.includes("ON CONFLICT(user_id,post_id) DO UPDATE SET reaction_type=excluded.reaction_type"));
});

test("post reaction UI uses one guarded handler across Home, Watch and Community", () => {
  assert.ok(frontend.includes("async function togglePostReaction(postId,button=null,additionalPosts=[])"));
  assert.ok(frontend.includes("reactionRequests.has(id)"));
  assert.ok(frontend.includes('document.querySelectorAll("[data-like]")'));
  assert.ok(frontend.includes('document.querySelectorAll("[data-watch-like]")'));
  assert.ok(frontend.includes('document.querySelectorAll("[data-community-react]")'));
  assert.ok(frontend.includes('await togglePostReaction(b.dataset.watchLike,b)'));
  assert.ok(frontend.includes('await togglePostReaction(post.id,button,[post])'));
  assert.ok(frontend.includes('p.myReaction!==undefined?Boolean(p.myReaction):liked.has(String(p.id))'));
  assert.ok(frontend.includes("p.serverVerified?0:(isLiked?1:0)"));
  assert.ok(frontend.includes("p.serverVerified?0:(liked.has(p.id)?1:0)"));
});

test("server-backed post Like uses the API regardless of ID format; only synthetic posts stay local", () => {
  const helper = frontend.match(/function isLocalOnlyPost\(post\)\{[^}]+\}/)?.[0];
  assert.ok(helper, "The local-only decision must be an explicit, testable rule.");
  const sandbox = {};
  vm.runInNewContext(helper + "; this.isLocalOnlyPost = isLocalOnlyPost;", sandbox);
  assert.equal(sandbox.isLocalOnlyPost({ id: "legacy-post-id", serverVerified: true, isSynthetic: false }), false);
  assert.equal(sandbox.isLocalOnlyPost({ id: "not-a-uuid", isSynthetic: false }), false);
  assert.equal(sandbox.isLocalOnlyPost({ id: "demo-post-1", isSynthetic: true }), true);
  assert.ok(frontend.includes("if(isLocalOnlyPost(post))"));
  assert.ok(frontend.includes("await togglePostReaction(id,button,post?[post]:[])"));
  assert.ok(!frontend.includes("isLive=post&&/^[0-9a-f]{8}"));
});

test("confirmed Like state synchronizes Home, Following, Profile posts and mentions", () => {
  assert.ok(frontend.includes("Array.from(profilePostsByUser.values())"));
  assert.ok(frontend.includes("Array.from(profileMentionsByUser.values())"));
  assert.ok(frontend.includes("const post=findPostById(id)||additionalPosts.find(item=>String(item?.id)===id)||null;"));
  assert.ok(frontend.includes('aria-pressed="'+(isLiked?"true":"false")+'"'));
});

test("comments API returns per-comment and per-reply reaction state", () => {
  assert.ok(worker.includes("FROM comment_reactions cr WHERE cr.comment_id=c.id"));
  assert.ok(worker.includes("mine.comment_id=c.id AND mine.user_id=?"));
  assert.ok(worker.includes("reactionCount:Number(row.reaction_count||0), myReaction:row.my_reaction||null"));
});

test("comment reactions are unique, authenticated, visibility-checked and idempotent", () => {
  assert.ok(worker.includes("const commentReactionMatch = path.match"));
  assert.ok(worker.includes("communityPostAccess(postId,auth.sub)"));
  assert.ok(worker.includes("ON CONFLICT(comment_id,user_id) DO UPDATE SET reaction_type=excluded.reaction_type"));
  assert.ok(worker.includes("DELETE FROM comment_reactions WHERE comment_id=? AND user_id=?"));
  assert.ok(worker.includes("reactionCount:Number(count?.count||0)"));
  assert.ok(migration.includes("PRIMARY KEY (comment_id,user_id)"));
  assert.ok(migration.includes("REFERENCES comments(id) ON DELETE CASCADE"));
  assert.ok(migration.includes("REFERENCES users(id) ON DELETE CASCADE"));
  assert.ok(migration.includes("trg_comment_reactions_cleanup"));
});

test("thread replies and Community comments expose the same Like toggle", () => {
  assert.ok(frontend.includes("data-comment-react="));
  assert.ok(frontend.includes("toggleCommentReaction(reactionButton.dataset.commentReact,items,reactionButton)"));
  assert.ok(frontend.includes("toggleCommentReaction(button.dataset.commentReact,comments,button)"));
  assert.ok(frontend.includes("commentReactionRequests.has(id)"));
  assert.ok(frontend.includes("community-comment-reaction"));
});

test("production applies the additive comment reaction schema before Worker deployment", () => {
  assert.ok(deployment.includes("sql/0059_comment_reactions.sql"));
  assert.ok(deployment.includes("name='comment_reactions'"));
  assert.ok(deployment.includes('schema_state" = "4,2,1"'));
  assert.ok(deployment.indexOf("Apply per-comment reaction schema") < deployment.indexOf("Deploy Worker before checking existing Push keys"));
  assert.ok(workerCheck.includes("sql/0059_comment_reactions.sql"));
  assert.ok(workerCheck.indexOf("Apply per-comment reaction schema") < workerCheck.indexOf("Deploy Worker to Cloudflare"));
});

test("Pages service worker cache is advanced for the unified reaction frontend", () => {
  assert.match(serviceWorker, /^const CACHE_NAME=CACHE_PREFIX\+"v77";$/m);
});


test("unliked comments and replies render an outline heart from server reaction state", () => {
  assert.ok(frontend.includes("comment.myReaction?'♥':'♡'"));
  assert.ok(frontend.includes("c.myReaction?'♥':'♡'"));
  assert.ok(frontend.includes("comment.myReaction?'true':'false'"));
  assert.ok(frontend.includes("c.myReaction?'true':'false'"));
});
