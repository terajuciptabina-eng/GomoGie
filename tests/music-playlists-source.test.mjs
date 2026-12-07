import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const html = readFileSync(new URL("../index.html", import.meta.url), "utf8");
const styles = [...html.matchAll(/<style\b([^>]*)>([\s\S]*?)<\/style>/gi)].map((match) => ({
  attributes: match[1],
  css: match[2],
}));
const playlistStyles = styles.filter(({ css }) =>
  /\.music-playlist(?:[A-Za-z0-9_-]*)|\.music-playlists|\.music-create-playlist|\.music-add-track/.test(css)
);
const rendererStart = html.indexOf("function renderMusicPlaylists()");
const rendererEnd = html.indexOf("\nconst musicDisplayText", rendererStart);
assert.notEqual(rendererStart, -1, "Playlist renderer must exist");
assert.notEqual(rendererEnd, -1, "Playlist renderer boundary must exist");
const renderer = html.slice(rendererStart, rendererEnd);
const shareStart = html.indexOf("async function shareMusicPlaylistToPost(");
const shareEnd = html.indexOf("\nasync function openSharedMusicPlaylist(", shareStart);
assert.notEqual(shareStart, -1, "Playlist post-share handler must exist");
const share = html.slice(shareStart, shareEnd);

test("playlist CSS has one component-owned source section", () => {
  assert.equal(playlistStyles.length, 1, "All playlist and playlist-picker selectors must live in one stylesheet");
  assert.match(playlistStyles[0].attributes, /id="music-public-playlist-sharing"/);
  assert.match(playlistStyles[0].css, /\.music-playlist-library/);
  assert.match(playlistStyles[0].css, /\.music-playlist-picker-panel/);
  assert.match(playlistStyles[0].css, /@media\(max-width:520px\)/);
  assert.match(playlistStyles[0].css, /@media\(min-width:700px\)/);
  assert.match(playlistStyles[0].css, /:focus-visible/);
  assert.match(playlistStyles[0].css, /prefers-reduced-motion/);
});

test("playlist library follows the approved GomoGie navy and teal visual direction", () => {
  assert.match(html, /class="music-playlist-library" aria-labelledby="musicPlaylistHeading"/);
  assert.match(html, /id="musicPlaylistHeading">My Playlists</);
  assert.match(html, /background:#10202d/);
  assert.match(html, /background:#00ae9c/);
  assert.match(html, /music-playlist-platform-title/);
  assert.match(html, /id="musicYouTubeLink"/);
  assert.match(html, /id="musicSpotifyLink"/);
  assert.match(html, /id="musicSoundCloudLink"/);
});

test("playlist cards use shared GomoGie icon registry and visible privacy badges", () => {
  assert.match(renderer, /navIcon\("play"\)/);
  assert.match(renderer, /navIcon\("more"\)/);
  assert.match(renderer, /navIcon\("copy"\)/);
  assert.match(renderer, /navIcon\(isPublic\?"globe":"lock"\)/);
  assert.match(renderer, /music-playlist-badge is-public/);
  assert.match(renderer, /music-playlist-badge '\+\(isPublic\?'is-public':'is-private'\)/);
  assert.doesNotMatch(renderer, /▶|♫|⌄|×|＋|•••/);
});

test("secondary playlist actions are accessible, dismissible and owner-scoped", () => {
  assert.match(renderer, /data-toggle-playlist-menu=/);
  assert.match(renderer, /aria-expanded="false"/);
  assert.match(renderer, /music-playlist-menu" role="group" aria-label="Playlist actions" hidden/);
  assert.match(renderer, /event\.key!=="Escape"/);
  assert.match(renderer, /root\.querySelectorAll\("\[data-toggle-playlist-menu\]"\)/);
  assert.match(renderer, /isMusicPlaylistOwner\(p\)/);
  assert.match(renderer, /data-playlist-public-tap=/);
  assert.match(renderer, /data-delete-playlist=/);
});

test("every Public playlist can be shared regardless of ownership; Private playlists cannot", () => {
  assert.ok(share.includes('p.visibility!=="public"||!p.shareToken'));
  assert.ok(share.includes("findShareableMusicPlaylist"));
  assert.doesNotMatch(share, /isMusicPlaylistOwner/);
  assert.ok(html.includes("function findShareableMusicPlaylist(idOrToken)"));
  assert.ok(html.includes("[...musicPlaylists,...musicPublicPlaylists]"));
  assert.ok(renderer.includes("data-share-playlist="));
  assert.ok(renderer.includes("data-copy-playlist="));
  assert.ok(renderer.includes("data-toggle-playlist-menu="));
  const copyHandler = renderer.slice(renderer.indexOf('root.querySelectorAll("[data-copy-playlist]")'));
  assert.ok(copyHandler.includes("findShareableMusicPlaylist"));
  assert.doesNotMatch(copyHandler.slice(0, copyHandler.indexOf('root.querySelectorAll("[data-play-pl-track]")')), /isMusicPlaylistOwner/);
  assert.ok(html.includes('apiRequest("/v1/music/playlists/public/"+encodeURIComponent(token)'), "Public playlist deep-link route must remain available");
});

test("delete action requires an in-app confirmation before removing the playlist", () => {
  assert.match(renderer, /data-delete-playlist/);
  assert.match(renderer, /data-confirm-delete-playlist/);
  assert.match(renderer, /data-cancel-delete-playlist/);
  assert.match(renderer, /This cannot be undone/);
});

test("playlist playback, expansion, track management and catalogue controls remain wired", () => {
  for (const marker of [
    "data-play-playlist",
    "data-play-pl-track",
    "data-remove-pl-track",
    "data-toggle-playlist",
    "data-public-playlist-play",
    "data-public-playlist-track",
    "data-toggle-public-playlist",
  ]) assert.ok(renderer.includes(marker), `Missing playlist interaction: ${marker}`);
  assert.match(html, /id="musicSearchForm"/);
  assert.match(html, /data-music-media="audio"/);
  assert.match(html, /data-music-media="video"/);
  assert.match(html, /data-music-language=/);
  assert.match(html, /data-music-genre=/);
});
