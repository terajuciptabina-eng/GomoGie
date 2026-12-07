# GomoGie — Technical Debt and Patch-Cleanup Audit

**Audit date:** 4 December 2026  
**Repository:** `terajuciptabina-eng/GomoGie`  
**Source branch:** `main` at `26c74b8897a012e70cdd661218aff561840b63c3` before PR #164  
**Scope:** Frontend CSS cascade, Marketplace notification routing, Worker function declarations and development documentation.

## Executive summary

The application has accumulated appended CSS overrides, but not every repeated selector is an unsafe patch. Some rules implement distinct runtime states or responsive behaviour. Cleanup must therefore be evidence-led: remove confirmed dead rules, preserve state-specific rules, and record uncertain overlaps until browser tests exist.

The Marketplace and Mobile Navigation cleanups have merged and deployed. Notification destination routing has been consolidated on the PR #164 branch and its Marketplace, Messenger and Worker CI checks pass. Music Player consolidation and the broader Worker route/authorization audit remain pending. No Worker business logic has been changed in this audit.

## Status

| Area | Finding | Status |
|---|---|---|
| Marketplace All Listings | An obsolete horizontal-carousel rule conflicted with the approved catalogue grid. | **Cleaned, merged and deployed** |
| Mobile Navigation | Old six-column and flex-navigation rules were superseded by the final five-destination floating navigation. | **Cleaned, merged and deployed successfully** |
| Music Player | Multiple rules target the dock and its subcomponents, including video, YouTube compact, mobile and minimized states. | **Shared-post lifecycle root cause identified; Mini Player reuse refactor in progress; device verification pending** |
| Notification routing | Post notifications loaded the post but forced a Home-feed render and depended on finding a feed DOM node before opening comments. | **Post notification clicks and live toasts now open the exact Conversation dialog directly; Home-feed rendering is no longer part of the notification path; regression coverage added; device verification pending** |\n| Calls (voice/video/Conference) | Call-specific CSS had multiple desktop state blocks; outgoing media controls were hidden until ICE connected; Conference grid sizing was partly inline. | **Consolidated on feature branch; automated and device verification pending** |
| Worker declarations | Static scan found 53 named function declarations and no repeated function names in the current Worker source. | **No duplicate named declarations detected** |
| Documentation | CSS cascade cleanup rules added to Development Rules. | **Updated on cleanup branch** |
| Settings & Privacy icon consistency | Legacy Unicode chevrons, duplicate data-icon pseudo-elements and competing disclosure styles remained alongside the canonical SVG registry in Settings detail rows. | **Canonical SVG icons now cover all 10 detail rows and Developer Console; duplicate glyphs removed; regression coverage added; device verification pending** |
| Settings & Privacy duplicate sections | The category menu duplicated the same destinations embedded in legacy native disclosure summaries; separate account-danger markup also split the content panels. | **Refactored to one category navigation and one semantic content-panel collection; duplicate disclosure summaries and separate danger wrapper removed; regression coverage added; iPhone Safari verification pending** |
| Settings & Privacy scrolling | The overlay and dialog both had vertical overflow; the page background was not locked while the sheet was open. | **Merged in PR #263; iPhone/iPad Safari verification pending** |

## 1. Marketplace CSS

The former All Listings carousel block used flex layout, horizontal overflow and scroll snapping on `.marketplace-page .discover-market-card-row.marketplace-page-grid`. A later approved rule uses a catalogue grid. The earlier block was therefore superseded and removed (42 lines).

The cleanup deliberately retained:
- the approved Facebook Marketplace-style All Listings grid;
- the approved product-image proportions;
- the separate swipeable Marketplace Highlights carousel;
- the My Orders layout and its responsive rules.

The Marketplace regression workflow passed **39 of 39 tests** on the pull request. Frontend inline JavaScript syntax validation passed. After merge, the Marketplace regression workflow and GitHub Pages deployment both completed successfully.

## 2. Mobile Navigation CSS

The source contained legacy mobile navigation declarations for:
- a six-column grid;
- a full-width flex navigation bar;
- older button sizing, active-state and icon sizing;
- earlier bottom-navigation padding and positioning.

The approved final mobile design is a five-destination floating navigation bar. The superseded declarations were removed from the cleanup branch rather than adding another override.

The following behaviours were explicitly retained:
- the final five-column floating navigation and its active state;
- the Watch fullscreen navigation positioning;
- hiding the navigation while a mobile Connect call is active;
- the desktop hidden-by-default behaviour, with mobile visibility controlled by the approved responsive rule.

The cleanup merged into `main` as `2e6839df7ec4f35a365ac581b595dee9f27892d8`. The pull-request Marketplace regression (39/39) and Messenger validation workflows passed. The post-merge Marketplace regression also passed 39/39. The post-merge GitHub Pages deployment completed successfully.

## 3. Music Player CSS

A source scan found 37 selector occurrences matching `.music-player-dock` in `index.html`. These are not 37 duplicate declarations: they include the base dock, nested media stage, video and YouTube modes, control layout, mobile sizing and interaction states.

Important variants include:
- normal dock and compact mobile controls;
- `.video-mode` and `.youtube-compact-mode`;
- 16:9 media-stage sizing and contained video;
- header, playlist, minimize and close controls;
- the minimized/reopen handle, edge-tuck behaviour and reduced-motion handling.

No unrelated Music Player CSS was deleted. The shared-post playback path was found to duplicate queue transitions and media-start logic despite reusing the same audio/video elements. Its `await loadPlaylist()` before `play()`/`loadVideoById()` could lose iPhone Safari user activation; Next re-fetched the playlist on every step; video-to-video changes detached and re-appended the active iframe; and inline CSS forced the dock visible while hiding the minimize controls. The active refactor now prefetches playlist metadata before enabling Play, routes every track transition through `playMusic()` and `playMusicVideo()`, retains the mounted iframe for video-to-video changes, and adds an inline minimize action using the existing Mini Player reopen controls. CI and actual iPhone/iPad Safari playback verification remain pending.

## 4. Notification routing

The Worker contains a `notificationDeepLink()` helper that maps:
- `marketplace_order*` notifications to Marketplace Orders;
- bid and Live Auction notifications to the relevant listing;
- messages and calls to the conversation;
- post interactions to the relevant post;
- follow/friend events to the actor profile.

The frontend now has one `resolveNotificationDestination()` function and one `openNotificationDestination()` function. Both notification-row clicks and startup URL handling call this same pair; the duplicated destination branches have been removed.

The Worker still owns serialization of notification data into push URL parameters, while the frontend owns the single destination resolver. The Worker deep-link helper now preserves conversation identity for calls and accepted message requests. Marketplace order resolution prefers an explicit `orderId` and falls back to `entityId`, fixing the case where a push link carried the order ID in the `order` parameter but a click handler only read `entityId`.

Regression coverage now exercises:
1. notification-centre clicks and startup deep links sharing the resolver/opener;
2. Marketplace order IDs and standard/Live Auction listing IDs;
3. message, call and accepted message-request conversation IDs;
4. message/friend request tabs and post interaction destinations.

PR #164 passed the Marketplace regression workflow, Messenger validation workflow and Cloudflare Worker checks, including `npm test`, Worker typecheck and Wrangler dry-run. These checks establish source/test correctness, not real-device notification delivery or visual verification. iPhone/iPad Safari verification remains pending after an approved merge and deployment.

## 5. Worker source scan

The current Worker source is approximately 4,011 lines. A static scan found 53 named function declarations and no duplicate function names. Marketplace order transitions and notification creation are located in the Marketplace route area; push URL generation is handled by the notification helper area.

This is a lexical scan, not a full AST or runtime proof. It does not establish that all route branches are free of repeated logic, nor that all authorization paths are correct. No Worker changes are included in this cleanup phase.

## 6. Voice, video and Conference call UI

The call UI is being consolidated into the existing `gomogie-call-ui-authoritative` stylesheet. The superseded desktop call-state block and the separate composer-height patch were removed rather than counter-overridden. The consolidated desktop/iPad layout provides a single call stage, hides chat history and composer while a call is active, presents remote video as the main stage, keeps local video as picture-in-picture when the remote stream is present, and uses a compact centered layout for voice calls. Conference participant-grid layout is now owned by the responsive stylesheet rather than inline CSS.

Outgoing one-to-one calls now expose mute, speaker and camera controls once their local media tracks are live, without waiting for ICE to reach `connected`. Incoming calls still show Accept/Decline before local capture; camera controls require a live local video track. Add-people remains gated on a connected call. This avoids presenting unusable controls before permissions or media capture are ready.

Regression tests cover desktop/iPad call layout, composer visibility, Conference grid ownership and controls during ringing/connecting. A service-worker app-shell cache bump to v71 updates the dependent assertions in both GitHub Actions workflows and Messenger tests. CI and deployment will be checked before release. Real desktop Safari, iPad Safari and iPhone Safari calls remain required to verify actual media playback, speaker routing and two-way video.

## 7. Remaining work and verification

1. Review and approve PR #164 before merge; do not deploy this branch before approval.
2. Verify notification delivery and destination handling on iPhone Safari, iPad Safari and desktop after approved deployment.
3. Map Music Player selectors to actual runtime states; add targeted assertions before consolidation.
4. Audit Worker route duplication and authorization separately from notification copy/link generation.
5. Re-run all relevant tests and inspect each cleanup diff.
6. Verify deployed changes on iPhone Safari, iPad Safari and desktop. CI and deployment success do not replace device-level visual and interaction checks.

## Guardrails

- `main` remains the source of truth.
- Do not move or rewrite `latest-working`.
- Do not add counter-overrides to hide an older rule.
- Do not delete responsive or state-specific rules based only on repeated selector names.
- Do not claim visual completion without target-device verification.
- No new product features should be layered on top of these unresolved cleanup areas.


## 8. Conversation thread responsive layout

**Finding:** The Conversation renderer recursively emitted each reply article inside its parent article. Every nested level therefore inherited the ancestor's reduced content width. The CSS also added reply indentation at each nested level, compounding the width loss on narrow screens. This produced one-character-per-line wrapping and multiple displaced connector lines on iPhone.

**Correction on `fix/conversation-thread-responsive-layout`:**
- Preserve the API's `parentId` relationships and existing reply/edit/delete interactions.
- Build a parent-to-children index and flatten the comment tree into ordered sibling rows.
- Store a capped visual depth (0–2) on each row; do not nest reply article elements.
- Make each row shrink-safe and calculate indentation from the bounded depth, not from cumulative DOM nesting.
- Keep the existing GomoGie avatar, typography, reply controls and connector styling.
- Keep notification routing opening the exact Conversation and targeting the related comment.
- Bump the service-worker shell cache from v73 to v74 and update the matching Pages workflow assertion in the same change.

**Regression coverage:** Pages validation now asserts flat sibling rendering, capped depth, absence of recursive article rendering, width-safe rows, bounded indentation and exact notification comment routing.

**Status:** Source changes and regression assertions committed to the feature branch. Automated workflow results and actual iPhone Safari, iPad Safari and desktop verification remain pending; do not describe the visual issue as fully verified until those checks pass.


## Unified Like and Unlike state (6 December 2026)

- Feed API must return the authenticated viewer's `myReaction`; frontend must restore it rather than trust an empty in-memory Like set.
- Home, Following, Watch/Reels and Community use the same server-confirmed post-reaction transition and prevent concurrent duplicate clicks.
- Each comment and nested reply has its own unique user reaction in the additive `comment_reactions` D1 table.
- Comment/reply reaction state is returned by the comments API and updated only after the Worker confirms the change.
- Production schema rollout is idempotent and refuses a partially applied table/index/trigger state.


## 9. Shared-post playback must use the existing Mini Player lifecycle

**Root-cause findings on `main` after PR #333:**
- The Feed controller reused `musicAudio`, `musicDockVideo` and the YouTube iframe, but implemented its own `startTrack()` and `step()` playback lifecycle instead of delegating track starts to the Music page's `playMusic()` path.
- Both initial playlist playback and every Next/Previous step awaited a public-playlist API request before starting media. This can lose iOS Safari's transient user activation before `HTMLMediaElement.play()` or YouTube `loadVideoById()` is invoked.
- Every video track switch detached the dock, paused the active media and moved the YouTube iframe between DOM parents. That is unsafe for a live Safari iframe session and unnecessary when the next video belongs to the same shared post.
- Inline CSS forced `.music-player-dock.post-inline-mode` to `display:flex!important` even when its `hidden` property was true, and hid the dock header/control row containing the original minimize action.

**Correction merged in PR #334:**
- Prefetch and cache public playlist track metadata as the Feed card approaches the viewport; keep Play disabled while the metadata is being prepared so the eventual tap starts media synchronously.
- Keep the shared playlist queue in the existing global music queue and delegate every track start to `playMusic(index, true, true)`, which then selects the established audio or video engine. The explicit flag prevents the Music page entry point from stopping its own shared-post controller.
- Use cached tracks for Next/Previous; do not fetch the playlist again during a track transition.
- Keep the same inline dock/iframe mounted when switching video tracks in the same post. Only detach when changing to audio or switching to another post.
- Add a dedicated inline minimize control and restore the dock's native `hidden` behaviour; the existing Mini Player reopen surface remains the restore path.

**Verification:** PR #334 CI passed and GitHub Pages deployed. Actual iPhone Safari playback still requires device confirmation.

## 10. Shared-post YouTube readiness must fail closed

**Additional root-cause finding from the post-merge code review:**
- The playlist prefetch promise used `.finally()` to set `entry.ready=true`. `finally` executes after both successful and failed preparation. Therefore a rejected YouTube IFrame API initialization or a `prepareYouTubePlayer()` result of `null` still marked the playlist as ready and re-enabled Play. The card could then call the video engine with no ready iframe, leaving a black video stage and a Play icon that never changes.
- The previous inline card hid the dock status/error message. YouTube API errors (including embed restrictions and missing Referer identity) were only visible in the hidden Music status area or developer console, so the Feed card gave no actionable diagnosis.

**Correction in progress on `fix/shared-post-youtube-readiness`:**
- Mark a playlist ready only after metadata loads and, when any YouTube track exists, `prepareYouTubePlayer()` returns a player and `musicYouTubePlayerReady` is true.
- Leave failed preparation unready so a later user tap can retry; preserve the actual error message in the cache.
- Render an accessible status line directly on the shared playlist card. Surface YouTube API error codes and Safari autoplay-blocked messages there.
- Keep all playback starts delegated to the existing Mini Player engine; do not introduce a second media element or playback engine.

**Verification required:** run all relevant GitHub Actions on this branch, then verify the exact failing playlist on iPhone Safari. The visible status should distinguish a player initialization failure from an unavailable/blocked YouTube video.

## 11. Background Music playback lifecycle (8 December 2026)

**Audit finding on `main`:** The Music player already owns one persistent `musicAudio` element, appends it to `document.body`, and registers Media Session metadata plus Play/Pause/Next/Previous/seek handlers. The normal playlist path therefore has the core browser primitives for background audio. However, the Public playlist Feed controller registered `visibilitychange` and `pagehide` directly to its destructive `stop()` method. That method paused the shared audio element, removed its source, called `load()`, detached the shared Mini Player and cleared the active queue. Switching apps or locking the screen could consequently terminate Feed-originated playlist playback even though the shared Music engine was still active.

**Correction on `fix/music-background-playback-lifecycle`:**
- Replace destructive background lifecycle handling with a view-only suspension: stop the Feed progress animation and pending inline-position frame while the document is hidden.
- Keep the existing shared audio/video engine, source, queue, playback state and Media Session intact while backgrounded.
- Resume progress rendering and inline dock positioning on visibility return and BFCache `pageshow`.
- Preserve the explicit `stop()` path for user-driven transitions away from a shared Feed playlist; it remains responsible for stopping and clearing the shared-post session.
- Add regression assertions that background lifecycle events cannot pause, unload or clear the active media source.

**Platform boundary:** Direct HTML audio streams are the supported first target for background playback. Android Chrome/PWA and iOS Safari/Home Screen behaviour must be confirmed on physical devices. Embedded YouTube playback is not guaranteed to continue in the background on iOS and must not be represented as equivalent to a native audio stream. If the product requires guaranteed OS-level background playback across all iOS/Android states, a native media-session implementation will be a separate delivery layer; do not add a second web audio engine.

**Verification still required:** GitHub Actions, production deployment, iPhone Safari (foreground → app switch → lock screen → Control Centre → return), Android Chrome/PWA (app switch and lock screen), direct audio tracks, playlist Next/Previous, Listen Together host/listener, and shared-post playback. CI does not establish device-level background playback.

## 12. Lock Screen Media Session controls (8 December 2026)

**Audit finding after PR #342:** The single persistent player already registers Media Session Play/Pause, Next/Previous, seek-forward/backward and seek-to actions, publishes title/artist/album/artwork metadata, and updates playback state and position. Two lifecycle gaps remained: there was no Media Session `stop` action handler, and closing the in-app player cleared `musicCurrent` without clearing the OS Media Session metadata/state/position. This could leave stale GomoGie track details and controls on the Lock Screen or Android media notification after the player had been closed.

**Correction on `fix/music-media-session-lockscreen`:**
- Bind the Media Session `stop` action to the same safe pause path as `pause`, preserving Listen Together listener restrictions.
- Add one explicit Media Session cleanup function that clears metadata, sets playbackState to `none`, and resets position state where supported.
- Invoke cleanup when the user explicitly closes the player; ordinary backgrounding and minimizing continue to preserve the session.
- Add source regression tests for action registration, listener guard, metadata/position cleanup and artwork metadata.

**Platform verification boundary:** Source tests can prove that handlers and metadata are wired, not that iOS Safari or Android displays or honours every Lock Screen/notification control. Physical-device tests remain mandatory. The web app still cannot guarantee uninterrupted background execution under every iOS/Android OS power or memory condition.
