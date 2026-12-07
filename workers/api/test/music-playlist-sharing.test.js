import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const frontend = await readFile(new URL("../../../index.html", import.meta.url), "utf8");

test("Music actions use the shared GomoGie icon registry", () => {
  const registryStart = frontend.indexOf("const GOMOGIE_ICON_PATHS={");
  const registryEnd = frontend.indexOf("\n};", registryStart);
  assert.ok(registryStart >= 0 && registryEnd > registryStart, "shared icon registry must exist");
  const registry = frontend.slice(registryStart, registryEnd);
  for (const icon of ["share", "copy", "play", "more"]) assert.match(registry, new RegExp("\\b" + icon + ":"));
  assert.match(frontend, /function gomogieIcon\(key,extraClass="",size=20\)/);
  assert.match(frontend, /function navIcon\(key,extraClass=""\)\{\s*return gomogieIcon\(key,"nav-icon "\+extraClass,22\);/);
});

test("Owned and other users Public playlists expose Share and Copy actions with canonical icons", () => {
  assert.match(frontend, /isPublic\?\x27/);
  assert.ok(frontend.includes("data-share-playlist="));
  assert.ok(frontend.includes("data-public-playlist-play="));
  assert.ok(frontend.includes("data-toggle-playlist-menu="));
  assert.ok(frontend.includes('gomogieIcon("share")'));
  assert.ok(frontend.includes('gomogieIcon("copy")'));
  assert.ok(frontend.includes('gomogieIcon("play")'));
  assert.ok(frontend.includes('gomogieIcon("more")'));
  assert.doesNotMatch(frontend, /navIcon\("(?:external|copy|play|more)"\)/);
});

test("Share and Copy resolve the token against the server Public-only endpoint", () => {
  assert.match(frontend, /async function resolveShareableMusicPlaylist\(idOrToken\)/);
  assert.match(frontend, /\^plshare-\[a-f0-9\]\{36\}\$/);
  assert.match(frontend, /apiRequest\("\/v1\/music\/playlists\/public\/"\+encodeURIComponent\(token\)\)/);
  assert.match(frontend, /async function shareMusicPlaylist\(idOrToken\)[\s\S]*?resolveShareableMusicPlaylist\(idOrToken\)/);
  assert.match(frontend, /async function copyMusicPlaylistLink\(idOrToken\)[\s\S]*?resolveShareableMusicPlaylist\(idOrToken\)/);
  assert.match(frontend, /This playlist is unavailable or is no longer Public\./);
});

test("Playlist action icons keep a consistent compact touch layout", () => {
  assert.match(frontend, /\.music-playlist-menu button\{display:inline-flex;align-items:center;gap:7px/);
  assert.match(frontend, /\.music-playlist-menu button svg\{display:block;width:15px;height:15px;flex:0 0 15px/);
});
