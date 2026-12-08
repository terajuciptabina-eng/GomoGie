import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const app = readFileSync(new URL("../native/ios/GomoGie/GomoGieApp.swift", import.meta.url), "utf8");
const conference = readFileSync(new URL("../conference.html", import.meta.url), "utf8");

test("native iOS receives Conference lifecycle events from the WKWebView bridge", () => {
  assert.ok(app.includes('if type == "conference-state"'));
  assert.ok(app.includes('controller.add(context.coordinator, name: "gomogieAudio")'));
  assert.ok(conference.includes('messageHandlers?.gomogieAudio?.postMessage({type:"conference-state",active:!!active})'));
});

test("native iOS prioritizes WebRTC communication audio over music playback", () => {
  assert.ok(app.includes("conferenceActive = active"));
  assert.ok(app.includes("setCategory(.playAndRecord, mode: .videoChat, options: [.allowBluetooth])"));
  assert.ok(app.includes("!conferenceActive, !audioSessionActivationRequested"));
  assert.ok(app.includes("guard let self, !self.conferenceActive else { return }"));
});

test("Conference activates and releases native audio-session priority with meeting lifecycle", () => {
  assert.ok(conference.includes('state.joined=true;notifyNativeConferenceState(true);'));
  assert.ok(conference.includes('async function leaveMeeting(){clearActiveConference();state.closed=true;state.joined=false;notifyNativeConferenceState(false);'));
  assert.ok(conference.includes('notifyNativeConferenceState(false);clearActiveConference();state.closed=true;state.joined=false;'));
});
