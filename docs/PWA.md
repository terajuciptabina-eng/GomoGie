# GomoGie PWA, connectivity and offline behaviour

## Product behaviour
GomoGie is an online social network. Internet access is required for publishing, messaging, reactions that reach other members, fresh feeds, notifications, uploads and streaming.

The installed web app remains available from the iPhone/iPad Home Screen. Its shell and static assets are fetched network-first; the last successfully cached copy is used only when the network request fails. Service-worker activation must not force a page reload: the active session continues uninterrupted, and the next navigation loads the latest published shell. The canonical production origin is https://hellogomogie.com/; the legacy GitHub Pages project URL is not a production entry point.

## Offline experience in the static prototype
- A clear offline notice appears when the device loses connectivity.
- The latest successfully loaded demo account and post fixtures are saved in IndexedDB and can be shown again offline.
- The Service Worker caches demo JSON using a normalized URL, so cache-busting refresh parameters do not prevent offline fallback.
- A text post composed in the prototype is saved on that device and displayed locally as pending.
- Pending posts are not published or synchronized. This GitHub Pages prototype has no production account service or social backend.

## Production requirements
Before offline actions can synchronize like a mature social network, GomoGie needs authenticated accounts, durable posts/comments/reactions, idempotent write endpoints, conflict handling, media storage/CDN and a server-confirmed sync API. IndexedDB can then hold an outbox and retry only actions accepted by the server. Device online status alone does not prove that the backend is reachable.

## Cache policy
- App shell and static assets: network-first with cached fallback.
- Demo fixtures: network-first with cache fallback keyed independently of cache-busting query parameters.
- User-generated production media: governed by explicit storage limits and privacy policy; do not cache all video automatically.

## Background music playback

- Music playback is owned by the single persistent Music engine and its existing Mini Player; do not create a second audio element for Feed, playlist sharing or Listen Together.
- The audio element remains mounted under `document.body`. Hiding the document may suspend visual progress/position updates, but must not pause, unload or clear the active media source.
- The Media Session integration publishes track metadata and supported transport/seek actions for operating-system media controls.
- Background playback starts only after an explicit user gesture. Browser, OS, power-management and memory policies can still suspend web playback; validate on physical iPhone and Android devices.
- Direct audio streams are the initial background-playback target. Embedded YouTube/video playback has separate provider and platform restrictions and is not guaranteed to continue when iOS is backgrounded or locked.
- A requirement for guaranteed native OS background-audio behaviour across all supported devices requires a native media-session layer; it must continue to use the same product queue/state contract rather than introduce a competing web player.

## Lock Screen / notification media controls

- Publish current track title, artist, album and artwork through the existing Media Session integration.
- Register Play, Pause, Stop, Next, Previous and seek actions against the single Music queue.
- Explicitly clear Media Session metadata, playback state and seek position only when the user closes the player; minimize, app switching and screen locking must not clear it.
- Treat Media Session support as feature-detected. The exact Lock Screen and notification presentation varies by browser and OS version and must be tested on real iPhone and Android devices.
