import assert from "node:assert/strict";
import { test } from "node:test";
import { readFile } from "node:fs/promises";

const worker = await readFile(new URL("../src/index.js", import.meta.url), "utf8");
const frontend = await readFile(new URL("../../../index.html", import.meta.url), "utf8");

test("D1 authentication lookup failures are not classified as invalid JWTs", () => {
  const start = worker.indexOf("async function authenticate(request, env, diagnostic = null)");
  const end = worker.indexOf("\nasync function readJson", start);
  assert.ok(start >= 0 && end > start, "authenticate function must remain discoverable");
  const authenticate = worker.slice(start, end);
  assert.match(authenticate, /let account;[\s\S]*?try\s*\{[\s\S]*?env\.DB\.prepare\([\s\S]*?catch\s*\{\s*return reject\("auth_service_unavailable"\)/);
  assert.match(authenticate, /catch\s*\{\s*return reject\("token_parse_or_verification_error"\);\s*\}/);
});

test("auth infrastructure failures return 503 so clients preserve valid tokens", () => {
  assert.match(worker, /authDiagnostic\.reason === "jwt_secret_unavailable" \|\| authDiagnostic\.reason === "auth_service_unavailable"/);
  assert.match(worker, /unavailable \? 503 : 401/);
  assert.match(worker, /Your saved session has been preserved/);
});

test("frontend only deletes a token for an explicit definitive authentication failure", () => {
  assert.match(frontend, /const definitiveAuthFailures=new Set\(\[[\s\S]*?"token_expired"[\s\S]*?"session_revoked"[\s\S]*?\]\)/);
  assert.match(frontend, /const invalidSession=error\.status===401&&definitiveAuthFailures\.has\(error\.code\)/);
  assert.doesNotMatch(frontend, /if\(error\.status===401\)\s*\{\s*await clearToken\(\)/);
});

test("session recovery retries after startup when the app returns online or foregrounded", () => {
  assert.match(frontend, /async function retrySessionRestore\(\)[\s\S]*?!sessionRestoreComplete[\s\S]*?!navigator\.onLine/);
  assert.match(frontend, /document\.addEventListener\("visibilitychange",\(\)=>\{if\(document\.visibilityState==="visible"\)\{void refreshFeedDelta\(\);if\(!currentUser\)void retrySessionRestore\(\)\}\}\)/);
  assert.match(frontend, /window\.addEventListener\("online",\(\)=>\{updateConnectionState\(\);void refreshFeedDelta\(\);if\(!currentUser\)void retrySessionRestore\(\)\}\)/);
});

test("login fails clearly if the browser cannot persist the session token", () => {
  assert.match(frontend, /const tokenPersisted=await saveToken\(result\.accessToken\);if\(!tokenPersisted\)throw new Error\("This browser could not save your session securely/);
});
