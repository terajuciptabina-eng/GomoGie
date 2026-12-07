import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const worker = await readFile(new URL("../src/index.js", import.meta.url), "utf8");
const migration = await readFile(new URL("../sql/0062_music_listen_together.sql", import.meta.url), "utf8");
const config = await readFile(new URL("../wrangler.toml", import.meta.url), "utf8");

test("Listen Together persists friends-only room ownership and one-time role tickets", () => {
  assert.match(migration, /CREATE TABLE IF NOT EXISTS gomogie_music_listen_rooms/);
  assert.match(migration, /host_user_id TEXT NOT NULL/);
  assert.match(migration, /tracks_json TEXT NOT NULL/);
  assert.match(migration, /CHECK\(status IN \('active','ended'\)\)/);
  assert.match(migration, /CREATE TABLE IF NOT EXISTS gomogie_music_listen_tickets/);
  assert.match(migration, /CHECK\(role IN \('host','listener'\)\)/);
  assert.match(migration, /token_hash TEXT PRIMARY KEY/);
});

test("Listen Together Worker requires accepted friendship and single-use socket tickets", () => {
  assert.match(worker, /gomogie_music_listen_rooms/);
  assert.match(worker, /friend_requests WHERE status='accepted'/);
  assert.match(worker, /DELETE FROM gomogie_music_listen_tickets WHERE token_hash=/);
  assert.match(worker, /listen-together/);
  assert.match(worker, /playback\.seek/);
  assert.match(worker, /listen_together_host_only/);
});

test("Listen Together can recover the authenticated host's existing active room", () => {
  assert.ok(worker.includes("roomId===\"current\""));
  assert.ok(worker.includes("WHERE host_user_id=? AND status='active' AND expires_at>?"));
  assert.ok(worker.includes("VALUES (?,?,?,'host',?,?)"));
  assert.ok(worker.includes('role:"host",ticket:token'));
  assert.ok(worker.includes("|current"));
});

test("Listen Together allows hosting verified Public playlists without changing playlist ownership", () => {
  assert.match(worker, /shareToken=typeof input\?\.shareToken==="string"/);
  assert.match(worker, /pp\.visibility='public' AND pp\.share_token=\?/);
  assert.match(worker, /playlist=Array\.isArray\(sharedPlaylists\)\?sharedPlaylists\.find/);
  assert.match(worker, /host_user_id/);
});

test("Listen Together reuses the existing Durable Object binding", () => {
  assert.match(config, /name = "MESSAGE_ROOMS"/);
  assert.match(config, /class_name = "GomoGieMessageRoom"/);
  assert.doesNotMatch(config, /LISTEN_TOGETHER_ROOMS/);
});

test("Listen Together invitations are host-authorized and limited to accepted Friends", () => {
  assert.ok(worker.includes("(join|ticket|end|invitations)"));
  assert.match(worker, /action==="invitations"&&method==="POST"/);
  assert.match(worker, /room\.host_user_id!==auth\.sub/);
  assert.match(worker, /friend_requests fr WHERE fr\.status='accepted'/);
  assert.match(worker, /listen_together_invite/);
  assert.match(worker, /notifyPushDevices\(env,person\.id/);
});

test("Listen Together exposes host-only invitation history with accepted Friend identity", () => {
  assert.match(worker, /action==="invitations"&&method==="GET"/);
  assert.match(worker, /n\.type='listen_together_invite'/);
  assert.match(worker, /Only the room host can view sent invitations/);
});

test("Listen Together Durable Object broadcasts named live participants and roster snapshots", () => {
  assert.match(worker, /onlineCount,participants/);
  assert.match(worker, /room\.listener\.joined[\s\S]*participant/);
  assert.match(worker, /room\.listener\.left[\s\S]*participant/);
  assert.match(worker, /displayName:participant\.displayName/);
});
