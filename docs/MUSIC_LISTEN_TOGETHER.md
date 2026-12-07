# GomoGie Listen Together

Status: Active host room recovery implemented; live multi-device validation required
Date: 2026-12-07

## Product contract

Listen Together is a synchronized radio room inside the existing GomoGie Music experience.

- Access: accepted Friends only. Followers, pending friend requests, public users and guests cannot join.
- Playback authority: Host only. Only the room host can play, pause, seek, skip, go back, change the active playlist or change the active track.
- Listeners: may see the active track, queue and friend listener roster. They cannot send playback commands.
- Audio: every device plays through the existing GomoGie Music player and its existing approved source integrations. The server coordinates state; it does not proxy, scrape, download or rebroadcast copyrighted audio.
- Room lifecycle: host creates and owns the room; host ending the room closes it for everyone. Host disconnect/reconnect must not transfer authority. A short reconnect grace period should allow the same host to reconnect; room expiry must be explicit and bounded.
- Friends are checked server-side at room creation/join/socket-ticket issuance. A client-side Friends filter is only UX, never authorization.
- Existing playlist visibility rules remain unchanged. A private playlist is not made public by creating a room; room access remains limited to accepted Friends. A room invite does not create a playlist share link.

## User flow

1. Host opens Music and starts a playlist using the existing player.
2. Host selects Listen Together / Start Radio Room.
3. The room opens with the current playlist and playback state.
4. Host copies the room invite link and sends it directly to Friends; only accepted Friends can join.
5. A Friend opens the invitation and joins after server-side friendship verification.
6. All clients receive an authoritative room snapshot and align the existing player to the host track and position.
7. Host playback actions are broadcast as state changes. Listeners cannot control playback.
8. Host ends the room; listeners receive room.ended and return to their existing Music context.

## Realtime contract

Use the existing Cloudflare Workers + D1 + Durable Objects + WebSocket architecture. Reuse the existing GomoGieMessageRoom Durable Object namespace and add an isolated Listen Together room channel/identity; do not create a second audio streaming service.

Room state must include:
- roomId, hostUserId, status
- playlist identity and a validated track snapshot
- currentTrackId/currentTrackIndex
- playbackState (playing/paused)
- positionSeconds
- serverUpdatedAt (UTC epoch milliseconds)
- monotonically increasing revision
- listener presence derived from active room sockets

Host commands are validated and applied by the room authority. The server stamps every accepted state revision. A listener joining late receives the latest snapshot and computes the current position from positionSeconds + elapsed server time when playing. Clients must not assume their local clock is authoritative; use server timestamps and clamp to track duration.

Suggested WebSocket events:
- server -> client: room.snapshot, room.listener.joined, room.listener.left, room.state, room.ended, room.error, pong
- host -> server: playback.play, playback.pause, playback.seek, playback.next, playback.previous, playback.selectTrack, ping
- listeners -> server: ping only

Reject playback commands from any socket whose authenticated user ID is not the stored hostUserId. Do not trust a hostUserId supplied in a client message.

## API and persistence boundaries

- Worker owns authentication, accepted-Friend checks, playlist authorization, room lifecycle and single-use short-lived WebSocket ticket issuance.
- D1 stores room ownership/status and hashed one-time tickets. Never put bearer JWTs in WebSocket URLs.
- Durable Object owns the serialized realtime room state and WebSocket fan-out.
- A room ID is opaque and not an authorization credential.
- Verify accepted friendship again when issuing the join ticket and at the WebSocket handshake. If the friendship has been removed, reject new joins and disconnect/revoke the removed member's active socket on the next authoritative check.
- Only the host can end the room or change its playlist. A host may select a verified Public playlist owned by another member without gaining edit/delete rights.
- The server must validate track IDs against the stored playlist snapshot. Do not accept arbitrary stream URLs from clients.

## UI contract

- Keep the existing Premium Dark GomoGie Music visual language, spacing and responsive behavior.
- Reuse the existing player dock and track transition logic. Do not create a second audio element or independent player UI.
- Add a compact Listen Together action to the expanded Music player and an explicit `♫ Listen Together` action inside the existing More actions menu for every owned playlist and every verified Public playlist. Private playlists belonging to other members are never eligible.
- The room surface shows the active playlist/track, host/listener role, connection status and listener count. Keep the existing Premium Dark visual language and avoid a second player surface.
- Host controls reuse the existing player controls. Listener controls in the expanded and minimized player are disabled; local video/YouTube interaction controls are locked while in listener mode, while the explicit autoplay recovery action remains available.
- Provide a copy-invite-link action for direct sharing. Do not expose public room discovery or allow non-Friends to join.
- English is the default UI language. Use the existing GomoGie dialogs and toast system; never native alert/confirm/prompt.
- Preserve current playlist sharing, embedded Feed playlist playback, private/public visibility, Music navigation and Media Session behavior.

## Failure and lifecycle behavior

- If WebSocket reconnects, fetch a fresh authorized snapshot before resuming sync.
- If a listener's audio source is unavailable or autoplay is blocked, show a clear local recovery action; do not desynchronize the room authority.
- If the host loses connection temporarily, retain the last state and allow host reconnect; listeners remain read-only.
- If the host ends the room, close all sockets and stop room synchronization without unexpectedly navigating listeners away from Music.
- If a friendship is removed during a session, revoke that listener's access.
- If the playlist is deleted or becomes unavailable, end the room safely with a clear reason.
- Enforce one active room per host, a six-hour room expiry and a 50-connection room cap. Apply additional invitation and socket rate limits before scaling beyond the first release.

## Required regression and device tests

- Non-friend, pending friend, follower-only and guest attempts are rejected by the Worker and WebSocket handshake.
- Accepted Friend can join; removing friendship blocks reconnect/join.
- Host can control; listener playback commands are rejected server-side.
- Host play/pause/seek/next/previous/selectTrack synchronizes across two or more devices.
- Late join receives the correct current track and elapsed position.
- Host refresh/reconnect does not create a duplicate room or transfer ownership.
- Host ends room; all listeners receive room.ended.
- Playlist privacy remains unchanged; room invitation never creates a public playlist URL.
- Existing playlist share-to-post, Feed embedded player, Music player, YouTube restrictions and current playlist regressions remain passing.
- Verify desktop browser, iPad Safari and iPhone Safari, including background/foreground, autoplay restrictions and reconnect.
- CI and deployment success are not sufficient: verify the live experience on real target devices before declaring complete.

## Explicit non-goals for first release

- Listener-controlled playback.
- Public rooms or follower access.
- Audio relay/proxying through GomoGie servers.
- External social-network integrations.
- Paid streaming APIs or paid infrastructure without explicit approval.
- Voice chat; Listen Together is synchronized music playback, not a conference call.


## Implementation notes (host room recovery)

- The authenticated host can retrieve and resume their existing unexpired active room after a page reload or lost local UI state.
- The Music entry point checks for an active room before allowing another room to be created; it restores the host controls and issues a fresh short-lived, single-use WebSocket ticket.
- Room state and playback authority reuse `GomoGieMessageRoom`; D1 migration `0062_music_listen_together.sql` stores room metadata and hashed, single-use five-minute WebSocket tickets.
- The frontend uses the existing Music player dock and audio/video sources. Audio is not relayed through the Worker.
- Invite links are room-specific, not public playlist links. The Worker verifies accepted friendship when issuing and consuming tickets and on listener heartbeats.
- The existing Friends-only admission, host-only playback authority, room expiry, and single-room-per-host constraints remain unchanged. Desktop/iPhone/iPad multi-device synchronization still requires live device validation.


## Session clarity and participant visibility

- The host room panel displays the live participant roster with profile image, display name and Host/Listening status.
- The host can see invitation history separately from people currently listening. Each invitee is labelled "Invitation sent · Not joined yet" until their authenticated socket joins, then "Listening now".
- Listener join/leave events update the roster in real time; the roster is also included in the initial room snapshot.
- The host can reopen the invitation list from the active room panel and see the current invitation status.
- Both expanded and minimized Music players display a persistent "LISTEN TOGETHER · HOST/LISTENING" indicator and participant count. Tapping the indicator reopens the session panel.
- Closing the room panel returns to Music without ending the room. Only the host's explicit End room action ends the session.
