import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const html = readFileSync(new URL("../index.html", import.meta.url), "utf8");
const scripts = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)];
assert.equal(scripts.length, 1, "GomoGie must have one inline application script");
const source = scripts[0][1];

function section(startMarker, endMarker) {
  const start = source.indexOf(startMarker);
  assert.notEqual(start, -1, `Missing source marker: ${startMarker}`);
  const end = source.indexOf(endMarker, start + startMarker.length);
  assert.notEqual(end, -1, `Missing end marker: ${endMarker}`);
  return source.slice(start, end);
}

test("YouTube track startup keeps audio setup and loadVideoById executable", () => {
  const play = section("async function playMusicVideo(", "async function searchPublicMusic(");
  assert.match(play, /^\s*try\{musicYouTubePlayer\.unMute\(\);musicYouTubePlayer\.setVolume\(100\)\}/m);
  assert.match(play, /^\s*musicYouTubePlayer\.loadVideoById\(\{videoId:track\.videoId,startSeconds:0\}\);$/m);
  assert.doesNotMatch(
    play,
    /^\s*\/\/[^\n]*\\n\s*(?:try\{musicYouTubePlayer\.unMute|musicYouTubePlayer\.loadVideoById)/m,
    "A literal escaped newline must not comment out YouTube startup commands"
  );
});

test("YouTube async startup does not issue a second playVideo after loadVideoById", () => {
  const play = section("async function playMusicVideo(", "async function searchPublicMusic(");
  const asyncReadyPath = play.slice(
    play.indexOf("await ensureYouTubeIframeApi();"),
    play.indexOf("prepareYouTubePlayer().then(")
  );
  assert.match(
    asyncReadyPath,
    /musicYouTubePlayer\.loadVideoById\(\{videoId:track\.videoId,startSeconds:0\}\);\s*\/\/ loadVideoById starts playback/
  );
  assert.doesNotMatch(
    asyncReadyPath,
    /loadVideoById\(\{videoId:track\.videoId,startSeconds:0\}\);\s*musicYouTubePlayer\.playVideo\(\)/,
    "Do not interrupt YouTube startup with a duplicate playVideo command"
  );
});

test("YouTube track-switch PAUSED guard remains executable JavaScript", () => {
  const state = section("function onYouTubePlayerStateChange(", "async function playMusicVideo(");
  assert.match(state, /^\s*if\(musicYouTubeTrackSwitching\)return;$/m);
  assert.match(state, /^\s*musicYoutubeIsPlaying=false;if\(musicQueueMode==="shared-post"\)\{postMusicAutoplayController\.syncPlayback\(musicCurrent\.id,false\);postMusicAutoplayController\.refreshInlinePosition\(\)\}updateMusicDock\(\);updateMusicMediaSessionPosition\(\);$/m);
  assert.match(state, /event\.data===1\)\{if\(musicQueueMode==="shared-post"\)\{postMusicAutoplayController\.syncPlayback\(musicCurrent\.id,true\);postMusicAutoplayController\.refreshInlinePosition\(\)\}/);
  assert.doesNotMatch(
    state,
    /^\s*\/\/[^\n]*\\n\s*(?:if\(musicYouTubeTrackSwitching\)|musicYoutubeIsPlaying=false)/m,
    "The track-switch guard and pause-state update must not be swallowed by a comment"
  );
});

test("YouTube player errors expose actionable codes", () => {
  const player = section("function prepareYouTubePlayer(", "// Load and initialise the official player");
  for (const code of [2, 5, 100, 101, 150, 153]) {
    assert.ok(player.includes(`${code}:`), `Missing YouTube error mapping ${code}`);
  }
  assert.match(player, /onAutoplayBlocked/);
});

test("YouTube player setup retains iframe identity policy", () => {
  const player = section("function prepareYouTubePlayer(", "// Load and initialise the official player");
  assert.match(player, /referrerPolicy="strict-origin-when-cross-origin"/);
  assert.match(player, /setAttribute\("referrerpolicy","strict-origin-when-cross-origin"\)/);
});

test("YouTube Play control preserves explicit user intent and playback actions", () => {
  const controls = section('musicDock.querySelector("#musicDockPlay").onclick=', 'musicDock.querySelector("#musicDockPrev").onclick=');
  assert.match(controls, /musicCurrent\.source==="YouTube"/);
  assert.match(controls, /musicPlaybackIntent=true/);
  assert.match(controls, /musicYouTubePlayer\.playVideo\(\)/);
  assert.match(controls, /musicYouTubePlayer\.pauseVideo\(\)/);
});

test("Resume Playback uses the user gesture to unmute and restart YouTube", () => {
  const resume = section('musicDock.querySelector("#musicDockResume").onclick=', 'musicDock.querySelector("#musicDockClose").onclick=');
  assert.match(resume, /musicYouTubePlayer\.unMute\(\)/);
  assert.match(resume, /musicYouTubePlayer\.setVolume\(100\)/);
  assert.match(resume, /musicYouTubePlayer\.playVideo\(\)/);
  assert.match(resume, /prepareYouTubePlayer\(\)/);
  assert.match(resume, /player\.cueVideoById\(\{videoId:musicCurrent\.videoId,startSeconds:0\}\)/);
  assert.match(resume, /musicDock\.style\.position=""/);
  assert.match(resume, /musicResumeNeeded=true/);
});


test("YouTube pause lifecycle diagnostics are opt-in and capture app-issued pauses", () => {
  const instrumentation = section("function recordYouTubePlaybackDiagnostic(", "function onYouTubePlayerStateChange(");
  assert.match(instrumentation, /debugYouTubePlayback/);
  assert.match(instrumentation, /recordYouTubePlaybackDiagnostic\("player-command"/);
  assert.match(instrumentation, /const methods=\["playVideo","pauseVideo","stopVideo","loadVideoById","cueVideoById","seekTo","mute","unMute","setVolume"\]/);
  assert.match(instrumentation, /new Error\("YouTube "\+method\+" call"\)\.stack/);
  assert.match(instrumentation, /window-"\+name/);
  assert.match(instrumentation, /document-"\+name/);
  assert.match(instrumentation, /iframe-"\+name/);
  assert.match(instrumentation, /entries\.length>250/);
  const state = section("function onYouTubePlayerStateChange(", "async function playMusicVideo(");
  assert.match(state, /player-state-change/);
  const media = section("function setupMusicMediaSession(", "function clearMusicMediaSession(");
  assert.match(media, /media-session-pause-action/);
  const ready = section("function prepareYouTubePlayer(", "// Load and initialise the official player");
  assert.match(ready, /instrumentYouTubePauseCalls\(musicYouTubePlayer\)/);
});
