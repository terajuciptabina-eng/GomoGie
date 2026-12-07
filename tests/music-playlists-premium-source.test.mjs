import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import vm from "node:vm";

const html = await readFile(new URL("../index.html", import.meta.url), "utf8");

test("Music page uses the approved Premium Dark playlist layout", () => {
  assert.match(html, /class="music-playlist-library"/);
  assert.match(html, /id="musicPlaylistHeading">My Playlists/);
  assert.match(html, /Manage your music playlists/);
  assert.match(html, /id="musicPlaylistSearch"/);
  assert.match(html, /id="musicCreatePlaylist"/);
  assert.match(html, /id="musicPlaylistCreatePanel"/);
  assert.match(html, /id="musicCreatePlaylistConfirm"/);
  assert.match(html, /id="music-playlists-premium-dark"/);
  assert.match(html, /radial-gradient\(ellipse at 82% 4%/);
});

test("Playlist cards stay compact, single-column and responsive", () => {
  const css = html.match(/<style id="music-playlists-premium-dark">([\s\S]*?)<\/style>/)?.[1] || "";
  assert.match(css, /\.music-playlists\{display:grid;grid-template-columns:minmax\(0,1fr\)/);
  assert.match(css, /\.music-playlist-summary\{display:grid;grid-template-columns:76px minmax\(0,1fr\) auto/);
  assert.match(css, /\.music-playlist-cover\{display:block;width:76px;height:76px/);
  assert.match(css, /@media\(max-width:700px\)/);
  assert.match(css, /@media\(max-width:390px\)/);
  assert.match(css, /\.music-playlist-visibility\.is-private/);
  assert.match(css, /\.music-playlist-visibility:before/);
});

test("Playlist search and creation are wired without changing ownership flow", () => {
  assert.match(html, /musicPlaylistFilter=""/);
  assert.match(html, /musicPublicPlaylists\.filter\(matchesPlaylist\)/);
  assert.match(html, /playlistSearch\?\.addEventListener\("input"/);
  assert.match(html, /registerAndCreateMusicPlaylist\(name\)/);
  assert.match(html, /musicPlaylistCreatePanel/);
  assert.match(html, /data-playlist-public-tap/);
  assert.match(html, /data-copy-playlist/);
  assert.match(html, /data-share-playlist/);
});

test("Every Public playlist can be shared regardless of ownership; Private playlists cannot", () => {
  assert.ok(html.includes("function findShareableMusicPlaylist(idOrToken)"));
  assert.ok(html.includes("[...musicPlaylists,...musicPublicPlaylists"));
  assert.ok(html.includes('item?.visibility==="public"'));
  assert.ok(html.includes("async function shareMusicPlaylistToPost(idOrToken)"));
  const shareFunction = html.slice(html.indexOf("async function shareMusicPlaylistToPost"), html.indexOf("async function openSharedMusicPlaylist"));
  assert.doesNotMatch(shareFunction, /isMusicPlaylistOwner/);
  const copyFunction = html.slice(html.indexOf("async function copyMusicPlaylistLink"), html.indexOf("async function openSharedMusicPlaylist"));
  assert.doesNotMatch(copyFunction, /isMusicPlaylistOwner/);
  assert.ok(html.includes("data-toggle-public-playlist-menu"));
  assert.ok(html.includes('data-share-playlist="'+token+'">Share to post'));
  assert.ok(html.includes('data-copy-playlist="'+token+'">Copy link'));
});

test("Existing music playback modes remain in the source", () => {
  assert.match(html, /music-player-dock\.video-mode/);
  assert.match(html, /music-player-dock\.youtube-compact-mode/);
  assert.match(html, /music-player-reopen/);
  assert.match(html, /function playMusicPlaylist\(id\)/);
  assert.match(html, /function playNextMusic\(/);
});


test("Playlist Share to post opens Home and seeds a draft; Copy link has a click handler", () => {
  assert.match(html, /function shareMusicPlaylistToPost\(id\)[\s\S]*?active="home";[\s\S]*?render\(\);[\s\S]*?requestAnimationFrame\(/);
  assert.match(html, /field\.value=draft/);
  assert.match(html, /root\.querySelectorAll\("\[data-share-playlist\]"\)[\s\S]*?shareMusicPlaylistToPost/);
  assert.match(html, /function copyMusicPlaylistLink\(id\)[\s\S]*?navigator\.clipboard\?\.writeText/);
  assert.match(html, /root\.querySelectorAll\("\[data-copy-playlist\]"\)[\s\S]*?copyMusicPlaylistLink/);
  assert.match(html, /document\.execCommand\("copy"\)/);
  assert.match(html, /Only Public playlists have a shareable link/);
});

test("Music mobile canvas and bottom navigation use the Premium Dark surface", () => {
  const css = html.match(/<style id="music-playlists-premium-dark">([\s\S]*?)<\/style>/)?.[1] || "";
  assert.match(css, /body:has\(\.music-page\)\{background:#07131a!important/);
  assert.match(css, /\.layout:has\(\.music-page\)\{margin:0 auto!important;padding:0 0/);
  assert.match(css, /body:has\(\.music-page\) \.mobile-nav\{background:rgba\(10,24,33,\.96\)!important/);
  assert.match(css, /body:has\(\.music-page\) \.mobile-nav button\.active\{color:#35e1d0!important/);
});

test("Inline JavaScript remains syntactically valid", () => {
  const scripts = [...html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/gi)];
  let parsed = 0;
  for (const [, attributes, source] of scripts) {
    if (!source.trim() || /type=["']application\/(?:ld\+)?json["']/i.test(attributes)) continue;
    new vm.Script(source, { filename: "index.html:inline-script" });
    parsed++;
  }
  assert.ok(parsed > 0, "Expected at least one inline JavaScript block to validate.");
});
