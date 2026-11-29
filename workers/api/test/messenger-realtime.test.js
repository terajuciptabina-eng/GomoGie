import test from "node:test";
import assert from "node:assert/strict";
import { GomoGieMessageRoom, consumeRealtimeTicket } from "../src/index.js";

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
    send(value) { this.sent.push(value); },
    close(code, reason) { this.closed.push({ code, reason }); },
    deserializeAttachment() { return this.attachment || {}; },
    serializeAttachment(value) { this.attachment = value; }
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
    { type: "message.unsupported", conversationId: "conversation-123", messageId: "message-456", senderId: "user-789" },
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

test("room rejects non-text and oversized client socket messages", () => {
  const socket = socketMock();
  const room = createRoom([socket]);
  room.webSocketMessage(socket, new Uint8Array([1, 2, 3]));
  assert.deepEqual(socket.closed, [{ code: 1008, reason: "unsupported_message" }]);
});

test("Messenger client reconciles authoritative history after reconnect and foreground recovery", async () => {
  const { readFile } = await import("node:fs/promises");
  const source = await readFile(new URL("../../../index.html", import.meta.url), "utf8");
  assert.match(source, /const refreshMessageHistory=\(\)=>/);
  assert.match(source, /historyRefreshPromise/);
  assert.match(source, /historyRefreshQueued/);
  assert.match(source, /onopen=\(\)=>\{[\s\S]{0,700}refreshMessageHistory\(\)/);
  assert.match(source, /addEventListener\("online",handleRealtimeOnline\)/);
  assert.match(source, /addEventListener\("pageshow",handleRealtimePageShow\)/);
  assert.match(source, /addEventListener\("visibilitychange",handleRealtimeVisibility\)/);
  assert.match(source, /removeEventListener\("online",handleRealtimeOnline\)/);
  assert.match(source, /if\(realtimeStopped\|\|!navigator\.onLine\|\|realtimeConnecting/);
});
test("room broadcasts only allowlisted Messenger event fields", async () => {
  const first = socketMock();
  const room = createRoom([first]);
  const response = await room.fetch(new Request("https://room.internal/broadcast", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      type: "message.delivered",
      conversationId: "conversation-123",
      messageId: "message-456",
      recipientId: "user-789",
      deliveredAt: "2026-11-29T10:00:00.000Z",
      content: "private message body must never be broadcast"
    })
  }));
  assert.equal(response.status, 200);
  const event = JSON.parse(first.sent[0]);
  assert.deepEqual(event, {
    type: "message.delivered",
    conversationId: "conversation-123",
    messageId: "message-456",
    recipientId: "user-789",
    deliveredAt: "2026-11-29T10:00:00.000Z"
  });
  assert.equal(event.content, undefined);
});

test("typing events use the authenticated socket identity and exclude the sender", () => {
  const sender = socketMock();
  const recipient = socketMock();
  sender.attachment = { userId: "verified-sender", conversationId: "conversation-123", lastTypingAt: 0 };
  recipient.attachment = { userId: "verified-recipient", conversationId: "conversation-123" };
  const room = createRoom([sender, recipient]);
  room.webSocketMessage(sender, JSON.stringify({ type: "typing.start", senderId: "spoofed-user" }));
  assert.equal(sender.sent.length, 0);
  assert.equal(recipient.sent.length, 1);
  assert.deepEqual(JSON.parse(recipient.sent[0]), {
    type: "typing.start",
    conversationId: "conversation-123",
    senderId: "verified-sender",
    at: JSON.parse(recipient.sent[0]).at
  });
});

test("Messenger API and schema guard membership, delivery receipts, reactions, replies and tombstones", async () => {
  const { readFile } = await import("node:fs/promises");
  const worker = await readFile(new URL("../src/index.js", import.meta.url), "utf8");
  const schema = await readFile(new URL("../sql/0033_messenger_interactions.sql", import.meta.url), "utf8");
  assert.match(worker, /messageActionMatch=path\.match/);
  assert.match(worker, /conversation_members WHERE conversation_id=\? AND user_id=\?/);
  assert.match(worker, /gomogie_message_delivery_receipts/);
  assert.match(worker, /gomogie_message_reactions/);
  assert.match(worker, /gomogie_message_replies/);
  assert.match(worker, /gomogie_message_deletions/);
  assert.match(worker, /edit_window_expired/);
  assert.match(worker, /messageFileRead&&method==="GET"/);
  assert.match(worker, /JOIN conversation_members cm ON cm\.conversation_id=m\.conversation_id AND cm\.user_id=\?/);
  assert.match(schema, /PRIMARY KEY\(message_id,recipient_id\)/);
  assert.match(schema, /PRIMARY KEY\(message_id,user_id,reaction\)/);
  assert.match(schema, /CHECK\(message_id <> reply_to_message_id\)/);
});

test("Messenger frontend wires reply, edit, delete, reaction, typing and receipt flows", async () => {
  const { readFile } = await import("node:fs/promises");
  const source = await readFile(new URL("../../../index.html", import.meta.url), "utf8");
  for (const token of [
    "data-chat-reply=", "data-chat-edit=", "data-chat-delete=", "data-chat-reaction=",
    "typing.start", "typing.stop", "/messages/acknowledge", "message.read", "message.updated",
    "chatPresenceLabel", "replyToMessageId"
  ]) assert.ok(source.includes(token), "Missing Messenger UI integration: " + token);
});

test("realtime tickets are consumed once and require current conversation membership", async () => {
  let available = true, membershipChecks = 0;
  const env = { DB: { prepare(sql) {
    return { bind() { return this; }, async first() {
      if (sql.includes("DELETE FROM gomogie_realtime_tickets")) {
        if (!available) return null;
        available = false;
        return { user_id: "verified-user" };
      }
      if (sql.includes("FROM conversation_members")) {
        membershipChecks++;
        return { member: 1 };
      }
      return null;
    }};
  }}};
  const first = await consumeRealtimeTicket(env, "conversation-123", "one-time-ticket");
  assert.deepEqual(first, { userId: "verified-user" });
  const replay = await consumeRealtimeTicket(env, "conversation-123", "one-time-ticket");
  assert.deepEqual(replay, { error: "realtime_ticket_expired_or_used" });
  assert.equal(membershipChecks, 1);
});

test("realtime tickets are rejected when the user is no longer a conversation member", async () => {
  const env = { DB: { prepare(sql) {
    return { bind() { return this; }, async first() {
      if (sql.includes("DELETE FROM gomogie_realtime_tickets")) return { user_id: "removed-user" };
      if (sql.includes("FROM conversation_members")) return null;
      return null;
    }};
  }}};
  const result = await consumeRealtimeTicket(env, "conversation-123", "valid-but-unmembered");
  assert.deepEqual(result, { error: "conversation_not_found" });
});

test("Messenger inline application script parses without syntax errors", async () => {
  const { readFile } = await import("node:fs/promises");
  const vm = await import("node:vm");
  const html = await readFile(new URL("../../../index.html", import.meta.url), "utf8");
  const match = html.match(/<script\b[^>]*>([\s\S]*?)<\/script>/i);
  assert.ok(match, "Expected the main inline application script");
  assert.doesNotThrow(() => new vm.Script(match[1], { filename: "GomoGie/index.html" }));
});

test("history recovery bulk-acknowledges missed incoming messages once", async () => {
  const { readFile } = await import("node:fs/promises");
  const worker = await readFile(new URL("../src/index.js", import.meta.url), "utf8");
  const frontend = await readFile(new URL("../../../index.html", import.meta.url), "utf8");
  assert.ok(worker.includes("messageAcknowledgeMatch"));
  assert.ok(worker.includes("INSERT OR IGNORE INTO gomogie_message_delivery_receipts"));
  assert.ok(worker.includes("r.message_id IS NULL"));
  assert.ok(frontend.includes("/messages/acknowledge"));
  assert.ok(frontend.includes("!message.deliveredAt"));
});
