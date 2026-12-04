import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

test("call sound preference is remembered per device and can be managed from account settings", async () => {
  const frontend = await readFile(new URL("../../../index.html", import.meta.url), "utf8");
  assert.ok(frontend.includes('id="settingsCallSounds"'));
  assert.ok(frontend.includes('id="settingsOpenCallSoundEditor"'));
  assert.ok(frontend.includes('function openCallSoundSettings()') || frontend.includes('async function openCallSoundSettings()'));
  assert.ok(frontend.includes('localStorage.setItem("gomogie_call_sound_enabled","1")'));
  assert.ok(frontend.includes('localStorage.setItem("gomogie_call_sound_enabled","0")'));
  assert.ok(frontend.includes('localStorage.getItem("gomogie_call_sound_enabled")!=="0"'));
});

test("call ringtone reuses one device-level AudioContext instead of creating a new one per conversation", async () => {
  const frontend = await readFile(new URL("../../../index.html", import.meta.url), "utf8");
  assert.ok(frontend.includes("window.gomogieCallAudioContext"));
  assert.match(frontend, /const primeCallAudio=\(\)=>\{[\s\S]*?callPlaybackAudioContext=window\.gomogieCallAudioContext/);
  assert.match(frontend, /document\.addEventListener\("pointerdown",\(\)=>\{[\s\S]*?context\.resume\(\)/);
  assert.match(frontend, /const callToneIsActive=kind=>localStorage\.getItem\("gomogie_call_sound_enabled"\)!=="0"/);
  assert.match(frontend, /const startCallTone=async\(kind\)=>\{\s*if\(localStorage\.getItem\("gomogie_call_sound_enabled"\)==="0"\)/);
});
