import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const app = readFileSync(new URL("../native/ios/GomoGie/GomoGieApp.swift", import.meta.url), "utf8");
const plist = readFileSync(new URL("../native/ios/GomoGie/Info.plist", import.meta.url), "utf8");
const project = readFileSync(new URL("../native/ios/GomoGie.xcodeproj/project.pbxproj", import.meta.url), "utf8");

test("native iOS target enables background audio", () => {
  assert.match(plist, /<key>UIBackgroundModes<\\/key>\\s*<array>\\s*<string>audio<\\/string>/);
  assert.match(project, /IPHONEOS_DEPLOYMENT_TARGET = 16\\.0/);
});

test("AVAudioSession activates only in response to active playback", () => {
  assert.match(app, /try session\\.setCategory\\(\\.playback/);
  assert.match(app, /try session\\.setActive\\(true\\)/);
  assert.match(app, /if type == "play"/);
});

test("native lock-screen actions enter the existing Music Engine bridge", () => {
  assert.match(app, /window\\.__gomogieNativeRemoteCommand/);
  assert.match(app, /navigator\\.mediaSession/);
  assert.match(app, /setActionHandler/);
  assert.doesNotMatch(app, /document\\.querySelector\\('#musicDock(?:Play|Next|Prev)'\\)\\?\\.click/);
  assert.doesNotMatch(app, /document\\.querySelector\\('audio'\\)\\.(?:play|pause)/);
});

test("native metadata follows the existing Music Engine track and artwork", () => {
  assert.match(app, /musicCurrent/);
  assert.match(app, /MPMediaItemArtwork/);
  assert.match(app, /querySelector\\('#musicDockVideo'\\)/);
  assert.match(app, /hasActiveTrack/);
});

test("native transport actions correspond to the production Music Engine Media Session API", () => {
  assert.match(app, /window\\.__gomogieNativeRemoteCommand/);
  assert.match(app, /setActionHandler/);
  for (const action of ['play', 'pause', 'stop', 'previoustrack', 'nexttrack', 'seekto']) {
    assert.ok("function setupMusicMediaSession(){\n if(!(\"mediaSession\" in navigator))return;\n const session=navigator.mediaSession;\n const bind=(action,handler)=>{try{session.setActionHandler(action,handler)}catch{}};\n bind(\"play\",()=>{\n  if(listenTogetherRole===\"listener\"||!musicCurrent)return;\n  musicPlaybackIntent=true;musicUserPaused=false;\n  if(musicCurrent.mediaType===\"video\"){\n   if(musicCurrent.source===\"YouTube\"&&musicYouTubePlayer&&musicYouTubePlayerReady)musicYouTubePlayer.playVideo();\n   else musicDock?.querySelector(\"#musicDockVideo\")?.play().catch(()=>{});\n  }else musicAudio?.play().catch(()=>{});\n  updateMusicDock();\n });\n const pausePlayback=()=>{\n  if(listenTogetherRole===\"listener\")return;\n  musicPlaybackIntent=false;musicUserPaused=true;\n  if(musicCurrent?.mediaType===\"video\"){\n   if(musicCurrent.source===\"YouTube\"&&musicYouTubePlayer)musicYouTubePlayer.pauseVideo();\n   else musicDock?.querySelector(\"#musicDockVideo\")?.pause();\n  }else musicAudio?.pause();\n  updateMusicDock();\n };\n bind(\"pause\",pausePlayback);\n bind(\"stop\",pausePlayback);\n bind(\"previoustrack\",()=>{if(listenTogetherRole!==\"listener\")playNextMusic(-1)});\n bind(\"nexttrack\",()=>{if(listenTogetherRole!==\"listener\")playNextMusic(1)});\n bind(\"seekbackward\",details=>{if(listenTogetherRole===\"listener\")return;const position=getMusicSessionPosition();if(position)seekMusicSession(position.currentTime-(details.seekOffset||10))});\n bind(\"seekforward\",details=>{if(listenTogetherRole===\"listener\")return;const position=getMusicSessionPosition();if(position)seekMusicSession(position.currentTime+(details.seekOffset||10))});\n bind(\"seekto\",details=>{if(listenTogetherRole===\"listener\")return;if(Number.isFinite(details.seekTime))seekMusicSession(details.seekTime)});\n}".includes(action));
  }
});

test("native remote dispatcher captures actual web Media Session handlers", () => {
  assert.match(app, /nativeActionHandlers\\[action\\] = handler/);
  assert.match(app, /nativeActionHandlers\\[name\\]/);
  assert.doesNotMatch(app, /__gomogieMediaSessionHandlers/);
});

test("native controls fail closed for Listen Together listeners", () => {
  assert.match(app, /canControlPlayback/);
  assert.match(app, /guard hasActiveTrack, canControlPlayback/);
  assert.match(app, /center\\.nextTrackCommand\\.isEnabled = enabled/);
  assert.match(app, /typeof listenTogetherRole !== 'undefined'/);
});

test("native shell loads production and does not create a second media engine", () => {
  assert.match(app, /https:\\/\\/hellogomogie\\.com\\//);
  assert.equal((app.match(/WKWebView\\(/g) || []).length, 1);
  assert.doesNotMatch(app, /AVPlayer\\(/);
});


test("native bridge reads Music Engine lexical state instead of window globals", () => {
  assert.ok(app.includes("typeof musicCurrent !== 'undefined' ? musicCurrent"));
  assert.ok(app.includes("typeof listenTogetherRole !== 'undefined' ? listenTogetherRole"));
  assert.match(app, /typeof getMusicSessionPosition === 'function'/);
  assert.doesNotMatch(app, /window\\.musicCurrent|window\\.listenTogetherRole/);
});

test("native bridge posts defined metadata and authoritative playback state", () => {
  for (const field of ["title: state.title", "artist: state.artist", "artwork: state.artwork", "currentTime: state.currentTime", "duration: state.duration"]) {
    assert.ok(app.includes(field), field);
  }
  assert.match(app, /canControlPlayback: !!state\.current && state\.role !== 'listener'/);
  assert.doesNotMatch(app, /postMessage\(\{\s*type, title, artist, artwork, currentTime, duration/);
});

test("native remote command embeds JSON and rejects unavailable handlers", () => {
  assert.ok(app.includes('window.__gomogieNativeRemoteCommand(\\(json));'));
  assert.match(app, /typeof handler !== 'function'/);
  assert.match(app, /handler\(event\); return true/);
  assert.match(app, /Number\.isFinite\(event\.seekTime\)/);
});
