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

test("Existing music playback modes remain in the source", () => {
  assert.match(html, /music-player-dock\.video-mode/);
  assert.match(html, /music-player-dock\.youtube-compact-mode/);
  assert.match(html, /music-player-reopen/);
  assert.match(html, /function playMusicPlaylist\(id\)/);
  assert.match(html, /function playNextMusic\(/);
});


test("Playlist Share to post expands the selected playlist and keeps Music underneath the composer", () => {
  const share = html.match(/async function shareMusicPlaylistToPost\(id\)\{([\s\S]*?)\n\}/)?.[1] || "";
  assert.match(share, /musicExpandedPlaylistId=id/);
  assert.match(share, /renderMusicPlaylists\(\)/);
  assert.match(share, /const musicViewContent=document\.createDocumentFragment\(\)/);
  assert.match(share, /active="home";[\s\S]*?render\(\)/);
  assert.match(share, /homeViewCache\.prepend\(composerRoot\)/);
  assert.match(share, /view\.appendChild\(musicViewContent\)/);
  assert.match(share, /active=previousActive;lastRenderedPage=previousLastRenderedPage/);
  assert.match(share, /composerRoot\.classList\.add\("is-expanded"\)/);
  assert.match(share, /field\.value=draft/);
  assert.doesNotMatch(share, /registerAndCreateMusicPlaylist|active="home";\s*render\(\);\s*requestAnimationFrame/);
  assert.match(html, /function returnMusicShareComposerToCache\(\)[\s\S]*?homeViewCache\.prepend\(composerRoot\)/);
  assert.match(html, /const returnToMusic=returnMusicShareComposerToCache\(\);\s*render\(\);[\s\S]*?window\.scrollTo\(0,musicShareComposerScrollY\)/);
  assert.match(html, /root\.querySelectorAll\("\[data-share-playlist\]"\)[\s\S]*?shareMusicPlaylistToPost/);
});

test("Copy playlist link remains wired with public ownership checks", () => {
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


test("Music Add to playlist control uses the dark teal action style, not white", () => {
  const css = html.match(/<style id="music-playlists-premium-dark">([\s\S]*?)<\/style>/)?.[1] || "";
  assert.match(css, /\.music-page \.music-add-track\{[^}]*background:rgba\(12,191,174,\.16\)[^}]*color:#46e6d5/);
  assert.match(css, /\.music-page \.music-add-track:focus-visible/);
  assert.doesNotMatch(html, /\.music-playlist-track button,\.music-add-track\{[^}]*background:#fff/);
});

test("Music mobile content keeps a consistent 16px side gutter", () => {
  assert.match(html, /\.music-page\{padding:2px 16px 150px\}/);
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
