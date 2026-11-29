# GomoGie Phase 41 — Messenger Reliability & Full Interaction

Baseline: `main` at `f24cab57e0d69a09acb5e25384d708fe3a571d80` (29 November 2026).

Working branch: `feature/phase-41-messenger-full`.

## Guardrails
- Work only on the feature branch.
- Do not merge, deploy, or modify `latest-working`.
- Preserve the existing Durable Object/WebSocket architecture and authenticated voice-message Blob playback.
- Keep D1 authoritative; use ephemeral connection state for typing/presence.
- Do not introduce polling loops or duplicate message delivery systems.
- Preserve text messages, image/video/file attachments, voice notes, Message Requests, and notification behavior.

## Source audit — confirmed
- Worker issues one-time 60-second realtime tickets after checking conversation membership.
- Durable Object room broadcasts message-created events with IDs/metadata only.
- The client reconnects with exponential backoff, but it does not perform a guaranteed history reconciliation on socket open/reconnect or browser visibility/network recovery.
- Multiple realtime events can trigger overlapping full-history requests.
- Message GET advances the current member's `last_read_at`; conversation list derives unread count from it.
- No typing indicator, presence endpoint, message edit/delete endpoint, or message reaction endpoint exists in the current messaging routes.
- Existing realtime unit tests cover broadcast payload shape, invalid events, ping/pong, and rejection of client-authored events. They do not cover lifecycle/recovery or the full two-account flow.

## Implementation sequence

### 41A — Realtime reliability
- [x] Reconcile authoritative message history after initial socket connection, reconnect, and return from offline/background.
- [x] Deduplicate concurrent history refreshes and coalesce bursts of message-created events.
- [x] Make socket lifecycle cleanup safe when a conversation closes while ticket acquisition is pending.
- [x] Add bounded reconnect backoff with online/visibility awareness; avoid background retry storms.
- [x] Add source-level regression coverage for reconnect reconciliation, online/foreground recovery and cleanup. Existing room event tests retained.

### 41B — Two-account delivery verification
- Verify membership and single-use ticket behavior.
- Verify recipient receives message-created event while connected.
- Verify missed messages are restored after offline/reconnect without a page refresh.
- Verify message requests remain restricted until accepted.
- Verify unauthorized users cannot join another conversation's room.

### 41C — Sent, delivered, and read receipts
- Define states precisely: Sent = persisted by API; Delivered = recipient client has acknowledged receipt; Read = recipient has advanced its conversation read cursor.
- Keep message content out of WebSocket events.
- Use an additive D1 migration for durable delivery acknowledgements only if required by the final design.
- Derive Read from conversation read cursor; do not infer read from socket connection.

### 41D — Typing and presence
- Use ephemeral Durable Object state, not D1 writes per keystroke/heartbeat.
- Add strict membership authorization and short TTLs.
- Respect visibility/offline state and avoid implying availability when stale.
- Provide privacy-safe last-active/online display rules.

### 41E — Reply, edit, delete
- Add message ownership and accepted-conversation checks.
- Define edit window and deletion semantics before implementation.
- Keep audit/notification behavior consistent; ensure deleted content is not leaked through notification previews or history caches.

### 41F — Message reactions
- Add a constrained reaction vocabulary and unique user/message/reaction persistence.
- Validate membership and prevent duplicate reactions.
- Notify only where appropriate; avoid notification storms.

### 41G — Desktop and iPhone Safari QA
- Test two independent accounts on desktop and iPhone Safari.
- Test background/foreground, network loss/recovery, rapid conversation switching, voice playback, attachments, keyboard/viewport behavior, and duplicate events.
- Record test evidence; do not mark real-device tests passed without owner-provided runtime verification.

## Release gate
A feature branch and passing automated checks are not production verification. Create a draft PR only after implementation and CI checks. No merge or deployment is permitted without explicit owner approval.
