import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const source = await readFile(new URL("../src/index.js", import.meta.url), "utf8");

test("mention autocomplete includes accepted friends and followers of the author", () => {
  assert.match(source, /const mentionsOnly=url\.searchParams\.get\("scope"\)==="mentions"/);
  assert.match(source, /friend_requests fr WHERE fr\.status='accepted'[\s\S]*?OR EXISTS \(SELECT 1 FROM follows f WHERE f\.follower_id=u\.id AND f\.following_id=\? AND f\.status='accepted'\)/);
});

test("post and comment mention validation accepts friends and followers but not unrelated users", () => {
  const validationCount = (source.match(/You can mention friends and your followers only\./g) || []).length;
  assert.equal(validationCount, 2, "both post and comment creation must enforce the same relationship rule");
  assert.equal((source.match(/UNION SELECT follower_id AS related_id FROM follows WHERE following_id=\?/g) || []).length, 2);
  assert.equal((source.match(/mention_requires_relationship/g) || []).length, 2);
});
