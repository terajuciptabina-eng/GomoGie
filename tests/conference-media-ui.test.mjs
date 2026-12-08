import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const conference = readFileSync(new URL("../conference.html", import.meta.url), "utf8");
const native = readFileSync(new URL("../native/ios/GomoGie/GomoGieApp.swift", import.meta.url), "utf8");

test("Conference renders branded SVG controls instead of emoji or text glyph substitutes", () => {
  for (const key of ["mic", "camera", "volume", "screen", "users", "phone"]) {
    assert.ok(conference.includes('data-conference-icon="' + key + '"'));
  }
  assert.match(conference, /stroke-width="1\.8" stroke-linecap="round" stroke-linejoin="round"/);
  assert.doesNotMatch(conference, /🎙|♙|☎|◖|▣|▤/);
});

test("Remote Conference audio uses an audio-only stream and explicit playback activation", () => {
  assert.match(conference, /new MediaStream\(audioTracks\)/);
  assert.match(conference, /audio\.play\(\)/);
  assert.match(conference, /state\.audioUnlocked/);
  assert.match(conference, /Enable sound/);
});

test("Conference foreground recovery retries remote video and audio", () => {
  assert.match(conference, /window\.gomogieConferenceResume=\(\)=>/);
  assert.match(conference, /Conference audio resume failed/);
  assert.match(native, /UIApplication\.didBecomeActiveNotification/);
  assert.match(native, /window\.gomogieConferenceResume && window\.gomogieConferenceResume\(\)/);
});

test("Native Conference audio session is protected from Music playback category changes", () => {
  assert.match(native, /if type == "conference-state"/);
  assert.match(native, /conferenceActive = active/);
  assert.match(native, /!conferenceActive, !audioSessionActivationRequested/);
});
