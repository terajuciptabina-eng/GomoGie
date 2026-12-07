import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const app = readFileSync(new URL("../native/ios/GomoGie/GomoGieApp.swift", import.meta.url), "utf8");
const plist = readFileSync(new URL("../native/ios/GomoGie/Info.plist", import.meta.url), "utf8");
const project = readFileSync(new URL("../native/ios/GomoGie.xcodeproj/project.pbxproj", import.meta.url), "utf8");

test("native iOS target enables the system background audio mode", () => {
  assert.match(plist, /<key>UIBackgroundModes<\/key>\s*<array>\s*<string>audio<\/string>/);
  assert.match(project, /IPHONEOS_DEPLOYMENT_TARGET = 16\.0/);
});

test("native playback activates AVAudioSession playback only after a real Music Engine play event", () => {
  assert.match(app, /try session\.setCategory\(\.playback/);
  assert.match(app, /try session\.setActive\(true\)/);
  assert.match(app, /if type == "play"/);
});

test("native remote commands route through the existing Music Engine Media Session contract", () => {
  assert.match(app, /window\.__gomogieNativeRemoteCommand/);
  assert.match(app, /navigator\.mediaSession/);
  assert.match(app, /setActionHandler/);
  assert.doesNotMatch(app, /document\.querySelector\('#musicDock(?:Play|Next|Prev)'\)\?\.click/);
  assert.doesNotMatch(app, /document\.querySelector\('audio'\)\.(?:play|pause)/);
});

test("native bridge mirrors current track metadata, artwork and audio/video playback state", () => {
  assert.match(app, /musicCurrent/);
  assert.match(app, /musicCurrent\.art/);
  assert.match(app, /MPMediaItemArtwork/);
  assert.match(app, /querySelector\('#musicDockVideo'\)/);
  assert.match(app, /hasActiveTrack/);
});

test("native transport commands cover play, pause, stop, next, previous and seek", () => {
  for (const command of ['play', 'pause', 'stop', 'next', 'previous', 'seek']) assert.ok(app.includes('"'+command+'"'));
  assert.match(app, /changePlaybackPositionCommand/);
});

test("native transport commands fail closed for Listen Together listeners", () => {
  assert.match(app, /canControlPlayback/);
  assert.match(app, /guard hasActiveTrack, canControlPlayback else \{ return \.commandFailed \}/);
  assert.match(app, /isEnabled = enabled/);
});

test("native shell uses the production GomoGie origin and no second playback engine", () => {
  assert.match(app, /https:\/\/hellogomogie\.com\//);
  assert.equal((app.match(/WKWebView\(/g) || []).length, 1);
  assert.doesNotMatch(app, /AVPlayer\(/);
});
