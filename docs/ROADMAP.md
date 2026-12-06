# GomoGie — Roadmap

## Phase 0 — Foundation
- [x] Create public GitHub repository.
- [x] Commit initial product and technical foundation documents.
- [ ] Establish source structure and contribution rules.
- [ ] Add automated checks.
- [ ] Establish visual identity and design tokens.
- [x] Confirm official product name: GomoGie.
- [x] Set direction: independent native social platform, not external social-feed aggregator.
- [x] Set principle: core user experience is free-first, with transparent fair-use limits.

## Phase 1 — Interactive prototype
- [ ] Responsive app shell and navigation.
- [ ] Home feed and post composer.
- [ ] Pulse topics and discovery.
- [ ] Watch video discovery mock.
- [ ] Communities directory and detail.
- [ ] Messaging inbox and conversation mock.
- [ ] Notifications, search and profile mock.
- [x] Synthetic fixture provenance retained internally; public interface uses one site-wide sample-content notice instead of per-account labels.
- [ ] Test desktop, iPad Safari and iPhone layouts.
- [ ] Publish prototype through GitHub Pages.

## Phase 2 — Production architecture
- [ ] Select backend, database and object storage after requirements and cost review.
- [ ] Define authentication, sessions and account recovery.
- [ ] Define API contracts and authorisation matrix.
- [ ] Implement core account, profile and social graph services.
- [ ] Implement content, feed and interaction persistence.
- [ ] Add media storage, scanning and processing pipeline.
- [ ] Define transparent fair-use quotas for media, messaging and other resource-intensive features.
- [ ] Add cost monitoring, budget alerts and abuse controls.
- [ ] Add moderation/reporting and audit controls.
- [ ] Add observability, backups and recovery tests.

## Phase 3 — Controlled beta
- [ ] Messaging and realtime delivery.
- [ ] Communities and moderation workflows.
- [ ] Search and discovery.
- [ ] Privacy, security and performance testing.
- [ ] Validate free-tier operating costs under realistic usage.
- [ ] Closed beta with feedback and incident procedures.

## Phase 4 — Public launch readiness
- [ ] Legal, privacy, terms and community standards review.
- [ ] Trademark/domain clearance.
- [ ] Accessibility and security assessment.
- [ ] Operational support and moderation coverage.
- [ ] Launch transparent advertising/sponsorship or optional services only if sustainable and appropriate.
- [ ] Preserve free access to core social participation.

Roadmap completion must reflect verified implementation, not planned work.


## Phase 1A — Synthetic dataset and prototype shell
- [x] Create 1,000 internally tagged synthetic account fixtures.
- [x] Create 120 internally tagged synthetic post fixtures with public-media references.
- [x] Add a responsive static prototype shell and six navigation areas.
- [ ] Verify each public image/video URL and source page in a browser.
- [ ] Replace any unavailable media links and record asset-level source details.
- [ ] Test all navigation and interactions on desktop, iPad Safari and iPhone.
- [ ] Publish to GitHub Pages and verify the deployed URL.
- [x] Review synthetic-data disclosure and ensure fixture counts are not used as traction metrics.

## Phase 1B — Feature-depth prototype
- [x] Add Stories cards, authenticated image upload, full-screen viewer and create-story flow with a 24-hour expiry; production activation remains subject to deployment and browser verification.
- [ ] Add Instagram-style photo carousel and profile grid.
- [ ] Add vertical Watch player with distinct For You and Following tabs.
- [ ] Add video channel pages, long-form player and playlists.
- [ ] Add post replies, quote reposts and hashtag search.
- [ ] Add community membership, roles and events mock flows.
- [ ] Add messaging conversation UI with clear simulation label.
- [ ] Add profile settings, privacy controls and report/block mock flows.



## Stories implementation — 1 December 2026

- [x] Add authenticated Stories read/create/delete API with Public, Followers and Friends audience checks.
- [x] Add additive D1 metadata for media type, video references and soundtrack attribution (migrations 0045 and 0046).
- [x] Add Story-owned R2 video storage for MP4 and iPhone QuickTime MOV, separate from ordinary post videos.
- [x] Add a Facebook-inspired horizontal Stories rail, Camera Roll multi-select, direct photo capture and photo overlay text.
- [x] Add Text Stories, gradient templates and music-card Stories.
- [x] Add licensed soundtrack search, preview and attachment using CC0, CC BY, CC BY-SA and Public Domain catalogue entries only; retain artist, source and licence attribution.
- [x] Add MP4/MOV video Stories (15-second maximum), authenticated video playback and a manual playback fallback.
- [x] Add camera Boomerang capture by recording a short frame sequence forward and backward to MP4 where the browser supports MP4 MediaRecorder.
- [x] Add full-screen viewer, timed progress, swipe navigation, music playback, video sound control and owner deletion.
- [x] Add scheduled 24-hour expiry cleanup for Story records, image media and Story-owned video media.
- [x] Deploy GitHub Pages and Cloudflare Worker; CI, schema checks and unauthenticated media-route smoke tests passed.
- [ ] Complete real-device browser QA on iPhone Safari, iPad Safari and desktop, including camera permissions, MOV decoding, music playback and Boomerang recording.

Production implementation and automated deployment checks are complete. Final device-specific verification remains open. Current limits: 20 active Stories per account, images up to 8 MB, MP4/MOV videos up to 50 MB and 15 seconds; music is restricted to supported open-licence catalogue tracks.


## Profile experience prototype
- [x] Profile header with cover photo and avatar.
- [x] Display name, handle, bio, location, website and join year.
- [x] Posts, followers and following summary.
- [x] Profile post grid with image and video tiles.
- [x] Posts, Videos and Saved tabs.
- [x] Edit profile demo form with local avatar/cover preview.
- [x] Open a profile from a feed post or the top-right profile avatar.
- [x] Discover profiles through search and profile directory.
- [ ] Persist profile edits, follows and saved posts using a secure backend after authentication is implemented.
- [ ] Implement real upload, image processing, privacy settings, block/report and follow relationship APIs.

## Production integration progress — 25 November 2026

- [x] Cloudflare Worker authentication: login, `/v1/auth/me` verification and remembered-session renewal; manually verified by the project owner across page refresh and a full browser close/reopen.
- [x] Authenticated Following feed API and Home feed tabs: own posts plus posts from accepted follow relationships; pending private-account requests are excluded.
- [ ] Verify Following feed with two real test accounts, including public follow, private pending follow, unfollow and own private post cases.
- [ ] Complete server-side privacy/visibility audit across feed, profile, post, comment, media, search and notifications routes.
- [ ] Complete rate limiting, account recovery, email verification and session revocation before opening registration broadly.


## Video delivery — 25 November 2026

- [x] Add D1 schema for video assets and post-video links (migration 0003).
- [x] Add authenticated MP4 upload to R2 and public byte-range video delivery in Worker source.
- [x] Add video post attachment and feed serialization.
- [x] Add frontend video picker/preview/publish flow.
- [ ] Apply migration 0003 to production D1.
- [ ] Deploy updated Cloudflare Worker.
- [ ] Verify upload, Safari playback/seek/audio using real member accounts.
- [ ] Add transcoding/codec inspection, thumbnail generation, media moderation and usage quotas before broad public video uploads.


## Communities implementation — 26 November 2026

- [x] Add additive Cloudflare D1 schema for communities, memberships, roles, community-post links, rules, events and reports (migration 0013).
- [x] Add authenticated Worker routes for discovery, creation, detail, owner settings, join/leave, membership, posts, rules, events and reports.
- [x] Enforce public/private/approval visibility and active-membership checks in the Worker.
- [x] Replace the synthetic-interest directory with a live API-backed directory, create flow, detail view, membership controls and content interactions.
- [x] Apply the original Communities schema and subsequent category/gallery migrations (0013, 0053 and 0054) to production.
- [x] Deploy the Worker and GitHub Pages Communities implementation.
- [x] Add community rule/event administration, member approval and moderation, and report-review controls.
- [ ] Complete browser QA for desktop, iPad Safari and iPhone using separate owner, moderator, member and non-member accounts.

## Communities completion — 3 December 2026

Implementation is in PR #176. The branch adds:
- [x] Discover filters for Joined, Created by me and Pending requests.
- [x] Community cover URL support at creation and in owner settings.
- [x] Owner settings for name, description, topic, privacy and cover image.
- [x] Shareable community links that open the exact community after sign-in.
- [x] Discoverable approval-based communities and limited private-community previews for join requests.
- [x] Ban protection, moderator hierarchy and member removal/restore controls.
- [x] Rule create/edit/delete, event create/edit/delete and post create/edit/delete/report.
- [x] Private-community post visibility protection when creating posts and when switching a public community to private.
- [x] English starter community names, descriptions and baseline rules through additive migration 0055.
- [x] Regression coverage for Communities access, moderation, content lifecycle, private visibility and deep links.
- [x] Bump service-worker app-shell cache to v68 and update its version assertions in both deployment workflows and regression tests.
- [ ] Merge PR #176, apply migration 0055 to production, and verify both Worker and Pages deployments.
- [ ] Complete real-device browser QA for desktop, iPad Safari and iPhone.

Automated Worker, Messenger and Marketplace checks passed on the latest PR revision. Deployment and device verification remain open until the merge and post-merge workflows finish.

## Creator Studio foundation — 4 December 2026

- [x] Replace the placeholder Studio screen with a responsive creator dashboard.
- [x] Load the signed-in creator's own posts from the existing profile API.
- [x] Load live friends, followers and following counts from the existing relationships API.
- [x] Reuse the existing profile and post composer flows for profile viewing and publishing.
- [x] Show clear loading, empty and recoverable error states.
- [x] Explicitly disclose that reach, impressions, views and engagement analytics are not yet supplied by the API; do not display estimates or synthetic metrics.
- [x] Add regression tests for live data sourcing, unavailable analytics, creator actions and responsive layout.
- [x] Pass GitHub Actions validation, merge PR #239 and deploy the Studio foundation through GitHub Pages.
- [x] Verify GitHub Pages frontend validation/deployment, Cloudflare Worker tests, deploy and smoke tests.
- [x] Add a published-content library with All, Posts and Videos filters using actual attached media types.
- [x] Reuse existing post edit, privacy and delete actions instead of introducing duplicate post-management APIs.
- [ ] Verify the Studio content library in signed-in desktop Safari, iPad Safari and iPhone Safari.
- [x] Add authenticated, privacy-checked post impression collection with one viewer/post event per day.
- [x] Add private 7/30/90-day Creator analytics endpoint for unique reach and impressions.
- [x] Add Studio controls for the API-supported 7/30/90-day analytics ranges; fetch each range from the authenticated owner-only endpoint.
- [x] Instrument verified feed/profile posts after at least 50% visibility for one second; exclude creator self-views and unauthenticated guests.
- [x] Add authenticated server-timed video watch sessions, counting a view after three seconds and bounding each heartbeat interval.
- [x] Extend private 7/30/90-day Studio analytics with video views, measured watch time, post likes and published comments.
- [ ] Validate analytics counts against real signed-in accounts and deployed D1 data; browser playback tracking still requires real-device QA.
- [x] Return complete daily analytics time series for reach, impressions, video views, watch time, likes and comments.
- [x] Add responsive animated SVG trend charts with accessible data-point tooltips, empty states and reduced-motion support.

This is the first Studio foundation increment. Audience analytics, per-post performance, creator/channel settings, moderation status and any optional monetisation controls remain unimplemented until their data contracts, permissions and product behaviour are defined and verified.

