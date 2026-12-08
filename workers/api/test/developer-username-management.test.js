import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const worker = await readFile(new URL("../src/index.js", import.meta.url), "utf8");
const page = await readFile(new URL("../../../index.html", import.meta.url), "utf8");
const readme = await readFile(new URL("../README.md", import.meta.url), "utf8");

test("only Super Admin can change any account username through the Developer API", () => {
  const start = worker.indexOf('const userUsernameMatch=path.match');
  const end = worker.indexOf('const userStatusMatch=path.match', start);
  assert.ok(start >= 0 && end > start, "username route must be registered before the existing status route");
  const route = worker.slice(start, end);
  assert.match(route, /if\(admin\.role!=="super_admin"\)return json\(\{error:"insufficient_permissions"\},403\)/);
  assert.match(route, /SELECT id,username FROM users WHERE id=\?/);
  assert.match(route, /UPDATE users SET username=\?,updated_at=\? WHERE id=\?/);
  assert.match(route, /username=\? COLLATE NOCASE AND id<>\?/);
  assert.match(route, /developer\.user\.username_changed/);
  assert.match(route, /JSON\.stringify\(\{from:target\.username,to:username\}\)/);
  assert.doesNotMatch(route, /session_version\s*=|passwordVerify|target\.developer_role/);
});

test("Super Admin User Management exposes username change for every listed account", () => {
  assert.match(page, /developerRole==="super_admin"\?'<button type="button" data-user-username=/);
  assert.match(page, /\/v1\/developer\/users\/"+encodeURIComponent\(button\.dataset\.userUsername\)+"\/username/);
  assert.match(page, /showGomoPrompt\("Change member username"/);
  assert.match(page, /data-current-username/);
});

test("API documentation describes Super Admin username authority and audit behaviour", () => {
  assert.match(readme, /PATCH \/v1\/developer\/users\/:id\/username/);
  assert.match(readme, /case-insensitive uniqueness/);
  assert.match(readme, /preserves the account ID and relationships/);
  assert.match(readme, /old\/new usernames in the developer audit log/);
});
