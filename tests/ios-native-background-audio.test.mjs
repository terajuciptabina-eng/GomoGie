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

test("native controls cover play, pause, stop, next, previous and seek", () => {
  for (const action of ['play', 'pause', 'stop', 'next', 'previous', 'seek']) assert.ok(app.includes('"'+action+'"'));
  assert.match(app, /changePlaybackPositionCommand/);
});

test("native controls fail closed for Listen Together listeners", () => {
  assert.match(app, /canControlPlayback/);
  assert.match(app, /guard hasActiveTrack, canControlPlayback/);
  assert.match(app, /center\\.nextTrackCommand\\.isEnabled = enabled/);
  assert.match(app, /window\\.listenTogetherRole/);
});

test("native shell loads production and does not create a second media engine", () => {
  assert.match(app, /https:\\/\\/hellogomogie\\.com\\//);
  assert.equal((app.match(/WKWebView\\(/g) || []).length, 1);
  assert.doesNotMatch(app, /AVPlayer\\(/);
});
