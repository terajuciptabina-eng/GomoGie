# GomoGie service worker, connectivity and offline behaviour

## Product behaviour
GomoGie is accessed as a normal website in the browser. The Home Screen installation flow, install prompt, install guide, web-app manifest and dedicated install page have been removed.

The service worker remains enabled only for essential web functionality:
- Push notifications and notification-click routing.
- Caching the application shell as a network fallback.
- Caching successfully loaded GomoGie user-uploaded image responses.

## Offline experience
- A clear offline notice appears when the device loses connectivity.
- The latest successfully loaded demo account and post fixtures are saved in IndexedDB and can be shown again offline.
- Pending prototype posts remain local to the device and are not published or synchronized.

## Cache policy
- App shell and static assets: network-first with cached fallback.
- User-generated production media: cache only successful image responses with immutable media identifiers; do not cache all video automatically.
