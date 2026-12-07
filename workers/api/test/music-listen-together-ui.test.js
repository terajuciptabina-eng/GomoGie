import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const frontend = await readFile(new URL("../../../index.html", import.meta.url), "utf8");

test("Listen Together uses the existing Music player and exposes a compact entry point", () => {
  assert.match(frontend, /musicDockListenTogether/);
  assert.match(frontend, /listenTogetherStart/);
  assert.match(frontend, /musicAudio\.addEventListener\("play"/);
  assert.match(frontend, /musicAudio\.addEventListener\("pause"/);
  assert.match(frontend, /listenTogetherApplyRoom/);
});

test("Listen Together invite links rejoin only through the authenticated room API", () => {
  assert.match(frontend, /\?listenTogether=/);
  assert.match(frontend, /\/v1\/music\/listen-together\/rooms\//);
  assert.match(frontend, /listenTogetherJoin\(invitedRoom\)/);
  assert.match(frontend, /listenTogetherRole!=="host"/);
});


test("Owned playlist menu exposes Listen Together without changing public playlist sharing", () => {
  assert.match(frontend, /data-listen-together-playlist=/);
  assert.match(frontend, /data-listen-together-playlist\]"\)\.forEach/);
  assert.match(frontend, /playMusicPlaylist\(id\);listenTogetherShow\(\);void listenTogetherStart\(\)/);
  assert.match(frontend, /Only an owned playlist with tracks can start Listen Together/);
});

test("Public playlist cards expose Listen Together using the verified share token", () => {
  assert.match(frontend, /data-listen-together-public-playlist=/);
  assert.match(frontend, /listenTogetherPlaylistShareToken=token/);
  assert.match(frontend, /shareToken:listenTogetherPlaylistShareToken/);
  assert.match(frontend, /Play an owned or Public playlist first/);
});

test("Listener mode locks expanded and minimized playback controls while retaining autoplay recovery", () => {
  assert.match(frontend, /#musicDockPrev,#musicDockPlay,#musicDockNext,#musicDockShuffle,#musicDockRepeat,#musicDockSeek/);
  assert.match(frontend, /#musicMiniRepeat,#musicMiniShuffle,#musicMiniPrev,#musicMiniPlay,#musicMiniNext/);
  assert.ok(frontend.includes("localVideo.controls=hostCanControl"));
  assert.ok(frontend.includes('youtubeHost.style.pointerEvents=hostCanControl?"auto":"none"'));
});

test("Listen Together host can invite Friends and invitees can open the room from notifications", () => {
  assert.match(frontend, /listenTogetherInvite/);
  assert.match(frontend, /listenTogetherOpenInvitations/);
  assert.match(frontend, /\/v1\/music\/listen-together\/rooms\//);
  assert.match(frontend, /listen_together_invite/);
  assert.match(frontend, /kind:"listen-together",roomId:entityId/);
  assert.match(frontend, /listenTogetherJoin\(destination\.roomId\)/);
});

test("Listen Together restores an existing host room before offering another room creation", () => {
  assert.match(frontend, /listenTogetherRestoreCurrentRoom/);
  assert.match(frontend, /\/v1\/music\/listen-together\/rooms\/current/);
  assert.match(frontend, /Your active room was restored/);
  assert.match(frontend, /if\(!await listenTogetherRestoreCurrentRoom\(\)\)return/);
  assert.match(frontend, /Checking room…/);
});

test("Listen Together room UI shows live participants and invitation delivery status", () => {
  assert.match(frontend, /listenTogetherRenderRoster/);
  assert.match(frontend, /Listening now/);
  assert.match(frontend, /Invitation sent · Not joined yet/);
  assert.match(frontend, /listenTogetherLoadInvitations/);
  assert.match(frontend, /\/invitations/);
});

test("Listen Together session remains identifiable from expanded and minimized music players", () => {
  assert.match(frontend, /musicDockSession/);
  assert.match(frontend, /musicMiniSession/);
  assert.match(frontend, /LISTEN TOGETHER/);
  assert.match(frontend, /updateListenTogetherPlayerIndicators/);
});
