import assert from "node:assert/strict";
import { test } from "node:test";
import { readFile } from "node:fs/promises";

const worker = await readFile(new URL("../src/index.js", import.meta.url), "utf8");
const frontend = await readFile(new URL("../../../index.html", import.meta.url), "utf8");

test("playlist registration is included in the protected authentication routes", () => {
  assert.match(worker, /const musicPlaylistRegistrationRequest = method === "POST" && path === "\/v1\/music\/playlists\/register";/);
  assert.match(worker, /communityRequest \|\| musicPlaylistVisibilityRequest \|\| musicPlaylistRegistrationRequest \|\| newsPreferencesRequest/);
});

test("playlist registration rejects unauthenticated requests and binds ownership to the verified account", () => {
  const start = worker.indexOf('if (path === "/v1/music/playlists/register" && method === "POST")');
  const end = worker.indexOf('\n  if (path === "/v1/music/playlists" && auth && method === "PUT")', start);
  assert.ok(start >= 0 && end > start, "playlist registration handler must remain discoverable");
  const handler = worker.slice(start, end);
  assert.match(handler, /if \(!auth\) return json\(\{error:"unauthorized"\},401\)/);
  assert.match(handler, /typeof input\.id!=="string"/);
  assert.match(handler, /typeof input\.name!=="string"/);
  assert.match(handler, /\.bind\(input\.id,auth\.sub,now\)/);
  assert.match(handler, /\.bind\(auth\.sub,input\.id,now\)/);
  assert.match(handler, /ownerId:auth\.sub/);
});

test("Add to playlist creates through the protected registration API before adding the selected track", () => {
  assert.match(frontend, /apiRequest\("\/v1\/music\/playlists\/register",\{method:"POST",body:JSON\.stringify\(\{id,name\}\)\}\)/);
  assert.match(frontend, /result\.ownerId!==userId/);
  assert.match(frontend, /modal\.querySelector\("#musicPlaylistPickerCreate"\)\.addEventListener\("submit",async e=>\{[\s\S]*?registerAndCreateMusicPlaylist\(name\)[\s\S]*?addMusicToPlaylist\(musicPendingPlaylistTrack,playlist\.id\)/);
});
