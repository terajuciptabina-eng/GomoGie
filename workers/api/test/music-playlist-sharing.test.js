import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const frontend = await readFile(new URL("../../../index.html", import.meta.url), "utf8");

test("Music actions use the shared GomoGie icon registry", () => {
  const registryStart = frontend.indexOf("const GOMOGIE_ICON_PATHS={");
  const registryEnd = frontend.indexOf("\n};", registryStart);
  assert.ok(registryStart >= 0 && registryEnd > registryStart, "shared icon registry must exist");
  const registry = frontend.slice(registryStart, registryEnd);
  for (const icon of ["share", "copy", "play", "more"]) {
    assert.match(registry, new RegExp("\\b" + icon + ":"));
  }
  assert.match(frontend, /function gomogieIcon\(key,extraClass=""\)/);
  assert.match(frontend, /function navIcon\(key,extraClass=""\)\{\s*return gomogieIcon\(key,"nav-icon "\+extraClass\);/);
});

test("Owned and other users' Public playlists expose the same Share and Copy actions", () => {
  assert.match(frontend, /isPublic\?'<button type="button" data-share-playlist=/);
  assert.match(frontend, /data-share-playlist=\x27\+token\+\x27/);
  assert.match(frontend, /gomogieIcon\("share"\)\+'Share'/);
  assert.match(frontend, /gomogieIcon\("copy"\)\+'Copy link'/);
  assert.match(frontend, /data-public-playlist-play=\x27\+token\+\x27/);
  assert.match(frontend, /data-toggle-playlist-menu=\x27\+token\x27/);
  assert.doesNotMatch(frontend, /navIcon\("(?:external|copy|play|more)"\)/);
});

test("Share and Copy resolve the token against the server's Public-only endpoint", () => {
  assert.match(frontend, /async function resolveShareableMusicPlaylist\(idOrToken\)/);
  assert.match(frontend, /\^plshare-\[a-f0-9\]\{36\}\$/);
  assert.match(frontend, /apiRequest\("\/v1\/music\/playlists\/public\/"+encodeURIComponent\(token\)\)/);
  assert.match(frontend, /async function shareMusicPlaylist\(idOrToken\)[\s\S]*?resolveShareableMusicPlaylist\(idOrToken\)/);
  assert.match(frontend, /async function copyMusicPlaylistLink\(idOrToken\)[\s\S]*?resolveShareableMusicPlaylist\(idOrToken\)/);
  assert.match(frontend, /This playlist is unavailable or is no longer Public\./);
});

test("Playlist action icons keep a consistent compact touch layout", () => {
  assert.match(frontend, /\.music-playlist-menu button\{display:inline-flex;align-items:center;gap:7px/);
  assert.match(frontend, /\.music-playlist-menu button svg\{display:block;width:15px;height:15px;flex:0 0 15px/);
});
