# GomoGie — Technical Debt and Patch-Cleanup Audit

**Audit date:** 3 December 2026  
**Repository:** `terajuciptabina-eng/GomoGie`  
**Source branch:** `main` at `73949690b0cc005da92633bbb28e6517d51cc3a6` before the current cleanup pull request  
**Scope:** Frontend CSS cascade, Marketplace notification routing, Worker function declarations and development documentation.

## Executive summary

The application has accumulated appended CSS overrides, but not every repeated selector is an unsafe patch. Some rules implement distinct runtime states or responsive behaviour. Cleanup must therefore be evidence-led: remove confirmed dead rules, preserve state-specific rules, and record uncertain overlaps until browser tests exist.

The first Marketplace cleanup has merged and deployed. A second, narrowly scoped Mobile Navigation cleanup is in the current pull request. Music Player consolidation and notification-route consolidation remain under audit. No Worker business logic has been changed in this audit.

## Status

| Area | Finding | Status |
|---|---|---|
| Marketplace All Listings | An obsolete horizontal-carousel rule conflicted with the approved catalogue grid. | **Cleaned, merged and deployed** |
| Mobile Navigation | Old six-column and flex-navigation rules were superseded by the final five-destination floating navigation. | **Cleaned, merged and deployed via Pages workflow** |
| Music Player | Multiple rules target the dock and its subcomponents, including video, YouTube compact, mobile and minimized states. | **Audited; consolidation deferred pending device verification** |
| Notification routing | Worker push-link helper, notification-center click handling and startup deep-link handling each resolve destinations. | **Potential duplicated routing; preserve and test before consolidation** |
| Worker declarations | Static scan found 53 named function declarations and no repeated function names in the current Worker source. | **No duplicate named declarations detected** |
| Documentation | CSS cascade cleanup rules added to Development Rules. | **Updated on cleanup branch** |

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

The cleanup merged into `main` as `2e6839df7ec4f35a365ac581b595dee9f27892d8`. The pull-request Marketplace regression (39/39) and Messenger validation workflows passed. The post-merge Marketplace regression also passed 39/39. The GitHub Pages deployment workflow is still running at the time of this update; its final deployment result is not yet confirmed.

## 3. Music Player CSS

A source scan found 37 selector occurrences matching `.music-player-dock` in `index.html`. These are not 37 duplicate declarations: they include the base dock, nested media stage, video and YouTube modes, control layout, mobile sizing and interaction states.

Important variants include:
- normal dock and compact mobile controls;
- `.video-mode` and `.youtube-compact-mode`;
- 16:9 media-stage sizing and contained video;
- header, playlist, minimize and close controls;
- the minimized/reopen handle, edge-tuck behaviour and reduced-motion handling.

No Music Player CSS was deleted in this phase. Consolidating these rules without a real iPhone/iPad Safari check could regress media sizing, playback controls, touch gestures or safe-area placement. The next step is to map each rule to the runtime state that activates it, then consolidate only after representative state tests exist.

## 4. Notification routing

The Worker contains a `notificationDeepLink()` helper that maps:
- `marketplace_order*` notifications to Marketplace Orders;
- bid and Live Auction notifications to the relevant listing;
- messages and calls to the conversation;
- post interactions to the relevant post;
- follow/friend events to the actor profile.

The frontend separately handles notification-row clicks in the notification center and startup URL handling in `handleNotificationDeepLink()`. These are distinct entry points but contain overlapping destination decisions. This is a candidate for a shared destination resolver, not proof of a runtime defect.

Before changing it, add/retain regression coverage for:
1. notification-center clicks;
2. push notification URL opens;
3. direct URL opens after refresh and session restoration;
4. standard order updates opening My Orders with the correct order selected;
5. bids and Live Auction alerts opening the correct listing and auction mode;
6. Marketplace Messenger actions opening the correct buyer/seller conversation.

Existing Marketplace tests include seller order notifications, deep links, and restoration of standard and Live Auction results after page reload. Keep these tests green during any refactor.

## 5. Worker source scan

The current Worker source is approximately 4,011 lines. A static scan found 53 named function declarations and no duplicate function names. Marketplace order transitions and notification creation are located in the Marketplace route area; push URL generation is handled by the notification helper area.

This is a lexical scan, not a full AST or runtime proof. It does not establish that all route branches are free of repeated logic, nor that all authorization paths are correct. No Worker changes are included in this cleanup phase.

## 6. Remaining work and verification

1. Complete CI and merge the Mobile Navigation cleanup.
2. Map Music Player selectors to actual runtime states; add targeted assertions before consolidation.
3. Consolidate notification destination resolution only after all notification entry points have regression coverage.
4. Audit Worker route duplication and authorization separately from notification copy/link generation.
5. Re-run all relevant tests and inspect the final diff.
6. Verify the deployed result on iPhone Safari, iPad Safari and desktop. CI and deployment success do not replace device-level visual and interaction checks.

## Guardrails

- `main` remains the source of truth.
- Do not move or rewrite `latest-working`.
- Do not add counter-overrides to hide an older rule.
- Do not delete responsive or state-specific rules based only on repeated selector names.
- Do not claim visual completion without target-device verification.
- No new product features should be layered on top of these unresolved cleanup areas.
