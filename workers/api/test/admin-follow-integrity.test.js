import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const worker = await readFile(new URL("../src/index.js", import.meta.url), "utf8");

test("successful login ensures every active account follows the designated GomoGie admin", () => {
  const loginStart = worker.indexOf('if (path === "/v1/auth/login" && method === "POST")');
  const loginEnd = worker.indexOf("\n  const publicCommentsRead", loginStart);
  assert.ok(loginStart >= 0 && loginEnd > loginStart, "login route must remain discoverable");
  const route = worker.slice(loginStart, loginEnd);
  assert.match(route, /UPDATE users SET status='active',updated_at=\? WHERE id=\?/);
  assert.match(route, /SELECT id FROM users WHERE username=\? COLLATE NOCASE AND status='active'/);
  assert.match(route, /bind\("GomoGie"\)/);
  assert.match(route, /INSERT INTO follows \(follower_id,following_id,status,created_at\) VALUES \(\?,\?, 'accepted', \?\) ON CONFLICT\(follower_id,following_id\) DO UPDATE SET status='accepted'/);
  assert.match(route, /bind\(user\.id, admin\.id, new Date\(\)\.toISOString\(\)\)\.run\(\)/);
  assert.match(route, /admin\.id !== user\.id/);
});

test("users cannot remove their follow relationship to the official GomoGie admin", () => {
  const start = worker.indexOf('if (followMatch && method === "DELETE")');
  const end = worker.indexOf("\n\n  if(path===", start);
  assert.ok(start >= 0 && end > start, "follow delete route must remain discoverable");
  const route = worker.slice(start, end);
  assert.match(route, /SELECT id FROM users WHERE username=\? COLLATE NOCASE AND status='active'/);
  assert.match(route, /bind\("GomoGie"\)/);
  assert.match(route, /target\.id === admin\.id/);
  assert.match(route, /error: "protected_follow"/);
  assert.match(route, /status: 403/);
  assert.match(route, /DELETE FROM follows WHERE follower_id=\? AND following_id=\?/);
  assert.doesNotMatch(route, /DELETE FROM follows[\s\S]*?WHERE follower_id=\? AND following_id=\? COLLATE NOCASE/);
});
