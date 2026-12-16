# GomoGie Conference — Product and Technical Acceptance

## Product purpose
GomoGie Conference is a standalone online meeting and presentation product inspired by the use cases of Zoom, Skype and Microsoft Teams. It is not a renamed Messenger group call.

## Product boundary
- Messenger remains the home for direct/group messages and lightweight voice/video calls.
- Conference owns meeting creation, join links, lobby/admission, meeting roles, participant controls, screen presentation, and meeting-scoped chat.
- Conference uses the GomoGie account identity and shared visual system, but has a dedicated meeting experience and realtime room.

## Core meeting experience
1. Create an instant meeting without starting a Messenger call.
2. Join using a GomoGie meeting URL or meeting code.
3. Host lobby and admission controls; participants see a waiting state until admitted.
4. Audio/video meeting with responsive gallery and active-speaker layouts.
5. Screen sharing on supported desktop browsers, including macOS Safari/Chrome. Sharing a browser tab/window/screen must be feature-detected and permission-gated.
6. Meeting chat isolated from Messenger, with real-time delivery and persisted history.
7. Participant list, mute controls, camera controls, host/co-host/presenter roles, remove participant, lock meeting, and end meeting.
8. Invite notifications, incoming meeting alerts, missed invitation state, and meeting reminders.
9. Reconnect and rejoin flows after network loss or page refresh.

## Device support
- Desktop: Windows, macOS, Chrome, Edge, Firefox and Safari where WebRTC APIs are supported.
- iPhone/iPad: Safari and installed Home Screen PWA. Responsive meeting controls, safe-area support, camera/microphone participation, meeting chat and participant management.
- Android: Chrome and installed PWA.
- Screen sharing must be capability-detected. The standard browser Screen Capture API is not consistently available on iPhone/iPad Safari; do not show a fake enabled control. On unsupported devices show a clear, accessible explanation and allow users to join/view/present via a supported desktop device.
- Use playsinline video on mobile, explicit audio unlock after user gesture, and avoid default loudspeaker routing on mobile.

## Privacy and security
- Every meeting mutation and media ticket is authenticated.
- Only invited/admitted participants may obtain realtime tickets.
- Meeting messages are persisted only within the matching conference ID.
- No public access to private meeting chat or meeting media.
- One-time short-lived realtime tickets; validate participant membership on every ticket issuance.
- Do not expose access tokens in meeting URLs.
- Meeting invite links contain opaque meeting IDs only; joining still requires server authorization and admission.
- Rate-limit meeting creation, invites, chat and join attempts; enforce participant caps server-side.

## Acceptance tests
- Create an instant meeting without Messenger call.
- Join as a second and third participant using invite link.
- Host admits and rejects lobby participants.
- Audio/video bidirectional between desktop/macOS and iPhone/iPad.
- Screen share from supported desktop and receive it on desktop and mobile.
- Unsupported mobile screen-share UI is disabled with an explanatory message.
- Meeting chat sends, persists, receives live and remains separate from Messenger.
- Invite notification appears in-app and via Web Push where permission/subscription exists.
- Accept/decline actions route to the exact meeting, not Home.
- Host end, participant leave, reconnect, refresh/rejoin, and permission-denied states.
- Test viewport widths 360px, 390px, 768px, 1024px and 1440px.
- No regressions to Messenger voice/video calls or existing group chats.


## Delivery status — current branch implementation

The current implementation increment adds:
- Instant meeting creation without an active Messenger call.
- A dedicated responsive meeting page at `/conference.html`.
- Authenticated invitations to accepted friends, with a six-person server-enforced room limit.
- WebRTC audio/video mesh using the existing short-lived Conference realtime ticket flow and TURN credentials.
- Desktop screen sharing where the browser exposes the Screen Capture API. iPhone/iPad browsers without that API are shown an explicit unsupported state; they can still join, watch shared content, use camera/microphone and chat.
- Isolated, persisted meeting chat with realtime delivery.
- Dedicated in-app and Web Push invitation notifications linking to the exact meeting.
- A separate Conference entry point in the GomoGie app shell.

Not yet part of this increment and must not be represented as shipped: scheduled meetings, a waiting-room/admission queue, co-host/presenter role management, host mute-all/remove controls, meeting recordings, file attachments in meeting chat, and an SFU architecture for larger rooms. Current media topology is a six-participant peer mesh and should be treated as an MVP scale limit.

Automated regression tests validate source wiring, API authorization markers, client script parsing, screen-share capability detection, responsive breakpoints and notification routing. Real device acceptance on macOS desktop and iPhone/iPad remains required before claiming production-ready cross-device media quality.


## Guest access — required acceptance scope

Guests may join a host-created Conference without registering for or signing in to a GomoGie account. The host creates a revocable guest invitation link. The guest opens the link, enters a display name, grants camera/microphone permissions, and joins the same meeting experience.

Security requirements:
- Guest invitation secrets are high-entropy, single-purpose credentials; persist only SHA-256 hashes.
- Guest invitation links expire with the meeting and support revocation and a server-enforced use/participant limit.
- Joining creates a scoped guest session; it must not create a row in `users`, issue a general GomoGie JWT, or grant access to any non-Conference API.
- Guest session credentials are stored only as hashes, expire with the meeting, and are accepted only by that Conference's guest endpoints.
- Realtime tickets remain one-time and short-lived. The WebSocket handshake must verify the guest session, meeting state, and active guest participant before upgrading.
- Guest identities must be supported in participant presence, WebRTC signaling, roster display and meeting chat without violating the account-backed message foreign key.
- Host ending the meeting, revoking the invitation, guest leaving, and meeting expiry invalidate guest access and close active guest sockets.
- Enforce the six-person room limit atomically on the server across account participants and guests; never trust client counts.
- Rate-limit guest join attempts and validate display names as plain text.

Guest acceptance tests:
- Open an invite link in a private/incognito browser with no GomoGie cookies and join using only a display name.
- Guest appears in the host and participant rosters with the entered display name.
- Bidirectional audio/video works between an account host and an unauthenticated guest on separate devices/networks, using TURN where required.
- Guest chat sends, persists and receives live alongside account participant messages.
- Refresh/reconnect preserves a valid guest session; expired, revoked, ended-meeting and reused/invalid credentials are rejected.
- Host end immediately disconnects guests and releases their media tracks.
- Guest cannot call account, Messenger, profile, storage or other non-Conference APIs with the guest credential.
- Concurrent joins cannot exceed the six-person server-side room cap.
