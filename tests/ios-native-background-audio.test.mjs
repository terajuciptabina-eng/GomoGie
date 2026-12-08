import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const app = readFileSync(new URL("../native/ios/GomoGie/GomoGieApp.swift", import.meta.url), "utf8");
const web = readFileSync(new URL("../index.html", import.meta.url), "utf8");
const plist = readFileSync(new URL("../native/ios/GomoGie/Info.plist", import.meta.url), "utf8");
const project = readFileSync(new URL("../native/ios/GomoGie.xcodeproj/project.pbxproj", import.meta.url), "utf8");

test("native iOS target enables background audio", () => {
  assert.ok(plist.includes("<key>UIBackgroundModes</key>"));
  assert.ok(plist.includes("<string>audio</string>"));
  assert.ok(project.includes("IPHONEOS_DEPLOYMENT_TARGET = 16.0"));
});

test("AVAudioSession activates only after an actual playback event", () => {
  assert.ok(app.includes("try session.setCategory(.playback"));
  assert.ok(app.includes("try session.setActive(true)"));
  assert.ok(app.includes('type == "play" || (type == "state" && isPlaying)'), "Audio session must activate on real playback state, not arbitrary bridge updates");
});

test("native Lock Screen actions enter the existing Music Engine bridge", () => {
  assert.ok(app.includes("window.__gomogieNativeRemoteCommand"));
assert.ok(!app.includes('center.stopCommand.addTarget'), "Native Stop must not be exposed without a production Music Engine stop handler");
  assert.ok(!app.includes("center.stopCommand.isEnabled"), "Native Stop must remain unavailable without a production Music Engine stop handler");
  assert.ok(!app.includes("stop: 'stop'"), "Native bridge must not dispatch an unsupported stop action");
  assert.ok(app.includes("navigator.mediaSession"));
  assert.ok(app.includes("setActionHandler"));
  assert.ok(!app.includes("document.querySelector('#musicDockPlay')?.click"));
  assert.ok(!app.includes("document.querySelector('audio').play()"));
  assert.ok(!app.includes("AVPlayer("));
});

test("native bridge reads actual Music Engine lexical state, not window globals", () => {
  assert.ok(app.includes("typeof musicCurrent !== 'undefined' ? musicCurrent"));
  assert.ok(app.includes("typeof listenTogetherRole !== 'undefined' ? listenTogetherRole"));
  assert.ok(app.includes("typeof getMusicSessionPosition === 'function'"));
  assert.ok(!app.includes("window.musicCurrent"));
  assert.ok(!app.includes("window.listenTogetherRole"));
});

test("native bridge sends defined track metadata, artwork, progress and permissions", () => {
  for (const field of [
    "title: state.title", "artist: state.artist", "artwork: state.artwork",
    "currentTime: state.currentTime", "duration: state.duration",
    "isPlaying: state.isPlaying", "hasActiveTrack: !!state.current",
    "canControlPlayback: !!state.current && state.role !== 'listener'"
  ]) assert.ok(app.includes(field), "Missing bridge field: " + field);
  assert.ok(!app.includes("postMessage({ type, title, artist, artwork, currentTime, duration"));
  assert.ok(app.includes("MPMediaItemArtwork"));
});

test("native transport actions call the actual production Media Session handlers", () => {
  const setupStart = web.indexOf("function setupMusicMediaSession()");
  const setupEnd = web.indexOf("function clearMusicMediaSession()", setupStart);
  assert.ok(setupStart >= 0 && setupEnd > setupStart, "production Media Session setup must exist");
  const setup = web.slice(setupStart, setupEnd);
  for (const action of ["play", "pause", "previoustrack", "nexttrack", "seekto"]) {
    assert.ok(setup.includes('bind("' + action + '"'), "Missing production Media Session action: " + action);
  }
  // iOS may emit a system stop event when the app backgrounds. Do not bind
  // that event to pausePlayback: it can cancel the active music session.
  assert.ok(!setup.includes('bind("stop"'), "System stop must not be treated as an explicit user pause");
  assert.ok(app.includes("nativeActionHandlers[action] = handler"));
  assert.ok(app.includes("nativeActionHandlers[name]"));
  assert.ok(app.includes("typeof handler !== 'function'"));
  assert.ok(app.includes("handler(event); return true"));
  assert.ok(app.includes("Number.isFinite(event.seekTime)"));
  assert.ok(app.includes("window.__gomogieNativeRemoteCommand(\\(json));"));
});

test("native controls fail closed for Listen Together listeners", () => {
  assert.ok(app.includes("guard hasActiveTrack, canControlPlayback"));
  assert.ok(app.includes("center.nextTrackCommand.isEnabled = enabled"));
  assert.ok(app.includes("state.role === 'listener'"));
});

test("native shell loads production and retains one web-owned media engine", () => {
  assert.ok(app.includes('https://hellogomogie.com/'));
  assert.equal((app.match(/WKWebView\(/g) || []).length, 1);
  assert.ok(!app.includes("AVPlayer("));
});


test("native iOS web content respects the device safe area", () => {
  assert.ok(app.includes("WindowGroup { GomoGieWebView().preferredColorScheme(.light) }"),
    "WKWebView must remain inside the SwiftUI safe-area bounds");
  assert.ok(!/GomoGieWebView\\(\\)\\.ignoresSafeArea\\(/.test(app),
    "The root WKWebView must not extend beneath the status bar or Home Indicator");
  assert.ok(app.includes("webView.scrollView.contentInsetAdjustmentBehavior = .never"),
    "Keep inset ownership explicit; do not combine UIKit automatic insets with web CSS insets");
  assert.ok(web.includes("viewport-fit=cover"), "The web viewport must retain its existing safe-area-aware configuration");
  assert.ok(web.includes("padding-top:env(safe-area-inset-top)"),
    "The mobile header must retain its existing top safe-area handling");
  assert.ok(web.includes("bottom:calc(10px + env(safe-area-inset-bottom))"),
    "The floating mobile navigation must retain its existing bottom safe-area handling");
});
