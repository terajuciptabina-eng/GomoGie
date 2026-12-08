import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const conference = readFileSync(new URL("../conference.html", import.meta.url), "utf8");

test("Conference ignores ontrack events from a replaced peer connection", () => {
  assert.ok(conference.includes('pc.ontrack=e=>{if(state.peers.get(remoteId)!==peer)return;'));
});

test("Conference clears cached remote tracks when a peer connection is replaced", () => {
  assert.ok(conference.includes("state.peers.delete(remoteId);state.remoteStreams.delete(remoteId);state.remoteTrackCandidates.delete(remoteId);"));
});

test("Conference clears cached remote tracks after a participant goes offline", () => {
  assert.ok(conference.includes("state.remoteStreams.delete(userId);state.remoteTrackCandidates.delete(userId);"));
});

test("Conference diagnostics expose transceiver direction and track lifecycle", () => {
  for (const field of ["currentDirection:t.currentDirection", "senderReadyState:t.sender.track?.readyState", "receiverReadyState:t.receiver.track?.readyState", "receiverMuted:!!t.receiver.track?.muted"]) {
    assert.ok(conference.includes(field), field);
  }
});

test("Conference RTP diagnostics identify media sections and frame flow", () => {
  for (const field of ["mid:x.mid??null", "ssrc:x.ssrc??null", "trackIdentifier:x.trackIdentifier||null", "framesDecoded:x.framesDecoded||0", "framesEncoded:x.framesEncoded||0", "framesSent:x.framesSent||0"]) {
    assert.ok(conference.includes(field), field);
  }
});

test("Conference roster refresh never re-broadcasts join as a media retry", () => {
  const start = conference.indexOf("async function refreshParticipants()");
  const end = conference.indexOf("async function connectRealtime()", start);
  assert.ok(start >= 0 && end > start, "refreshParticipants source must be present");
  const refresh = conference.slice(start, end);
  assert.match(refresh, /if\(pc\.connectionState!==\"connected\"\|\|!mediaReceived\)\{waiting\.push\(name\);/);
  assert.match(refresh, /pc\\.connectionState!==\"connected\"&&state\\.socket\\?\\.readyState===WebSocket\\.OPEN&&Date\\.now\\(\\)-\\(peer\\.lastJoinSignalAt\\|\\|0\\)>=5000[\\s\\S]*?signal\\(\"group\\.call\\.join\",participant\\.userId\\)/,
    "join retries remain available only while the peer connection is not connected");
  assert.match(refresh, /pc\.signalingState===\"stable\"&&pc\.connectionState!==\"connected\"/,
    "only the designated offerer may start the initial offer while the peer is not connected");
});
