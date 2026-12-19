import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { GomoGieMessageRoom } from "../src/index.js";

function createRoom(socketList = [], env = {}) {
  const state = {
    getWebSockets: () => socketList,
    acceptWebSocket: socket => socketList.push(socket)
  };
  return new GomoGieMessageRoom(state, env);
}


function groupCallDbMock({ callStatus = "active", initiatorId = "host-1", participants = {
  "host-1": "joined", "member-2": "joined", "member-3": "invited"
} } = {}) {
  return {
    DB: {
      prepare(sql) {
        return {
          bind(...values) {
            return {
              async first() {
                if (sql.includes("FROM gomogie_group_calls")) return { initiator_id: initiatorId, status: callStatus };
                if (sql.includes("FROM gomogie_group_call_participants")) {
                  return Object.prototype.hasOwnProperty.call(participants, values[1]) ? { status: participants[values[1]] } : null;
                }
                return null;
              }
            };
          }
        };
      }
    }
  };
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

test("Conference-only realtime rooms route authorized media signaling by conference identity", async () => {
  const conferenceId = "conference-call-12345678";
  const roomKey = "conference-" + conferenceId;
  const host = socketMock(), invited = socketMock(), unrelated = socketMock();
  host.serializeAttachment({ userId: "host-1", conversationId: roomKey, conferenceId });
  invited.serializeAttachment({ userId: "member-2", conversationId: roomKey, conferenceId });
  unrelated.serializeAttachment({ userId: "member-3", conversationId: roomKey, conferenceId });
  const room = createRoom([host, invited, unrelated], groupCallDbMock({
    initiatorId: "host-1",
    participants: { "host-1": "joined", "member-2": "joined", "member-3": "invited" }
  }));

  await room.webSocketMessage(host, JSON.stringify({
    type: "group.call.offer",
    callId: conferenceId,
    targetUserId: "member-2",
    peerUserId: "member-2",
    mediaType: "audio",
    sdp: "v=0"
  }));

  assert.equal(invited.sent.length, 1);
  assert.equal(unrelated.sent.length, 0);
  const event = JSON.parse(invited.sent[0]);
  assert.equal(event.conferenceId, conferenceId);
  assert.equal(event.conversationId, roomKey);
  assert.equal(event.type, "group.call.offer");
});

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
  assert.ok(worker.includes('actions:["call","conference_invite"].includes(notification.type)?[{action:"answer",title:"Accept"},{action:"decline",title:"Decline"}]:[]'));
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
  assert.match(serviceWorker, /^const CACHE_NAME=CACHE_PREFIX\+"v81";$/m);
});



test("legacy multi-photo Moments group by adjacent same-owner upload timestamps only", async () => {
  const { assignLegacyMomentGroups } = await import("../src/index.js");
  const base = Date.parse("2026-12-13T10:00:00.000Z");
  const row = (id, user_id, seconds, overrides = {}) => ({
    id, user_id, visibility: "public", media_type: "image",
    story_group_id: id, created_at: new Date(base + seconds * 1000).toISOString(),
    media_created_at: new Date(base + seconds * 1000).toISOString(), ...overrides
  });
  const rows = [
    row("a", "member-1", 0),
    row("b", "member-1", 30),
    row("c", "member-1", 75),
    row("other-user", "member-2", 20),
    row("later", "member-1", 400),
    row("private", "member-1", 80, { visibility: "friends" }),
    row("modern-1", "member-1", 90, { story_group_id: "explicit-batch" }),
    row("modern-2", "member-1", 100, { story_group_id: "explicit-batch" })
  ];
  const grouped = assignLegacyMomentGroups(rows);
  assert.equal(grouped[0].resolvedStoryGroupId, "legacy-a");
  assert.equal(grouped[1].resolvedStoryGroupId, "legacy-a");
  assert.equal(grouped[2].resolvedStoryGroupId, "legacy-a");
  assert.equal(grouped[3].resolvedStoryGroupId, "other-user");
  assert.equal(grouped[4].resolvedStoryGroupId, "later");
  assert.equal(grouped[5].resolvedStoryGroupId, "private");
  assert.equal(grouped[6].resolvedStoryGroupId, "explicit-batch");
  assert.equal(grouped[7].resolvedStoryGroupId, "explicit-batch");
  assert.equal(rows[0].story_group_id, "a", "legacy recovery must not mutate stored source rows");
});

test("Home Moment previews auto-slide through each user's own image group", async () => {
  const { readFile } = await import("node:fs/promises");
  const frontend = await readFile(new URL("../../../index.html", import.meta.url), "utf8");
  assert.match(frontend, /story-card-slide\.is-active\{opacity:1\}/);
  assert.match(frontend, /story-card-slide-back/);
  assert.match(frontend, /function startStoryCardAutoSlides\(root=view\)/);
  assert.match(frontend, /setInterval\(async\(\)=>[\s\S]*?\},3000\)/);
  assert.match(frontend, /storyMediaObjectUrl\(item\)/);
  assert.match(frontend, /document\.querySelector\("\.story-viewer-layer"\)/);
  assert.match(frontend, /startStoryCardAutoSlides\(view\)/);
});

test("Moment deletion removes the full selected publication and preserves media used elsewhere", async () => {
  const { readFile } = await import("node:fs/promises");
  const worker = await readFile(new URL("../src/index.js", import.meta.url), "utf8");
  const frontend = await readFile(new URL("../../../index.html", import.meta.url), "utf8");
  assert.match(worker, /path === "\/v1\/stories\/batch" && method === "DELETE"/);
  assert.match(worker, /storyIds\.length > 30/);
  assert.match(worker, /other\.media_id=m\.id AND other\.id NOT IN/);
  assert.match(worker, /other\.video_id=v\.id AND other\.id NOT IN/);
  assert.match(worker, /NOT EXISTS \(SELECT 1 FROM gomogie_post_media pm WHERE pm\.media_id=gomogie_media_assets\.id\)/);
  assert.match(frontend, /apiRequest\("\/v1\/stories\/batch",\{method:"DELETE",body:\{storyIds\}\}\)/);
  assert.match(frontend, /Delete this entire Moment and all /);
  assert.doesNotMatch(frontend, /apiRequest\("\/v1\/stories\/"\+encodeURIComponent\(item\.id\),\{method:"DELETE"\}\)/);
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
  const handler = frontend.indexOf('callButton.onclick=()=>handleCallButton("audio")');
  const videoHandler = frontend.indexOf('videoCallButton.onclick=()=>handleCallButton("video")');
  assert.ok(callButton >= 0 && videoButton > callButton);
  assert.ok(handler >= 0 && videoHandler > handler);
  assert.match(frontend, /const handleCallButton=\(mediaType\)=>/);
  assert.match(frontend.slice(show, stop), /callPanel\.dataset\.callMedia=video\?"video":"audio"/);
  assert.match(frontend, /\.chat-call-media\[hidden\],\.chat-call-panel\[data-call-media="audio"\] \.chat-call-media\{display:none!important\}/);
  assert.match(frontend, /\.chat-call-panel\[data-call-media="audio"\]:not\(\[hidden\]\)\{\s*flex:0 0 clamp\(230px,34dvh,310px\)!important;\s*height:clamp\(230px,34dvh,310px\)!important;/,
    "Voice calls must use a compact panel instead of the full-screen video layout");
  assert.match(frontend, /\.chat-call-panel\[data-call-media="audio"\] \.chat-call-state\{color:#fff!important\}/,
    "Voice call status must remain legible on the dark call surface");
  assert.match(frontend.slice(show, stop), /const localAudioReady=!!activeCall\?\.localStream\?\.getAudioTracks\?\.\(\)\.some\(track=>track\.readyState==="live"\)/);
  assert.match(frontend.slice(show, stop), /const localMediaReady=!!activeCall&&!waitingForAnswer&&localAudioReady/);
  assert.match(frontend.slice(show, stop), /setCallActionVisible\(callMute,localMediaReady\)/);
  assert.match(frontend.slice(show, stop), /setCallActionVisible\(callSpeaker,localMediaReady\)/);
  assert.match(frontend.slice(show, stop), /setCallActionVisible\(callCamera,localMediaReady&&video&&localVideoReady\)/);
  assert.match(frontend.slice(show, stop), /setCallActionVisible\(callSwitchCamera,localMediaReady&&video&&localVideoReady\)/);
  assert.match(frontend.slice(stop, stop + 1400), /delete callPanel\.dataset\.callMedia;callMedia\.hidden=true/);
});




test("outgoing call controls remain available while ringing or connecting after local media is ready", async () => {
  const { readFile } = await import("node:fs/promises");
  const frontend = await readFile(new URL("../../../index.html", import.meta.url), "utf8");
  const start = frontend.indexOf("const showCallPanel=");
  const end = frontend.indexOf("const stopVoiceCall=", start);
  const panel = frontend.slice(start, end);
  assert.match(panel, /const localAudioReady=[\s\S]*?readyState==="live"/);
  assert.match(panel, /const localVideoReady=[\s\S]*?readyState==="live"/);
  assert.match(panel, /const localMediaReady=!!activeCall&&!waitingForAnswer&&localAudioReady/);
  assert.match(panel, /setCallActionVisible\(callMute,localMediaReady\)/);
  assert.match(panel, /setCallActionVisible\(callSpeaker,localMediaReady\)/);
  assert.match(panel, /setCallActionVisible\(callCamera,localMediaReady&&video&&localVideoReady\)/);
  assert.match(panel, /setCallActionVisible\(callEnd,!!activeCall&&!waitingForAnswer\)/);
});

test("Conference participant grid is styled by the responsive call component, not inline layout patches", async () => {
  const { readFile } = await import("node:fs/promises");
  const frontend = await readFile(new URL("../../../index.html", import.meta.url), "utf8");
  const authoritative = frontend.slice(frontend.indexOf('<style id="gomogie-call-ui-authoritative">'), frontend.indexOf("</style>", frontend.indexOf('<style id="gomogie-call-ui-authoritative">')));
  assert.match(authoritative, /\.chat-group-call-grid\{position:absolute;inset:0;z-index:2;display:grid/);
  assert.match(authoritative, /\.chat-group-call-grid\[hidden\]\{display:none!important\}/);
  assert.match(authoritative, /\.chat-group-call-grid>\[data-group-peer\]\{[\s\S]*?aspect-ratio:16\/9/);
  assert.doesNotMatch(frontend, /groupCallGrid\.style\.cssText/);
});

test("group-call signaling is delivered only to the addressed participant in the same conversation", async () => {
  const sender = socketMock(), target = socketMock(), other = socketMock(), foreign = socketMock();
  sender.serializeAttachment({ userId: "host-1", conversationId: "group-1" });
  target.serializeAttachment({ userId: "member-2", conversationId: "group-1" });
  other.serializeAttachment({ userId: "member-3", conversationId: "group-1" });
  foreign.serializeAttachment({ userId: "member-2", conversationId: "group-2" });
  const room = createRoom([sender, target, other, foreign], groupCallDbMock());
  const sdp = "v=0\\r\\no=- 1 1 IN IP4 127.0.0.1\\r\\ns=-\\r\\nt=0 0";
  await room.webSocketMessage(sender, JSON.stringify({ type: "group.call.offer", callId: "group-call-12345678", targetUserId: "member-2", peerUserId: "member-2", mediaType: "video", sdp, userId: "forged" }));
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

test("group-call invitation signaling is addressed to the invited member", async () => {
  const sender = socketMock(), invited = socketMock(), unrelated = socketMock();
  sender.serializeAttachment({ userId: "host-1", conversationId: "group-1" });
  invited.serializeAttachment({ userId: "member-2", conversationId: "group-1" });
  unrelated.serializeAttachment({ userId: "member-3", conversationId: "group-1" });
  const room = createRoom([sender, invited, unrelated], groupCallDbMock({ participants: { "host-1": "joined", "member-2": "invited", "member-3": "invited" } }));
  await room.webSocketMessage(sender, JSON.stringify({
    type: "group.call.invite", callId: "group-call-12345678",
    targetUserId: "member-2", peerUserId: "member-2", mediaType: "audio"
  }));
  assert.equal(invited.sent.length, 1);
  assert.equal(unrelated.sent.length, 0);
  assert.deepEqual(JSON.parse(invited.sent[0]), {
    type: "group.call.invite", conversationId: "group-1", userId: "host-1",
    callId: "group-call-12345678", targetUserId: "member-2",
    peerUserId: "member-2", mediaType: "audio"
  });
});


test("group-call signaling rejects nonparticipants and non-invited targets", async () => {
  const sender = socketMock(), target = socketMock();
  sender.serializeAttachment({ userId: "host-1", conversationId: "group-1" });
  target.serializeAttachment({ userId: "outsider", conversationId: "group-1" });
  const room = createRoom([sender, target], groupCallDbMock());
  await room.webSocketMessage(sender, JSON.stringify({
    type: "group.call.offer", callId: "group-call-12345678",
    targetUserId: "outsider", peerUserId: "outsider", mediaType: "audio", sdp: "v=0"
  }));
  assert.deepEqual(sender.closed.at(-1), { code: 1008, reason: "group_call_not_authorized" });
  assert.equal(target.sent.length, 0);
});

test("group-call session schema and authenticated membership/action routes are wired", async () => {
  const { readFile } = await import("node:fs/promises");
  const worker = await readFile(new URL("../src/index.js", import.meta.url), "utf8");
  const migration = await readFile(new URL("../sql/0047_messenger_group_calls.sql", import.meta.url), "utf8");
  const frontend = await readFile(new URL("../../../index.html", import.meta.url), "utf8");
  const inlineScripts = [...frontend.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/gi)].filter(([, attrs]) => !/\btype\s*=\s*["']application\//i.test(attrs)).map(([, , source]) => source).filter(source => source.trim());
  assert.ok(inlineScripts.length > 0, "frontend inline scripts must be present");
  for (const source of inlineScripts) assert.doesNotThrow(() => new Function(source), "frontend inline script must parse");
  assert.match(worker, /turn-credentials/);
  assert.match(worker, /REALTIME_TURN_TOKEN_ID/);
  assert.match(worker, /REALTIME_TURN_TOKEN_SECRET/);
  assert.ok(frontend.includes("resumeActiveGroupCall"));
  assert.ok(frontend.includes("realtimeTicketPending"), "realtime ticket requests must be deduplicated during resume events");
  assert.ok(frontend.includes("const recoverRealtimeConnection=()=>"), "Messenger must actively recover its realtime socket after app resume");
  assert.ok(frontend.includes("resume_stale_connection"), "stale iOS Safari sockets must be closed and reconnected");
  assert.ok(frontend.includes('window.addEventListener("pageshow",realtimeResumeHandler)'));
  assert.ok(frontend.includes('window.addEventListener("focus",realtimeResumeHandler)'));
  assert.ok(frontend.includes('document.removeEventListener("visibilitychange",realtimeResumeHandler)'), "resume listeners must be cleaned up when the thread closes");
  assert.ok(frontend.includes("Connection restored — tap Rejoin"));
  assert.ok(frontend.includes('textContent=rejoining?"Rejoin":"Accept"'));
  assert.ok(frontend.includes('textContent=rejoining?(host?"End Conference":"Leave Conference"):"Decline"'));
  assert.ok(frontend.includes('activeGroupCall.status="reconnecting"'));
  assert.ok(frontend.includes("createOffer({iceRestart:true})"));
  assert.ok(frontend.includes("peer.restartIce()"));
  assert.ok(frontend.includes('peer.signalingState==="have-local-offer"'));
  assert.ok(frontend.includes('mine?.status==="invited"&&!group.accepted'));
  assert.ok(frontend.includes('groupSignal("group.call.invite",group,peerId,{mediaType:group.mediaType})'));
  assert.ok(frontend.includes('const rejoining=group.status==="joined"'));
  assert.ok(frontend.includes('if(!rejoining)await apiRequest(group.conferenceOnly?"/v1/conferences/"+encodeURIComponent(group.conferenceId):"/v1/conversations/"+encodeURIComponent(id)+"/group-call"'));
  assert.ok(frontend.includes('if(rejoining){'));
  assert.ok(frontend.includes('if(rejoining)group.localStream?.getTracks().forEach(track=>track.stop())'));
  assert.ok(frontend.includes('group.pendingOffers.clear();group.pendingCandidates.clear()'));
  assert.ok(frontend.includes("const refreshGroupCallParticipants=async group=>"), "accepted participants must refresh the authoritative joined-member list");
  assert.ok(frontend.includes("await refreshGroupCallParticipants(group)"), "all joining peers must discover participants who joined earlier");
  assert.ok(frontend.includes("currentUser.id.localeCompare(peerId)<0"), "only one side of each peer pair should initiate the WebRTC offer");
  assert.match(frontend, /groupSignal\("group\.call\.join",group,peerId\);await makeGroupPeer\(group,peerId,currentUser\.id\.localeCompare\(peerId\)<0\)/, "new participants must establish mesh peers with every already-joined participant");
  assert.match(frontend, /conference:\["<svg[\s\S]*?Conference"\]/, "Conference sidebar uses a combined people-and-video icon");
  assert.ok(frontend.includes('if(rejoining&&activeGroupCall===group)'));
  assert.ok(frontend.includes('Unable to rejoin — tap Rejoin to try again'));
  assert.match(worker, /groupCallMatch/);
  assert.match(worker, /groupMembersMatch/);
  assert.match(worker, /input\?\.type === "group"/);
  assert.match(worker, /only_group_creator_can_add_members/);
  assert.match(worker, /group_members_must_be_friends/);
  assert.match(worker, /receiptRecipients/);
  assert.match(worker, /Promise\.all\(recipients\.map/);
  assert.match(worker, /group_call_already_active/);
  assert.match(worker, /expiredUnanswered/);
  assert.match(worker, /NOT EXISTS \(SELECT 1 FROM gomogie_group_call_participants p WHERE p.call_id=gc.call_id AND p.user_id<>gc.initiator_id AND p.status='joined'\)/);
  assert.match(worker, /EXISTS \(SELECT 1 FROM gomogie_group_calls WHERE call_id=\? AND status='active' AND expires_at>\?\)/);
  assert.match(worker, /group_call_invitation_expired/);
  assert.match(worker, /group_call_requires_three_members/);
  assert.match(worker, /group_call_limit/);
  assert.match(worker, /group\.call\.offer/);
  assert.match(worker, /group\.call\.invite/);
  assert.match(worker, /\["invited", "joined"\]\.includes\(participant\.status\)/);
  assert.match(migration, /CREATE TABLE IF NOT EXISTS gomogie_group_calls/);
  assert.match(migration, /CREATE TABLE IF NOT EXISTS gomogie_group_call_participants/);
  assert.match(migration, /CREATE UNIQUE INDEX IF NOT EXISTS idx_gomogie_group_calls_one_active/);
});


test("production D1 migrations and Worker deployment only run on pushes to main", async () => {
  const { readFile } = await import("node:fs/promises");
  const workflow = await readFile(new URL("../../../.github/workflows/worker-check.yml", import.meta.url), "utf8");
  assert.doesNotMatch(workflow, /github\.event_name\s*!=\s*'pull_request'/);
  assert.match(workflow, /github\.event_name\s*==\s*'push'\s*&&\s*github\.ref\s*==\s*'refs\/heads\/main'/);
  assert.equal((workflow.match(/github\.event_name\s*==\s*'push'\s*&&\s*github\.ref\s*==\s*'refs\/heads\/main'/g) || []).length, 29);
  assert.match(workflow, /Apply per-comment reaction schema/);
  assert.ok(workflow.indexOf("Apply per-comment reaction schema") < workflow.indexOf("Deploy Worker to Cloudflare"));
  assert.match(workflow, /Apply curated Communities starter gallery/);
  assert.match(workflow, /Apply English Communities starter content/);
  assert.match(workflow, /Apply Communities rich feed schema/);
  assert.match(workflow, /Apply Creator Studio post impression analytics schema/);
  assert.match(workflow, /Apply Creator Studio video watch analytics schema/);
  assert.match(workflow, /Apply Communities discovery category schema/);
});


test("group conversation membership, group audio/video mesh, TURN and reconnect are wired end-to-end", async () => {
  const { readFile } = await import("node:fs/promises");
  const frontend = await readFile(new URL("../../../index.html", import.meta.url), "utf8");
  const worker = await readFile(new URL("../src/index.js", import.meta.url), "utf8");
  const migration = await readFile(new URL("../sql/0047_messenger_group_calls.sql", import.meta.url), "utf8");
  const serviceWorker = await readFile(new URL("../../../sw.js", import.meta.url), "utf8");

  assert.match(frontend, /callButton\.onclick=\(\)=>handleCallButton\("audio"\)/);
  assert.match(frontend, /videoCallButton\.onclick=\(\)=>handleCallButton\("video"\)/);
  assert.match(frontend, /if\(!activeGroupCall\.accepted\)\{void acceptGroupCall\(\);return\}/);
  assert.match(frontend, /const startGroupCall=async\(mediaType\)=>/);
  assert.match(frontend, /const renderGroupCallTile=\(group,userId,stream\)=>/);
  assert.match(frontend, /const audio=document\.createElement\("audio"\)/);
  assert.match(frontend, /const video=document\.createElement\("video"\)/);
  assert.match(frontend, /pendingCandidates:new Map\(\)/);
  assert.match(frontend, /const resumeActiveGroupCall=async\(\)=>/);
  assert.match(frontend, /createOffer\(\{iceRestart:true\}\)/);
  assert.match(frontend, /Connection restored — tap Rejoin/);
  assert.match(frontend, /Unable to rejoin — tap Rejoin to try again/);

  assert.match(worker, /if \(input\?\.type === "group"\)/);
  assert.match(worker, /group_members_must_be_friends/);
  assert.match(worker, /const groupMembersMatch = path\.match/);
  assert.match(worker, /receiptRecipients/);
  assert.match(worker, /Promise\.all\(recipients\.map\(async recipient=>/);
  assert.match(worker, /groupCallId: callId/);
  assert.match(worker, /expiredUnanswered/);
  assert.match(worker, /REALTIME_TURN_TOKEN_ID/);
  assert.match(worker, /REALTIME_TURN_TOKEN_SECRET/);
  assert.match(worker, /turn_not_configured/);
  assert.match(worker, /path === "\/v1\/realtime\/turn-credentials" && method === "POST" && auth/);

  assert.match(migration, /CREATE TABLE IF NOT EXISTS gomogie_group_calls/);
  assert.match(migration, /CREATE TABLE IF NOT EXISTS gomogie_group_call_participants/);
  assert.match(migration, /idx_gomogie_group_calls_one_active/);
  assert.match(serviceWorker, /event\.action==="decline"\|\|event\.action==="answer"/);
});


test("Connect reopens group conversations with their original conversation type", async () => {
  const { readFile } = await import("node:fs/promises");
  const frontend = await readFile(new URL("../../../index.html", import.meta.url), "utf8");
  assert.match(frontend, /data-conversation-type="\'\+esc\(x\.type\|\|"direct"\)\+\'"/);
  assert.match(frontend, /openConversation\(b\.dataset\.openChat,b\.dataset\.title\|\|"Conversation",b\.dataset\.conversationType\|\|"direct",\[\]\)/);
});


test("notification deep links resolve and preserve the target conversation type", async () => {
  const { readFile } = await import("node:fs/promises");
  const frontend = await readFile(new URL("../../../index.html", import.meta.url), "utf8");
  assert.match(frontend, /showTab\(initialTab\)\.then\(async\(\)=>\{/);
  assert.match(frontend, /apiRequest\("\/v1\/conversations"\);const conversation=\(data\.items\|\|\[\]\)\.find\(item=>item\.id===initialConversationId\)/);
  assert.match(frontend, /openConversation\(conversation\.id,title,conversation\.type\|\|"direct",conversation\.participants\|\|\[\]\)/);
});


test("group creation does not call the Connect-local showTab function", async () => {
  const { readFile } = await import("node:fs/promises");
  const frontend = await readFile(new URL("../../../index.html", import.meta.url), "utf8");
  const start = frontend.indexOf("async function createGroupConversation(){");
  const end = frontend.indexOf("async function loadConversations(){", start);
  assert.notEqual(start, -1);
  assert.notEqual(end, -1);
  const createGroup = frontend.slice(start, end);
  assert.doesNotMatch(createGroup, /showTab\s*\(/);
  assert.match(createGroup, /openConversation\(result\.conversation\.id,details\.title,"group",\[\]\)/);
});


test("New Group button uses a direct isolated click handler", async () => {
  const { readFile } = await import("node:fs/promises");
  const frontend = await readFile(new URL("../../../index.html", import.meta.url), "utf8");
  const connectStart = frontend.indexOf("function connect(");
  const connectEnd = frontend.indexOf("function studio()", connectStart);
  assert.notEqual(connectStart, -1);
  assert.notEqual(connectEnd, -1);
  const connectSource = frontend.slice(connectStart, connectEnd);
  assert.match(connectSource, /createGroupButton=content\.querySelector\("\[data-create-group-conversation\]"\)/);
  assert.match(connectSource, /createGroupButton\.addEventListener\("click",async event=>\{/);
  assert.match(connectSource, /event\.stopPropagation\(\)/);
  assert.match(connectSource, /await createGroupConversation\(\)/);
  assert.doesNotMatch(connectSource, /if\(b\.dataset\.createGroupConversation\)/);
});


test("Group creation selects accepted friends instead of requiring remembered usernames", async () => {
  const { readFile } = await import("node:fs/promises");
  const frontend = await readFile(new URL("../../../index.html", import.meta.url), "utf8");
  const start = frontend.indexOf("async function openGroupConversationForm(){");
  const end = frontend.indexOf("async function createGroupConversation(){", start);
  assert.notEqual(start, -1);
  assert.notEqual(end, -1);
  const form = frontend.slice(start, end);
  assert.match(form, /apiRequest\("\/v1\/friends"\)/);
  assert.match(form, /data-select-friend/);
  assert.match(form, /friend\.displayName\|\|username/);
  assert.match(form, /friend\.avatarUrl/);
  assert.match(form, /selected\.size<2\|\|selected\.size>5/);
  assert.match(form, /close\(\{title,members\}\)/);
  assert.doesNotMatch(form, /name="members" type="text"/);
  assert.doesNotMatch(form, /username1, username2/);
});


test("Group name is read from its named input and Messages renders a searchable chat inbox", async () => {
  const { readFile } = await import("node:fs/promises");
  const frontend = await readFile(new URL("../../../index.html", import.meta.url), "utf8");
  const formStart = frontend.indexOf("async function openGroupConversationForm(){");
  const formEnd = frontend.indexOf("async function createGroupConversation(){", formStart);
  assert.notEqual(formStart, -1);
  assert.notEqual(formEnd, -1);
  const form = frontend.slice(formStart, formEnd);
  assert.match(form, /form\.querySelector\('\[name="title"\]'\)/);
  assert.match(form, /close\(\{title,members\}\)/);
  const inboxStart = frontend.indexOf('const createGroupAction=\'<div class="gomogie-inbox-toolbar"');
  assert.notEqual(inboxStart, -1);
  const inboxEnd = frontend.indexOf('const createGroupButton=content.querySelector', inboxStart);
  assert.notEqual(inboxEnd, -1);
  const inbox = frontend.slice(inboxStart, inboxEnd);
  assert.match(inbox, /data-chat-search/);
  assert.match(inbox, /data-open-chat=/);
  assert.match(inbox, /gomogie-chat-group-avatar/);
  assert.match(inbox, /gomogie-chat-unread/);
  assert.match(inbox, /No conversations found/);
  assert.doesNotMatch(inbox, />Open<\/button>/);
});


test("group rename API is authenticated, creator-only, and validates the persisted title", async () => {
  const { readFile } = await import("node:fs/promises");
  const worker = await readFile(new URL("../src/index.js", import.meta.url), "utf8");
  const frontend = await readFile(new URL("../../../index.html", import.meta.url), "utf8");
  assert.match(worker, /groupRenameMatch = path\.match/);
  assert.match(worker, /group\.created_by !== auth\.sub\) return json\(\{ error: "only_group_creator_can_rename" \}, 403\)/);
  assert.match(worker, /UPDATE conversations SET title=\? WHERE id=\? AND type='group' AND created_by=\?/);
  assert.match(worker, /const title = normalizeGroupTitle\(input\?\.title\)/);
  assert.match(worker, /const title = normalizeGroupTitle\(input\.title\)/);
  assert.match(frontend, /showGroupRenameDialog\(title\)/);
  assert.doesNotMatch(frontend, /prompt\("Enter a new group name"/);
  assert.match(frontend, /id="chatRenameGroup"/);
  assert.match(frontend, /apiRequest\("\/v1\/conversations\/".*?\/rename".*?method:"PATCH"/);
  assert.match(frontend, /titleNode\.textContent=title/);
  assert.match(frontend, /rowTitle\.textContent=title/);
  assert.match(frontend, /row\.dataset\.searchText=\[title,previousSearch\]/);
});


test("all application dialogs use GomoGie UI instead of native browser alert, confirm or prompt", async () => {
  const { readFile } = await import("node:fs/promises");
  const frontend = await readFile(new URL("../../../index.html", import.meta.url), "utf8");
  assert.match(frontend, /function showGomoNotice\(/);
  assert.match(frontend, /function showGomoConfirm\(/);
  assert.match(frontend, /function showGomoPrompt\(/);
  assert.doesNotMatch(frontend, /(?<![.\\w])confirm\s*\(/);
  assert.doesNotMatch(frontend, /(?<![.\\w])prompt\s*\(/);
  assert.doesNotMatch(frontend, /(?<![.\\w])alert\s*\(/);
});

test("group member management uses a themed accepted-friends picker and explicit remove confirmation", async () => {
  const { readFile } = await import("node:fs/promises");
  const frontend = await readFile(new URL("../../../index.html", import.meta.url), "utf8");
  assert.match(frontend, /async function showGroupMembersDialog\(/);
  assert.match(frontend, /apiRequest\("\/v1\/friends"\)/);
  assert.match(frontend, /data-add-friend/);
  assert.match(frontend, /data-remove-member/);
  assert.match(frontend, /6-members|6 members/);
  assert.match(frontend, /title:"Remove group member",confirmLabel:"Remove member",danger:true/);
  assert.doesNotMatch(frontend, /Enter a username to add, or type REMOVE/);
});


test("group member picker friend avatars stay constrained to the branded 40px avatar size", async () => {
  const { readFile } = await import("node:fs/promises");
  const frontend = await readFile(new URL("../../../index.html", import.meta.url), "utf8");
  assert.match(frontend, /\.gomogie-member-row img,\.gomogie-friend-option img,\.gomogie-member-avatar\{display:block;width:40px;height:40px;min-width:40px;max-width:40px;flex:0 0 40px;border-radius:50%;object-fit:cover/);
  assert.match(frontend, /class="gomogie-friend-option"[^>]*data-add-friend/);
});


test("unexpected API errors return English copy with a correlatable request reference", async () => {
  const { readFile } = await import("node:fs/promises");
  const worker = await readFile(new URL("../src/index.js", import.meta.url), "utf8");
  const frontend = await readFile(new URL("../../../index.html", import.meta.url), "utf8");
  assert.match(worker, /const requestId = crypto\.randomUUID\(\)/);
  assert.match(worker, /console\.error\("GomoGie API error", \{ requestId, method: request\.method, path: new URL\(request\.url\)\.pathname, error \}\)/);
  assert.match(worker, /message: "Server error\. Please try again\.", requestId/);
  assert.doesNotMatch(worker, /message: "Ralat pelayan\. Cuba lagi\."/);
  assert.match(frontend, /error\.requestId=String\(payload\?\.requestId\|\|""\)/);
  assert.match(frontend, /if\(code\.includes\("internal_error"\)\)return"Server error\. Please try again\."\+\(error\?\.requestId\?" Reference: "\+error\.requestId:""\)/);
});

test("group-call errors are translated to actionable English messages", async () => {
  const { readFile } = await import("node:fs/promises");
  const frontend = await readFile(new URL("../../../index.html", import.meta.url), "utf8");
  assert.match(frontend, /A Conference from a group conversation needs at least 3 participants/);
  assert.match(frontend, /Conferences support up to 6 participants/);
  assert.match(frontend, /A Conference is already in progress/);
  assert.match(frontend, /Unable to connect to the call relay/);
  assert.match(frontend, /service has reached its daily database write limit/);
});


test("group-call API preserves client call IDs and isolates notification failures", async () => {
  const { readFile } = await import("node:fs/promises");
  const worker = await readFile(new URL("../src/index.js", import.meta.url), "utf8");
  const frontend = await readFile(new URL("../../../index.html", import.meta.url), "utf8");
  assert.ok(worker.includes("? input.callId : \"\""));
  assert.ok(worker.includes('stage = "create_call_and_participants"'));
  assert.ok(worker.includes('GomoGie group call operation failed'));
  assert.ok(worker.includes('error: "group_call_internal_error", requestId'));
  assert.ok(worker.includes('Group call in-app notification deferred'));
  assert.ok(frontend.includes('Unable to start or update the Conference.'));
});


test("starting a group call waits for Messenger recovery instead of failing immediately", async () => {
  const { readFile } = await import("node:fs/promises");
  const frontend = await readFile(new URL("../../../index.html", import.meta.url), "utf8");
  assert.match(frontend, /const waitForRealtimeReady=async\(timeoutMs=15000\)=>/);
  assert.match(frontend, /recoverRealtimeConnection\(\)/);
  assert.match(frontend, /socket\?\.readyState===WebSocket\.OPEN&&Date\.now\(\)-lastRealtimePong<=55000/);
  assert.match(frontend, /Messenger is still reconnecting\. Please wait and try again\./);
  assert.match(frontend, /let groupCallStartPending=false/);
  assert.match(frontend, /activeCall\|\|groupCallStartPending\|\|voiceCallStartPending\)return/);
  assert.match(frontend, /finally\{groupCallStartPending=false;if\(!activeGroupCall\)\{setCallAudioSession\("auto"\);callButton\.disabled=false;videoCallButton\.disabled=false\}\}/);
});

 
test("direct voice and video call startup recovers Messenger realtime before requesting media", async () => {
  const { readFile } = await import("node:fs/promises");
  const frontend = await readFile(new URL("../../../index.html", import.meta.url), "utf8");
  const start = frontend.indexOf('let voiceCallStartPending=false;');
  const end = frontend.indexOf('const acceptVoiceCall=async()=>', start);
  assert.notEqual(start, -1);
  assert.notEqual(end, -1);
  const callSource = frontend.slice(start, end);
  assert.match(callSource, /if\(!await waitForRealtimeReady\(\)\)/);
  assert.match(callSource, /waitForRealtimeReady\(\)/);
  const readinessStart = frontend.indexOf("const waitForRealtimeReady=async(timeoutMs=15000)=>");
  const readinessEnd = frontend.indexOf("const startGroupCall=async(mediaType)=>", readinessStart);
  assert.notEqual(readinessStart, -1);
  assert.match(frontend.slice(readinessStart, readinessEnd), /recoverRealtimeConnection\(\)/);
  assert.match(callSource, /voiceCallStartPending=true/);
  assert.match(callSource, /finally\{voiceCallStartPending=false/);
  assert.doesNotMatch(callSource, /!realtimeSocket\|\|realtimeSocket\.readyState!==WebSocket\.OPEN/);
  assert.match(frontend, /groupCallStartPending\|\|voiceCallStartPending/);
});

 
test("restored group call keeps header call buttons actionable for accept and rejoin", async () => {
  const { readFile } = await import("node:fs/promises");
  const frontend = await readFile(new URL("../../../index.html", import.meta.url), "utf8");
  const restoreStart = frontend.indexOf("const restorePendingGroupCall=async()=>");
  const restoreEnd = frontend.indexOf("let groupCallStartPending=false", restoreStart);
  assert.notEqual(restoreStart, -1);
  const restoreSource = frontend.slice(restoreStart, restoreEnd);
  assert.doesNotMatch(restoreSource, /callButton\.disabled=true|videoCallButton\.disabled=true/);
  assert.match(frontend, /const handleCallButton=\(mediaType\)=>/);
  assert.match(frontend, /if\(!activeGroupCall\.accepted\)\{void acceptGroupCall\(\);return\}/);
  assert.match(frontend, /callButton\.onclick=\(\)=>handleCallButton\("audio"\)/);
  assert.match(frontend, /videoCallButton\.onclick=\(\)=>handleCallButton\("video"\)/);
});


test("Messenger realtime WebSocket route does not reference an undeclared stage variable", async () => {
  const { readFile } = await import("node:fs/promises");
  const worker = await readFile(new URL("../src/index.js", import.meta.url), "utf8");
  const routeStart = worker.indexOf('const realtimeSocketMatch = path.match');
  const routeEnd = worker.indexOf('if (path === "/v1/health"', routeStart);
  assert.notEqual(routeStart, -1);
  assert.notEqual(routeEnd, -1);
  const realtimeRoute = worker.slice(routeStart, routeEnd);
  assert.match(realtimeRoute, /DELETE FROM gomogie_realtime_tickets/);
  assert.match(realtimeRoute, /MESSAGE_ROOMS\.get\(roomId\)\.fetch/);
  assert.doesNotMatch(realtimeRoute, /\\bstage\\s*=/);
});


test("direct voice and video calls share TURN transport and Safari-safe single-stream playback", async () => {
  const { readFile } = await import("node:fs/promises");
  const frontend = await readFile(new URL("../../../index.html", import.meta.url), "utf8");
  const callStart = frontend.indexOf("const getCallIceServers=async()=>");
  const peerStart = frontend.indexOf("const makeVoicePeer=async call=>", callStart);
  const peerEnd = frontend.indexOf("const addPendingCallCandidates", peerStart);
  assert.notEqual(callStart, -1, "personal calls must request authenticated TURN credentials");
  assert.notEqual(peerStart, -1, "personal WebRTC peer must be created asynchronously with ICE credentials");
  const peerSource = frontend.slice(peerStart, peerEnd);
  assert.match(peerSource, /const iceServers=await getCallIceServers\(\)/);
  assert.match(peerSource, /new RTCPeerConnection\(\{iceServers,iceCandidatePoolSize:4\}\)/);
  assert.equal((frontend.match(/const peer=await makeVoicePeer\(call\)/g) || []).length, 2,
    "caller and callee must both await the shared ICE configuration");
  assert.match(frontend, /call\.remoteStream=call\.remoteStream\|\|new MediaStream\(\)/);
  assert.match(peerSource, /attachCallAudioToElement\(remoteAudio,new MediaStream\(audioTracks\)\)/, "remote audio must use the shared call playback attachment path");
  assert.match(frontend, /const isIOSCallAudio=\/iPad\|iPhone\|iPod\/.test\(navigator\.userAgent\|\|""\)/, "iOS Safari must use its direct WebRTC media playback path");
  assert.match(frontend, /if\(isIOSCallAudio\)\{\s*element\.srcObject=new MediaStream\(tracks\);\s*setCallAudioSession\("play-and-record"\);/, "iPhone playback must bypass the Web Audio MediaStreamDestination chain that can produce silence");
  assert.match(frontend, /const inspectCallAudioTransport=async call=>/, "call diagnostics must inspect actual sender and receiver tracks");
  assert.ok(frontend.includes("outboundPackets:outbound.reduce"), "call diagnostics must report outbound audio packet counts");
  assert.ok(frontend.includes("inboundPackets:inbound.reduce"), "call diagnostics must report inbound audio packet counts");
  assert.match(frontend, /setTimeout\(\(\)=>\{if\(activeCall===call&&call\.status==="connected"\)void inspectCallAudioTransport\(call\)\},4000\)/, "audio transport must be inspected after connection startup");
  assert.match(peerSource, /remoteVideo\.muted=true/);
  assert.match(peerSource, /remoteVideo\.srcObject=new MediaStream\(stream\.getVideoTracks\(\)\)/);
  assert.doesNotMatch(peerSource, /remoteVideoBackdrop|chat-video-backdrop/,
    "remote video must not create a second hidden video player");
  assert.match(frontend, /id="chatRemoteVideo" autoplay muted playsinline hidden/);
  assert.match(frontend, /id="chatLocalPreviewFrame"[^>]*hidden/);
  assert.match(frontend, /#chatRemoteVideo\[hidden\],#chatLocalPreviewFrame\[hidden\],#chatLocalVideo\[hidden\]\{display:none!important\}/);
  assert.doesNotMatch(frontend, /new RTCPeerConnection\(\{iceServers:\[\{urls:"stun:stun\.l\.google\.com:19302"\}\]\}\)/);
});

test("mobile call UI uses one premium responsive source of truth", async () => {
  const { readFile } = await import("node:fs/promises");
  const frontend = await readFile(new URL("../../../index.html", import.meta.url), "utf8");
  assert.equal((frontend.match(/id="gomogie-call-ui-authoritative"/g)||[]).length, 1,
    "call layout must have exactly one authoritative stylesheet");
  assert.doesNotMatch(frontend, /gomogie-voice-call-compact-overlay|gomogie-call-theme-and-controls-fix|gomogie-call-hidden-controls-fix/,
    "obsolete append-only call CSS patches must be removed");
  assert.match(frontend, /grid-template-rows:calc\(78px \+ env\(safe-area-inset-top\)\) 276px!important/,
    "voice calls must use a compact centered card");
  assert.match(frontend, /radial-gradient\(ellipse at 50% 48%,#16454a 0%,#0b2932 52%,#061820 100%\)/,
    "voice-call backdrop must retain the GomoGie navy/teal palette");
  assert.ok(frontend.includes(".chat-head-actions #chatVoiceCall,") && frontend.includes(".chat-head-actions #chatVideoCall{display:none!important}"),
    "call-only header controls must not duplicate active-call controls");
  assert.ok(frontend.includes(".chat-call-actions button[hidden]{display:none!important}"),
    "hidden actions must remain hidden");
  assert.match(frontend, /\.chat-call-media:not\(:has\(#chatRemoteVideo:not\(\[hidden\]\)\)\) #chatLocalPreviewFrame\{[\s\S]*?width:100%!important;height:100%!important/,
    "outgoing video must use the local preview as the main stage until the remote participant joins");
  assert.match(frontend, /\.chat-call-media:has\(#chatRemoteVideo:not\(\[hidden\]\)\) #chatLocalPreviewFrame\{[\s\S]*?width:clamp\(104px,27vw,132px\)!important/,
    "connected video must move the local preview into a floating picture-in-picture");
  assert.match(frontend, /object-fit:cover!important;object-position:center!important/,
    "video previews must fill their frame without letterboxing");
});

test("direct and Conference calls enforce role-specific action visibility at runtime", async () => {
  const { readFile } = await import("node:fs/promises");
  const frontend = await readFile(new URL("../../../index.html", import.meta.url), "utf8");
  assert.match(frontend, /const setCallActionVisible=\(button,visible\)=>\{[\s\S]*?button\.style\.setProperty\("display",visible\?"flex":"none","important"\)/);
  assert.match(frontend, /const waitingForAnswer=activeCall\?\.role==="callee"&&incoming/);
  assert.match(frontend, /setCallActionVisible\(callAccept,waitingForAnswer\)/);
  assert.match(frontend, /setCallActionVisible\(callReject,waitingForAnswer\)/);
  assert.match(frontend, /setCallActionVisible\(callMute,localMediaReady\)/);
  assert.match(frontend, /setCallActionVisible\(callSpeaker,localMediaReady\)/);
  assert.match(frontend, /setCallActionVisible\(callCamera,localMediaReady&&video&&localVideoReady\)/);
  assert.match(frontend, /setCallActionVisible\(callAddPeople,!!isConnected\)/);
  assert.match(frontend, /setCallActionVisible\(callAddPeople,!!activeGroupCall\?\.conferenceOnly&&groupAccepted&&activeGroupCall\?\.role==="host"\)/);
});

test("iOS calls explicitly route remote audio to receiver by default and speaker only on toggle", async () => {
  const { readFile } = await import("node:fs/promises");
  const frontend = await readFile(new URL("../../../index.html", import.meta.url), "utf8");
  assert.ok(frontend.includes('let callReceiverSinkId="",callSpeakerSinkId="",callSpeakerEnabled=false'));
  assert.ok(frontend.includes("const discoverCallAudioDevices=async()=>"));
  assert.ok(frontend.includes("/receiver|earpiece|handset/i"));
  assert.ok(frontend.includes("/speaker|loudspeaker/i"));
  assert.ok(frontend.includes("const applyCallAudioSinkToElement=async element=>"));
  assert.ok(frontend.includes("const sinkId=callSpeakerEnabled?callSpeakerSinkId:callReceiverSinkId"));
  assert.ok(frontend.includes("await applyCallAudioSink(callReceiverSinkId)"));
  assert.ok(frontend.includes("await applyCallAudioSink(callSpeakerSinkId)"));
  assert.match(frontend, /await applyCallAudioSinkToElement\(element\)/, "the shared audio attachment path must apply the selected output sink to each playback element");
  assert.ok(frontend.includes("await discoverCallAudioDevices()"));
  const outgoingStart=frontend.slice(frontend.indexOf("const startVoiceCall=async(mediaType=\"audio\")=>"),frontend.indexOf("const acceptVoiceCall=async()=>"));
  assert.match(outgoingStart,/prepareCallAudioSessionForCapture\(\);[\s\S]*?getUserMedia\([\s\S]*?activateCallAudioSessionAfterCapture\(\);[\s\S]*?discoverCallAudioDevices\(\);/, "outgoing calls must prepare the audio session before capture and activate it after microphone permission");
  assert.match(frontend,/if\(audioTracks\.length&&remoteAudio\)\{setCallAudioSession\("play-and-record"\);[\s\S]*?attachCallAudioToElement\(remoteAudio,new MediaStream\(audioTracks\)\)/, "remote call audio must enter the shared playback graph after the call audio session is activated");
  assert.ok(!frontend.includes('await applyCallAudioSink("")'));
  assert.ok(!frontend.includes("discoverCallSpeakerDevice"));
});


test("one-to-one call buffers local ICE candidates until the offer or answer is signaled", async () => {
  const { readFile } = await import("node:fs/promises");
  const frontend = await readFile(new URL("../../../index.html", import.meta.url), "utf8");
  assert.match(frontend, /if\(!call\.signalingReady\)\{call\.pendingLocalCandidates=call\.pendingLocalCandidates\|\|\[\];call\.pendingLocalCandidates\.push\(candidate\);return\}/);
  assert.match(frontend, /const flushLocalCallCandidates=call=>\{[\s\S]*?call\.signalingReady=true[\s\S]*?sendRealtimeEvent\("call\.ice"/);
  const offerIndex = frontend.indexOf('sendRealtimeEvent("call.offer",{callId:call.callId,mediaType,sdp:peer.localDescription.sdp});flushLocalCallCandidates(call)');
  const answerIndex = frontend.indexOf('sendRealtimeEvent("call.answer",{callId:call.callId,sdp:peer.localDescription.sdp});flushLocalCallCandidates(call)');
  assert.ok(offerIndex >= 0, "caller must signal the offer before flushing buffered ICE");
  assert.ok(answerIndex >= 0, "callee must signal the answer before flushing buffered ICE");
});


test("iOS Safari falls back to Audio Session API when explicit output sinks are unavailable", async () => {
  const { readFile } = await import("node:fs/promises");
  const frontend = await readFile(new URL("../../../index.html", import.meta.url), "utf8");
  assert.match(frontend, /const audioSessionFallback=isIOSCallAudio&&!!navigator\.audioSession/);
  assert.match(frontend, /if\(audioSessionFallback\)\{[\s\S]*?applyIOSCallAudioRoute\("play-and-record"\)/);
  assert.match(frontend, /else if\(audioSessionFallback\)\{[\s\S]*?applyIOSCallAudioRoute\("playback"\)/);
  assert.match(frontend, /if\(!await applyIOSCallAudioRoute\("playback"\)\)throw new Error\("This Safari version cannot switch call audio to the loudspeaker\."/);
  assert.match(frontend, /if\(!await applyIOSCallAudioRoute\("play-and-record"\)\)throw new Error\("This Safari version cannot restore the handset audio route\."/);
});


test("iOS remote call audio remains attached when autoplay needs a user gesture and retries on tap", async () => {
  const { readFile } = await import("node:fs/promises");
  const frontend = await readFile(new URL("../../../index.html", import.meta.url), "utf8");
  assert.match(frontend, /if\(error\?\.name==="NotAllowedError"\)\{[\s\S]*?element\.dataset\.callAudioPlaybackPending="true"/);
  assert.match(frontend, /const resumeActiveCallAudioFromGesture=\(\)=>\{[\s\S]*?remoteAudio\.play\(\)[\s\S]*?delete remoteAudio\.dataset\.callAudioPlaybackPending/);
  assert.match(frontend, /document\.addEventListener\("pointerdown",resumeActiveCallAudioFromGesture,\{capture:true\}\)/);
});

test("call mute toggles every live local audio sender track and reports the actual state", async () => {
  const { readFile } = await import("node:fs/promises");
  const frontend = await readFile(new URL("../../../index.html", import.meta.url), "utf8");
  assert.match(frontend, /const tracks=\[\.\.\.\(call\?\.localStream\?\.getAudioTracks\?\.\(\)\|\|\[\]\),\.\.\.peers\.flatMap/);
  assert.match(frontend, /const liveTracks=\[\.\.\.new Set\(tracks\)\]\.filter\(track=>track\.readyState==="live"\)/);
  assert.match(frontend, /liveTracks\.forEach\(track=>\{track\.enabled=!mute\}\)/);
  assert.match(frontend, /callMute\.setAttribute\("aria-pressed",String\(mute\)\)/);
});


test("iOS loudspeaker and handset routing reapply the active remote audio element", async () => {
  const { readFile } = await import("node:fs/promises");
  const frontend = await readFile(new URL("../../../index.html", import.meta.url), "utf8");
  assert.match(frontend, /const applyIOSCallAudioRoute=async type=>\{[\s\S]*?setCallAudioSession\(type\)[\s\S]*?Promise\.resolve\(playback\)\.then/);
  assert.match(frontend, /applyIOSCallAudioRoute\("playback"\)/);
  assert.match(frontend, /applyIOSCallAudioRoute\("play-and-record"\)/);
});


test("iOS route switching does not fail when remote audio playback must be retried", async () => {
  const { readFile } = await import("node:fs/promises");
  const frontend = await readFile(new URL("../../../index.html", import.meta.url), "utf8");
  const helper = frontend.match(/const applyIOSCallAudioRoute=async type=>\{[\s\S]*?\n  \};/)?.[0] || "";
  assert.match(helper, /if\(!setCallAudioSession\(type\)\)return false/);
  assert.match(helper, /Promise\.resolve\(playback\)\.then/);
  assert.match(helper, /\.catch\(error=>\{[\s\S]*?callAudioPlaybackPending="true"/);
  assert.doesNotMatch(helper, /catch\(error\)\{if\(error\?\.name!=="NotAllowedError"\)throw error\}/);
});


test("iOS Audio Session routing takes priority over exposed media sink methods", async () => {
  const { readFile } = await import("node:fs/promises");
  const frontend = await readFile(new URL("../../../index.html", import.meta.url), "utf8");
  assert.match(frontend, /const audioSessionFallback=isIOSCallAudio&&!!navigator\.audioSession/);
  assert.doesNotMatch(frontend, /const audioSessionFallback=isIOSCallAudio&&!!navigator\.audioSession&&!callAudioOutputElements\(\)\.length/);
  assert.match(frontend, /if\(isIOSCallAudio&&!navigator\.audioSession&&!callAudioOutputElements\(\)\.length\)/);
});


test("one-to-one desktop and mobile calls time out when media never connects", async () => {
  const { readFile } = await import("node:fs/promises");
  const frontend = await readFile(new URL("../../../index.html", import.meta.url), "utf8");
  assert.match(frontend, /let activeCall=null,callRingTimer=null,callConnectionTimer=null,callDisconnectTimer=null/);
  assert.match(frontend, /const armCallConnectionTimeout=call=>\{/);
  assert.match(frontend, /Call could not establish a media connection/);
  assert.match(frontend, /peer\.onconnectionstatechange=handleCallTransportState/);
  assert.match(frontend, /peer\.oniceconnectionstatechange=handleCallTransportState/);
  assert.match(frontend, /state==="disconnected"\|\|iceState==="disconnected"/);
  assert.match(frontend, /Call connection was lost/);
  assert.match(frontend, /if\(callConnectionTimer\)\{clearTimeout\(callConnectionTimer\);callConnectionTimer=null\}/);
  assert.match(frontend, /if\(callDisconnectTimer\)\{clearTimeout\(callDisconnectTimer\);callDisconnectTimer=null\}/);
});

test("direct call connection timeout starts after both caller and callee exchange SDP", async () => {
  const { readFile } = await import("node:fs/promises");
  const frontend = await readFile(new URL("../../../index.html", import.meta.url), "utf8");
  const callerAnswer = frontend.indexOf('activeCall.status="connecting";stopCallRingtone();showCallPanel("Connecting…");armCallConnectionTimeout(activeCall);');
  const calleeAnswer = frontend.indexOf('sendRealtimeEvent("call.answer",{callId:call.callId,sdp:peer.localDescription.sdp});flushLocalCallCandidates(call);\n    armCallConnectionTimeout(call);');
  assert.ok(callerAnswer >= 0, "caller must show connecting and arm a media-connection deadline after answer");
  assert.ok(calleeAnswer >= 0, "callee must arm a media-connection deadline after sending answer");
});

test("desktop and iPad calls use one responsive call stage without a composer or legacy CSS overrides", async () => {
  const { readFile } = await import("node:fs/promises");
  const frontend = await readFile(new URL("../../../index.html", import.meta.url), "utf8");
  const authoritative = frontend.slice(frontend.indexOf('<style id="gomogie-call-ui-authoritative">'), frontend.indexOf("</style>", frontend.indexOf('<style id="gomogie-call-ui-authoritative">')));
  assert.match(authoritative, /@media\(min-width:701px\)\{[\s\S]*?body\.connect-call-active \.connect-thread:not\(\[hidden\]\)/);
  assert.match(authoritative, /body\.connect-call-active \.chat-history,[\s\S]*?body\.connect-call-active \.chat-composer\{display:none!important\}/);
  assert.match(authoritative, /body\.connect-call-active \.chat-call-panel:not\(\[hidden\]\)[\s\S]*?flex:1 1 0!important/);
  assert.match(authoritative, /body\.connect-call-active \.chat-call-media #chatRemoteVideo\{[\s\S]*?object-fit:cover!important/);
  assert.match(authoritative, /body\.connect-call-active \.chat-call-panel\[data-call-media="audio"\]\{[\s\S]*?justify-content:center!important/);
  assert.match(authoritative, /\.chat-group-call-grid\[hidden\]\{display:none!important\}/);
  assert.match(authoritative, /body\.connect-call-active \.chat-group-call-grid\{grid-template-columns:repeat\(auto-fit,minmax\(220px,1fr\)\)/);
  assert.doesNotMatch(frontend, /Desktop video calls need a real stage height/);
  assert.doesNotMatch(frontend, /Desktop video calls use the full thread viewport/);
  assert.doesNotMatch(frontend, /groupCallGrid\.style\.cssText/);
});

test("message room broadcasts authoritative personal, group and conference call termination events", async () => {
  const socket = socketMock();
  const room = createRoom([socket]);
  const events = [
    { type: "call.end", conversationId: "conversation-1", callId: "call-12345678-1234", userId: "caller-1" },
    { type: "group.call.end", conversationId: "group-1", callId: "group-call-12345678", userId: "host-1" },
    { type: "group.call.end", conversationId: "conference-conference-12345678", conferenceId: "conference-12345678", callId: "conference-12345678", userId: "host-1" }
  ];
  for (const event of events) {
    const response = await room.fetch(new Request("https://room.internal/broadcast", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(event)
    }));
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), { delivered: 1 });
  }
  assert.deepEqual(socket.sent.map(JSON.parse), events);
});

test("call termination API broadcasts close events and same-account devices process them", async () => {
  const { readFile } = await import("node:fs/promises");
  const worker = await readFile(new URL("../src/index.js", import.meta.url), "utf8");
  const frontend = await readFile(new URL("../../../index.html", import.meta.url), "utf8");
  assert.match(worker, /type:"call\.end",callId,userId:auth\.sub/);
  assert.match(worker, /type:"group\.call\.end",callId,userId:auth\.sub/);
  assert.match(worker, /type:"group\.call\.end",callId:conferenceId,userId:auth\.sub,conferenceId/);
  assert.match(frontend, /message\.userId===currentUser\.id&&message\.type!=="call\.end"/);
  assert.match(frontend, /message\.userId===currentUser\.id&&message\.type!=="group\.call\.end"/);
});



test("Conference remote video negotiation has one offerer and keeps joined participants synchronized", async () => {
  const { readFile } = await import("node:fs/promises");
  const frontend = await readFile(new URL("../../../conference.html", import.meta.url), "utf8");
  assert.match(frontend, /if\(state\.closed\|\|!state\.joined\|\|state\.user\.id\.localeCompare\(remoteId\)>0\|\|peer\.makingOffer\|\|pc\.signalingState!=="stable"\|\|state\.socket\?\.readyState!==WebSocket\.OPEN\)return/,
    "only the deterministic lower-ID peer may initiate SDP offers while the meeting and signaling socket are active");
  assert.match(frontend, /async function startPeerOffer\(peer\)[\s\S]*?pc\.createOffer\(\)[\s\S]*?pc\.setLocalDescription\(offer\)[\s\S]*?signal\("group\.call\.offer"/,
    "the deterministic offerer must explicitly create and send an SDP offer for every joined peer");
  assert.match(frontend, /pc\.onnegotiationneeded=\(\)=>\{void startPeerOffer\(peer\)\}/,
    "renegotiation events must use the same guarded offer path");
  assert.match(frontend, /function restartPeerConnection\(peer,reason\)[\s\S]*?peer\.pc\.close\(\)[\s\S]*?state\.peers\.delete\(remoteId\)[\s\S]*?makePeer\(remoteId\)[\s\S]*?startPeerOffer\(next\)/,
    "a failed peer connection must be replaced rather than reusing a stale signaling state");
  assert.match(frontend, /async function reconnect\(\)[\s\S]*?for\(const \[id,peer\] of state\.peers\)[\s\S]*?peer\.pc\.close\(\)[\s\S]*?state\.peers\.clear\(\)[\s\S]*?connectRealtime\(\)/,
    "a realtime reconnect must rebuild peer connections so an abandoned SDP offer cannot block media recovery");
  assert.match(frontend, /function schedulePeerRecovery\(peer,reason,delay=15000\)[\s\S]*?restartPeerConnection\(peer,reason\)/,
    "a peer stuck in ICE checking or disconnected state must be restarted after a bounded grace period");
  assert.match(frontend, /iceConnectionState==="checking"\)schedulePeerRecovery\(peer,"ice-checking",18000\)/,
    "stalled ICE checking must trigger bounded peer recovery");
  assert.match(frontend, /lastJoinSignalAt:0,lastRecoveryAt:0/);
  assert.match(frontend, /Date\.now\(\)-\(peer\.lastJoinSignalAt\|\|0\)>=5000[\s\S]*?signal\("group\.call\.join",participant\.userId\)/,
    "joined peers must be re-announced while their media path is missing, recovering signals dropped before the other peer socket opened");
  assert.match(frontend, /if\(peer\.lastRecoveryAt&&now-peer\.lastRecoveryAt<12000\)\{schedulePeerRecovery\(peer,reason,12000-\(now-peer\.lastRecoveryAt\)\);return\}/,
    "media recovery must be rate-limited instead of permanently stopping after three unanswered offers");
  assert.match(frontend, /participant\.status==="joined"&&participant\.userId!==state\.user\.id&&state\.onlineParticipants\.has\(participant\.userId\)/,
    "initial SDP negotiation must wait until the remote Conference WebSocket is confirmed online");
  assert.match(frontend, /Negotiating media: |Waiting for participant to connect: /,
    "the meeting status must distinguish roster presence from an established remote media path");
  assert.match(frontend, /pc\.ontrack=e=>\{[\s\S]*?addTile\(remoteId,[\s\S]*?stream\)/,
    "remote media tracks must be attached to a visible participant tile");
  assert.match(frontend, /pendingLocalCandidates\.push\(candidate\)/, "local ICE must wait until its SDP offer or answer has been sent");
  assert.match(frontend, /pendingRemoteCandidates\.push\(m\.candidate\)/, "remote ICE must wait until the remote SDP description is installed");
  assert.match(frontend, /await flushRemoteCandidates\(peer\)/, "queued ICE must be applied after setting the remote description");
  assert.match(frontend, /async function refreshParticipants\(\)/,
    "the conference roster must refresh from the authoritative API");
  assert.match(frontend, /state\.rosterTimer=setInterval\(\(\)=>void refreshParticipants\(\),4000\)/,
    "participant status must synchronize while the meeting is active");
  assert.match(frontend, /ACTIVE_CONFERENCE_KEY="gomogie-active-conference"/,
    "the active conference ID must be retained across a same-tab browser refresh");
  assert.match(frontend, /function setActiveConference\(id\)[\s\S]*?sessionStorage\.setItem\(ACTIVE_CONFERENCE_KEY,id\)/,
    "joining a meeting must persist its ID for reload recovery");
  assert.match(frontend, /const shouldResume=!!getToken\(\)&&\(action==="answer"\|\|!!savedMeeting&&\(!fromUrl\|\|fromUrl===savedMeeting\)\)/,
    "a refresh must automatically restore the active meeting for the same authenticated tab");
  assert.match(frontend, /async function leaveMeeting/,
    "explicitly leaving a meeting must clear the persisted active meeting");
  assert.match(frontend, /void refreshParticipants\(\);state\.rosterTimer=setInterval\(\(\)=>void refreshParticipants\(\),4000\);void loadChat\(\)\.catch/,
    "participant synchronization must start before chat history can block the meeting");
  assert.match(frontend, /try\{await connectRealtime\(\);\$\("meetingStatus"\)\.textContent=/,
    "a realtime connection failure must leave the meeting active and enter reconnect handling");
  assert.match(frontend, /if\(m\.type==="group\.call\.join"\)\{const participant=/,
    "joined participants must receive a visible waiting tile before remote media arrives");
  assert.match(frontend, /const socket=new WebSocket\(url\);state\.socket=socket;[\s\S]{0,700}let opened=false;socket\.onmessage=/,
    "Conference signaling handlers must be attached before waiting for WebSocket open so early SDP offers cannot be dropped");
  assert.match(frontend, /flushLocalCandidates\(peer\);scheduleUnansweredOfferRecovery\(peer,7000\)/,
    "every initial SDP offer must have an independent recovery watchdog even if the peer-join event was missed");
  assert.match(frontend, /audioUnlocked:false/);
  assert.match(frontend, /audio\.muted=isLocal\|\|!state\.audioUnlocked\|\|state\.speakerMuted/);
  assert.ok(frontend.includes('document.querySelectorAll(".tile audio")'),
    "the explicit Enable audio control must unmute remote audio within the user gesture");
  assert.match(frontend, /function scheduleUnansweredOfferRecovery\(peer,delay=7000\)[\s\S]*?pc\.signalingState!=="have-local-offer"[\s\S]*?restartPeerConnection\(peer,"offer-not-answered-after-peer-join"\)/,
    "an offer dropped before the remote WebSocket joined must be retried after the peer announces readiness");
  assert.match(frontend, /pc\.signalingState==="have-local-offer"&&!peer\.pc\.remoteDescription\)scheduleUnansweredOfferRecovery\(peer,7000\)/,
    "a late peer-join event must recover an unanswered initial SDP offer");
  assert.match(frontend, /if\(peer\.offerRecoveryTimer\)clearTimeout\(peer\.offerRecoveryTimer\);peer\.offerRecoveryTimer=null;await pc\.setRemoteDescription\(\{type:"answer"/,
    "a successful SDP answer must cancel the unanswered-offer recovery timer");
  assert.match(frontend, /if\(state\.rosterTimer\)clearInterval\(state\.rosterTimer\)/,
    "roster polling must stop when the conference closes");
});

test("Conference participant join signaling is relayed only to the intended joined peer", async () => {
  const conferenceId = "conference-call-12345678";
  const roomKey = "conference-" + conferenceId;
  const sender = socketMock(), target = socketMock(), unrelated = socketMock();
  sender.serializeAttachment({ userId: "member-2", conversationId: roomKey, conferenceId });
  target.serializeAttachment({ userId: "host-1", conversationId: roomKey, conferenceId });
  unrelated.serializeAttachment({ userId: "member-3", conversationId: roomKey, conferenceId });
  const room = createRoom([sender, target, unrelated], groupCallDbMock({
    initiatorId: "host-1",
    participants: { "host-1": "joined", "member-2": "joined", "member-3": "invited" }
  }));
  await room.webSocketMessage(sender, JSON.stringify({
    type: "group.call.join",
    callId: conferenceId,
    targetUserId: "host-1",
    peerUserId: "host-1"
  }));
  assert.equal(target.sent.length, 1);
  assert.equal(unrelated.sent.length, 0);
  assert.equal(JSON.parse(target.sent[0]).type, "group.call.join");
  assert.equal(JSON.parse(target.sent[0]).userId, "member-2");
});


test("Messenger Conference roster polling reconciles joined members and creates missing media peers", async () => {
  const { readFile } = await import("node:fs/promises");
  const frontend = await readFile(new URL("../../../index.html", import.meta.url), "utf8");
  assert.match(frontend, /const syncGroupCallRoster=async group=>/,
    "active group calls must reconcile participants against the authoritative API");
  assert.match(frontend, /setInterval\(\(\)=>void syncGroupCallRoster\(group\),3000\)/,
    "the active Conference roster must refresh even if a realtime join event is missed");
  assert.match(frontend, /if\(previous\.get\(peerId\)!=="joined"\)groupSignal\("group\.call\.join",group,peerId\)/,
    "newly joined members must be announced to their peer");
  assert.match(frontend, /await makeGroupPeer\(group,peerId,currentUser\.id\.localeCompare\(peerId\)<0\)/,
    "a missing peer connection must be created using deterministic offerer selection");
  assert.match(frontend, /startGroupCallRosterSync\(group\)/,
    "roster synchronization must start for accepted and host Conference sessions");
  assert.match(frontend, /if\(group\.rosterSyncTimer\)\{clearInterval\(group\.rosterSyncTimer\);group\.rosterSyncTimer=null\}/,
    "roster polling must stop when the call ends");
});


test("Conference remote media keeps one stable stream per participant and retries unsent ICE candidates", async () => {
  const { readFile } = await import("node:fs/promises");
  const frontend = await readFile(new URL("../../../conference.html", import.meta.url), "utf8");
  const script = [...frontend.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/gi)]
    .filter(([, attrs]) => !/\btype\s*=\s*["']application\//i.test(attrs))
    .map(([, , source]) => source)
    .filter(source => source.trim());
  for (const source of script) assert.doesNotThrow(() => new Function(source), "Conference script must parse");
  assert.match(frontend, /function syncRemoteTracks\(remoteId\)\{[\s\S]*?state\.remoteStreams\.set\(remoteId,stream\)[\s\S]*?stream\.addTrack\(selected\)/,
    "audio and video tracks from the same participant must be merged into one stable remote stream");
  assert.doesNotMatch(frontend, /if\(e\.streams\[0\]\)\{stream=e\.streams\[0\];state\.remoteStreams\.set\(remoteId,stream\)\}/,
    "a later track event must not replace an existing remote stream and drop the earlier media track");
  assert.match(frontend, /if\(!peer\.signalingReady\|\|!signal\("group\.call\.ice",remoteId,\{candidate\}\)\)peer\.pendingLocalCandidates\.push\(candidate\)/,
    "ICE candidates must remain queued when signaling is not ready or a socket send fails");
  assert.match(frontend, /function flushLocalCandidates\(peer\)[\s\S]*?peer\.pendingLocalCandidates\.unshift\(\.\.\.pending\.slice\(index\)\)/,
    "queued ICE candidates must not be discarded when a send fails");
});


test("Standalone Conference always negotiates bidirectional audio and video transceivers", async () => {
  const { readFile } = await import("node:fs/promises");
  const frontend = await readFile(new URL("../../../conference.html", import.meta.url), "utf8");
  assert.match(frontend, /for\(const kind of \["audio","video"\]\)\{const track=localTracks\.find\(item=>item\.kind===kind&&item\.readyState==="live"\)\|\|null;pc\.addTransceiver\(track\|\|kind,\{direction:"sendrecv"/,
    "each peer must negotiate both audio and video receive/send directions even when one local device has no camera track");
  assert.doesNotMatch(frontend, /for\(const track of state\.stream\?\.getTracks\(\)\|\|\[\]\)pc\.addTrack\(track,state\.stream\)/,
    "local tracks must attach to the pre-negotiated transceivers instead of conditionally creating media sections");
  assert.match(frontend, /getTransceivers\(\)\.find\(t=>t\.receiver\.track\?\.kind==="video"\)\?\.sender/,
    "screen sharing must reuse the negotiated video sender even when the local camera track is unavailable");
  assert.match(frontend, /if\(sender\)await sender\.replaceTrack\(camera\)\.catch\(error=>console\.warn\("Conference camera restore failed"/,
    "stopping screen sharing must restore the camera or clear the outgoing video sender");
});


test("Conference control label updates never overwrite SVG icon containers", async () => {
  const { readFile } = await import("node:fs/promises");
  const frontend = await readFile(new URL("../../../conference.html", import.meta.url), "utf8");
  assert.match(frontend, /<span class="control-icon" data-conference-icon="mic"><\/span><span class="control-label">Mute mic<\/span>/);
  assert.match(frontend, /querySelector\("\.control-label"\)\.textContent/);
  assert.doesNotMatch(frontend, /\$\("(?:micBtn|cameraBtn|speakerBtn)"\)\.querySelector\("span"\)\.textContent/);
});

test("Conference remote media rendering preserves video elements and uses a dedicated audio playback element", async () => {
  const { readFile } = await import("node:fs/promises");
  const frontend = await readFile(new URL("../../../conference.html", import.meta.url), "utf8");
  assert.match(frontend, /tile\.innerHTML='<div class="avatar"><\/div><video autoplay playsinline><\/video><audio autoplay playsinline><\/audio><span class="name"><\/span><button class="tile-view-toggle" type="button">Maximise<\/button>'/,
    "participant tiles must create persistent video and audio elements once");
  assert.match(frontend, /if\(!tile\)\{tile=document\.createElement\("div"\);[\s\S]*?\$\("videoTiles"\)\.append\(tile\)[\s\S]*?\}/,
    "new participant tiles must be appended to the visible video stage");
  assert.match(frontend, /if\(video\.srcObject!==stream\)video\.srcObject=stream[\s\S]*?if\(currentIds!==nextIds\)audio\.srcObject=audioTracks\.length\?new MediaStream\(audioTracks\):null/,
    "adding or unmuting another remote track must not replace the existing video element or restart the stream");
  assert.match(frontend, /video\.muted=true/,
    "remote video must remain muted so its audio cannot duplicate the remote audio element");
  assert.match(frontend, /audio\.muted=isLocal\|\|!state\.audioUnlocked\|\|state\.speakerMuted/,
    "remote audio must remain controlled by the explicit sound-unlock and mute state");
  assert.match(frontend, /document\.querySelectorAll\("\.tile audio"\)/,
    "the explicit Enable audio control must unlock remote audio elements rather than unmuting video elements");
  assert.match(frontend, /e\.track\.onmute=\(\)=>\{console\.warn\("Conference remote media track muted"[\s\S]*?syncRemoteTracks\(remoteId\)\}/,
    "remote track mute transitions must be observable and trigger remote track reselection");
  assert.doesNotMatch(frontend, /tile\.innerHTML='<div class="avatar">'.*?if\(stream\)\{const video=document\.createElement\("video"\)/,
    "remote track events must not destroy and recreate the participant video element");
  assert.match(frontend, /state\.remoteStreams\.delete\(remoteId\);state\.remoteTrackCandidates\.delete\(remoteId\);const participant=state\.participants\.find\(item=>item\.userId===remoteId\);addTile\(remoteId,participant\?\.displayName\|\|participant\?\.username\|\|"Participant",null\);const next=makePeer\(remoteId\)/,
    "rebuilding a failed peer must keep its participant tile visible as a waiting avatar until fresh remote tracks arrive");
});


test("group-call signaling mailbox is drained when a normal Messenger realtime socket reconnects", async () => {
  const { readFile } = await import("node:fs/promises");
  const worker = await readFile(new URL("../src/index.js", import.meta.url), "utf8");
  const normalSocketStart = worker.indexOf('if (request.method === "GET" && request.headers.get("Upgrade")?.toLowerCase() === "websocket")');
  const normalSocketEnd = worker.indexOf('if (url.pathname === "/broadcast"', normalSocketStart);
  assert.ok(normalSocketStart >= 0 && normalSocketEnd > normalSocketStart);
  const normalSocket = worker.slice(normalSocketStart, normalSocketEnd);
  assert.match(normalSocket, /conference-signals:"\s*\+\s*userId/);
  assert.match(normalSocket, /this\.state\.storage\.transaction/);
  assert.match(normalSocket, /event\.conversationId !== conversationId \|\| event\.targetUserId !== userId/);
  assert.match(normalSocket, /server\.send\(JSON\.stringify\(event\)\)/);
});

test("Conference realtime sockets reject signaling for a different conference call ID", async () => {
  const { readFile } = await import("node:fs/promises");
  const worker = await readFile(new URL("../src/index.js", import.meta.url), "utf8");
  assert.match(worker, /attachment\.conferenceId && payload\?\.callId !== attachment\.conferenceId/);
  assert.match(worker, /conference_call_mismatch/);
});


test("TURN credential validation accepts TURN and TURNS relays without requiring STUN", async () => {
  const { readFile } = await import("node:fs/promises");
  const worker = await readFile(new URL("../src/index.js", import.meta.url), "utf8");
  assert.match(worker, /\^turns\?:\/i\.test\(value\)/);
  assert.doesNotMatch(worker, /if\s*\(!hasTurn\s*\|\|\s*!hasStun\)/);
  assert.match(worker, /if\s*\(!hasTurn\)\s*return json\(\{ error: "turn_response_invalid" \}, 502\)/);
});


test("Conference client recognises both TURN and secure TURNS relay URLs", async () => {
  const { readFile } = await import("node:fs/promises");
  const frontend = await readFile(new URL("../../../conference.html", import.meta.url), "utf8");
  assert.match(frontend, /\^turns\?:\/i\.test\(url\)/);
  assert.doesNotMatch(frontend, /url\.toLowerCase\(\)\.startsWith\("turn:"\)/);
});


test("Post media gallery arrows and desktop mouse drag remain operable", async () => {
  const html = await readFile(new URL("../../../index.html", import.meta.url), "utf8");
  const clickHandler = html.match(/document\.addEventListener\("click",event=>\{[\s\S]*?\n\}\);/)?.[0] || "";
  assert.match(clickHandler, /event\.target\.closest\("\.post-gallery-prev,\.post-gallery-next"\)/);
  assert.match(clickHandler, /track\.scrollBy\(\{left:direction\*track\.clientWidth,behavior:"smooth"\}\)/);
  assert.doesNotMatch(clickHandler, /closest\("\[data-post-gallery\]"\).*?return/);
  assert.match(html, /document\.addEventListener\("pointerdown"/);
  assert.match(html, /document\.addEventListener\("pointermove"/);
  assert.match(html, /track\.scrollLeft=Number\(track\.dataset\.dragStartScroll\|\|0\)-delta/);
  assert.match(html, /\.post-gallery-track\.is-pointer-dragging\{cursor:grabbing/);
  assert.match(html, /document\.addEventListener\("pointerup",finishPostGalleryPointerDrag\)/);
});
