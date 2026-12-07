# ADR: GomoGie Listen Together room architecture

- Date: 2026-12-07
- Status: Accepted
- Scope: First release of Music Listen Together

## Context

GomoGie already has a static web frontend, Cloudflare Worker API, D1, a Durable Object namespace used for realtime rooms, and a Music player with playlist and embedded Feed playback. The product needs a friends-only synchronized radio experience without destabilizing the recently delivered playlist sharing work.

## Decision

1. Reuse the existing Music player on each client; do not proxy or rebroadcast audio.
2. Use the existing Worker + D1 + Durable Objects + WebSocket stack for room coordination.
3. Keep one authoritative room state per room, serialized by a Durable Object.
4. Require accepted friendship in server-side API and WebSocket-ticket validation.
5. Give playback authority only to the room host; listeners are read-only.
6. Use short-lived single-use hashed tickets for WebSocket upgrades; never put bearer JWTs in URLs.
7. Preserve playlist visibility rules and existing Feed playlist attachment behavior.
8. Implement incrementally on a feature branch and validate against existing Music/Messenger regression suites before deployment.

## Consequences

- All devices can synchronize track identity and playback position while independently loading the permitted source.
- Autoplay/source failures are local device conditions and must not mutate the authoritative room state.
- Friend removal and room closure require server-side enforcement, not only frontend updates.
- The implementation must add regression coverage for host-only commands, friends-only joins, late-join synchronization and existing playlist behavior.
- No production migration or deployment is authorized by this ADR alone.
