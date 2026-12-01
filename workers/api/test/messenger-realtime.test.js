import test from "node:test";
import assert from "node:assert/strict";
import { GomoGieMessageRoom } from "../src/index.js";

function createRoom(socketList = []) {
  const state = {
    getWebSockets: () => socketList,
    acceptWebSocket: socket => socketList.push(socket)
  };
  return new GomoGieMessageRoom(state, {});
}

function socketMock() {
  return {
    sent: [],
    closed: [],
    attachment: null,
    serializeAttachment(value) { this.attachment = value; },
    deserializeAttachment() { return this.attachment; },
    send(value) { this.sent.push(value); },
    close(code, reason) { this.closed.push({ code, reason }); }
  };
}

test("broadcast sends only the message-created event fields to connected sockets", async () => {
  const first = socketMock();
  const second = socketMock();
  const room = createRoom([first, second]);
  const response = await room.fetch(new Request("https://room.internal/broadcast", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      type: "message.created",
      conversationId: "conversation-123",
      messageId: "message-456",
      senderId: "user-789",
      createdAt: "2026-11-29T10:00:00.000Z",
      privateBody: "must not be broadcast"
    })
  }));

  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { delivered: 2 });
  for (const socket of [first, second]) {
    assert.equal(socket.sent.length, 1);
    const event = JSON.parse(socket.sent[0]);
    assert.deepEqual(Object.keys(event).sort(), [
      "conversationId", "createdAt", "messageId", "senderId", "type"
    ]);
    assert.equal(event.type, "message.created");
    assert.equal(event.privateBody, undefined);
  }
});

test("broadcast rejects malformed or unsupported events without delivery", async () => {
  const socket = socketMock();
  const room = createRoom([socket]);
  for (const event of [
    null,
    { type: "message.deleted", conversationId: "conversation-123", messageId: "message-456", senderId: "user-789" },
    { type: "message.created", conversationId: "", messageId: "message-456", senderId: "user-789" }
  ]) {
    const response = await room.fetch(new Request("https://room.internal/broadcast", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(event)
    }));
    assert.equal(response.status, 400);
  }
  assert.equal(socket.sent.length, 0);
});

test("room answers heartbeat ping with pong", () => {
  const socket = socketMock();
  const room = createRoom([socket]);
  room.webSocketMessage(socket, JSON.stringify({ type: "ping" }));
  assert.equal(socket.sent.length, 1);
  assert.equal(JSON.parse(socket.sent[0]).type, "pong");
});

test("room rejects client attempts to send arbitrary socket messages", () => {
  const socket = socketMock();
  const room = createRoom([socket]);
  room.webSocketMessage(socket, JSON.stringify({ type: "message.created", body: "forged" }));
  assert.deepEqual(socket.closed, [{ code: 1008, reason: "client_messages_not_supported" }]);
});

test("room broadcasts typing events only with the authenticated socket identity", () => {
  const sender = socketMock();
  const recipient = socketMock();
  sender.serializeAttachment({ userId: "user-1", conversationId: "conversation-1" });
  recipient.serializeAttachment({ userId: "user-2", conversationId: "conversation-1" });
  const room = createRoom([sender, recipient]);
  room.webSocketMessage(sender, JSON.stringify({ type: "typing.start", userId: "forged-user" }));
  assert.equal(sender.sent.length, 0);
  assert.equal(recipient.sent.length, 1);
  assert.deepEqual(JSON.parse(recipient.sent[0]), {
    type: "typing.start",
    conversationId: "conversation-1",
    userId: "user-1",
    at: JSON.parse(recipient.sent[0]).at
  });
});

test("room rejects typing events from sockets without authenticated identity", () => {
  const sender = socketMock();
  const recipient = socketMock();
  const room = createRoom([sender, recipient]);
  room.webSocketMessage(sender, JSON.stringify({ type: "typing.start" }));
  assert.deepEqual(sender.closed, [{ code: 1008, reason: "client_messages_not_supported" }]);
  assert.equal(recipient.sent.length, 0);
});

test("room rejects non-text and oversized client socket messages", () => {
  const socket = socketMock();
  const room = createRoom([socket]);
  room.webSocketMessage(socket, new Uint8Array([1, 2, 3]));
  assert.deepEqual(socket.closed, [{ code: 1008, reason: "unsupported_message" }]);
});

test("Worker preserves the WebSocket endpoint when adding response security headers", async () => {
  const { readFile } = await import("node:fs/promises");
  const source = await readFile(new URL("../src/index.js", import.meta.url), "utf8");
  assert.match(source, /if \(response\.webSocket\)\s*\{\s*return new Response\(null,\s*\{\s*status: 101,\s*webSocket: response\.webSocket,\s*headers: resultHeaders\s*\}\);\s*\}/s);
});

test("room broadcasts delivery and read receipts without message content", async () => {
  const socket = socketMock();
  const room = createRoom([socket]);
  const events = [
    { type: "message.delivered", conversationId: "conversation-1", recipientId: "recipient-1", deliveredAt: "2026-11-29T10:00:00.000Z", content: "must not leak" },
    { type: "message.read", conversationId: "conversation-1", readerId: "reader-1", readAt: "2026-11-29T10:01:00.000Z", content: "must not leak" }
  ];
  for (const event of events) {
    const response = await room.fetch(new Request("https://room.internal/broadcast", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(event)
    }));
    assert.equal(response.status, 200);
  }
  assert.deepEqual(socket.sent.map(JSON.parse), [
    { type: "message.delivered", conversationId: "conversation-1", recipientId: "recipient-1", deliveredAt: "2026-11-29T10:00:00.000Z" },
    { type: "message.read", conversationId: "conversation-1", readerId: "reader-1", readAt: "2026-11-29T10:01:00.000Z" }
  ]);
});

test("Messenger receipts require conversation membership and are wired end-to-end", async () => {
  const { readFile } = await import("node:fs/promises");
  const worker = await readFile(new URL("../src/index.js", import.meta.url), "utf8");
  const frontend = await readFile(new URL("../../../index.html", import.meta.url), "utf8");
  const schema = await readFile(new URL("../sql/0033_messenger_delivery_receipts.sql", import.meta.url), "utf8");
  assert.ok(worker.includes("messageAcknowledgeMatch=path.match"));
  assert.ok(worker.includes("conversation_members WHERE conversation_id=? AND user_id=?"));
  assert.ok(worker.includes("m.sender_id<>?"));
  assert.ok(worker.includes("INSERT OR IGNORE INTO gomogie_message_delivery_receipts"));
  assert.ok(worker.includes("message.read"));
  assert.ok(worker.includes("deliveredAt,readAt"));
  assert.ok(frontend.includes("/messages/acknowledge"));
  assert.ok(frontend.includes("messageReceiptMarkup"));
  assert.ok(frontend.includes('"message.delivered","message.read"'));
  assert.ok(schema.includes("PRIMARY KEY(message_id, recipient_id)"));
});

test("room relays authenticated voice-call signaling without trusting client identity", () => {
  const sender = socketMock();
  const recipient = socketMock();
  sender.serializeAttachment({ userId: "caller-1", conversationId: "conversation-1" });
  recipient.serializeAttachment({ userId: "callee-1", conversationId: "conversation-1" });
  const room = createRoom([sender, recipient]);
  const sdp = "v=0\\r\\no=- 1 1 IN IP4 127.0.0.1\\r\\ns=-\\r\\nt=0 0";
  room.webSocketMessage(sender, JSON.stringify({ type: "call.offer", callId: "call-12345678-1234", mediaType: "audio", sdp, userId: "forged-user" }));
  assert.equal(sender.sent.length, 0);
  assert.equal(recipient.sent.length, 1);
  assert.deepEqual(JSON.parse(recipient.sent[0]), {
    type: "call.offer", conversationId: "conversation-1", userId: "caller-1",
    callId: "call-12345678-1234", mediaType: "audio", sdp
  });
});

test("room rejects malformed, oversized and unsupported call signaling", () => {
  const sender = socketMock();
  const recipient = socketMock();
  sender.serializeAttachment({ userId: "caller-1", conversationId: "conversation-1" });
  const room = createRoom([sender, recipient]);
  room.webSocketMessage(sender, JSON.stringify({ type: "call.offer", callId: "bad", mediaType: "audio", sdp: "v=0" }));
  assert.deepEqual(sender.closed.at(-1), { code: 1008, reason: "invalid_call_signal" });
  sender.closed.length = 0;
  room.webSocketMessage(sender, JSON.stringify({ type: "call.offer", callId: "call-12345678-1234", mediaType: "video", sdp: "v=0" }));
  assert.equal(recipient.sent.length, 1);
  assert.deepEqual(JSON.parse(recipient.sent[0]), {
    type: "call.offer", conversationId: "conversation-1", userId: "caller-1",
    callId: "call-12345678-1234", mediaType: "video", sdp: "v=0"
  });
  sender.closed.length = 0;
  room.webSocketMessage(sender, JSON.stringify({ type: "call.offer", callId: "call-87654321-4321", mediaType: "screen", sdp: "v=0" }));
  assert.deepEqual(sender.closed.at(-1), { code: 1008, reason: "invalid_call_signal" });
  sender.closed.length = 0;
  room.webSocketMessage(sender, "x".repeat(20001));
  assert.deepEqual(sender.closed.at(-1), { code: 1009, reason: "message_too_large" });
  assert.equal(recipient.sent.length, 1);
});

test("room relays voice-call answers, ICE candidates and end events with socket identity", () => {
  const sender = socketMock();
  const recipient = socketMock();
  sender.serializeAttachment({ userId: "callee-1", conversationId: "conversation-2" });
  const room = createRoom([sender, recipient]);
  const callId = "call-87654321-4321";
  room.webSocketMessage(sender, JSON.stringify({ type: "call.answer", callId, sdp: "v=0\\r\\no=- 2 2 IN IP4 127.0.0.1\\r\\ns=-\\r\\nt=0 0" }));
  room.webSocketMessage(sender, JSON.stringify({ type: "call.ice", callId, candidate: { candidate: "candidate:1 1 UDP 1 192.0.2.1 1234 typ host", sdpMid: "0", sdpMLineIndex: 0, usernameFragment: "abcd" } }));
  room.webSocketMessage(sender, JSON.stringify({ type: "call.end", callId }));
  assert.equal(recipient.sent.length, 3);
  const [answer, ice, ended] = recipient.sent.map(JSON.parse);
  assert.equal(answer.type, "call.answer");
  assert.equal(answer.userId, "callee-1");
  assert.equal(answer.sdp.startsWith("v=0"), true);
  assert.deepEqual(ice.candidate, { candidate: "candidate:1 1 UDP 1 192.0.2.1 1234 typ host", sdpMid: "0", sdpMLineIndex: 0, usernameFragment: "abcd" });
  assert.deepEqual(ended, { type: "call.end", conversationId: "conversation-2", userId: "callee-1", callId });
  assert.equal(JSON.stringify(recipient.sent).includes("private"), false);
});

 
test("Messenger video calling, incoming alerts and invitation recovery are wired end-to-end", async () => {
  const { readFile } = await import("node:fs/promises");
  const worker = await readFile(new URL("../src/index.js", import.meta.url), "utf8");
  const frontend = await readFile(new URL("../../../index.html", import.meta.url), "utf8");
  const serviceWorker = await readFile(new URL("../../../sw.js", import.meta.url), "utf8");
  const migration = await readFile(new URL("../sql/0034_messenger_call_invitations.sql", import.meta.url), "utf8");
  const callHistoryMigration = await readFile(new URL("../sql/0035_messenger_call_history.sql", import.meta.url), "utf8");
  assert.ok(worker.includes("callInvitationMatch"));
  assert.ok(worker.includes("gomogie_call_invitations"));
  assert.ok(worker.includes('call:{title:"Incoming "'));
  assert.ok(worker.includes('["audio", "video"].includes(payload.mediaType)'));
  assert.ok(frontend.includes('id="chatVideoCall"'));
  assert.ok(frontend.includes("startCallRingtone"));
  assert.ok(frontend.includes("startCallVibration"));
  assert.ok(frontend.includes("stopCallVibration"));
  assert.ok(frontend.includes("navigator.vibrate([250,120,250,120,500])"));
  assert.ok(frontend.includes("startCallWaitingTone"));
  assert.ok(frontend.includes("resumeCallAudio"));
  assert.ok(frontend.includes('video:mediaType==="video"'));
  assert.ok(frontend.includes("call-invitation"));
  assert.ok(frontend.includes("restorePendingCallInvitation"));
  assert.ok(frontend.includes("callSwitchCamera"));
  assert.ok(serviceWorker.includes('self.addEventListener("push"'));
  assert.ok(migration.includes("CREATE TABLE IF NOT EXISTS gomogie_call_invitations"));
  assert.ok(worker.includes("callEventMatch"));
  assert.ok(worker.includes("gomogie_call_events"));
  assert.ok(worker.includes('type:"call.history"'));
  assert.ok(worker.includes("call_missed"));
  assert.ok(frontend.includes("callEventMarkup"));
  assert.ok(frontend.includes("recordCallEvent"));
  assert.ok(frontend.includes("gomogiePendingCallAction"));
  assert.ok(serviceWorker.includes('actions:Array.isArray(data.actions)'));
  assert.ok(serviceWorker.includes("requireInteraction:isCall"));
  assert.ok(serviceWorker.includes('event.action==="decline"'));
  assert.ok(serviceWorker.includes('targetUrl.searchParams.set("gomogieCallAction",event.action)'));
  assert.ok(worker.includes("ce.status='ringing'"));
  assert.ok(worker.includes('actions:notification.type==="call"?[{action:"answer",title:"Accept"},{action:"decline",title:"Decline"}]:[]'));
  assert.ok(worker.includes('"Urgency":'));
  assert.ok(worker.includes('ttl: 35'));
  assert.ok(worker.includes('urgency: "high"'));
  assert.ok(worker.includes('title:"Accept"'));
  assert.ok(callHistoryMigration.includes("CREATE TABLE IF NOT EXISTS gomogie_call_events"));
});


test("answered calls do not create a redundant push or inbox notification", async () => {
  const { readFile } = await import("node:fs/promises");
  const source = await readFile(new URL("../src/index.js", import.meta.url), "utf8");
  const start = source.indexOf("const callEventMatch = path.match");
  const end = source.indexOf("const realtimeTicketMatch = path.match", start);
  assert.ok(start >= 0 && end > start, "call event handler must exist");
  const handler = source.slice(start, end);
  assert.match(handler, /if\s*\(event\s*===\s*"answered"\)[\s\S]*?DELETE FROM notifications[\s\S]*?else\s*\{[\s\S]*?INSERT INTO notifications[\s\S]*?notifyPushDevices/);
  assert.doesNotMatch(handler, /const type=event==="answered"\?"call_answered"/);
});


test("video-call self-view uses one authoritative full-frame CSS rule and refreshes the app shell cache", async () => {
  const { readFile } = await import("node:fs/promises");
  const frontend = await readFile(new URL("../../../index.html", import.meta.url), "utf8");
  const serviceWorker = await readFile(new URL("../../../sw.js", import.meta.url), "utf8");
  assert.doesNotMatch(frontend, /\.chat-call-media\s+#chatLocalVideo\s*\{/);
  assert.equal((frontend.match(/#chatLocalPreviewFrame\s+#chatLocalVideo\s*\{/g) || []).length, 1);
  assert.match(frontend, /#chatLocalPreviewFrame\s+#chatLocalVideo\s*\{[\s\S]*?width:100%;height:100%;[\s\S]*?object-fit:cover/);
  assert.match(serviceWorker, /^const CACHE_NAME=CACHE_PREFIX\+"v\d+";$/m);
});


test("Stories enforce authenticated MP4/MOV media, audience checks and licensed music metadata", async () => {
  const { readFile } = await import("node:fs/promises");
  const source = await readFile(new URL("../src/index.js", import.meta.url), "utf8");
  const schema = await readFile(new URL("../sql/0045_story_video_music.sql", import.meta.url), "utf8");
  const videoSchema = await readFile(new URL("../sql/0046_story_video_assets.sql", import.meta.url), "utf8");
  const frontend = await readFile(new URL("../../../index.html", import.meta.url), "utf8");
  const serviceWorker = await readFile(new URL("../../../sw.js", import.meta.url), "utf8");
  assert.match(source, /path==="\/v1\/stories\/video"&&method==="POST"/);
  assert.match(source, /path\.startsWith\("\/v1\/stories"\)/);
  assert.match(source, /gomogie_story_video_assets/);
  assert.match(source, /LEFT JOIN gomogie_story_video_assets va ON va\.id=s\.video_id/);
  assert.match(source, /musicHostAllowed/);
  assert.match(source, /s\.visibility='followers'/);
  assert.match(source, /s\.visibility='friends'/);
  assert.match(schema, /ADD COLUMN music_json/);
  assert.match(videoSchema, /video\/quicktime/);
  assert.match(frontend, /async function uploadStoryVideo\(file/);
  assert.match(frontend, /captureBoomerang/);
  assert.match(frontend, /new Audio\(music\.stream\)/);
  assert.match(serviceWorker, /^const CACHE_NAME=CACHE_PREFIX\+"v\d+";$/m);
});


test("voice calls always render audio-only UI and never expose video preview controls", async () => {
  const { readFile } = await import("node:fs/promises");
  const frontend = await readFile(new URL("../../../index.html", import.meta.url), "utf8");
  const callButton = frontend.indexOf('id="chatVoiceCall"');
  const videoButton = frontend.indexOf('id="chatVideoCall"');
  const show = frontend.indexOf("const showCallPanel=");
  const stop = frontend.indexOf("const stopVoiceCall=");
  const handler = frontend.indexOf('callButton.onclick=()=>startVoiceCall("audio")');
  const videoHandler = frontend.indexOf('videoCallButton.onclick=()=>startVoiceCall("video")');
  assert.ok(callButton >= 0 && videoButton > callButton);
  assert.ok(handler >= 0 && videoHandler > handler);
  assert.match(frontend.slice(show, stop), /callPanel\.dataset\.callMedia=video\?"video":"audio"/);
  assert.match(frontend, /\.chat-call-media\[hidden\],\.chat-call-panel\[data-call-media="audio"\] \.chat-call-media\{display:none!important\}/);
  assert.match(frontend.slice(show, stop), /callMute\.hidden=!connected;callCamera\.hidden=!connected\|\|!video;callSwitchCamera\.hidden=!connected\|\|!video/);
  assert.match(frontend.slice(stop, stop + 1400), /delete callPanel\.dataset\.callMedia;callMedia\.hidden=true/);
});


test("group-call signaling is delivered only to the addressed participant in the same conversation", () => {
  const sender = socketMock(), target = socketMock(), other = socketMock(), foreign = socketMock();
  sender.serializeAttachment({ userId: "host-1", conversationId: "group-1" });
  target.serializeAttachment({ userId: "member-2", conversationId: "group-1" });
  other.serializeAttachment({ userId: "member-3", conversationId: "group-1" });
  foreign.serializeAttachment({ userId: "member-2", conversationId: "group-2" });
  const room = createRoom([sender, target, other, foreign]);
  const sdp = "v=0\\r\\no=- 1 1 IN IP4 127.0.0.1\\r\\ns=-\\r\\nt=0 0";
  room.webSocketMessage(sender, JSON.stringify({ type: "group.call.offer", callId: "group-call-12345678", targetUserId: "member-2", peerUserId: "member-2", mediaType: "video", sdp, userId: "forged" }));
  assert.equal(sender.sent.length, 0);
  assert.equal(target.sent.length, 1);
  assert.equal(other.sent.length, 0);
  assert.equal(foreign.sent.length, 0);
  assert.deepEqual(JSON.parse(target.sent[0]), { type: "group.call.offer", conversationId: "group-1", userId: "host-1", callId: "group-call-12345678", targetUserId: "member-2", peerUserId: "member-2", mediaType: "video", sdp });
});

test("group-call signaling rejects missing and self-directed targets", () => {
  const sender = socketMock();
  sender.serializeAttachment({ userId: "host-1", conversationId: "group-1" });
  const room = createRoom([sender]);
  room.webSocketMessage(sender, JSON.stringify({ type: "group.call.join", callId: "group-call-12345678", peerUserId: "member-2" }));
  assert.deepEqual(sender.closed.at(-1), { code: 1008, reason: "invalid_call_signal" });
  sender.closed.length = 0;
  room.webSocketMessage(sender, JSON.stringify({ type: "group.call.leave", callId: "group-call-12345678", targetUserId: "host-1", peerUserId: "host-1" }));
  assert.deepEqual(sender.closed.at(-1), { code: 1008, reason: "invalid_call_signal" });
});

test("group-call session schema and authenticated membership/action routes are wired", async () => {
  const { readFile } = await import("node:fs/promises");
  const worker = await readFile(new URL("../src/index.js", import.meta.url), "utf8");
  const migration = await readFile(new URL("../sql/0047_messenger_group_calls.sql", import.meta.url), "utf8");
  assert.match(worker, /groupCallMatch/);
  assert.match(worker, /group_call_requires_three_members/);
  assert.match(worker, /group_call_limit/);
  assert.match(worker, /group\.call\.offer/);
  assert.match(migration, /CREATE TABLE IF NOT EXISTS gomogie_group_calls/);
  assert.match(migration, /CREATE TABLE IF NOT EXISTS gomogie_group_call_participants/);
});

test("TURN credentials use server-side Cloudflare secrets and Messenger ICE fallback", async () => {
  const { readFile } = await import("node:fs/promises");
  const worker = await readFile(new URL("../src/index.js", import.meta.url), "utf8");
  const frontend = await readFile(new URL("../../../index.html", import.meta.url), "utf8");
  assert.match(worker, /REALTIME_TURN_TOKEN_ID/);
  assert.match(worker, /REALTIME_TURN_TOKEN_SECRET/);
  assert.match(worker, /generate-ice-servers/);
  assert.match(worker, /turn_not_configured/);
  assert.match(frontend, /getCallIceServers/);
  assert.match(frontend, /iceServers:call\.iceServers/);
  assert.match(frontend, /TURN relay unavailable; using STUN fallback/);
});

test("TURN response filters browser-incompatible port 53 relay URLs", async () => {
  const { readFile } = await import("node:fs/promises");
  const worker = await readFile(new URL("../src/index.js", import.meta.url), "utf8");
  assert.ok(worker.includes("!/:53(?:\\?|$)/"));
  assert.match(worker, /generate-ice-servers/);
});

test("group conversation route creates groups only with accepted friends and lists group metadata", async () => {
  const { readFile } = await import("node:fs/promises");
  const worker = await readFile(new URL("../src/index.js", import.meta.url), "utf8");
  const frontend = await readFile(new URL("../../../index.html", import.meta.url), "utf8");
  assert.match(worker, /path === "\/v1\/conversations\/group"/);
  assert.match(worker, /group_members_must_be_friends/);
  assert.match(worker, /WHERE c\.type='group'/);
  assert.match(worker, /member_count/);
  assert.match(frontend, /data-create-group/);
  assert.match(frontend, /\/v1\/conversations\/group/);
  assert.match(frontend, /data-type=/);
  assert.match(frontend, /data-conversation-type="group"/);
});

test("group messages fan out notifications to all other conversation members", async () => {
  const { readFile } = await import("node:fs/promises");
  const worker = await readFile(new URL("../src/index.js", import.meta.url), "utf8");
  assert.match(worker, /SELECT user_id FROM conversation_members WHERE conversation_id=\? AND user_id<>\?/);
  assert.match(worker, /Promise\.all\(\(recipients\.results\|\|\[\]\)\.map/);
  assert.match(worker, /New message in-app notification failed/);
  assert.match(worker, /New message push notification failed/);
});

test("group conversation history includes the authenticated member roster", async () => {
  const { readFile } = await import("node:fs/promises");
  const worker = await readFile(new URL("../src/index.js", import.meta.url), "utf8");
  const frontend = await readFile(new URL("../../../index.html", import.meta.url), "utf8");
  assert.match(worker, /conversationInfo\?\.type==="group"/);
  assert.match(worker, /conversation:\{type:conversationInfo\?\.type\|\|"direct"/);
  assert.match(worker, /members\}\);/);
  assert.match(frontend, /data\.members\|\|\[\]/);
  assert.match(frontend, /data-type=/);
  assert.match(frontend, /data-conversation-type="group"/);
});

test("Messenger frontend wires group-call invitations, peer mesh, and participant media grid", async () => {
  const { readFile } = await import("node:fs/promises");
  const frontend = await readFile(new URL("../../../index.html", import.meta.url), "utf8");
  const worker = await readFile(new URL("../src/index.js", import.meta.url), "utf8");
  assert.match(frontend, /id="chatGroupVoiceCall"/);
  assert.match(frontend, /id="chatGroupVideoCall"/);
  assert.match(frontend, /id="chatGroupCallGrid"/);
  assert.match(frontend, /const startGroupCall=async mediaType/);
  assert.match(frontend, /const acceptGroupCall=async/);
  assert.match(frontend, /new RTCPeerConnection\(\{iceServers:call\.iceServers/);
  assert.match(frontend, /group\.call\.offer/);
  assert.match(frontend, /group\.call\.answer/);
  assert.match(frontend, /group\.call\.ice/);
  assert.match(frontend, /refreshGroupCallSession\(\)/);
  assert.match(frontend, /callAccept\.onclick=\(\)=>activeGroupCall\?void acceptGroupCall\(\):void acceptVoiceCall\(\)/);
  assert.match(worker, /type: "group\.call\.state", callId, action: "invited"/);
  assert.match(worker, /type: "group\.call\.state", callId, action: "joined"/);
  assert.match(worker, /type: "group\.call\.state", callId, action: "ended"/);
});

test("group-call invitations expire cleanly and notify active conversation sockets", async () => {
  const { readFile } = await import("node:fs/promises");
  const worker = await readFile(new URL("../src/index.js", import.meta.url), "utf8");
  assert.match(worker, /UPDATE gomogie_group_call_participants SET status='missed',left_at=\?/);
  assert.match(worker, /DELETE FROM notifications WHERE type='call'/);
  assert.match(worker, /group_call_already_active/);
  assert.match(worker, /action: "expired", status: "ended"/);
  assert.match(worker, /action: nextStatus, status: nextStatus/);
});

test("group-call audio tiles attach remote audio and preserve early ICE candidates", async () => {
  const { readFile } = await import("node:fs/promises");
  const frontend = await readFile(new URL("../../../index.html", import.meta.url), "utf8");
  assert.match(frontend, /<audio autoplay playsinline><\/audio><span class="group-call-avatar">/);
  assert.match(frontend, /querySelector\("video,audio"\)/);
  assert.match(frontend, /pendingCandidates:new Map\(\)/);
  assert.match(frontend, /pendingCandidates\?\.get\(uid\)\|\|\[\]/);
  assert.match(frontend, /pendingCandidates\.set\(uid,\[\]\)/);
});

test("group-call push notifications are labeled as group calls and retain Answer/Decline actions", async () => {
  const { readFile } = await import("node:fs/promises");
  const worker = await readFile(new URL("../src/index.js", import.meta.url), "utf8");
  const serviceWorker = await readFile(new URL("../../../sw.js", import.meta.url), "utf8");
  assert.match(worker, /notification\.groupCallId\?"group ":""/);
  assert.match(worker, /notification\.groupCallId\?name\+" started a group call/);
  assert.match(worker, /notification\.type==="call"\?\[\{action:"answer",title:"Accept"\},\{action:"decline",title:"Decline"\}\]/);
  assert.match(serviceWorker, /event\.action==="decline"\|\|event\.action==="answer"/);
});
