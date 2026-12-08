import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const app = readFileSync(new URL("../native/ios/GomoGie/GomoGieApp.swift", import.meta.url), "utf8");
const plist = readFileSync(new URL("../native/ios/GomoGie/Info.plist", import.meta.url), "utf8");
const messenger = readFileSync(new URL("../index.html", import.meta.url), "utf8");
const conference = readFileSync(new URL("../conference.html", import.meta.url), "utf8");

test("native WKWebView installs a media-capture permission delegate", () => {
  assert.ok(app.includes("webView.uiDelegate = context.coordinator"));
  assert.ok(app.includes("WKNavigationDelegate, WKUIDelegate, WKScriptMessageHandler"));
  assert.ok(app.includes("requestMediaCapturePermissionFor origin: WKSecurityOrigin"));
  assert.ok(app.includes("initiatedByFrame frame: WKFrameInfo"));
  assert.ok(app.includes("type: WKMediaCaptureType"));
});

test("camera and microphone requests are prompted only for GomoGie's trusted HTTPS origin", () => {
  assert.ok(app.includes('host == "hellogomogie.com" || host.hasSuffix(".hellogomogie.com")'));
  assert.ok(app.includes('origin.protocol.lowercased() == "https"'));
  assert.ok(app.includes("decisionHandler(.prompt)"));
  assert.ok(app.includes("decisionHandler(.deny)"));
});

test("iOS declares camera and microphone privacy usage descriptions", () => {
  assert.ok(plist.includes("<key>NSCameraUsageDescription</key>"));
  assert.ok(plist.includes("video calls and Conference meetings"));
  assert.ok(plist.includes("<key>NSMicrophoneUsageDescription</key>"));
  assert.ok(plist.includes("voice calls, video calls and Conference meetings"));
});

test("personal voice and video calls still use the shared WebRTC media capture flow", () => {
  assert.ok(messenger.includes("const startVoiceCall=async(mediaType="));
  assert.ok(messenger.includes("navigator.mediaDevices.getUserMedia"));
  assert.ok(messenger.includes("new RTCPeerConnection"));
});

test("Conference voice and video capture use the same native WKWebView permission path", () => {
  assert.ok(conference.includes("navigator.mediaDevices.getUserMedia"));
  assert.ok(conference.includes("new RTCPeerConnection"));
  assert.ok(app.includes("webView.uiDelegate = context.coordinator"));
});

test("iOS Conference screen sharing remains explicitly disabled rather than exposing a broken control", () => {
  assert.ok(conference.includes("screenSupported=!!(navigator.mediaDevices&&navigator.mediaDevices.getDisplayMedia)&&!iosDevice"));
});


test("native WKWebView resumes active Conference media when app returns to foreground", () => {
  assert.ok(app.includes("UIApplication.didBecomeActiveNotification"));
  assert.ok(app.includes("window.gomogieConferenceResume && window.gomogieConferenceResume()"));
  assert.ok(conference.includes("window.gomogieConferenceResume=()=>"));
});
test("native Conference protects communication audio session from Music playback", () => {
  assert.ok(app.includes('if type == "conference-state"'));
  assert.ok(app.includes("conferenceActive = active"));
  assert.ok(app.includes("!conferenceActive, !audioSessionActivationRequested"));
  assert.ok(conference.includes('messageHandlers?.gomogieAudio?.postMessage({type:"conference-state",active:!!active})'));
});
test("native WebRTC capture switches AVAudioSession from music playback to communication mode", () => {
  assert.ok(app.includes("setCategory(.playAndRecord, mode: .videoChat"));
  assert.ok(app.includes("setActive(true)"));
  assert.ok(app.includes("options: [.allowBluetooth]"));
  assert.ok(app.includes("setCategory(.playAndRecord, mode: .videoChat, options: [.allowBluetooth])"));
});

test("Conference controls use GomoGie SVG icon styling, not emoji glyphs", () => {
  for (const key of ["mic", "camera", "volume", "screen", "users", "phone"]) {
    assert.ok(conference.includes('data-conference-icon="' + key + '"'));
  }
  assert.ok(conference.includes('stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"'));
  assert.doesNotMatch(conference, /🎙|♙|☎|◖|▣|▤/);
});

test("Conference remote audio uses an audio-only stream and an explicit playback gesture", () => {
  assert.ok(conference.includes("new MediaStream(audioTracks)"));
  assert.ok(conference.includes("audio.play()"));
  assert.ok(conference.includes("state.audioUnlocked"));
  assert.ok(conference.includes("Enable sound"));
});

test("Conference foreground recovery retries both remote video and audio", () => {
  assert.ok(conference.includes("window.gomogieConferenceResume=()=>"));
  assert.ok(conference.includes("Conference audio resume failed"));
  assert.ok(app.includes("UIApplication.didBecomeActiveNotification"));
  assert.ok(app.includes("window.gomogieConferenceResume && window.gomogieConferenceResume()"));
});

test("Native Conference audio session cannot be overwritten by Music playback", () => {
  assert.ok(app.includes('if type == "conference-state"'));
  assert.ok(app.includes("conferenceActive = active"));
  assert.ok(app.includes("!conferenceActive, !audioSessionActivationRequested"));
});
