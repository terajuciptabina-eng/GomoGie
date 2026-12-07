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

test("native playback activates AVAudioSession playback only on actual media play", () => {
  assert.match(app, /try session\.setCategory\(\.playback/);
  assert.match(app, /try session\.setActive\(true\)/);
  assert.match(app, /if type == "play"/);
});

test("native lock-screen commands return to the existing web Mini Player", () => {
  for (const selector of ["#musicDockPlay", "#musicDockNext", "#musicDockPrev"]) assert.ok(app.includes(selector));
  assert.match(app, /changePlaybackPositionCommand/);
  assert.match(app, /document\.querySelector\('audio'\)/);
});

test("native shell uses the production GomoGie origin and no second audio engine", () => {
  assert.match(app, /https:\/\/hellogomogie\.com\//);
  assert.equal((app.match(/WKWebView\(/g) || []).length, 1);
  assert.doesNotMatch(app, /AVPlayer\(/);
});
