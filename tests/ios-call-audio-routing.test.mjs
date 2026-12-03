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

test("call audio session is reset before capture and reactivated after capture", () => {
  const routing = section("const setCallAudioSession=type=>", "const discoverCallAudioDevices=async()=>");
  assert.match(routing, /const prepareCallAudioSessionForCapture=\(\)=>setCallAudioSession\("auto"\)/);
  assert.match(routing, /const activateCallAudioSessionAfterCapture=\(\)=>\{[\s\S]*setCallAudioSession\("auto"\)[\s\S]*setCallAudioSession\("play-and-record"\)/);
});

test("outgoing and incoming personal calls activate the session after microphone capture", () => {
  const outgoing = section("const startVoiceCall=async", "const acceptVoiceCall=async");
  const incoming = section("const acceptVoiceCall=async", "const switchCallCamera=async");
  for (const [name, block] of [["outgoing", outgoing], ["incoming", incoming]]) {
    assert.match(block, /prepareCallAudioSessionForCapture\(\)/, `${name} call must reset the session before getUserMedia`);
    assert.match(block, /getUserMedia\(/, `${name} call must capture microphone media`);
    assert.match(block, /activateCallAudioSessionAfterCapture\(\)/, `${name} call must reactivate play-and-record after capture`);
    assert.ok(block.indexOf("activateCallAudioSessionAfterCapture()") > block.indexOf("getUserMedia("), `${name} call must activate after capture resolves`);
  }
});

test("outgoing and incoming Conference calls use the same audio-session lifecycle", () => {
  const outgoing = section("const startGroupCall=async", "const acceptGroupCall=async");
  const incoming = section("const acceptGroupCall=async", "const switchGroupCallCamera=async");
  for (const [name, block] of [["outgoing Conference", outgoing], ["incoming Conference", incoming]]) {
    assert.match(block, /prepareCallAudioSessionForCapture\(\)/, `${name} must reset before capture`);
    assert.match(block, /activateCallAudioSessionAfterCapture\(\)/, `${name} must reactivate after capture`);
    assert.ok(block.indexOf("activateCallAudioSessionAfterCapture()") > block.indexOf("getUserMedia("), `${name} must activate after capture resolves`);
  }
});

test("receiver and loudspeaker selection never silently claims an unavailable sink", () => {
  const routing = section("const applyCallAudioSinkToElement=async", "const callAudioOutputElements=()");
  assert.match(routing, /callSpeakerEnabled\?callSpeakerSinkId:callReceiverSinkId/);
  assert.match(routing, /if\(!sinkId\)return false/);
  assert.match(routing, /await element\.setSinkId\(sinkId\)/);
  assert.match(routing, /element\.sinkId!==sinkId/);
});

test("personal and Conference remote media apply the selected output", () => {
  const personal = section("const makeVoicePeer=async", "const addPendingCallCandidates=async");
  const conference = section("const renderGroupCallTile=", "const makeGroupPeer=async");
  assert.match(personal, /attachCallAudioToElement\(remoteAudio,new MediaStream\(audioTracks\)\)/);
  assert.match(conference, /attachCallAudioToElement\(audio,stream\)/);
  assert.match(conference, /video\.muted=true/);
});

test("the loudspeaker control remains an explicit user toggle", () => {
  const routing = section("const toggleCallSpeaker=async", "const attachLocalCallPreview=");
  assert.match(routing, /if\(callSpeakerEnabled\)/);
  assert.match(routing, /applyCallAudioSink\(callReceiverSinkId\)/);
  assert.match(routing, /applyCallAudioSink\(callSpeakerSinkId\)/);
  assert.match(source, /callSpeaker\.onclick=\(\)=>void toggleCallSpeaker\(\)/);
});

test("received personal-call audio uses controlled loudness processing", () => {
  const routing = section("const callAudioPlaybackGraphs=new WeakMap();", "const callAudioOutputElements=()");
  assert.match(routing, /createDynamicsCompressor\(\)/);
  assert.match(routing, /createGain\(\)/);
  assert.match(routing, /gain\.gain\.value=1\.35/);
  assert.match(routing, /element\.volume=1/);
  assert.match(source, /attachCallAudioToElement\(remoteAudio,new MediaStream\(audioTracks\)\)/);
});

test("call audio processing is primed from outgoing and incoming call actions", () => {
  const blocks = [
    section("const startVoiceCall=async", "const acceptVoiceCall=async"),
    section("const acceptVoiceCall=async", "const switchCallCamera=async"),
    section("const startGroupCall=async", "const acceptGroupCall=async"),
    section("const acceptGroupCall=async", "const switchGroupCallCamera=async")
  ];
  for (const block of blocks) assert.match(block, /primeCallAudioPlayback\(\)/);
});

test("Conference video separates remote audio from muted video playback", () => {
  const conference = section("const renderGroupCallTile=", "const makeGroupPeer=");
  assert.match(conference, /video\.muted=true/);
  assert.match(conference, /new MediaStream\(stream\.getVideoTracks\(\)\)/);
  assert.match(conference, /attachCallAudioToElement\(audio,stream\)/);
});

test("processed audio graphs are disconnected when calls end or Conference tiles refresh", () => {
  const routing = section("const detachCallAudioFromElement=", "const callAudioOutputElements=()");
  assert.match(routing, /graph\.source\.disconnect\(\)/);
  assert.match(routing, /graph\.compressor\.disconnect\(\)/);
  assert.match(source, /detachCallAudioFromElement\(remoteAudio\)/);
  assert.match(source, /tile\.querySelectorAll\("audio"\)\.forEach\(detachCallAudioFromElement\)/);
});
